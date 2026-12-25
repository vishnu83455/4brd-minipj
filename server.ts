import 'dotenv/config';
import express, { type ErrorRequestHandler } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { LOCAL_BLADE_ASSETS } from './src/constants/assets';
import { inspectImageBytes, MAX_IMAGE_BYTES } from './src/utils/imageValidation';
import { resolveEvidence, sameResolution } from './src/utils/evidenceResolution';
import { isConsistentClassification } from './src/utils/defectClassifier';
import { isConsistentHeatmap } from './src/utils/differenceHeatmap';
import { isConsistentMappedBoxes } from './src/utils/defectBoxes';
import { isConsistentRegionDetection } from './src/utils/regionDetection';
import { isConsistentPixelDifference } from './src/utils/pixelDifference';
import { isAcceptedRegistration } from './src/utils/imageRegistration';
import { isConsistentQualityAssessment } from './src/utils/cvAnalysis';
import { inspectStorage } from './src/server/storageIntegrity';
import { db, DB_PATH, UPLOADS_DIR, initializeDatabase, releaseDataLock } from './src/server/db';
import {
  createSession,
  deleteSession,
  extractBearerToken,
  getUserBySessionToken,
  hasAdminConfigured,
  hashPassword,
  requireAuth,
  verifyPassword,
  writeAuditLog,
  verifyAuditIntegrity,
  type AuthedRequest,
} from './src/server/auth';
import type {
  ComponentRecord,
  DashboardPayload,
  BladeProgress,
  EngineProgress,
  MaintenanceDashboard,
  MaintenanceDeadline,
  MaintenanceDeadlineStatus,
  EngineRecord,
  EngineSectionId,
  InspectionRecord,
  InspectionPhotoSet,
  InspectionFollowUp,
  FollowUpComparison,
  ArchivedInspectionPhoto,
  InspectionReviewDashboard,
  InspectionReviewSummary,
  EvidenceActivityDashboard,
  EvidenceFileStatus,
  EvidenceIssue,
  RecordedCaptureSource,
  ReportLogRecord,
  InspectionStatus,
  UserRole,
  WorkstationHealth,
} from './src/types';

const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;
if (!Number.isSafeInteger(PORT) || PORT < 1 || PORT > 65535) throw new Error('PORT must be an integer between 1 and 65535.');
const configuredPasscode = (process.env.ADMIN_PASSCODE ?? '').trim();
if (configuredPasscode && (configuredPasscode.length < 15 || configuredPasscode.length > 1024)) throw new Error('ADMIN_PASSCODE must contain 15 to 1024 characters or be unset.');

initializeDatabase();
const app = express();
app.disable('x-powered-by');
const production = process.env.NODE_ENV === 'production';
const localHosts = new Set(['localhost:' + PORT, '127.0.0.1:' + PORT, 'localhost', '127.0.0.1']);

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
  if (production) {
    // Restrict the packaged workstation to loopback origins; deny DNS rebinding and remote embedding.
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; media-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'");
    res.setHeader('X-Frame-Options', 'DENY');
  }
  if (!localHosts.has((req.headers.host ?? '').toLowerCase())) {
    res.status(403).json({error:'Only the local workstation host is permitted.'}); return;
  }
  const requestPath = req.path.toLowerCase();
  if (requestPath === '/api' || requestPath.startsWith('/api/')) {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    const origin = req.get('origin');
    const site = req.get('sec-fetch-site');
    if (site && site !== 'same-origin' && site !== 'none') {
      res.status(403).json({error:'Cross-origin API requests are not permitted.'}); return;
    }
    if (origin) {
      try {
        const parsed = new URL(origin);
        if (parsed.host.toLowerCase() !== (req.headers.host ?? '').toLowerCase() ||
            (production ? parsed.protocol !== 'http:' : !['http:','https:'].includes(parsed.protocol))) throw new Error('Origin mismatch');
      } catch { res.status(403).json({error:'Origin is not the local workstation.'}); return; }
    }
  }
  next();
});

const standardJson = express.json({ limit: '15mb', strict: true });
app.use((req, res, next) => {
  if (req.method === 'POST' && /^\/api\/inspections\/?$/.test(req.path)) { next(); return; }
  standardJson(req, res, next);
});

const VALID_SECTIONS: EngineSectionId[] = ['fan', 'lpc', 'hpc', 'combustor', 'hpt', 'lpt', 'exhaust'];
const VALID_ROLES: UserRole[] = ['technician', 'inspector', 'admin'];
const VALID_REVIEW_STATUSES: InspectionStatus[] = ['approved', 'hold', 'rejected'];
const SAFE_UPLOAD_FILENAME = /^[a-f0-9-]+\.(jpg|jpeg|png|webp)$/;

function mapInspectionRow(row: Record<string, unknown>): InspectionRecord {
  return {
    photoSet: row.photo_set_json ? JSON.parse(String(row.photo_set_json)) : null,
    id: Number(row.id),
    recordCode: String(row.record_code),
    engineId: Number(row.engine_id),
    engineSerial: String(row.engine_serial ?? ''),
    engineModel: String(row.engine_model ?? ''),
    componentId: Number(row.component_id),
    componentCode: String(row.component_code ?? ''),
    componentName: String(row.component_name ?? ''),
    componentSection: String(row.component_section ?? 'hpt') as EngineSectionId,
    serialNumber: String(row.serial_number),
    bladeIndex: Number(row.blade_index),
    bladeId: row.blade_id == null ? null : Number(row.blade_id),
    inspectionType: String(row.inspection_type),
    technicianName: String(row.technician_name),
    referenceImageUrl: String(row.reference_image_url),
    capturedImageUrl: String(row.captured_image_url),
    metadata: JSON.parse(String(row.metadata_json)),
    qualityMetrics: JSON.parse(String(row.quality_metrics_json)),
    diffAnalysis: JSON.parse(String(row.diff_analysis_json)),
    geometryDeviation: JSON.parse(String(row.geometry_deviation_json)),
    indicationsCount: Number(row.indications_count),
    maxDeviationMm: Number(row.max_deviation_mm),
    status: String(row.status) as InspectionStatus,
    reviewNotes: String(row.review_notes ?? ''),
    reviewedBy: row.reviewed_by ? String(row.reviewed_by) : null,
    reviewedAt: row.reviewed_at ? String(row.reviewed_at) : null,
    createdAt: String(row.created_at),
  };
}

function getAllInspections(): InspectionRecord[] {
  const rows = db
    .prepare(
      `
      SELECT i.*, ps.manifest_json AS photo_set_json,
             e.serial_number AS engine_serial,
             e.model_code AS engine_model,
             c.component_code,
             c.name AS component_name,
             c.section AS component_section
      FROM inspections i
      LEFT JOIN inspection_photo_sets ps ON ps.inspection_id = i.id
      JOIN engines e ON e.id = i.engine_id
      JOIN components c ON c.id = i.component_id
      ORDER BY i.created_at DESC, i.id DESC
      `
    )
    .all() as Record<string, unknown>[];
  return rows.map(mapInspectionRow);
}

// ---------- Health & Auth ----------

function getWorkstationHealth(): WorkstationHealth {
  let databaseConnected = false;
  let evidenceStorageAccessible = false;
  let localUploadsCount: number | null = null;
  try {
    db.prepare('SELECT 1').get();
    databaseConnected = true;
  } catch {
    // Database and storage checks remain independent.
  }
  try {
    const entries = fs.readdirSync(UPLOADS_DIR, { withFileTypes: true });
    localUploadsCount = entries.filter((entry) => entry.isFile()).length;
    fs.accessSync(UPLOADS_DIR, fs.constants.R_OK | fs.constants.W_OK);
    evidenceStorageAccessible = true;
  } catch {
    // No write probe: this is an accessibility check, not proof of successful writes.
  }
  return {
    serverStatus: 'online',
    databaseConnected,
    databasePath: path.basename(DB_PATH),
    offlineMode: true,
    localUploadsCount,
    evidenceStorageAccessible,
    serverTimestamp: new Date().toISOString(),
    port: PORT,
    uptimeSeconds: Math.floor(process.uptime()),
  };
}

app.get('/api/health', (_req, res) => {
  const health = getWorkstationHealth();
  res.setHeader('Cache-Control', 'no-store');
  res.status(health.databaseConnected && health.evidenceStorageAccessible ? 200 : 503).json(health);
});

app.get('/api/auth/status', (req, res) => {
  const token = extractBearerToken(req);
  const user = token ? getUserBySessionToken(token) : null;
  const envOverride = (process.env.ADMIN_PASSCODE ?? '').trim().length > 0;
  res.json({
    authenticated: Boolean(user),
    user,
    needsAdminSetup: !hasAdminConfigured(),
    envAdminConfigured: envOverride,
  });
});

app.post('/api/auth/bootstrap-admin', (req, res) => {
  if (hasAdminConfigured()) {
    res.status(409).json({ error: 'Administrator account is already configured. Please sign in.' });
    return;
  }

  const username = String(req.body?.username ?? '').trim().toLowerCase();
  const fullName = String(req.body?.fullName ?? '').trim();
  const badgeNumber = String(req.body?.badgeNumber ?? '').trim();
  const password = String(req.body?.password ?? '');

  if (!/^[a-z0-9._-]{3,32}$/.test(username)) {
    res.status(400).json({ error: 'Username must be 3-32 characters (letters, numbers, ., _, -).' });
    return;
  }
  if (fullName.length < 2 || fullName.length > 80) {
    res.status(400).json({ error: 'Full name must be 2-80 characters.' });
    return;
  }
  if (badgeNumber.length < 2 || badgeNumber.length > 32) {
    res.status(400).json({ error: 'Badge / license number is required.' });
    return;
  }
  if ((password.length < 15 || password.length > 1024)) {
    res.status(400).json({ error: 'Password must contain 15 to 1024 characters.' });
    return;
  }

  const { hash, salt } = hashPassword(password);
  const now = new Date().toISOString();

  try {
    const result = db
      .prepare(
        `
        INSERT INTO users (username, full_name, role, badge_number, password_hash, salt, active, created_at)
        VALUES (?, ?, 'admin', ?, ?, ?, 1, ?)
        `
      )
      .run(username, fullName, badgeNumber, hash, salt, now);

    const userId = Number(result.lastInsertRowid);
    const session = createSession(userId);
    res.cookie('evidence_session',session.token,{httpOnly:true,sameSite:'strict',path:'/api/uploads',expires:new Date(session.expiresAt)});
    writeAuditLog(username, 'ADMIN_CLAIMED', 'user', String(userId), `Initial local administrator claimed (${badgeNumber}).`);

    res.status(201).json({
      token: session.token,
      expiresAt: session.expiresAt,
      user: {
        id: userId,
        username,
        fullName,
        role: 'admin' as UserRole,
        badgeNumber,
        active: true,
        createdAt: now,
      },
    });
  } catch {
    res.status(409).json({ error: 'Administrator setup already completed or username exists.' });
  }
});

// Bound authentication work on the local workstation; restart clears this limiter.
const loginAttempts=new Map<string,{count:number;until:number}>();
app.post('/api/auth/login', (req, res) => {
  const nowMs=Date.now();
  const key=req.ip??'local';
  for(const [address,attempt] of loginAttempts)if(attempt.until<=nowMs)loginAttempts.delete(address);
  const attempt=loginAttempts.get(key)??{count:0,until:nowMs+5*60*1000};
  if(attempt.count>=10||(!loginAttempts.has(key)&&loginAttempts.size>=1024)){
    res.setHeader('Retry-After',String(Math.max(1,Math.ceil((attempt.until-nowMs)/1000))));
    res.status(429).json({error:'Too many sign-in attempts. Try again later.'});return;
  }
  attempt.count++;loginAttempts.set(key,attempt);
  const username = String(req.body?.username ?? '').trim().toLowerCase();
  const password = String(req.body?.password ?? '');

  if (!username || !password || username.length>128 || password.length>1024) {
    res.status(400).json({ error: 'Username and password are required.' });
    return;
  }

  // Optional process.env.ADMIN_PASSCODE override for "admin" account
  const envPasscode = (process.env.ADMIN_PASSCODE ?? '').trim();
  if (envPasscode.length > 0 && username === 'admin') {
    const expectedBuf = Buffer.from(envPasscode, 'utf8');
    const providedBuf = Buffer.from(password, 'utf8');
    const matches =
      expectedBuf.length === providedBuf.length && crypto.timingSafeEqual(expectedBuf, providedBuf);
    if (matches) {
      let existing = db.prepare("SELECT * FROM users WHERE username = 'admin'").get() as
        | { id: number; username: string; full_name: string; role: UserRole; badge_number: string; active: number; created_at: string }
        | undefined;
      if (!existing) {
        const { hash, salt } = hashPassword(envPasscode);
        const now = new Date().toISOString();
        const inserted = db
          .prepare(
            "INSERT INTO users (username, full_name, role, badge_number, password_hash, salt, active, created_at) VALUES ('admin', '4 BRD Chief Administrator', 'admin', 'LIC-4BRD-ADMIN', ?, ?, 1, ?)"
          )
          .run(hash, salt, now);
        existing = {
          id: Number(inserted.lastInsertRowid),
          username: 'admin',
          full_name: '4 BRD Chief Administrator',
          role: 'admin',
          badge_number: 'LIC-4BRD-ADMIN',
          active: 1,
          created_at: now,
        };
      }
      if(!existing.active||existing.role!=='admin'){res.status(401).json({error:'Invalid workstation credentials or inactive account.'});return;}
      loginAttempts.delete(key);
      const session = createSession(existing.id);
      res.cookie('evidence_session',session.token,{httpOnly:true,sameSite:'strict',path:'/api/uploads',expires:new Date(session.expiresAt)});
      writeAuditLog(existing.username, 'USER_SIGN_IN', 'user', String(existing.id), 'Authenticated via configured environment passcode.');
      res.json({
        token: session.token,
        expiresAt: session.expiresAt,
        user: {
          id: existing.id,
          username: existing.username,
          fullName: existing.full_name,
          role: existing.role,
          badgeNumber: existing.badge_number,
          active: Boolean(existing.active),
          createdAt: existing.created_at,
        },
      });
      return;
    }
  }

  const userRow = db
    .prepare('SELECT * FROM users WHERE username = ?')
    .get(username) as
    | {
        id: number;
        username: string;
        full_name: string;
        role: UserRole;
        badge_number: string;
        password_hash: string;
        salt: string;
        active: number;
        created_at: string;
      }
    | undefined;

  if (!userRow || !userRow.active || !verifyPassword(password, userRow.password_hash, userRow.salt)) {
    res.status(401).json({ error: 'Invalid workstation credentials or inactive account.' });
    return;
  }

  loginAttempts.delete(key);
  const session = createSession(userRow.id);
  res.cookie('evidence_session',session.token,{httpOnly:true,sameSite:'strict',path:'/api/uploads',expires:new Date(session.expiresAt)});
  writeAuditLog(userRow.username, 'USER_SIGN_IN', 'user', String(userRow.id), `Signed in as ${userRow.role}.`);

  res.json({
    token: session.token,
    expiresAt: session.expiresAt,
    user: {
      id: userRow.id,
      username: userRow.username,
      fullName: userRow.full_name,
      role: userRow.role,
      badgeNumber: userRow.badge_number,
      active: Boolean(userRow.active),
      createdAt: userRow.created_at,
    },
  });
});

