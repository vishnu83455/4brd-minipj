import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { LOCAL_BLADE_ASSETS } from '../constants/assets';

const DATA_DIR = path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');
const configuredDbPath = process.env.SQLITE_DB_PATH
  ? path.resolve(process.cwd(), process.env.SQLITE_DB_PATH)
  : path.resolve(DATA_DIR, 'aero_qa.db');

export const DB_PATH = configuredDbPath;

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

export const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export function initializeDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('technician', 'inspector', 'admin')),
      badge_number TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS engines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      serial_number TEXT NOT NULL UNIQUE,
      model_code TEXT NOT NULL,
      engine_family TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'in_inspection',
      bay_location TEXT NOT NULL,
      total_hours REAL NOT NULL DEFAULT 0,
      hours_recorded_at TEXT,
      total_cycles INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS components (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      engine_id INTEGER NOT NULL,
      component_code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      section TEXT NOT NULL CHECK (section IN ('fan', 'lpc', 'hpc', 'combustor', 'hpt', 'lpt', 'exhaust')),
      part_number TEXT NOT NULL,
      blade_count INTEGER NOT NULL DEFAULT 1,
      inspection_interval_hrs INTEGER NOT NULL DEFAULT 250,
      material_spec TEXT NOT NULL,
      reference_image_url TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'awaiting_inspection',
      created_at TEXT NOT NULL,
      FOREIGN KEY (engine_id) REFERENCES engines(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS inspections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      record_code TEXT NOT NULL UNIQUE,
      engine_id INTEGER NOT NULL,
      component_id INTEGER NOT NULL,
      serial_number TEXT NOT NULL,
      blade_index INTEGER NOT NULL DEFAULT 1,
      inspection_type TEXT NOT NULL,
      technician_name TEXT NOT NULL,
      reference_image_url TEXT NOT NULL,
      captured_image_url TEXT NOT NULL,
      metadata_json TEXT NOT NULL,
      quality_metrics_json TEXT NOT NULL,
      diff_analysis_json TEXT NOT NULL,
      geometry_deviation_json TEXT NOT NULL,
      indications_count INTEGER NOT NULL DEFAULT 0,
      max_deviation_mm REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL CHECK (status IN ('pending_review', 'approved', 'hold', 'rejected')),
      review_notes TEXT NOT NULL DEFAULT '',
      reviewed_by TEXT,
      reviewed_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (engine_id) REFERENCES engines(id) ON DELETE CASCADE,
      FOREIGN KEY (component_id) REFERENCES components(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS inspection_photo_sets (
      inspection_id INTEGER PRIMARY KEY REFERENCES inspections(id) ON DELETE RESTRICT,
      submission_id TEXT NOT NULL UNIQUE,
      submitted_by TEXT NOT NULL,
      request_hash TEXT NOT NULL,
      manifest_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS maintenance_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      component_id INTEGER NOT NULL REFERENCES components(id) ON DELETE RESTRICT,
      work_order TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL CHECK(kind IN ('inspection','repair','replacement','service')),
      description TEXT NOT NULL,
      due_date TEXT NOT NULL,
      due_engine_hours REAL CHECK(due_engine_hours IS NULL OR due_engine_hours >= 0),
      status TEXT NOT NULL DEFAULT 'scheduled' CHECK(status IN ('scheduled','completed','cancelled')),
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      closed_by TEXT,
      closed_at TEXT,
      closure_notes TEXT
    );
    CREATE INDEX IF NOT EXISTS maintenance_component_idx ON maintenance_orders(component_id);
    CREATE TABLE IF NOT EXISTS reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      report_code TEXT NOT NULL UNIQUE,
      inspection_id INTEGER NOT NULL,
      generated_by TEXT NOT NULL,
      disposition_at_export TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (inspection_id) REFERENCES inspections(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      details TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS audit_chain (
      audit_id INTEGER PRIMARY KEY REFERENCES audit_logs(id) ON DELETE RESTRICT,
      previous_hash TEXT NOT NULL,
      record_hash TEXT NOT NULL
    );
    CREATE TRIGGER IF NOT EXISTS audit_chain_no_update BEFORE UPDATE ON audit_chain
    BEGIN SELECT RAISE(ABORT, 'Audit chain is append-only'); END;
    CREATE TRIGGER IF NOT EXISTS audit_chain_no_delete BEFORE DELETE ON audit_chain
    BEGIN SELECT RAISE(ABORT, 'Audit chain is append-only'); END;
  `);

  // Application-level append-only audit history. Database owners can still bypass triggers.
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS audit_logs_no_update BEFORE UPDATE ON audit_logs
    BEGIN SELECT RAISE(ABORT, 'Audit records are append-only'); END;
    CREATE TRIGGER IF NOT EXISTS audit_logs_no_delete BEFORE DELETE ON audit_logs
    BEGIN SELECT RAISE(ABORT, 'Audit records are append-only'); END;
  `);

  const maintenanceColumns = db.prepare('PRAGMA table_info(maintenance_orders)').all() as {name:string}[];
  if (!maintenanceColumns.some((column) => column.name === 'due_engine_hours')) {
    db.exec('ALTER TABLE maintenance_orders ADD COLUMN due_engine_hours REAL CHECK(due_engine_hours IS NULL OR due_engine_hours >= 0)');
  }
  const engineColumns = db.prepare('PRAGMA table_info(engines)').all() as {name:string}[];
  if (!engineColumns.some((column) => column.name === 'hours_recorded_at')) {
    db.exec('ALTER TABLE engines ADD COLUMN hours_recorded_at TEXT');
  }
  db.exec('CREATE INDEX IF NOT EXISTS maintenance_status_due_idx ON maintenance_orders(status, due_date)');

  const columns = db.prepare('PRAGMA table_info(components)').all() as {name:string}[];
  if (!columns.some(c=>c.name==='lifecycle_status')) {
    db.exec("ALTER TABLE components ADD COLUMN lifecycle_status TEXT NOT NULL DEFAULT 'active' CHECK(lifecycle_status IN ('active','retired'))");
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS component_transfers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      component_id INTEGER NOT NULL REFERENCES components(id) ON DELETE RESTRICT,
      source_engine_id INTEGER NOT NULL REFERENCES engines(id) ON DELETE RESTRICT,
      destination_engine_id INTEGER NOT NULL REFERENCES engines(id) ON DELETE RESTRICT,
      reason TEXT NOT NULL,
      transferred_by TEXT NOT NULL,
      transferred_at TEXT NOT NULL,
      CHECK(source_engine_id <> destination_engine_id)
    );
    CREATE INDEX IF NOT EXISTS idx_component_transfers_component ON component_transfers(component_id, id);
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS blade_registry (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      component_id INTEGER NOT NULL REFERENCES components(id) ON DELETE RESTRICT,
      blade_index INTEGER NOT NULL CHECK(blade_index BETWEEN 1 AND 240),
      serial_number TEXT NOT NULL UNIQUE,
      installed_at TEXT NOT NULL,
      installed_by TEXT NOT NULL,
      installation_reason TEXT NOT NULL,
      removed_at TEXT,
      removed_by TEXT,
      removal_reason TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_blade_registry_active_slot
      ON blade_registry(component_id, blade_index) WHERE removed_at IS NULL;
  `);
  const inspectionColumns=db.prepare('PRAGMA table_info(inspections)').all() as {name:string}[];
  if(!inspectionColumns.some(c=>c.name==='blade_id')){
    db.exec('ALTER TABLE inspections ADD COLUMN blade_id INTEGER REFERENCES blade_registry(id) ON DELETE RESTRICT');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_inspections_blade_id ON inspections(blade_id)');
  seedInitialDataIfEmpty();
}

function isoDaysAgo(daysAgo: number, hourOffset = 9): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - daysAgo);
  d.setUTCHours(hourOffset, 15, 0, 0);
  return d.toISOString();
}

function seedInitialDataIfEmpty(): void {
  const engineCount = (db.prepare('SELECT COUNT(*) AS count FROM engines').get() as { count: number }).count;
  if (engineCount > 0) {
    return;
  }

  const insertEngine = db.prepare(`
    INSERT INTO engines (serial_number, model_code, engine_family, status, bay_location, total_hours, total_cycles, notes, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const eng1 = insertEngine.run(
    'ENG-4BRD-014',
    'TF-2S-125',
    'Two-Spool Low-Bypass Turbofan',
    'in_inspection',
    '4 BRD Hangar Bay 02 — Stand A',
    1420.5,
    984,
    'Scheduled 1,400 hr hot-section blade visual & geometric check.',
    isoDaysAgo(30, 8)
  ).lastInsertRowid as number;

  const eng2 = insertEngine.run(
    'ENG-4BRD-029',
    'TF-2S-125',
    'Two-Spool Low-Bypass Turbofan',
    'active_monitoring',
    '4 BRD Hangar Bay 04 — Stand C',
    865.0,
    612,
    'Post-FOD intake & compressor blade verification.',
    isoDaysAgo(18, 10)
  ).lastInsertRowid as number;

  const insertComponent = db.prepare(`
    INSERT INTO components (
      engine_id, component_code, name, section, part_number, blade_count,
      inspection_interval_hrs, material_spec, reference_image_url, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const fan1 = insertComponent.run(
    eng1,
    'FAN-STG1-014',
    'Fan Stage 1 Blade Set',
    'fan',
    'PN-4BRD-FAN1-004',
    24,
    300,
    'Ti-6Al-4V Forged Wide-Chord Titanium',
    LOCAL_BLADE_ASSETS.fanReference,
    'inspected_nominal',
    isoDaysAgo(29, 9)
  ).lastInsertRowid as number;

  insertComponent.run(
    eng1,
    'LPC-STG2-014',
    'LPC Stage 2 Rotor Assembly',
    'lpc',
    'PN-4BRD-LPC2-012',
    36,
    400,
    'Ti-6Al-2Sn-4Zr-2Mo Alloy',
    LOCAL_BLADE_ASSETS.hpcReference,
    'awaiting_inspection',
    isoDaysAgo(29, 9)
  );

  const hpc4 = insertComponent.run(
    eng1,
    'HPC-STG4-014',
    'HPC Stage 4 Blade Set',
    'hpc',
    'PN-4BRD-HPC4-018',
    48,
    300,
    'Ti-6Al-4V / Inconel 718 High-Pressure Airfoil',
    LOCAL_BLADE_ASSETS.hpcReference,
    'in_progress',
    isoDaysAgo(29, 9)
  ).lastInsertRowid as number;

  insertComponent.run(
    eng1,
    'CMB-LNR-014',
    'Annular Combustor Liner',
    'combustor',
    'PN-4BRD-CMB1-009',
    18,
    250,
    'Hastelloy-X with YSZ Thermal Barrier Coating',
    LOCAL_BLADE_ASSETS.hptReference,
    'awaiting_inspection',
    isoDaysAgo(29, 9)
  );

  const hpt1 = insertComponent.run(
    eng1,
    'HPT-STG1-014',
    'HPT Stage 1 Blade Set',
    'hpt',
    'PN-4BRD-HPT1-001',
    32,
    150,
    'CMSX-4 Single-Crystal Nickel Superalloy',
    LOCAL_BLADE_ASSETS.hptReference,
    'indications_flagged',
    isoDaysAgo(29, 9)
  ).lastInsertRowid as number;

  insertComponent.run(
    eng1,
    'LPT-STG1-014',
    'LPT Stage 1 Rotor Disc & Blades',
    'lpt',
    'PN-4BRD-LPT1-022',
    40,
    350,
    'Rene 80 Directionally Solidified Nickel Alloy',
    LOCAL_BLADE_ASSETS.hptReference,
    'awaiting_inspection',
    isoDaysAgo(29, 9)
  );

  insertComponent.run(
    eng1,
    'EXH-NOZ-014',
    'Variable Exhaust Nozzle Petals',
    'exhaust',
    'PN-4BRD-EXH1-007',
    16,
    500,
    'Inconel 625 Refractory Sheet Assembly',
    LOCAL_BLADE_ASSETS.fanReference,
    'awaiting_inspection',
    isoDaysAgo(29, 9)
  );

  const hpt2 = insertComponent.run(
    eng2,
    'HPT-STG1-029',
    'HPT Stage 1 Blade Set',
    'hpt',
    'PN-4BRD-HPT1-001',
    32,
    150,
    'CMSX-4 Single-Crystal Nickel Superalloy',
    LOCAL_BLADE_ASSETS.hptReference,
    'in_progress',
    isoDaysAgo(17, 9)
  ).lastInsertRowid as number;

  const insertInspection = db.prepare(`
    INSERT INTO inspections (
      record_code, engine_id, component_id, serial_number, blade_index,
      inspection_type, technician_name, reference_image_url, captured_image_url,
      metadata_json, quality_metrics_json, diff_analysis_json, geometry_deviation_json,
      indications_count, max_deviation_mm, status, review_notes, reviewed_by, reviewed_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const nominalQuality = {
    width: 1200,
    height: 900,
    sharpnessVariance: 412.6,
    meanBrightness: 124.2,
    contrastStdDev: 48.5,
    glarePercent: 0.42,
    underexposedPercent: 1.15,
    overallStatus: 'pass',
    checks: {
      resolutionOk: true,
      sharpnessOk: true,
      brightnessOk: true,
      contrastOk: true,
      glareOk: true,
    },
    notes: ['All optical quality checks passed within calibrated bench tolerances.'],
  };

  const nominalDiff = {
    ssimScore: 0.986,
    meanAbsDiff: 4.1,
    maxAbsDiff: 18.0,
    changedPixelPercent: 0.14,
    edgeDiffScore: 0.03,
    thresholdUsed: 34,
    indications: [],
    analyzedWidth: 320,
    analyzedHeight: 240,
  };

  const defectDiff = {
    ssimScore: 0.784,
    meanAbsDiff: 22.8,
    maxAbsDiff: 168.0,
    changedPixelPercent: 4.82,
    edgeDiffScore: 0.34,
    thresholdUsed: 34,
    indications: [
      {
        id: 'IND-01',
        bbox: { x: 0.52, y: 0.34, width: 0.14, height: 0.13 },
        pixelCount: 742,
        estimatedAreaMm2: 14.8,
        peakDelta: 168,
        meanDelta: 74.5,
        severity: 'critical',
        morphology: 'Edge Geometry Deviation / Nick',
      },
      {
        id: 'IND-02',
        bbox: { x: 0.78, y: 0.41, width: 0.13, height: 0.21 },
        pixelCount: 618,
        estimatedAreaMm2: 12.4,
        peakDelta: 96,
        meanDelta: 48.2,
        severity: 'moderate',
        morphology: 'Surface Discoloration / Thermal Oxidation',
      },
    ],
    analyzedWidth: 320,
    analyzedHeight: 240,
  };

  const nominalGeom = {
    pointCount: 1800,
    toleranceMm: 0.15,
    rmsDeviationMm: 0.031,
    maxPositiveMm: 0.068,
    maxNegativeMm: -0.059,
    maxAbsDeviationMm: 0.068,
    outOfTolerancePercent: 0.0,
    profileNote: 'Airfoil profile conforms to nominal 3D tolerance envelope (±0.15 mm).',
    defectProfile: 'nominal',
  };

  const defectGeom = {
    pointCount: 1800,
    toleranceMm: 0.15,
    rmsDeviationMm: 0.184,
    maxPositiveMm: 0.142,
    maxNegativeMm: -0.628,
    maxAbsDeviationMm: 0.628,
    outOfTolerancePercent: 6.4,
    profileNote: 'Localized leading-edge material recess (-0.628 mm) exceeds ±0.15 mm limit.',
    defectProfile: 'leading_edge_nick',
  };

  // Seed 6 realistic local inspection records across recent days
  insertInspection.run(
    'INS-4BRD-1001',
    eng1,
    fan1,
    'FAN1-B001',
    1,
    'Blade Visual Inspection',
    'Sgt. R. Kulkarni',
    LOCAL_BLADE_ASSETS.fanReference,
    LOCAL_BLADE_ASSETS.fanReference,
    JSON.stringify({
      shift: 'Day Shift A',
      lightingCondition: 'Calibrated Diffuse 5500K',
      captureSource: 'calibration_sample',
      magnification: '1.0x Macro Bench',
      cameraStationId: 'OPT-BAY02-CAM1',
      workOrderRef: 'WO-4BRD-2026-081',
      technicianNotes: 'Leading edge titanium sheath clean, no FOD nicks observed.',
    }),
    JSON.stringify(nominalQuality),
    JSON.stringify(nominalDiff),
    JSON.stringify(nominalGeom),
    0,
    0.054,
    'approved',
    'Verified against baseline sheath geometry. Within serviceable limits.',
    'Insp. M. Deshmukh (LIC-4BRD-112)',
    isoDaysAgo(9, 14),
    isoDaysAgo(10, 10)
  );

  insertInspection.run(
    'INS-4BRD-1002',
    eng1,
    hpc4,
    'HPC4-B004',
    4,
    'Blade Visual Inspection',
    'Sgt. R. Kulkarni',
    LOCAL_BLADE_ASSETS.hpcReference,
    LOCAL_BLADE_ASSETS.hpcReference,
    JSON.stringify({
      shift: 'Day Shift A',
      lightingCondition: 'Calibrated Diffuse 5500K',
      captureSource: 'calibration_sample',
      magnification: '1.5x Bench Rig',
      cameraStationId: 'OPT-BAY02-CAM1',
      workOrderRef: 'WO-4BRD-2026-081',
      technicianNotes: 'Airfoil twist and dovetail root uniform.',
    }),
    JSON.stringify(nominalQuality),
    JSON.stringify(nominalDiff),
    JSON.stringify(nominalGeom),
    0,
    0.049,
    'approved',
    'No surface cracking or tip rub detected. Cleared.',
    'Insp. M. Deshmukh (LIC-4BRD-112)',
    isoDaysAgo(7, 15),
    isoDaysAgo(8, 11)
  );

  insertInspection.run(
    'INS-4BRD-1003',
    eng1,
    hpt1,
    'HPT1-B003',
    3,
    'Blade Visual Inspection',
    'Cpl. A. Nair',
    LOCAL_BLADE_ASSETS.hptReference,
    LOCAL_BLADE_ASSETS.hptReference,
    JSON.stringify({
      shift: 'Day Shift B',
      lightingCondition: 'Calibrated Diffuse 5500K',
      captureSource: 'calibration_sample',
      magnification: '2.0x Macro Fixture',
      cameraStationId: 'OPT-BAY02-CAM2',
      workOrderRef: 'WO-4BRD-2026-088',
      technicianNotes: 'Cooling hole rows unobstructed; coating intact.',
    }),
    JSON.stringify(nominalQuality),
    JSON.stringify(nominalDiff),
    JSON.stringify(nominalGeom),
    0,
    0.068,
    'approved',
    'Nominal blade condition confirmed by certified inspector.',
    'Insp. M. Deshmukh (LIC-4BRD-112)',
    isoDaysAgo(4, 16),
    isoDaysAgo(5, 9)
  );

  insertInspection.run(
    'INS-4BRD-1004',
    eng1,
    hpt1,
    'HPT1-B007',
    7,
    'Leading Edge FOD Check',
    'Cpl. A. Nair',
    LOCAL_BLADE_ASSETS.hptReference,
    LOCAL_BLADE_ASSETS.hptDefectNick,
    JSON.stringify({
      shift: 'Day Shift B',
      lightingCondition: 'Calibrated Diffuse 5500K',
      captureSource: 'calibration_sample',
      magnification: '2.0x Macro Fixture',
      cameraStationId: 'OPT-BAY02-CAM2',
      workOrderRef: 'WO-4BRD-2026-088',
      technicianNotes: 'Sharp leading-edge FOD nick detected at mid-span; localized tip oxidation present.',
    }),
    JSON.stringify(nominalQuality),
    JSON.stringify(defectDiff),
    JSON.stringify(defectGeom),
    2,
    0.628,
    'pending_review',
    '',
    null,
    null,
    isoDaysAgo(2, 11)
  );

  insertInspection.run(
    'INS-4BRD-1005',
    eng1,
    hpt1,
    'HPT1-B012',
    12,
    'Thermal Coating Assessment',
    'Sgt. R. Kulkarni',
    LOCAL_BLADE_ASSETS.hptReference,
    LOCAL_BLADE_ASSETS.hptDefectNick,
    JSON.stringify({
      shift: 'Day Shift A',
      lightingCondition: 'Calibrated Diffuse 5500K',
      captureSource: 'calibration_sample',
      magnification: '2.0x Macro Fixture',
      cameraStationId: 'OPT-BAY02-CAM2',
      workOrderRef: 'WO-4BRD-2026-088',
      technicianNotes: 'Flagged leading-edge notch and tip discoloration for metallurgical review.',
    }),
    JSON.stringify(nominalQuality),
    JSON.stringify(defectDiff),
    JSON.stringify({
      ...defectGeom,
      maxNegativeMm: -0.492,
      maxAbsDeviationMm: 0.492,
      rmsDeviationMm: 0.146,
      outOfTolerancePercent: 4.8,
      profileNote: 'Mid-span leading-edge recess (-0.492 mm) flagged for inspector disposition.',
    }),
    2,
    0.492,
    'hold',
    'Placed on engineering hold pending NDT dye-penetrant verification.',
    'Insp. M. Deshmukh (LIC-4BRD-112)',
    isoDaysAgo(1, 16),
    isoDaysAgo(2, 14)
  );

  insertInspection.run(
    'INS-4BRD-1006',
    eng2,
    hpt2,
    'HPT1-029-B002',
    2,
    'Blade Visual Inspection',
    'Cpl. A. Nair',
    LOCAL_BLADE_ASSETS.hptReference,
    LOCAL_BLADE_ASSETS.hptDefectNick,
    JSON.stringify({
      shift: 'Day Shift A',
      lightingCondition: 'Calibrated Diffuse 5500K',
      captureSource: 'calibration_sample',
      magnification: '2.0x Macro Fixture',
      cameraStationId: 'OPT-BAY04-CAM1',
      workOrderRef: 'WO-4BRD-2026-094',
      technicianNotes: 'Leading-edge impact indication queued for certified inspector sign-off.',
    }),
    JSON.stringify(nominalQuality),
    JSON.stringify(defectDiff),
    JSON.stringify(defectGeom),
    2,
    0.614,
    'pending_review',
    '',
    null,
    null,
    isoDaysAgo(0, 8)
  );

  db.prepare(`
    INSERT INTO audit_logs (actor, action, entity_type, entity_id, details, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    'system',
    'DATABASE_INITIALIZED',
    'system',
    'sqlite-local',
    'Initialized local 4 BRD SQLite inspection repository with baseline engines, components, and reference samples.',
    isoDaysAgo(0, 7)
  );
}
