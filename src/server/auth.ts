import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { db } from './db';
import type { AuthUser, UserRole } from '../types';

const SESSION_TTL_HOURS = 12;

export function hashPassword(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt ?? crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash, salt };
}

export function verifyPassword(password: string, storedHash: string, storedSalt: string): boolean {
  const derived = crypto.scryptSync(password, storedSalt, 64);
  const storedBuf = Buffer.from(storedHash, 'hex');
  if (derived.length !== storedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function hasAdminConfigured(): boolean {
  const envPasscode = (process.env.ADMIN_PASSCODE ?? '').trim();
  if (envPasscode.length > 0) {
    return true;
  }
  const row = db
    .prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND active = 1")
    .get() as { count: number };
  return row.count > 0;
}

// Store only a digest of new bearer tokens. Legacy plaintext sessions are invalidated.
function sessionDigest(token:string):string {
  return 'sha256:'+crypto.createHash('sha256').update(token).digest('hex');
}
export function createSession(userId: number): { token: string; expiresAt: string } {
  const token = crypto.randomBytes(32).toString('hex');
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_TTL_HOURS * 3600 * 1000);
  db.prepare('DELETE FROM sessions WHERE expires_at <= ? OR token NOT LIKE ?').run(now.toISOString(),'sha256:%');
  db.prepare('INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)').run(
    sessionDigest(token),
    userId,
    expires.toISOString(),
    now.toISOString()
  );
  return { token, expiresAt: expires.toISOString() };
}

export function deleteSession(token: string): void {
  db.prepare('DELETE FROM sessions WHERE token = ?').run(sessionDigest(token));
}

export function getUserBySessionToken(token: string): AuthUser | null {
  const row = db
    .prepare(
      `
      SELECT u.id, u.username, u.full_name, u.role, u.badge_number, u.active, u.created_at, s.expires_at
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token = ?
      `
    )
    .get(sessionDigest(token)) as
    | {
        id: number;
        username: string;
        full_name: string;
        role: UserRole;
        badge_number: string;
        active: number;
        created_at: string;
        expires_at: string;
      }
    | undefined;

  if (!row || !row.active) {
    return null;
  }

  if (new Date(row.expires_at).getTime() <= Date.now()) {
    deleteSession(token);
    return null;
  }

  return {
    id: row.id,
    username: row.username,
    fullName: row.full_name,
    role: row.role,
    badgeNumber: row.badge_number,
    active: Boolean(row.active),
    createdAt: row.created_at,
  };
}

export interface AuthedRequest extends Request {
  authUser?: AuthUser;
  authToken?: string;
}

export function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.slice(7).trim();
  return /^[a-f0-9]{64}$/.test(token) ? token : null;
}

export function requireAuth(allowedRoles?: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Workstation authentication required.' });
      return;
    }
    const user = getUserBySessionToken(token);
    if (!user) {
      res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
      return;
    }
    if (allowedRoles && !allowedRoles.includes(user.role)) {
      res.status(403).json({
        error: `Insufficient workstation role (${user.role}). Required: ${allowedRoles.join(' or ')}.`,
      });
      return;
    }
    req.authUser = user;
    req.authToken = token;
    next();
  };
}

type AuditRow={id:number;actor:string;action:string;entity_type:string;entity_id:string;details:string;created_at:string};
function auditHash(row:AuditRow,previous:string):string {
  return crypto.createHash('sha256').update(JSON.stringify([previous,row.id,row.actor,row.action,row.entity_type,row.entity_id,row.details,row.created_at])).digest('hex');
}
export function verifyAuditIntegrity(){
  const rows=db.prepare('SELECT a.*,c.previous_hash,c.record_hash FROM audit_logs a LEFT JOIN audit_chain c ON c.audit_id=a.id ORDER BY a.id').all() as (AuditRow & {previous_hash:string|null;record_hash:string|null})[];
  let previous='GENESIS',checked=0,legacy=0;
  for(const row of rows){
    if(row.record_hash===null&&checked===0){legacy++;continue;}
    if(row.previous_hash!==previous||row.record_hash!==auditHash(row,previous))return {valid:false,checked,legacy,failedId:row.id};
    previous=row.record_hash;checked++;
  }
  return {valid:true,checked,legacy,failedId:null};
}
export function writeAuditLog(actor:string,action:string,entityType:string,entityId:string,details:string):void {
  db.transaction(()=>{
    const created_at=new Date().toISOString();
    const result=db.prepare('INSERT INTO audit_logs (actor, action, entity_type, entity_id, details, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(actor,action,entityType,entityId,details,created_at);
    const row:AuditRow={id:Number(result.lastInsertRowid),actor,action,entity_type:entityType,entity_id:entityId,details,created_at};
    const last=db.prepare('SELECT record_hash FROM audit_chain ORDER BY audit_id DESC LIMIT 1').get() as {record_hash:string}|undefined;
    const previous=last?.record_hash??'GENESIS';
    db.prepare('INSERT INTO audit_chain(audit_id,previous_hash,record_hash) VALUES (?,?,?)').run(row.id,previous,auditHash(row,previous));
  })();
}