app.post('/api/auth/logout', requireAuth(), (req: AuthedRequest, res) => {
  res.clearCookie('evidence_session',{httpOnly:true,sameSite:'strict',path:'/api/uploads'});
  if (req.authToken) {
    deleteSession(req.authToken);
  }
  if (req.authUser) {
    writeAuditLog(req.authUser.username, 'USER_SIGN_OUT', 'user', String(req.authUser.id), 'Ended workstation session.');
  }
  res.json({ ok: true });
});

// ---------- Dashboard Overview ----------

function getMaintenanceDashboard(now = new Date()): MaintenanceDashboard {
  // Interpret due dates in the local workstation calendar, not elapsed hours.
  const asOfDate = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const asOfMidnight = Date.parse(asOfDate + 'T00:00:00Z');
  const upcomingDays = 7;
  const upcomingHours = 25;
  const rows = db.prepare(`
    SELECT m.id, m.work_order, m.kind, m.description, m.due_date, m.due_engine_hours,
           c.id AS component_id, c.component_code, c.name AS component_name, c.lifecycle_status,
           e.id AS engine_id, e.serial_number AS engine_serial, e.total_hours, e.hours_recorded_at
    FROM maintenance_orders m
    JOIN components c ON c.id = m.component_id
    JOIN engines e ON e.id = c.engine_id
    WHERE m.status = 'scheduled'
    ORDER BY m.due_date, m.id
  `).all() as Array<Record<string, unknown>>;

  const orders: MaintenanceDeadline[] = rows.map((r) => {
    const dueDate = String(r.due_date);
    const daysRemaining = (Date.parse(dueDate + 'T00:00:00Z') - asOfMidnight) / 86400000;
    const dueEngineHours = r.due_engine_hours == null ? null : Number(r.due_engine_hours);
    const recordedEngineHours = Number(r.total_hours);
    const hoursRemaining = dueEngineHours == null ? null : dueEngineHours - recordedEngineHours;
    const deadlineStatus: MaintenanceDeadlineStatus =
      daysRemaining < 0 || (hoursRemaining != null && hoursRemaining < 0) ? 'overdue' :
      daysRemaining === 0 || hoursRemaining === 0 ? 'due' :
      daysRemaining <= upcomingDays || (hoursRemaining != null && hoursRemaining <= upcomingHours) ? 'upcoming' :
      'scheduled';
    return {
      id: Number(r.id),
      workOrder: String(r.work_order),
      kind: String(r.kind) as MaintenanceDeadline['kind'],
      description: String(r.description),
      engineId: Number(r.engine_id),
      engineSerial: String(r.engine_serial),
      componentId: Number(r.component_id),
      componentCode: String(r.component_code),
      componentName: String(r.component_name),
      componentLifecycle: r.lifecycle_status === 'retired' ? 'retired' : 'active',
      dueDate,
      daysRemaining,
      dueEngineHours,
      recordedEngineHours,
      hoursRecordedAt: r.hours_recorded_at == null ? null : String(r.hours_recorded_at),
      hoursRemaining,
      deadlineStatus,
    };
  });
  const priority = { overdue: 0, due: 1, upcoming: 2, scheduled: 3 };
  orders.sort((a, b) => priority[a.deadlineStatus] - priority[b.deadlineStatus] ||
    a.daysRemaining - b.daysRemaining ||
    (a.hoursRemaining ?? Infinity) - (b.hoursRemaining ?? Infinity) || a.id - b.id);
  const counts: MaintenanceDashboard['counts'] = { overdue: 0, due: 0, upcoming: 0, scheduled: 0 };
  for (const order of orders) counts[order.deadlineStatus]++;
  return { asOfDate, upcomingDays, upcomingHours, counts, orders };
}

// This is a planning target for the pending review queue; it is not a
// maintenance release limit. Holds remain open until a human disposition.
function getInspectionReviewDashboard(inspections: InspectionRecord[], now = new Date()): InspectionReviewDashboard {
  const pendingReviewTargetHours = 48;
  const nowMs = now.getTime();
  const targetMs = pendingReviewTargetHours * 3600000;
  const counts: InspectionReviewDashboard['counts'] = {
    pending_review: 0, hold: 0, approved: 0, rejected: 0,
  };
  const isOpen = (status: InspectionStatus) => status === 'pending_review' || status === 'hold';

  const records: InspectionReviewSummary[] = inspections.map((inspection) => {
    counts[inspection.status]++;
    const indications = inspection.diffAnalysis?.indications;
    const entries = Array.isArray(indications) ? indications : [];
    const criticalIndications = entries.filter((entry) => entry?.severity === 'critical').length;
    const severityDataIncomplete = !Array.isArray(indications) ||
      entries.length !== inspection.indicationsCount ||
      entries.some((entry) => !entry || !['minor', 'moderate', 'critical'].includes(entry.severity));
    const createdMs = Date.parse(inspection.createdAt);
    // Pending age starts at record creation; hold age starts at latest
    // recorded hold disposition (not an inferred hold-start time).
    const ageStart = inspection.status === 'pending_review' ? createdMs :
      inspection.status === 'hold' && inspection.reviewedAt ? Date.parse(inspection.reviewedAt) : NaN;
    const ageHours = Number.isFinite(ageStart) && ageStart <= nowMs ? (nowMs - ageStart) / 3600000 : null;
    const reviewDeadlineAt = inspection.status === 'pending_review' && ageHours !== null
      ? new Date(createdMs + targetMs).toISOString() : null;
    const captureSource = inspection.metadata?.captureSource;
    return {
      inspectionId: inspection.id,
      recordCode: inspection.recordCode,
      engineId: inspection.engineId,
      engineSerial: inspection.engineSerial,
      componentCode: inspection.componentCode,
      componentName: inspection.componentName,
      bladeIndex: inspection.bladeIndex,
      status: inspection.status,
      technicianName: inspection.technicianName,
      createdAt: inspection.createdAt,
      reviewedAt: inspection.reviewedAt,
      reviewedBy: inspection.reviewedBy,
      captureSource: captureSource === 'webcam' || captureSource === 'upload' || captureSource === 'calibration_sample'
        ? captureSource : 'unknown',
      reportedIndications: inspection.indicationsCount,
      criticalIndications,
      severityDataIncomplete,
      ageHours,
      reviewDeadlineAt,
      overdue: inspection.status === 'pending_review' && ageHours !== null && ageHours >= pendingReviewTargetHours,
    };
  });
  const open = records.filter((record) => isOpen(record.status));
  // Prioritize critical flags and overdue pending reviews among open records.
  const priority = (record: InspectionReviewSummary) => !isOpen(record.status) ? 4 :
    record.criticalIndications > 0 ? 0 : record.overdue ? 1 : record.status === 'hold' ? 2 : 3;
  records.sort((a, b) => priority(a) - priority(b) ||
    (isOpen(a.status) && isOpen(b.status) ? (b.ageHours ?? -1) - (a.ageHours ?? -1) :
      (b.reviewedAt ?? b.createdAt).localeCompare(a.reviewedAt ?? a.createdAt)) ||
    b.inspectionId - a.inspectionId);
  return {
    asOf: now.toISOString(),
    pendingReviewTargetHours,
    counts,
    overduePendingRecords: open.filter((record) => record.overdue).length,
    openCriticalRecords: open.filter((record) => record.criticalIndications > 0).length,
    openCriticalIndications: open.reduce((sum, record) => sum + record.criticalIndications, 0),
    openIncompleteSeverityRecords: open.filter((record) => record.severityDataIncomplete).length,
    openUnknownAgeRecords: open.filter((record) => record.ageHours === null).length,
    records,
  };
}

function getEvidenceActivityDashboard(inspections: InspectionRecord[], role: UserRole): EvidenceActivityDashboard {
  const uploadPrefix = '/api/uploads/';
  const assetPrefix = '/src/assets/images/';
  const sourceRoot = path.resolve(process.cwd(), 'src/assets/images');
  const productionRoot = path.resolve(process.cwd(), 'dist/src/assets/images');
  const production = process.env.NODE_ENV === 'production';

  // Inspect file metadata without following file symlinks or reading image bodies.
  const fileStatus = (filename: string): EvidenceFileStatus => {
    try {
      const stat = fs.lstatSync(filename);
      if (!stat.isFile() || stat.size === 0) return 'unreadable';
      fs.accessSync(filename, fs.constants.R_OK);
      return 'present';
    } catch (error) {
      return (error as NodeJS.ErrnoException)?.code === 'ENOENT' ? 'missing' : 'unknown';
    }
  };
  const inventory = new Map<string, number>();
  let inventoryAccessible = false;
  try {
    const entries = fs.readdirSync(UPLOADS_DIR, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !SAFE_UPLOAD_FILENAME.test(entry.name)) continue;
      const stat = fs.lstatSync(path.join(UPLOADS_DIR, entry.name));
      if (stat.isFile()) inventory.set(entry.name, stat.size);
    }
    inventoryAccessible = true;
  } catch {
    inventory.clear(); // do not present partial totals as complete
  }

  const referencedUploads = new Set<string>();
  const cache = new Map<string, EvidenceFileStatus>();
  const checkReference = (url: string): EvidenceFileStatus => {
    if (cache.has(url)) return cache.get(url)!;
    let status: EvidenceFileStatus = 'invalid';
    if (url.startsWith(uploadPrefix)) {
      const name = url.slice(uploadPrefix.length);
      if (SAFE_UPLOAD_FILENAME.test(name)) {
        referencedUploads.add(name);
        status = fileStatus(path.join(UPLOADS_DIR, name));
      }
    } else if (url.startsWith(assetPrefix)) {
      const name = url.slice(assetPrefix.length);
      if (/^[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp)$/i.test(name)) {
        status = fileStatus(path.join(production ? productionRoot : sourceRoot, name));
        if (production && status === 'missing' && fileStatus(path.join(sourceRoot, name)) === 'present') {
          status = 'not_served';
        }
      }
    }
    cache.set(url, status);
    return status;
  };
  const referenceStatusCounts: EvidenceActivityDashboard['referenceStatusCounts'] = {
    present: 0, missing: 0, unreadable: 0, invalid: 0, not_served: 0, unknown: 0,
  };
  const issues: EvidenceIssue[] = [];
  const addReference = (url: string, context: Omit<EvidenceIssue, 'status'>) => {
    const status = checkReference(url);
    referenceStatusCounts[status]++;
    if (status !== 'present') issues.push({ ...context, status });
  };
  const captureSources: EvidenceActivityDashboard['captureSources'] = {
    webcam: 0, upload: 0, calibration_sample: 0, unknown: 0,
  };
  let bundledCaptureRecords = 0;
  let uploadCaptureRecords = 0;
  for (const inspection of inspections) {
    const recorded = inspection.metadata?.captureSource;
    const source: RecordedCaptureSource =
      recorded === 'webcam' || recorded === 'upload' || recorded === 'calibration_sample' ? recorded : 'unknown';
    captureSources[source]++;
    if (inspection.capturedImageUrl.startsWith(assetPrefix)) bundledCaptureRecords++;
    if (inspection.capturedImageUrl.startsWith(uploadPrefix)) uploadCaptureRecords++;
    const context = {
      inspectionId: inspection.id, componentId: inspection.componentId, recordCode: inspection.recordCode,
      engineSerial: inspection.engineSerial, componentCode: inspection.componentCode,
    };
    addReference(inspection.capturedImageUrl, { ...context, field: 'captured_image' });
    addReference(inspection.referenceImageUrl, { ...context, field: 'inspection_reference' });
    if (inspection.photoSet?.heatmap) addReference(inspection.photoSet.heatmap.imageUrl, { ...context, field: 'difference_heatmap' });
    for (const photo of inspection.photoSet?.photos ?? []) {
      if (photo.id !== inspection.photoSet?.primaryPhotoId) {
        addReference(photo.imageUrl, { ...context, field: 'additional_photo', photoId: photo.id, angle: photo.angle });
      }
    }
  }
  const referenceRows = db.prepare(`
    SELECT c.id, c.component_code, c.reference_image_url, e.serial_number
    FROM components c JOIN engines e ON e.id = c.engine_id
    ORDER BY e.serial_number, c.id
  `).all() as Array<{ id: number; component_code: string; reference_image_url: string; serial_number: string }>;
  for (const component of referenceRows) {
    addReference(component.reference_image_url, {
      inspectionId: null, componentId: component.id, recordCode: component.component_code,
      engineSerial: component.serial_number, componentCode: component.component_code, field: 'component_reference',
    });
  }

  const totalReports = (db.prepare('SELECT COUNT(*) AS count FROM reports').get() as {count:number}).count;
  const reportRows = db.prepare(`
    SELECT r.id, r.report_code, r.inspection_id, r.generated_by, r.disposition_at_export, r.created_at,
           i.record_code, i.serial_number, c.name AS component_name
    FROM reports r JOIN inspections i ON i.id = r.inspection_id JOIN components c ON c.id = i.component_id
    ORDER BY r.created_at DESC, r.id DESC LIMIT 8
  `).all() as Array<Record<string, unknown>>;
  const recent: ReportLogRecord[] = reportRows.map((row) => ({
    id: Number(row.id), reportCode: String(row.report_code), inspectionId: Number(row.inspection_id),
    recordCode: String(row.record_code), componentName: String(row.component_name), serialNumber: String(row.serial_number),
    generatedBy: String(row.generated_by), dispositionAtExport: String(row.disposition_at_export), createdAt: String(row.created_at),
  }));
  // Preserve the audit API's existing role boundary. Never send audit details
  // or event metadata to technician sessions through the dashboard.
  const recentAuditEvents: EvidenceActivityDashboard['recentAuditEvents'] =
    role === 'admin' || role === 'inspector' ? (db.prepare(`
      SELECT id, actor, action, entity_type, entity_id, created_at FROM audit_logs ORDER BY id DESC LIMIT 12
    `).all() as Array<Record<string, unknown>>).map((row) => ({
      id: Number(row.id), actor: String(row.actor), action: String(row.action),
      entityType: String(row.entity_type), entityId: String(row.entity_id), createdAt: String(row.created_at),
    })) : null;

  return {
    asOf: new Date().toISOString(),
    storage: {
      accessible: inventoryAccessible,
      uploadFiles: inventoryAccessible ? inventory.size : null,
      uploadBytes: inventoryAccessible ? Array.from(inventory.values()).reduce((sum, bytes) => sum + bytes, 0) : null,
      unreferencedUploadFiles: inventoryAccessible ? Array.from(inventory.keys()).filter((name) => !referencedUploads.has(name)).length : null,
    },
    captureSources, bundledCaptureRecords, uploadCaptureRecords, referenceStatusCounts,
    affectedInspections: new Set(issues.flatMap((issue) => issue.inspectionId === null ? [] : [issue.inspectionId])).size,
    affectedComponentBaselines: issues.filter((issue) => issue.field === 'component_reference').length,
    issues, reports: { total: totalReports, recent }, recentAuditEvents,
  };
}

app.get('/api/dashboard', requireAuth(), (req: AuthedRequest, res) => {
  const registeredEngines = (db.prepare('SELECT COUNT(*) AS count FROM engines').get() as { count: number }).count;
  const registeredComponents = (db.prepare('SELECT COUNT(*) AS count FROM components').get() as { count: number }).count;
  const totalInspections = (db.prepare('SELECT COUNT(*) AS count FROM inspections').get() as { count: number }).count;
  const pendingReviews = (
    db.prepare("SELECT COUNT(*) AS count FROM inspections WHERE status IN ('pending_review', 'hold')").get() as { count: number }
  ).count;
  const indicationsRequiringReview = (
    db
      .prepare(
        "SELECT COALESCE(SUM(indications_count), 0) AS total FROM inspections WHERE status IN ('pending_review', 'hold') AND indications_count > 0"
      )
      .get() as { total: number }
  ).total;

  // Coverage uses the latest inspection of each current blade identity in
  // each valid slot. Legacy slot-only records count only if no active blade
  // identity has been registered there. Historical records remain untouched.
  const componentRows = db.prepare(`
    WITH ranked AS (
      SELECT i.*,
             ROW_NUMBER() OVER (
               PARTITION BY i.component_id, i.blade_index
               ORDER BY i.created_at DESC, i.id DESC
             ) AS slot_rank
      FROM inspections i
      JOIN components c ON c.id = i.component_id AND c.engine_id = i.engine_id
      WHERE i.blade_index BETWEEN 1 AND c.blade_count
        AND (
          (i.blade_id IS NULL AND NOT EXISTS (
            SELECT 1 FROM blade_registry b WHERE b.component_id = i.component_id
              AND b.blade_index = i.blade_index AND b.removed_at IS NULL
          )) OR EXISTS (
            SELECT 1 FROM blade_registry b WHERE b.id = i.blade_id
              AND b.component_id = i.component_id AND b.blade_index = i.blade_index
              AND b.removed_at IS NULL
          )
        )
    )
    SELECT c.id AS component_id, c.engine_id, c.component_code, c.name,
           c.section, c.blade_count, c.status, c.lifecycle_status,
           e.serial_number AS engine_serial,
           COUNT(CASE WHEN i.slot_rank = 1 THEN 1 END) AS inspected_blades,
           COUNT(CASE WHEN i.slot_rank = 1 AND i.status = 'approved' THEN 1 END) AS approved_blades,
           COUNT(CASE WHEN i.slot_rank = 1 AND i.status = 'pending_review' THEN 1 END) AS pending_blades,
           COUNT(CASE WHEN i.slot_rank = 1 AND i.status = 'hold' THEN 1 END) AS hold_blades,
           COUNT(CASE WHEN i.slot_rank = 1 AND i.status = 'rejected' THEN 1 END) AS rejected_blades,
           COUNT(i.id) AS total_records,
           COUNT(CASE WHEN i.status IN ('pending_review', 'hold') THEN 1 END) AS pending_records,
           COALESCE(SUM(CASE WHEN i.slot_rank = 1 THEN i.indications_count ELSE 0 END), 0) AS indications_count,
           MAX(i.created_at) AS last_inspected_at
    FROM components c
    JOIN engines e ON e.id = c.engine_id
    LEFT JOIN ranked i ON i.component_id = c.id
    GROUP BY c.id
    ORDER BY e.serial_number ASC, c.id ASC
  `).all() as Array<Record<string, unknown>>;

  const coveragePercent = (inspected: number, total: number) =>
    total > 0 ? Math.floor(inspected / total * 1000) / 10 : 0;

  const makeProgress = (r: Record<string, unknown>): BladeProgress => {
    const bladeCount = Number(r.blade_count);
    const inspectedBlades = Number(r.inspected_blades);
    return {
      bladeCount,
      inspectedBlades,
      remainingBlades: Math.max(0, bladeCount - inspectedBlades),
      approvedBlades: Number(r.approved_blades),
      pendingReviewBlades: Number(r.pending_blades),
      holdBlades: Number(r.hold_blades),
      rejectedBlades: Number(r.rejected_blades),
      coveragePercent: coveragePercent(inspectedBlades, bladeCount),
    };
  };

  const componentStatus: DashboardPayload['componentStatus'] = componentRows.map((r) => ({
    ...makeProgress(r),
    componentId: Number(r.component_id),
    engineId: Number(r.engine_id),
    lifecycleStatus: r.lifecycle_status === 'retired' ? 'retired' : 'active',
    componentCode: String(r.component_code),
    name: String(r.name),
    section: String(r.section) as EngineSectionId,
    engineSerial: String(r.engine_serial),
    totalRecords: Number(r.total_records),
    pendingRecords: Number(r.pending_records),
    indicationsCount: Number(r.indications_count),
    status: String(r.status),
    lastInspectedAt: r.last_inspected_at ? String(r.last_inspected_at) : null,
  }));

  const engineRows = db.prepare(
    'SELECT id, serial_number, model_code FROM engines ORDER BY serial_number'
  ).all() as Array<{ id: number; serial_number: string; model_code: string }>;

  const engineProgress: EngineProgress[] = engineRows.map((engine) => {
    const components = componentStatus.filter((c) => c.engineId === engine.id);
    const active = components.filter((c) => c.lifecycleStatus === 'active');
    const sum = (key: Exclude<keyof BladeProgress, 'coveragePercent'>) =>
      active.reduce((total, component) => total + component[key], 0);
    const bladeCount = sum('bladeCount');
    const inspectedBlades = sum('inspectedBlades');
    return {
      engineId: engine.id,
      engineSerial: engine.serial_number,
      modelCode: engine.model_code,
      activeComponents: active.length,
      retiredComponents: components.length - active.length,
      coveredComponents: active.filter((c) => c.bladeCount > 0 && c.remainingBlades === 0).length,
      bladeCount,
      inspectedBlades,
      remainingBlades: sum('remainingBlades'),
      approvedBlades: sum('approvedBlades'),
      pendingReviewBlades: sum('pendingReviewBlades'),
      holdBlades: sum('holdBlades'),
      rejectedBlades: sum('rejectedBlades'),
      coveragePercent: coveragePercent(inspectedBlades, bladeCount),
    };
  });

  const historyRows = db
    .prepare(
      `
      SELECT substr(created_at, 1, 10) AS date,
             COUNT(*) AS total,
             SUM(CASE WHEN indications_count > 0 THEN 1 ELSE 0 END) AS with_indications,
             SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) AS approved
      FROM inspections
      GROUP BY substr(created_at, 1, 10)
      ORDER BY date DESC
      LIMIT 30
      `
    )
    .all() as Array<{ date: string; total: number; with_indications: number; approved: number }>;

  const allInspections = getAllInspections();
  const recentActivity = allInspections.slice(0, 8);
  const payload: DashboardPayload = {
    counts: {
      registeredEngines,
      registeredComponents,
      totalInspections,
      pendingReviews,
      indicationsRequiringReview,
    },
    systemStatus: getWorkstationHealth(),
    componentStatus,
    engineProgress,
    maintenance: getMaintenanceDashboard(),
    reviews: getInspectionReviewDashboard(allInspections),
    evidenceActivity: getEvidenceActivityDashboard(allInspections, req.authUser!.role),
    inspectionHistory: historyRows.reverse().map((h) => ({
      date: h.date,
      total: Number(h.total),
      withIndications: Number(h.with_indications),
      approved: Number(h.approved),
    })),
    recentActivity,
  };

  res.json(payload);
});

// ---------- Engines & Components ----------

app.get('/api/engines', requireAuth(), (_req, res) => {
  const rows = db
    .prepare(
      `
      SELECT e.*,
             (SELECT COUNT(*) FROM components c WHERE c.engine_id = e.id) AS component_count,
             (SELECT COUNT(*) FROM inspections i WHERE i.engine_id = e.id) AS inspection_count
      FROM engines e
      ORDER BY e.id ASC
      `
    )
    .all() as Array<Record<string, unknown>>;

  const engines: EngineRecord[] = rows.map((r) => ({
    id: Number(r.id),
    serialNumber: String(r.serial_number),
    modelCode: String(r.model_code),
    engineFamily: String(r.engine_family),
    status: String(r.status),
    bayLocation: String(r.bay_location),
    totalHours: Number(r.total_hours),
    hoursRecordedAt: r.hours_recorded_at == null ? null : String(r.hours_recorded_at),
    totalCycles: Number(r.total_cycles),
    notes: String(r.notes),
    createdAt: String(r.created_at),
    componentCount: Number(r.component_count),
    inspectionCount: Number(r.inspection_count),
  }));

  res.json(engines);
});

app.post('/api/engines', requireAuth(['admin', 'inspector']), (req: AuthedRequest, res) => {
  const serialNumber = String(req.body?.serialNumber ?? '').trim().toUpperCase();
  const modelCode = String(req.body?.modelCode ?? '').trim();
  const engineFamily = String(req.body?.engineFamily ?? '').trim();
  const bayLocation = String(req.body?.bayLocation ?? '').trim();
  const totalHours = Number(req.body?.totalHours ?? 0);
  const totalCycles = Number(req.body?.totalCycles ?? 0);
  const notes = String(req.body?.notes ?? '').trim();

  if (!serialNumber || serialNumber.length < 3 || !modelCode || !engineFamily || !bayLocation) {
    res.status(400).json({ error: 'Serial number, model code, engine family, and bay location are required.' });
    return;
  }
  if (!Number.isFinite(totalHours) || totalHours < 0 || !Number.isSafeInteger(totalCycles) || totalCycles < 0) {
    res.status(400).json({ error: 'Hours must be non-negative and cycles must be a non-negative whole number.' });
    return;
  }

  try {
    const now = new Date().toISOString();
    const result = db
      .prepare(
        `
        INSERT INTO engines (serial_number, model_code, engine_family, status, bay_location, total_hours, total_cycles, notes, created_at)
        VALUES (?, ?, ?, 'in_inspection', ?, ?, ?, ?, ?)
        `
      )
      .run(serialNumber, modelCode, engineFamily, bayLocation, totalHours, totalCycles, notes, now);

    const id = Number(result.lastInsertRowid);
    writeAuditLog(req.authUser!.username, 'ENGINE_REGISTERED', 'engine', String(id), `Registered engine ${serialNumber} (${modelCode}).`);
    res.status(201).json({
      id,
      serialNumber,
      modelCode,
      engineFamily,
      status: 'in_inspection',
      bayLocation,
      totalHours,
      totalCycles,
      notes,
      createdAt: now,
    });
  } catch {
    res.status(409).json({ error: 'An engine with that serial number already exists.' });
  }
});

app.get('/api/components', requireAuth(), (req, res) => {
  const engineIdParam = req.query.engineId === undefined ? null : Number(req.query.engineId);
  if (engineIdParam !== null && (!Number.isSafeInteger(engineIdParam) || engineIdParam <= 0)) {
    res.status(400).json({ error: 'Invalid engine ID.' });
    return;
  }
  const sql = `
    SELECT c.*, e.serial_number AS engine_serial,
           (SELECT COUNT(DISTINCT i.blade_index) FROM inspections i WHERE i.component_id = c.id AND i.engine_id = c.engine_id AND ((i.blade_id IS NULL AND NOT EXISTS (SELECT 1 FROM blade_registry b WHERE b.component_id=i.component_id AND b.blade_index=i.blade_index AND b.removed_at IS NULL)) OR EXISTS (SELECT 1 FROM blade_registry b WHERE b.id=i.blade_id AND b.component_id=i.component_id AND b.blade_index=i.blade_index AND b.removed_at IS NULL))) AS inspected_count,
           (SELECT COALESCE(SUM(i.indications_count), 0) FROM inspections i WHERE i.component_id = c.id AND i.engine_id = c.engine_id AND ((i.blade_id IS NULL AND NOT EXISTS (SELECT 1 FROM blade_registry b WHERE b.component_id=i.component_id AND b.blade_index=i.blade_index AND b.removed_at IS NULL)) OR EXISTS (SELECT 1 FROM blade_registry b WHERE b.id=i.blade_id AND b.component_id=i.component_id AND b.blade_index=i.blade_index AND b.removed_at IS NULL))) AS indication_count,
           (SELECT MAX(i.created_at) FROM inspections i WHERE i.component_id = c.id AND i.engine_id = c.engine_id AND ((i.blade_id IS NULL AND NOT EXISTS (SELECT 1 FROM blade_registry b WHERE b.component_id=i.component_id AND b.blade_index=i.blade_index AND b.removed_at IS NULL)) OR EXISTS (SELECT 1 FROM blade_registry b WHERE b.id=i.blade_id AND b.component_id=i.component_id AND b.blade_index=i.blade_index AND b.removed_at IS NULL))) AS last_inspected_at
    FROM components c
    JOIN engines e ON e.id = c.engine_id
    ${engineIdParam ? 'WHERE c.engine_id = ?' : ''}
    ORDER BY c.engine_id ASC, c.id ASC
  `;
  const rows = (engineIdParam ? db.prepare(sql).all(engineIdParam) : db.prepare(sql).all()) as Array<Record<string, unknown>>;

  const components: ComponentRecord[] = rows.map((r) => ({
    lifecycleStatus: r.lifecycle_status === 'retired' ? 'retired' : 'active',
    activeBladeIds: Object.fromEntries((db.prepare('SELECT blade_index,id FROM blade_registry WHERE component_id=? AND removed_at IS NULL').all(r.id) as {blade_index:number;id:number}[]).map(b=>[b.blade_index,b.id])),
    id: Number(r.id),
    engineId: Number(r.engine_id),
    engineSerial: String(r.engine_serial),
    componentCode: String(r.component_code),
    name: String(r.name),
    section: String(r.section) as EngineSectionId,
    partNumber: String(r.part_number),
    bladeCount: Number(r.blade_count),
    inspectionIntervalHrs: Number(r.inspection_interval_hrs),
    materialSpec: String(r.material_spec),
    referenceImageUrl: String(r.reference_image_url),
    status: String(r.status),
    createdAt: String(r.created_at),
    inspectedCount: Number(r.inspected_count),
    indicationCount: Number(r.indication_count),
    lastInspectedAt: r.last_inspected_at ? String(r.last_inspected_at) : null,
  }));

  res.json(components);
});

app.post('/api/components', requireAuth(['admin', 'inspector']), (req: AuthedRequest, res) => {
  const engineId = Number(req.body?.engineId);
  const componentCode = String(req.body?.componentCode ?? '').trim().toUpperCase();
  const name = String(req.body?.name ?? '').trim();
  const section = String(req.body?.section ?? '').trim() as EngineSectionId;
  const partNumber = String(req.body?.partNumber ?? '').trim().toUpperCase();
  const bladeCount = Number(req.body?.bladeCount ?? 1);
  const inspectionIntervalHrs = Number(req.body?.inspectionIntervalHrs ?? 250);
  const materialSpec = String(req.body?.materialSpec ?? '').trim();
  const referenceImageUrl = String(req.body?.referenceImageUrl ?? '').trim();

  if (!Number.isInteger(engineId) || !componentCode || !name || !partNumber || !materialSpec) {
    res.status(400).json({ error: 'Engine, component code, name, part number, and material spec are required.' });
    return;
  }
  if (!VALID_SECTIONS.includes(section)) {
    res.status(400).json({ error: 'Invalid engine section.' });
    return;
  }
  if (!Number.isSafeInteger(bladeCount) || bladeCount < 1 || bladeCount > 240) {
    res.status(400).json({ error: 'Blade count must be a whole number between 1 and 240.' });
    return;
  }
  if (!Number.isSafeInteger(inspectionIntervalHrs) || inspectionIntervalHrs <= 0) {
    res.status(400).json({ error: 'Inspection interval must be a positive whole number of hours.' });
    return;
  }
  if (!db.prepare('SELECT id FROM engines WHERE id = ?').get(engineId)) {
    res.status(404).json({ error: 'Parent engine not found.' });
    return;
  }
  if (!referenceImageUrl.startsWith('/src/assets/images/') && !referenceImageUrl.startsWith('/api/uploads/')) {
    res.status(400).json({ error: 'Reference image must be a locally stored asset or local upload.' });
    return;
  }

  try {
    const now = new Date().toISOString();
    const result = db
      .prepare(
        `
        INSERT INTO components (
          engine_id, component_code, name, section, part_number, blade_count,
          inspection_interval_hrs, material_spec, reference_image_url, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'awaiting_inspection', ?)
        `
      )
      .run(
        engineId,
        componentCode,
        name,
        section,
        partNumber,
        bladeCount,
        inspectionIntervalHrs,
        materialSpec,
        referenceImageUrl,
        now
      );

    const id = Number(result.lastInsertRowid);
    writeAuditLog(req.authUser!.username, 'COMPONENT_REGISTERED', 'component', String(id), `Registered component ${componentCode} (${name}).`);
    res.status(201).json({ id, componentCode, name, section });
  } catch {
    res.status(409).json({ error: 'Component code already exists or target engine not found.' });
  }
});

// ---------- Administrator registry corrections ----------
app.patch('/api/engines/:id', requireAuth(['admin']), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const serial = String(req.body?.serialNumber ?? '').trim().toUpperCase();
  const model = String(req.body?.modelCode ?? '').trim();
  const family = String(req.body?.engineFamily ?? '').trim();
  const bay = String(req.body?.bayLocation ?? '').trim();
  const reason = String(req.body?.reason ?? '').trim();
  if (!Number.isSafeInteger(id) || id <= 0 || serial.length < 3 || [serial,model,family,bay].some(v=>!v || v.length>250) || reason.length<5 || reason.length>2000) {
    res.status(400).json({error:'Valid engine details and correction reason required.'});return;
  }
  const old = db.prepare('SELECT serial_number,model_code,engine_family,bay_location FROM engines WHERE id=?').get(id);
  if (!old) {res.status(404).json({error:'Engine not found.'});return;}
  try {
    db.transaction(()=>{
      db.prepare('UPDATE engines SET serial_number=?,model_code=?,engine_family=?,bay_location=? WHERE id=?').run(serial,model,family,bay,id);
      writeAuditLog(req.authUser!.username,'ENGINE_CORRECTED','engine',String(id),JSON.stringify({reason,before:old,after:{serial_number:serial,model_code:model,engine_family:family,bay_location:bay}}));
    })();
    res.json({id});
  } catch {res.status(409).json({error:'Correction failed; check duplicate engine serial.'});}
});

// Explicit, permission-controlled, audit-logged meter updates. Do not
// extrapolate operating time from wall-clock time.
app.patch('/api/engines/:id/operating-hours', requireAuth(['admin','inspector']), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const hours = req.body?.totalHours;
  const reason = String(req.body?.reason ?? '').trim();
  if (!Number.isSafeInteger(id) || id <= 0 || typeof hours !== 'number' ||
      !Number.isFinite(hours) || hours < 0 || reason.length < 5 || reason.length > 2000) {
    res.status(400).json({ error: 'Valid total operating hours and a record source or reason are required.' }); return;
  }
  const old = db.prepare('SELECT total_hours, hours_recorded_at FROM engines WHERE id=?').get(id) as
    { total_hours: number; hours_recorded_at: string | null } | undefined;
  if (!old) { res.status(404).json({ error: 'Engine not found.' }); return; }
  if (hours < old.total_hours) {
    res.status(409).json({ error: 'Recorded operating hours cannot decrease. Reconcile the meter history separately.' }); return;
  }
  const recordedAt = new Date().toISOString();
  db.transaction(() => {
    db.prepare('UPDATE engines SET total_hours=?, hours_recorded_at=? WHERE id=?').run(hours, recordedAt, id);
    writeAuditLog(req.authUser!.username, 'ENGINE_HOURS_RECORDED', 'engine', String(id),
      JSON.stringify({ before: old, after: {total_hours: hours, hours_recorded_at: recordedAt}, reason }));
  })();
  res.json({ id, totalHours: hours, hoursRecordedAt: recordedAt });
});

app.patch('/api/components/:id', requireAuth(['admin']), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const reason = String(req.body?.reason ?? '').trim();
  const componentCode = String(req.body?.componentCode ?? '').trim().toUpperCase();
  const name = String(req.body?.name ?? '').trim();
  const partNumber = String(req.body?.partNumber ?? '').trim().toUpperCase();
  const materialSpec = String(req.body?.materialSpec ?? '').trim();
  const inspectionIntervalHrs = Number(req.body?.inspectionIntervalHrs);
  if (!Number.isSafeInteger(id) || id <= 0 || reason.length < 5 || reason.length > 2000 || [componentCode,name,partNumber,materialSpec].some(v=>!v || v.length>250) || !Number.isSafeInteger(inspectionIntervalHrs) || inspectionIntervalHrs<=0) {
    res.status(400).json({error:'Valid registry fields and a correction reason are required.'}); return;
  }
  const old = db.prepare('SELECT component_code,name,part_number,material_spec,inspection_interval_hrs FROM components WHERE id=?').get(id);
  if (!old) {res.status(404).json({error:'Component not found.'});return;}
  try {
    db.transaction(()=>{
      db.prepare('UPDATE components SET component_code=?,name=?,part_number=?,material_spec=?,inspection_interval_hrs=? WHERE id=?').run(componentCode,name,partNumber,materialSpec,inspectionIntervalHrs,id);
      writeAuditLog(req.authUser!.username,'COMPONENT_CORRECTED','component',String(id),JSON.stringify({reason,before:old,after:{component_code:componentCode,name,part_number:partNumber,material_spec:materialSpec,inspection_interval_hrs:inspectionIntervalHrs}}));
    })();
    res.json({id});
  } catch {res.status(409).json({error:'Correction failed; check for duplicate component code.'});}
});

app.patch('/api/components/:id/lifecycle', requireAuth(['admin']), (req: AuthedRequest,res)=>{
  const id=Number(req.params.id);
  const status=String(req.body?.status ?? '');
  const reason=String(req.body?.reason ?? '').trim();
  if(!Number.isSafeInteger(id)||id<=0||!['active','retired'].includes(status)||reason.length<5||reason.length>2000){res.status(400).json({error:'Valid lifecycle status and reason required.'});return;}
  const old=db.prepare('SELECT lifecycle_status FROM components WHERE id=?').get(id) as {lifecycle_status:string}|undefined;
  if(!old){res.status(404).json({error:'Component not found.'});return;}
  if(old.lifecycle_status===status){res.json({id,status});return;}
  db.transaction(()=>{
    db.prepare('UPDATE components SET lifecycle_status=? WHERE id=?').run(status,id);
    writeAuditLog(req.authUser!.username,'COMPONENT_LIFECYCLE_CHANGED','component',String(id),JSON.stringify({before:old.lifecycle_status,after:status,reason}));
  })();
  res.json({id,status});
});
app.patch('/api/components/:id/reference', requireAuth(['admin']), (req: AuthedRequest,res)=>{
  const id=Number(req.params.id);
  const url=String(req.body?.referenceImageUrl ?? '');
  const reason=String(req.body?.reason ?? '').trim();
  const filename=url.startsWith('/api/uploads/')?url.slice('/api/uploads/'.length):'';
  if(!Number.isSafeInteger(id)||id<=0||!SAFE_UPLOAD_FILENAME.test(filename)||reason.length<5||reason.length>2000){res.status(400).json({error:'A local uploaded image and correction reason are required.'});return;}
  const file=path.join(UPLOADS_DIR,filename);
  if(!fs.existsSync(file)||!fs.statSync(file).isFile()){res.status(404).json({error:'Uploaded image not found.'});return;}
  const old=db.prepare('SELECT reference_image_url FROM components WHERE id=?').get(id) as {reference_image_url:string}|undefined;
  if(!old){res.status(404).json({error:'Component not found.'});return;}
  db.transaction(()=>{
    db.prepare('UPDATE components SET reference_image_url=? WHERE id=?').run(url,id);
    writeAuditLog(req.authUser!.username,'COMPONENT_REFERENCE_CHANGED','component',String(id),JSON.stringify({before:old.reference_image_url,after:url,reason}));
  })();
  res.json({id,referenceImageUrl:url});
});
app.patch('/api/components/:id/blade-count', requireAuth(['admin']), (req: AuthedRequest,res)=>{
  const id=Number(req.params.id);
  const count=req.body?.bladeCount;
  const reason=String(req.body?.reason ?? '').trim();
  if(!Number.isSafeInteger(id)||id<=0||typeof count!=='number'||!Number.isSafeInteger(count)||count<1||count>240||reason.length<5||reason.length>2000){res.status(400).json({error:'Blade count must be a whole number from 1 to 240, with a correction reason.'});return;}
  const old=db.prepare('SELECT blade_count,lifecycle_status FROM components WHERE id=?').get(id) as {blade_count:number;lifecycle_status:string}|undefined;
  if(!old){res.status(404).json({error:'Component not found.'});return;}
  if(old.blade_count===count){res.json({id,bladeCount:count});return;}
  if(old.lifecycle_status==='retired'||db.prepare('SELECT id FROM inspections WHERE component_id=? LIMIT 1').get(id)||db.prepare('SELECT id FROM maintenance_orders WHERE component_id=? LIMIT 1').get(id)){res.status(409).json({error:'Blade count corrections require an active component without inspection or maintenance history.'});return;}
  db.transaction(()=>{
    db.prepare('UPDATE components SET blade_count=? WHERE id=?').run(count,id);
    writeAuditLog(req.authUser!.username,'COMPONENT_BLADE_COUNT_CORRECTED','component',String(id),JSON.stringify({before:old.blade_count,after:count,reason}));
  })();
  res.json({id,bladeCount:count});
});
app.get('/api/components/:id/transfers', requireAuth(['admin','inspector','technician']), (req,res)=>{
  const id=Number(req.params.id);
  if(!Number.isSafeInteger(id)||id<=0){res.status(400).json({error:'Invalid component ID.'});return;}
  res.json(db.prepare('SELECT t.*, s.serial_number AS source_engine_serial, d.serial_number AS destination_engine_serial FROM component_transfers t JOIN engines s ON s.id=t.source_engine_id JOIN engines d ON d.id=t.destination_engine_id WHERE t.component_id=? ORDER BY t.id DESC').all(id));
});
app.post('/api/components/:id/transfers', requireAuth(['admin']), (req:AuthedRequest,res)=>{
  const id=Number(req.params.id);
  const destination=req.body?.destinationEngineId;
  const reason=String(req.body?.reason??'').trim();
  if(!Number.isSafeInteger(id)||id<=0||typeof destination!=='number'||!Number.isSafeInteger(destination)||destination<=0||reason.length<5||reason.length>2000){res.status(400).json({error:'Valid component, destination engine and transfer reason required.'});return;}
  const old=db.prepare('SELECT engine_id,lifecycle_status FROM components WHERE id=?').get(id) as {engine_id:number;lifecycle_status:string}|undefined;
  if(!old||!db.prepare('SELECT id FROM engines WHERE id=?').get(destination)){res.status(404).json({error:'Component or destination engine not found.'});return;}
  if(old.engine_id===destination||old.lifecycle_status==='retired'){res.status(409).json({error:'Transfer requires an active component and a different engine.'});return;}
  if(db.prepare('SELECT id FROM inspections WHERE component_id=? LIMIT 1').get(id)||db.prepare('SELECT id FROM maintenance_orders WHERE component_id=? LIMIT 1').get(id)){res.status(409).json({error:'Transfer blocked: existing inspection or maintenance history requires installation-specific tracking.'});return;}
  const now=new Date().toISOString();
  db.transaction(()=>{
    db.prepare('INSERT INTO component_transfers(component_id,source_engine_id,destination_engine_id,reason,transferred_by,transferred_at) VALUES(?,?,?,?,?,?)').run(id,old.engine_id,destination,reason,req.authUser!.username,now);
    db.prepare("UPDATE components SET engine_id=?,status='awaiting_inspection' WHERE id=?").run(destination,id);
    writeAuditLog(req.authUser!.username,'COMPONENT_TRANSFERRED','component',String(id),JSON.stringify({sourceEngineId:old.engine_id,destinationEngineId:destination,reason}));
  })();
  res.json({id,engineId:destination});
});
app.get('/api/components/:id/blades', requireAuth(['admin','inspector','technician']), (req,res)=>{
  const id=Number(req.params.id);
  if(!Number.isSafeInteger(id)||id<=0){res.status(400).json({error:'Invalid component ID.'});return;}
  res.json(db.prepare('SELECT * FROM blade_registry WHERE component_id=? ORDER BY blade_index,id DESC').all(id));
});
app.post('/api/components/:id/blades', requireAuth(['admin']), (req:AuthedRequest,res)=>{
  const id=Number(req.params.id);
  const slot=req.body?.bladeIndex;
  const serial=String(req.body?.serialNumber??'').trim().toUpperCase();
  const reason=String(req.body?.reason??'').trim();
  if(!Number.isSafeInteger(id)||id<=0||typeof slot!=='number'||!Number.isSafeInteger(slot)||slot<1||serial.length<3||serial.length>250||reason.length<5||reason.length>2000){res.status(400).json({error:'Valid blade position, serial and reason required.'});return;}
  const component=db.prepare('SELECT blade_count,lifecycle_status FROM components WHERE id=?').get(id) as {blade_count:number;lifecycle_status:string}|undefined;
  if(!component){res.status(404).json({error:'Component not found.'});return;}
  if(component.lifecycle_status==='retired'||slot>component.blade_count){res.status(409).json({error:'Component retired or blade position outside assembly.'});return;}
  if(db.prepare('SELECT id FROM inspections WHERE component_id=? AND blade_index=? LIMIT 1').get(id,slot)){res.status(409).json({error:'Existing inspection history requires verified blade identity reconciliation.'});return;}
  try{
    const bladeId=db.transaction(()=>{
      const result=db.prepare('INSERT INTO blade_registry(component_id,blade_index,serial_number,installed_at,installed_by,installation_reason) VALUES(?,?,?,?,?,?)').run(id,slot,serial,new Date().toISOString(),req.authUser!.username,reason);
      const bladeId=Number(result.lastInsertRowid);
      writeAuditLog(req.authUser!.username,'BLADE_REGISTERED','blade',String(bladeId),JSON.stringify({componentId:id,bladeIndex:slot,serialNumber:serial,reason}));
      return bladeId;
    })();
    res.status(201).json({id:bladeId});
  }catch{res.status(409).json({error:'Blade registration failed; serial or active slot may already exist.'});}
});
app.get('/api/blades/:id/inspections', requireAuth(['admin','inspector','technician']), (req,res)=>{
  const id=Number(req.params.id);
  if(!Number.isSafeInteger(id)||id<=0){res.status(400).json({error:'Invalid blade ID.'});return;}
  if(!db.prepare('SELECT id FROM blade_registry WHERE id=?').get(id)){res.status(404).json({error:'Blade not found.'});return;}
  const rows=db.prepare(`
    SELECT i.*,e.serial_number AS engine_serial,e.model_code AS engine_model,
      c.component_code,c.name AS component_name,c.section AS component_section
    FROM inspections i JOIN engines e ON e.id=i.engine_id JOIN components c ON c.id=i.component_id
    WHERE i.blade_id=? ORDER BY i.created_at DESC,i.id DESC
  `).all(id) as Record<string,unknown>[];
  res.json(rows.map(mapInspectionRow));
});
app.patch('/api/blades/:id/serial', requireAuth(['admin']), (req:AuthedRequest,res)=>{
  const id=Number(req.params.id), serial=String(req.body?.serialNumber??'').trim().toUpperCase(), reason=String(req.body?.reason??'').trim();
  if(!Number.isSafeInteger(id)||id<=0||serial.length<3||serial.length>250||reason.length<5||reason.length>2000){res.status(400).json({error:'Valid serial and correction reason required.'});return;}
  const old=db.prepare('SELECT * FROM blade_registry WHERE id=?').get(id) as {serial_number:string;component_id:number;blade_index:number;removed_at:string|null}|undefined;
  if(!old){res.status(404).json({error:'Blade not found.'});return;}
  if(old.removed_at||db.prepare('SELECT id FROM inspections WHERE component_id=? AND blade_index=? LIMIT 1').get(old.component_id,old.blade_index)){res.status(409).json({error:'Historical blade identity requires reconciliation before correction.'});return;}
  try{db.transaction(()=>{
    db.prepare('UPDATE blade_registry SET serial_number=? WHERE id=?').run(serial,id);
    writeAuditLog(req.authUser!.username,'BLADE_SERIAL_CORRECTED','blade',String(id),JSON.stringify({before:old.serial_number,after:serial,reason}));
  })();res.json({id});}catch{res.status(409).json({error:'Serial correction failed; check uniqueness.'});}
});
app.post('/api/blades/:id/replacement', requireAuth(['admin']), (req:AuthedRequest,res)=>{
  const id=Number(req.params.id), serial=String(req.body?.serialNumber??'').trim().toUpperCase(), reason=String(req.body?.reason??'').trim();
  if(!Number.isSafeInteger(id)||id<=0||serial.length<3||serial.length>250||reason.length<5||reason.length>2000){res.status(400).json({error:'Valid replacement serial and reason required.'});return;}
  const old=db.prepare('SELECT b.*,c.lifecycle_status FROM blade_registry b JOIN components c ON c.id=b.component_id WHERE b.id=?').get(id) as {component_id:number;blade_index:number;removed_at:string|null;lifecycle_status:string}|undefined;
  if(!old){res.status(404).json({error:'Blade not found.'});return;}
  if(old.removed_at||old.lifecycle_status==='retired'||db.prepare('SELECT id FROM inspections WHERE component_id=? AND blade_index=? AND blade_id IS NULL LIMIT 1').get(old.component_id,old.blade_index)){res.status(409).json({error:'Replacement requires an active blade and reconciled inspection identities.'});return;}
  if(db.prepare("SELECT id FROM inspections WHERE blade_id=? AND status IN ('pending_review','hold') LIMIT 1").get(id)){res.status(409).json({error:'Resolve pending or held blade inspections before replacement.'});return;}
  if(db.prepare("SELECT id FROM maintenance_orders WHERE component_id=? AND status='scheduled' LIMIT 1").get(old.component_id)){res.status(409).json({error:'Close scheduled maintenance orders before registry replacement.'});return;}
  try{const replacementId=db.transaction(()=>{
    const now=new Date().toISOString(), actor=req.authUser!.username;
    db.prepare('UPDATE blade_registry SET removed_at=?,removed_by=?,removal_reason=? WHERE id=?').run(now,actor,reason,id);
    const result=db.prepare('INSERT INTO blade_registry(component_id,blade_index,serial_number,installed_at,installed_by,installation_reason) VALUES(?,?,?,?,?,?)').run(old.component_id,old.blade_index,serial,now,actor,reason);
    const replacementId=Number(result.lastInsertRowid);
    db.prepare("UPDATE components SET status=CASE WHEN status='indications_flagged' THEN status ELSE 'in_progress' END WHERE id=?").run(old.component_id);
    writeAuditLog(actor,'BLADE_REPLACED','blade',String(id),JSON.stringify({replacementId,serial,reason}));
    return replacementId;
  })();res.status(201).json({id:replacementId});}catch{res.status(409).json({error:'Replacement failed; check serial uniqueness.'});}
});
// ---------- Maintenance work orders ----------
app.get('/api/components/:id/maintenance', requireAuth(['technician','inspector','admin']), (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) { res.status(400).json({error:'Invalid component ID.'}); return; }
  res.json(db.prepare('SELECT * FROM maintenance_orders WHERE component_id = ? ORDER BY created_at DESC, id DESC').all(id));
});
app.post('/api/components/:id/maintenance', requireAuth(['inspector','admin']), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const workOrder = String(req.body?.workOrder ?? '').trim().toUpperCase();
  const kind = String(req.body?.kind ?? '');
  const description = String(req.body?.description ?? '').trim();
  const dueDate = String(req.body?.dueDate ?? '');
  const dueEngineHours = req.body?.dueEngineHours == null ? null : req.body.dueEngineHours;
  if (dueEngineHours !== null && (typeof dueEngineHours !== 'number' || !Number.isFinite(dueEngineHours) || dueEngineHours < 0)) {
    res.status(400).json({ error: 'Operating-hour target must be a non-negative number.' }); return;
  }
  const parsed = new Date(dueDate + 'T00:00:00Z');
  if (!Number.isSafeInteger(id) || id <= 0 || !workOrder || workOrder.length > 80 || !['inspection','repair','replacement','service'].includes(kind) || description.length < 5 || description.length > 2000 || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0,10) !== dueDate) {
    res.status(400).json({error:'Valid component, work order, activity, description and due date required.'}); return;
  }
  if (!db.prepare('SELECT id FROM components WHERE id = ?').get(id)) { res.status(404).json({error:'Component not found.'}); return; }
  if (db.prepare("SELECT id FROM components WHERE id=? AND lifecycle_status='retired'").get(id)) {res.status(409).json({error:'Retired components cannot accept new maintenance orders.'});return;}
  try {
    const orderId = db.transaction(() => {
      const result = db.prepare('INSERT INTO maintenance_orders(component_id,work_order,kind,description,due_date,due_engine_hours,created_by,created_at) VALUES(?,?,?,?,?,?,?,?)').run(id,workOrder,kind,description,dueDate,dueEngineHours,req.authUser!.username,new Date().toISOString());
      writeAuditLog(req.authUser!.username,'MAINTENANCE_SCHEDULED','maintenance',String(result.lastInsertRowid),JSON.stringify({workOrder,dueDate,dueEngineHours}));
      return Number(result.lastInsertRowid);
    })();
    res.status(201).json({id:orderId});
  } catch (err) { res.status(409).json({error:'Unable to create work order; check for duplicate reference.'}); }
});
app.patch('/api/maintenance/:id', requireAuth(['inspector','admin']), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const status = String(req.body?.status ?? '');
  const notes = String(req.body?.notes ?? '').trim();
  if (!Number.isSafeInteger(id) || id <= 0 || !['completed','cancelled'].includes(status) || notes.length < 5 || notes.length > 2000) { res.status(400).json({error:'Valid disposition and closure notes required.'}); return; }
  const changed = db.transaction(() => {
    const result = db.prepare("UPDATE maintenance_orders SET status=?, closure_notes=?, closed_by=?, closed_at=? WHERE id=? AND status='scheduled'").run(status,notes,req.authUser!.username,new Date().toISOString(),id);
    if (result.changes) writeAuditLog(req.authUser!.username,'MAINTENANCE_'+status.toUpperCase(),'maintenance',String(id),notes);
    return result.changes;
  })();
  if (!changed) { res.status(409).json({error:'Work order missing or already closed.'}); return; }
  res.json({id,status});
});

// ---------- Local Evidence Image Uploads ----------

app.post('/api/uploads', requireAuth(['technician', 'inspector', 'admin']), (req: AuthedRequest, res) => {
  const dataUrl = String(req.body?.dataUrl ?? '');
  const match = dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    res.status(400).json({ error: 'Invalid image payload. Expected JPEG, PNG, or WEBP base64 data.' });
    return;
  }

  const mimeType = match[1];
  const base64Body = match[2];
  if (base64Body.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 || base64Body.length % 4 !== 0) {
    res.status(400).json({ error: 'Image payload exceeds 10 MiB or is not valid base64.' });
    return;
  }
  const buffer = Buffer.from(base64Body, 'base64');
  if (buffer.toString('base64') !== base64Body) {
    res.status(400).json({ error: 'Image payload is not valid canonical base64.' });
    return;
  }
  let header: ReturnType<typeof inspectImageBytes>;
  try {
    header = inspectImageBytes(buffer);
    if (header.mimeType !== mimeType) throw new Error('Image signature does not match the declared MIME type.');
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Invalid image container.' });
    return;
  }
  const ext = header.mimeType === 'image/jpeg' ? 'jpg' : header.mimeType === 'image/png' ? 'png' : 'webp';

  const filename = `${crypto.randomUUID()}.${ext}`;
  const resolvedPath = path.resolve(UPLOADS_DIR, filename);
  if (!resolvedPath.startsWith(UPLOADS_DIR + path.sep)) {
    res.status(400).json({ error: 'Invalid upload path.' });
    return;
  }

  fs.writeFileSync(resolvedPath, buffer);
  writeAuditLog(req.authUser!.username, 'EVIDENCE_IMAGE_STORED', 'upload', filename, `Stored local inspection image (${buffer.length} bytes).`);
  res.status(201).json({ url: `/api/uploads/${filename}`, bytes: buffer.length, mimeType: header.mimeType, width: header.width, height: header.height });
});

app.get('/api/uploads/:filename', (req, res) => {
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  const cookieToken=(req.headers.cookie??'').split(';').map(s=>s.trim()).find(s=>s.startsWith('evidence_session='))?.slice('evidence_session='.length);
  const token=extractBearerToken(req)??cookieToken;
  if(!token||!/^[a-f0-9]{64}$/.test(token)||!getUserBySessionToken(token)){
    res.status(401).json({error:'Authenticated evidence access required.'});return;
  }
  const filename = String(req.params.filename ?? '');
  if (!SAFE_UPLOAD_FILENAME.test(filename)) {
    res.status(400).json({ error: 'Invalid filename.' });
    return;
  }
  const resolvedPath = path.resolve(UPLOADS_DIR, filename);
  if (!resolvedPath.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolvedPath)) {
    res.status(404).json({ error: 'Image not found.' });
    return;
  }
  res.sendFile(resolvedPath);
});

// ---------- Inspections & Inspector Review ----------

app.get('/api/inspections', requireAuth(), (_req, res) => {
  res.json(getAllInspections());
});

const ARCHIVE_ANGLES = new Set(['Overview', 'Leading edge', 'Trailing edge', 'Tip', 'Root', 'Pressure side', 'Suction side', 'Other']);
const ARCHIVE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sha256 = (value: Buffer | string) => crypto.createHash('sha256').update(value).digest('hex');

function archiveImage(raw: unknown, local: boolean) {
  if (typeof raw !== 'string') throw new Error('Missing photo image.');
  let buffer: Buffer;
  let declared: string | undefined;
  if (local) {
    let filename: string;
    if (/^\/api\/uploads\/[a-f0-9-]+\.(jpg|jpeg|png|webp)$/.test(raw)) {
      filename = path.join(UPLOADS_DIR, raw.slice('/api/uploads/'.length));
    } else if (/^\/src\/assets\/images\/[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp)$/i.test(raw)) {
      const relative = raw.slice(1);
      filename = path.resolve(process.cwd(), process.env.NODE_ENV === 'production' ? 'dist' : '.', relative);
    } else throw new Error('Invalid local image path.');
    const stat = fs.lstatSync(filename);
    if (!stat.isFile() || stat.size > MAX_IMAGE_BYTES || stat.size === 0) throw new Error('Local image is unavailable or exceeds the image limit.');
    buffer = fs.readFileSync(filename);
  } else {
    const match = raw.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (!match || match[2].length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 || match[2].length % 4 !== 0) throw new Error('Invalid or oversized photo payload.');
    declared = match[1];
    buffer = Buffer.from(match[2], 'base64');
    if (buffer.toString('base64') !== match[2]) throw new Error('Non-canonical base64 photo.');
  }
  const header = inspectImageBytes(buffer);
  if (declared && declared !== header.mimeType) throw new Error('Photo signature does not match declared MIME.');
  return { buffer, header, sha256: sha256(buffer) };
}

function snapshotPhoto(image: ReturnType<typeof archiveImage>, written: string[]) {
  const ext = image.header.mimeType === 'image/jpeg' ? 'jpg' : image.header.mimeType === 'image/png' ? 'png' : 'webp';
  const filename = crypto.randomUUID() + '.' + ext;
  const target = path.join(UPLOADS_DIR, filename);
  const fd = fs.openSync(target, 'wx');
  written.push(target);
  try { fs.writeFileSync(fd, image.buffer); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  return '/api/uploads/' + filename;
}

function matchingDimensions(quality: { width: number; height: number }, image: ReturnType<typeof archiveImage>) {
  const { width, height } = image.header;
  return (quality.width === width && quality.height === height) || (quality.width === height && quality.height === width);
}

app.post('/api/inspections', requireAuth(['technician', 'inspector', 'admin']), express.json({ limit: '60mb' }), (req: AuthedRequest, res) => {
  const engineId = Number(req.body?.engineId);
  const componentId = Number(req.body?.componentId);
  const serialNumber = String(req.body?.serialNumber ?? '').trim().toUpperCase();
  const bladeIndex = Number(req.body?.bladeIndex ?? 1);
  const inspectionType = String(req.body?.inspectionType ?? '').trim();
  let referenceImageUrl = String(req.body?.referenceImageUrl ?? '').trim();
  let capturedImageUrl = String(req.body?.capturedImageUrl ?? '').trim();
  const photoSet = req.body?.photoSet;
  const submissionId = req.body?.submissionId;
  const primaryPhotoId = req.body?.primaryPhotoId;
  const history = req.body?.captureHistory;
  const owner = req.authUser!.username;
  if (!Array.isArray(photoSet) || photoSet.length < 1 || photoSet.length > 8 || typeof submissionId !== 'string' || !ARCHIVE_UUID.test(submissionId) || typeof primaryPhotoId !== 'string') {
    res.status(400).json({ error: 'A complete photo set with a primary view and submission ID is required.' }); return;
  }
  const requestHash = sha256(JSON.stringify(req.body));
  const previous = db.prepare('SELECT inspection_id, submitted_by, request_hash FROM inspection_photo_sets WHERE submission_id=?').get(submissionId) as { inspection_id: number; submitted_by: string; request_hash: string } | undefined;
  if (previous) {
    if (previous.submitted_by !== owner || previous.request_hash !== requestHash) { res.status(409).json({ error: 'Submission ID is already linked to different evidence.' }); return; }
    res.json(getAllInspections().find((item) => item.id === previous.inspection_id)); return;
  }
  const metadata = req.body?.metadata;
  const qualityMetrics = req.body?.qualityMetrics;
  const diffAnalysis = req.body?.diffAnalysis;
  const geometryDeviation = req.body?.geometryDeviation;

  if (!Number.isInteger(engineId) || !Number.isInteger(componentId) || !serialNumber || !inspectionType) {
    res.status(400).json({ error: 'Engine, component, serial number, and inspection type are required.' });
    return;
  }
  if (
    (!referenceImageUrl.startsWith('/src/assets/images/') && !referenceImageUrl.startsWith('/api/uploads/'))
  ) {
    res.status(400).json({ error: 'Reference image must be a locally hosted evidence path.' });
    return;
  }
  if (!metadata || !qualityMetrics || !diffAnalysis || !geometryDeviation) {
    res.status(400).json({ error: 'Inspection metadata, quality metrics, CV difference, and geometry data are required.' });
    return;
  }

  if (!isAcceptedRegistration(diffAnalysis.alignment, diffAnalysis.analyzedWidth, diffAnalysis.analyzedHeight) || diffAnalysis.preprocessing?.profile !== 'optical-preprocess-v1' || diffAnalysis.preprocessing.width !== diffAnalysis.analyzedWidth || diffAnalysis.preprocessing.height !== diffAnalysis.analyzedHeight) {
    res.status(400).json({ error: 'Accepted current rigid registration is required. Reposition or retake the primary image before archiving.' }); return;
  }

  if (!isConsistentPixelDifference(diffAnalysis)) {
    res.status(400).json({ error: 'A consistent current pixel comparison summary is required. Recompute the inspection before archiving.' }); return;
  }

  if (!isConsistentRegionDetection(diffAnalysis)) {
    res.status(400).json({ error: 'A consistent current region detection summary is required. Recompute the inspection before archiving.' }); return;
  }

  if (!isConsistentMappedBoxes(diffAnalysis)) {
    res.status(400).json({ error: 'Current consistent defect-box geometry is required. Recompute the inspection before archiving.' }); return;
  }

  if (!isConsistentHeatmap(diffAnalysis)) {
    res.status(400).json({ error: 'Current consistent difference heatmap metadata is required. Recompute the inspection before archiving.' }); return;
  }

  // Verify consistency of the submitted quality profile and gate. The optical
  // measurements themselves are browser-derived; this is not server pixel analysis.
  const referenceQuality = metadata.referenceQuality;
  if (!isConsistentQualityAssessment(qualityMetrics) || !isConsistentQualityAssessment(referenceQuality)) {
    res.status(400).json({ error: 'Current, consistent optical quality assessments are required for both images.' });
    return;
  }
  if (!isConsistentClassification(diffAnalysis, referenceQuality, qualityMetrics)) {
    res.status(400).json({ error: 'A consistent current experimental classification is required. Recompute the inspection before archiving.' }); return;
  }
  if (qualityMetrics.overallStatus === 'fail' || referenceQuality.overallStatus === 'fail') {
    res.status(400).json({ error: 'Failed quality assessment: retake or replace the affected image before saving.' });
    return;
  }
  if (diffAnalysis.preprocessing.referenceOriginal.width !== referenceQuality.width || diffAnalysis.preprocessing.referenceOriginal.height !== referenceQuality.height || diffAnalysis.preprocessing.captureOriginal.width !== qualityMetrics.width || diffAnalysis.preprocessing.captureOriginal.height !== qualityMetrics.height) {
    res.status(400).json({ error: 'Mapped defect boxes do not match the assessed original image dimensions.' }); return;
  }
  let hasWarning = qualityMetrics.overallStatus === 'warning' || referenceQuality.overallStatus === 'warning';
  let reference: ReturnType<typeof archiveImage>;
  let heatmap: ReturnType<typeof archiveImage>;
  let followUpEvidence: InspectionFollowUp;
  const prepared: Array<{ info: Omit<ArchivedInspectionPhoto, 'imageUrl'>; image: ReturnType<typeof archiveImage> }> = [];
  try {
    heatmap = archiveImage(req.body?.heatmapDataUrl, false);
    if (heatmap.header.mimeType !== 'image/png' || heatmap.buffer.length > 2 * 1024 * 1024 || heatmap.header.width !== diffAnalysis.analyzedWidth || heatmap.header.height !== diffAnalysis.analyzedHeight) throw new Error('Derived heatmap must be a PNG matching the comparison dimensions and within 2 MiB.');
    reference = archiveImage(referenceImageUrl, true);
    if (!matchingDimensions(referenceQuality, reference)) throw new Error('Reference dimensions do not match assessed quality.');
    if (!Array.isArray(history) || history.length > 50 || history.some((e: any) => !e || typeof e.id !== 'string' || !ARCHIVE_UUID.test(e.id) || typeof e.time !== 'string' || !Number.isFinite(Date.parse(e.time)) || typeof e.text !== 'string' || e.text.length > 500)) throw new Error('Invalid capture history.');
    const ids = new Set<string>();
    let bytes = 0;
    for (const photo of photoSet) {
      if (!photo || typeof photo.id !== 'string' || !ARCHIVE_UUID.test(photo.id) || ids.has(photo.id) || !ARCHIVE_ANGLES.has(photo.angle) ||
          !['sample', 'upload', 'webcam'].includes(photo.source) || typeof photo.capturedAt !== 'string' || !Number.isFinite(Date.parse(photo.capturedAt)) ||
          !Number.isSafeInteger(photo.revision) || photo.revision < 0 || !Number.isSafeInteger(photo.retakes) || photo.retakes < 0 ||
          !isConsistentQualityAssessment(photo.quality) || photo.quality.overallStatus === 'fail') throw new Error('Every photo must have valid capture metadata and a passing or acknowledged warning quality assessment.');
      ids.add(photo.id);
      const calibration = photo.source === 'sample';
      if (calibration !== (metadata.captureSource === 'calibration_sample')) throw new Error('Calibration and physical photos cannot be mixed.');
      if (calibration && (typeof photo.sampleUrl !== 'string' || !Object.values(LOCAL_BLADE_ASSETS).some((url) => url === photo.sampleUrl))) throw new Error('Calibration samples must be bundled local images.');
      const image = archiveImage(calibration ? photo.sampleUrl : photo.dataUrl, calibration);
      bytes += image.buffer.length;
      if (bytes > 40 * 1024 * 1024) throw new Error('Photo set exceeds 40 MiB.');
      if (!matchingDimensions(photo.quality, image)) throw new Error('Photo dimensions do not match assessed quality.');
      if (photo.id === primaryPhotoId && (JSON.stringify(photo.quality) !== JSON.stringify(qualityMetrics) || (calibration ? 'calibration_sample' : photo.source) !== metadata.captureSource)) throw new Error('Primary photo quality or capture source does not match inspection.');
      const captureMetadata = photo.captureMetadata ?? {};
      if (typeof captureMetadata !== 'object' || Array.isArray(captureMetadata) || JSON.stringify(captureMetadata).length > 8000) throw new Error('Invalid photo capture metadata.');
      hasWarning ||= photo.quality.overallStatus === 'warning';
      prepared.push({ image, info: { id: photo.id, angle: photo.angle, source: photo.source, capturedAt: photo.capturedAt, revision: photo.revision, retakes: photo.retakes, quality: photo.quality, sha256: image.sha256, byteLength: image.buffer.length, captureMetadata } });
    }
    if (!ids.has(primaryPhotoId)) throw new Error('Primary photo is missing from the photo set.');
    const primaryPhoto = prepared.find(item => item.info.id === primaryPhotoId)!;
    const expected = prepared.filter(item => item.info.id !== primaryPhotoId && item.info.angle === primaryPhoto.info.angle);
    const supplied = req.body?.followUp;
    if (!supplied || !Array.isArray(supplied.comparisons) || supplied.comparisons.length !== expected.length) throw new Error('Every same-angle photograph must have a current follow-up outcome.');
    const seen = new Set([primaryPhoto.image.sha256]);
    const comparisons: FollowUpComparison[] = [];
    for(let i=0;i<expected.length;i++){
      const photo=expected[i],entry=supplied.comparisons[i];
      if(!entry||entry.photoId!==photo.info.id)throw new Error('Follow-up comparisons must match the current same-angle photo set.');
      const duplicate=seen.has(photo.image.sha256);
      if(duplicate!== (entry.status==='duplicate'))throw new Error('Duplicate photo evidence differs from the declared comparison. Remove duplicate photos and recompute.');
      seen.add(photo.image.sha256);
      if(entry.status==='duplicate'||entry.status==='failed'){
        if(typeof entry.reason!=='string'||!entry.reason.trim()||entry.reason.length>1000)throw new Error('A failed or duplicate follow-up must include a reason.');
        comparisons.push({photoId:entry.photoId,status:entry.status,reason:entry.reason});
        continue;
      }
      if(entry.status!=='completed')throw new Error('Invalid same-angle comparison outcome.');
      const d=entry.diff,q=entry.quality,rq=entry.referenceQuality;
      if(!d||!isConsistentQualityAssessment(q)||!isConsistentQualityAssessment(rq)||q.overallStatus==='fail'||rq.overallStatus==='fail'||
        JSON.stringify(q)!==JSON.stringify(photo.info.quality)||JSON.stringify(rq)!==JSON.stringify(referenceQuality)||
        !isAcceptedRegistration(d.alignment,d.analyzedWidth,d.analyzedHeight)||d.preprocessing?.profile!=='optical-preprocess-v1'||
        d.preprocessing.width!==d.analyzedWidth||d.preprocessing.height!==d.analyzedHeight||
        !isConsistentPixelDifference(d)||!isConsistentRegionDetection(d)||!isConsistentMappedBoxes(d)||!isConsistentHeatmap(d)||!isConsistentClassification(d,rq,q)||
        d.preprocessing.referenceOriginal.width!==rq.width||d.preprocessing.referenceOriginal.height!==rq.height||
        d.preprocessing.captureOriginal.width!==q.width||d.preprocessing.captureOriginal.height!==q.height||
        d.thresholdUsed!==diffAnalysis.thresholdUsed||d.pixelDifference.minRegionPixels!==diffAnalysis.pixelDifference.minRegionPixels)throw new Error('Invalid or mismatched follow-up comparison; recompute with the same reference and detection settings.');
      comparisons.push({photoId:entry.photoId,status:'completed',diff:d,quality:q,referenceQuality:rq});
    }
    const decision=resolveEvidence(diffAnalysis.classification,comparisons);
    const referralReason=typeof supplied.referralReason==='string'?supplied.referralReason.trim():'';
    if(!sameResolution(supplied.decision,decision)||referralReason.length>1000||(decision.requiresRetake?referralReason.length<10:referralReason.length!==0))throw new Error('Unresolved evidence requires a current manual-review referral reason, or independent same-angle corroboration.');
    followUpEvidence={comparisons,decision,referralReason};
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Invalid evidence set.' }); return;
  }
  const warningReason = typeof metadata.qualityWarningReason === 'string' ? metadata.qualityWarningReason.trim() : '';
  if (hasWarning && (metadata.qualityWarningAcknowledged !== true || warningReason.length < 5 || warningReason.length > 1000)) {
    res.status(400).json({ error: 'A visual-check acknowledgement and reason are required for quality warnings.' });
    return;
  }

  const componentRow = db.prepare('SELECT id, engine_id, blade_count FROM components WHERE id = ?').get(componentId) as
    | { id: number; engine_id: number; blade_count: number }
    | undefined;
  if (!componentRow || componentRow.engine_id !== engineId) {
    res.status(400).json({ error: 'Selected component does not belong to the selected engine.' });
    return;
  }

  if (db.prepare("SELECT id FROM components WHERE id=? AND lifecycle_status='retired'").get(componentId)) {res.status(409).json({error:'Retired components cannot accept new inspections.'});return;}
  if(!Number.isSafeInteger(bladeIndex)||bladeIndex<1||bladeIndex>componentRow.blade_count){res.status(400).json({error:'Blade position outside assembly.'});return;}
  const clampedBladeIndex = bladeIndex;
  const registeredBlade=db.prepare('SELECT id,serial_number FROM blade_registry WHERE component_id=? AND blade_index=? AND removed_at IS NULL').get(componentId,bladeIndex) as {id:number;serial_number:string}|undefined;
  if(registeredBlade&&registeredBlade.serial_number!==serialNumber){res.status(409).json({error:'Serial number does not match the registered blade at this position.'});return;}
  if(req.body?.bladeId!=null&&req.body.bladeId!==registeredBlade?.id){res.status(409).json({error:'Blade identity changed. Refresh the registry before saving.'});return;}
  const indicationsCount = diffAnalysis.regionDetection.totalRegions;
  const maxDeviationMm = Number(geometryDeviation.maxAbsDeviationMm ?? 0);
  const countRow = db.prepare('SELECT COUNT(*) AS count FROM inspections').get() as { count: number };
  const recordCode = `INS-4BRD-${1001 + countRow.count}`;
  const now = new Date().toISOString();

  const written: string[] = [];
  let id: number;
  try {
    const referenceSourceUrl = referenceImageUrl;
    referenceImageUrl = snapshotPhoto(reference!, written);
    const photos = prepared.map(({ info, image }) => ({ ...info, imageUrl: snapshotPhoto(image, written) }));
    capturedImageUrl = photos.find((photo) => photo.id === primaryPhotoId)!.imageUrl;
    const heatmapEvidence = { imageUrl: snapshotPhoto(heatmap!, written), sha256: heatmap!.sha256, byteLength: heatmap!.buffer.length, primaryPhotoId, width: heatmap!.header.width, height: heatmap!.header.height, profile: 'direct-heatmap-v1' as const, archivedAt: now };
    const manifest: InspectionPhotoSet = { primaryPhotoId, photos, followUp: followUpEvidence!, heatmap: heatmapEvidence, history: history.map((e: any) => ({ id: e.id, time: e.time, text: e.text })), referenceSourceUrl, referenceSha256: reference!.sha256, referenceBytes: reference!.buffer.length, archivedAt: now };
    id = db.transaction(() => {
  const result = db
    .prepare(
      `
      INSERT INTO inspections (
        record_code, engine_id, component_id, serial_number, blade_index, blade_id,
        inspection_type, technician_name, reference_image_url, captured_image_url,
        metadata_json, quality_metrics_json, diff_analysis_json, geometry_deviation_json,
        indications_count, max_deviation_mm, status, review_notes, reviewed_by, reviewed_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_review', '', NULL, NULL, ?)
      `
    )
    .run(
      recordCode,
      engineId,
      componentId,
      serialNumber,
      clampedBladeIndex,
      registeredBlade?.id ?? null,
      inspectionType,
      `${req.authUser!.fullName} (${req.authUser!.badgeNumber})`,
      referenceImageUrl,
      capturedImageUrl,
      JSON.stringify(metadata),
      JSON.stringify(qualityMetrics),
      JSON.stringify(diffAnalysis),
      JSON.stringify(geometryDeviation),
      indicationsCount,
      maxDeviationMm,
      now
    );

  const id = Number(result.lastInsertRowid);
  db.prepare('INSERT INTO inspection_photo_sets (inspection_id, submission_id, submitted_by, request_hash, manifest_json) VALUES (?, ?, ?, ?, ?)').run(id, submissionId, owner, requestHash, JSON.stringify(manifest));
  // Update component status to reflect new findings or active inspection
  const nextComponentStatus = indicationsCount > 0 || followUpEvidence!.decision.requiresRetake || followUpEvidence!.decision.demoClass === 'damaged_candidate' ? 'indications_flagged' : 'in_progress';
  db.prepare('UPDATE components SET status = ? WHERE id = ?').run(nextComponentStatus, componentId);

  writeAuditLog(
    req.authUser!.username,
    'INSPECTION_RECORDED',
    'inspection',
    recordCode,
    `Recorded ${inspectionType} for ${serialNumber} (Blade #${clampedBladeIndex}, ${photos.length} archived views, ${indicationsCount} primary indications, follow-up ${followUpEvidence!.decision.status}).`
  );

      return id;
    })();
  } catch (error) {
    for (const file of written) { try { fs.unlinkSync(file); } catch { /* orphan inventory reports leftover files */ } }
    console.error('Evidence archive failed:', error);
    res.status(500).json({ error: 'The complete photo set could not be archived. No inspection was committed.' }); return;
  }
  const created = getAllInspections().find((i) => i.id === id);
  res.status(201).json(created);
});

app.post('/api/inspections/:id/review', requireAuth(['inspector', 'admin']), (req: AuthedRequest, res) => {
  const inspectionId = Number(req.params.id);
  const status = String(req.body?.status ?? '') as InspectionStatus;
  const reviewNotes = String(req.body?.reviewNotes ?? '').trim();

  if (!Number.isInteger(inspectionId)) {
    res.status(400).json({ error: 'Invalid inspection ID.' });
    return;
  }
  if (!VALID_REVIEW_STATUSES.includes(status)) {
    res.status(400).json({ error: 'Disposition must be approved, hold, or rejected.' });
    return;
  }
  if (reviewNotes.length < 5) {
    res.status(400).json({ error: 'Inspector review findings/rationale must be at least 5 characters.' });
    return;
  }

  const existing = db.prepare('SELECT id, record_code, component_id FROM inspections WHERE id = ?').get(inspectionId) as
    | { id: number; record_code: string; component_id: number }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Inspection record not found.' });
    return;
  }

  const manifestRow = db.prepare('SELECT manifest_json FROM inspection_photo_sets WHERE inspection_id=?').get(inspectionId) as {manifest_json:string}|undefined;
  if(status==='approved'&&manifestRow){
    try{
      const manifest=JSON.parse(manifestRow.manifest_json) as InspectionPhotoSet;
      if(manifest.followUp?.decision.requiresRetake){res.status(409).json({error:'Unresolved or conflicting photo evidence cannot be approved. Place on hold or reject, then create a new inspection with resolved evidence.'});return;}
    }catch{res.status(409).json({error:'Inspection evidence manifest cannot be verified. Approval is blocked.'});return;}
  }
  const now = new Date().toISOString();
  const reviewerLabel = `${req.authUser!.fullName} (${req.authUser!.badgeNumber})`;

  db.prepare(
    `
    UPDATE inspections
    SET status = ?, review_notes = ?, reviewed_by = ?, reviewed_at = ?
    WHERE id = ?
    `
  ).run(status, reviewNotes, reviewerLabel, now, inspectionId);

  // Historical dispositions remain auditable but cannot confer current coverage.
  const coverage=db.prepare(`
    SELECT c.blade_count,
      COUNT(DISTINCT i.blade_index) AS inspected,
      COUNT(DISTINCT CASE WHEN i.status='approved' THEN i.blade_index END) AS approved,
      SUM(CASE WHEN i.status IN ('pending_review','hold','rejected') THEN 1 ELSE 0 END) AS unresolved
    FROM components c LEFT JOIN inspections i ON i.component_id=c.id AND i.engine_id=c.engine_id
      AND i.blade_index BETWEEN 1 AND c.blade_count
      AND ((i.blade_id IS NULL AND NOT EXISTS (SELECT 1 FROM blade_registry b WHERE b.component_id=c.id AND b.blade_index=i.blade_index AND b.removed_at IS NULL))
        OR EXISTS (SELECT 1 FROM blade_registry b WHERE b.id=i.blade_id AND b.component_id=c.id AND b.blade_index=i.blade_index AND b.removed_at IS NULL))
    WHERE c.id=? GROUP BY c.id
  `).get(existing.component_id) as {blade_count:number;inspected:number;approved:number;unresolved:number};
  const nextStatus=coverage.unresolved>0?'indications_flagged':coverage.approved===coverage.blade_count?'inspected_nominal':coverage.inspected>0?'in_progress':'awaiting_inspection';
  db.prepare('UPDATE components SET status=? WHERE id=?').run(nextStatus,existing.component_id);

  writeAuditLog(
    req.authUser!.username,
    'INSPECTOR_REVIEW_SUBMITTED',
    'inspection',
    existing.record_code,
    `Certified inspector disposition set to ${status.toUpperCase()}: ${reviewNotes}`
  );

  const updated = getAllInspections().find((i) => i.id === inspectionId);
  res.json(updated);
});

// ---------- Reports Log ----------

app.get('/api/reports', requireAuth(), (_req, res) => {
  const rows = db
    .prepare(
      `
      SELECT r.id, r.report_code, r.inspection_id, r.generated_by, r.disposition_at_export, r.created_at,
             i.record_code, i.serial_number, c.name AS component_name
      FROM reports r
      JOIN inspections i ON i.id = r.inspection_id
      JOIN components c ON c.id = i.component_id
      ORDER BY r.created_at DESC
      `
    )
    .all() as Array<Record<string, unknown>>;

  res.json(
    rows.map((r) => ({
      id: Number(r.id),
      reportCode: String(r.report_code),
      inspectionId: Number(r.inspection_id),
      recordCode: String(r.record_code),
      componentName: String(r.component_name),
      serialNumber: String(r.serial_number),
      generatedBy: String(r.generated_by),
      dispositionAtExport: String(r.disposition_at_export),
      createdAt: String(r.created_at),
    }))
  );
});

app.post('/api/reports', requireAuth(['technician', 'inspector', 'admin']), (req: AuthedRequest, res) => {
  const inspectionId = Number(req.body?.inspectionId);
  const existing = db.prepare('SELECT id, record_code, status, reviewed_at FROM inspections WHERE id = ?').get(inspectionId) as
    | { id: number; record_code: string; status: string; reviewed_at: string | null }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Inspection record not found.' });
    return;
  }

  // Reject a stale dossier if review changed while its evidence pages were prepared.
  if (req.body?.expectedDisposition !== undefined &&
      (req.body.expectedDisposition !== existing.status ||
       (req.body.expectedReviewedAt ?? null) !== existing.reviewed_at)) {
    res.status(409).json({ error: 'Inspection disposition changed during export. Refresh the inspection and generate again.' });
    return;
  }

  const count = (db.prepare('SELECT COUNT(*) AS count FROM reports').get() as { count: number }).count;
  const reportCode = `RPT-4BRD-${String(count + 1).padStart(4, '0')}`;
  const now = new Date().toISOString();
  const actor = `${req.authUser!.fullName} (${req.authUser!.badgeNumber})`;

  const result = db
    .prepare(
      'INSERT INTO reports (report_code, inspection_id, generated_by, disposition_at_export, created_at) VALUES (?, ?, ?, ?, ?)'
    )
    .run(reportCode, inspectionId, actor, existing.status, now);

  writeAuditLog(req.authUser!.username, 'REPORT_GENERATED', 'report', reportCode, `Registered local PDF export for ${existing.record_code}.`);

  res.status(201).json({
    id: Number(result.lastInsertRowid),
    reportCode,
    inspectionId,
    recordCode: existing.record_code,
    generatedBy: actor,
    dispositionAtExport: existing.status,
    createdAt: now,
  });
});

// ---------- Administration: Users & Audit Logs ----------

app.get('/api/users', requireAuth(['admin']), (_req, res) => {
  const rows = db
    .prepare('SELECT id, username, full_name, role, badge_number, active, created_at FROM users ORDER BY id ASC')
    .all() as Array<Record<string, unknown>>;
  res.json(
    rows.map((u) => ({
      id: Number(u.id),
      username: String(u.username),
      fullName: String(u.full_name),
      role: String(u.role) as UserRole,
      badgeNumber: String(u.badge_number),
      active: Boolean(u.active),
      createdAt: String(u.created_at),
    }))
  );
});

app.post('/api/users', requireAuth(['admin']), (req: AuthedRequest, res) => {
  const username = String(req.body?.username ?? '').trim().toLowerCase();
  const fullName = String(req.body?.fullName ?? '').trim();
  const role = String(req.body?.role ?? '') as UserRole;
  const badgeNumber = String(req.body?.badgeNumber ?? '').trim();
  const password = String(req.body?.password ?? '');

  if (!/^[a-z0-9._-]{3,32}$/.test(username)) {
    res.status(400).json({ error: 'Username must be 3-32 lowercase characters.' });
    return;
  }
  if (!VALID_ROLES.includes(role)) {
    res.status(400).json({ error: 'Role must be technician, inspector, or admin.' });
    return;
  }
  if (fullName.length < 2 || badgeNumber.length < 2 || (password.length < 15 || password.length > 1024)) {
    res.status(400).json({ error: 'Full name, badge number, and password (15 to 1024 characters) are required.' });
    return;
  }

  const { hash, salt } = hashPassword(password);
  const now = new Date().toISOString();

  try {
    const result = db
      .prepare(
        'INSERT INTO users (username, full_name, role, badge_number, password_hash, salt, active, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)'
      )
      .run(username, fullName, role, badgeNumber, hash, salt, now);
    const id = Number(result.lastInsertRowid);
    writeAuditLog(req.authUser!.username, 'USER_CREATED', 'user', String(id), `Created local ${role} account ${username} (${badgeNumber}).`);
    res.status(201).json({ id, username, fullName, role, badgeNumber, active: true, createdAt: now });
  } catch {
    res.status(409).json({ error: 'Username already exists.' });
  }
});

app.patch('/api/users/:id', requireAuth(['admin']), (req: AuthedRequest, res) => {
  const targetId = Number(req.params.id);
  const active = req.body?.active;
  if (!Number.isSafeInteger(targetId) || targetId <= 0 || typeof active !== 'boolean') {
    res.status(400).json({ error: 'Valid user ID and boolean active status required.' });
    return;
  }
  if (targetId === req.authUser!.id && !active) {
    res.status(400).json({ error: 'Cannot deactivate your own active administrator account.' });
    return;
  }
  if(!db.prepare('SELECT id FROM users WHERE id=?').get(targetId)){res.status(404).json({error:'User not found.'});return;}
  db.transaction(()=>{
  db.prepare('UPDATE users SET active = ? WHERE id = ?').run(active ? 1 : 0, targetId);
  if (!active) {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetId);
  }
  writeAuditLog(req.authUser!.username, 'USER_UPDATED', 'user', String(targetId), `Set user active=${active}.`);
  })();
  res.json({ ok: true });
});

let storageScanRunning = false;
app.get('/api/admin/storage-integrity', requireAuth(['admin']), async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (storageScanRunning) { res.status(409).json({error:'Storage check already running.'}); return; }
  storageScanRunning = true;
  try {
    const assetDir = path.resolve(process.cwd(), process.env.NODE_ENV === 'production' ? 'dist/src/assets/images' : 'src/assets/images');
    res.json(await inspectStorage(db, UPLOADS_DIR, assetDir));
  } catch {
    res.status(500).json({error:'Storage inspection could not finish. Stop the workstation and use the maintenance check command.'});
  } finally { storageScanRunning = false; }
});

app.get('/api/audit-logs/integrity', requireAuth(['admin','inspector']), (_req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.json(verifyAuditIntegrity());
});

app.get('/api/audit-logs', requireAuth(['admin', 'inspector']), (_req, res) => {
  const rows = db
    .prepare('SELECT id, actor, action, entity_type, entity_id, details, created_at FROM audit_logs ORDER BY id DESC LIMIT 100')
    .all() as Array<Record<string, unknown>>;
  res.json(
    rows.map((r) => ({
      id: Number(r.id),
      actor: String(r.actor),
      action: String(r.action),
      entityType: String(r.entity_type),
      entityId: String(r.entity_id),
      details: String(r.details),
      createdAt: String(r.created_at),
    }))
  );
});

// Keep unknown API routes out of Vite/SPA HTML fallback.
app.use('/api', (_req, res) => { res.status(404).json({error:'Local API route not found.'}); });
const apiErrorHandler: ErrorRequestHandler = (error, req, res, next) => {
  if (res.headersSent) { next(error); return; }
  const requestId = crypto.randomUUID();
  const status = error?.type === 'entity.too.large' ? 413 : error?.type === 'entity.parse.failed' ? 400 :
    error?.status === 400 ? 400 : 500;
  const message = status === 413 ? 'Request exceeds the local evidence size limit.' : status === 400 ? 'Invalid JSON request.' : 'Unexpected local workstation error. Check saved records before retrying a write.';
  // Do not return stacks, database paths, request bodies, tokens or credentials to clients.
  if (status === 500) console.error('Local request failed', {requestId, method:req.method, errorType:error?.name ?? 'Unknown'});
  res.status(status).json({error:message,requestId});
};
app.use(apiErrorHandler);

// ---------- Vite Dev / Production Static Serving ----------

async function startServer(): Promise<void> {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = app.listen(PORT, '127.0.0.1', () => {
    console.log(`Aero-Engine QA Workstation listening on http://localhost:${PORT}`);
  });
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    server.close(() => {
      try { db.close(); } finally { releaseDataLock(); process.exit(0); }
    });
    server.closeAllConnections?.();
    // If a request or Vite connection is still hanging, process teardown closes the DB.
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

startServer().catch(error => { console.error(error); process.exit(1); });
