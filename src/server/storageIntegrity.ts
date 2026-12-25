import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import type { InspectionPhotoSet } from '../types';

export const SAFE_UPLOAD = /^[a-f0-9-]+\.(jpg|jpeg|png|webp)$/;
const hashPattern = /^[a-f0-9]{64}$/;
export async function sha256File(filename: string): Promise<string> {
  const stat = fs.lstatSync(filename);
  if (!stat.isFile()) throw new Error('Not a regular file');
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(filename)) hash.update(chunk);
  return hash.digest('hex');
}

type AuditRow = { id: number; actor: string; action: string; entity_type: string; entity_id: string; details: string; created_at: string; previous_hash: string|null; record_hash: string|null };
export function verifyAuditChain(db: Database.Database) {
  const rows = db.prepare('SELECT a.*,c.previous_hash,c.record_hash FROM audit_logs a LEFT JOIN audit_chain c ON c.audit_id=a.id ORDER BY a.id').all() as AuditRow[];
  let previous = 'GENESIS', checked = 0, legacy = 0;
  for (const row of rows) {
    if (row.record_hash === null && checked === 0) { legacy++; continue; }
    const computed = crypto.createHash('sha256').update(JSON.stringify([previous,row.id,row.actor,row.action,row.entity_type,row.entity_id,row.details,row.created_at])).digest('hex');
    if (row.previous_hash !== previous || row.record_hash !== computed) return { valid: false, checked, legacy, failedId: row.id };
    previous = computed; checked++;
  }
  return { valid: true, checked, legacy, failedId: null };
}

export interface StorageIntegrityResult {
  checkedAt: string;
  databaseOk: boolean;
  foreignKeyViolations: number;
  audit: ReturnType<typeof verifyAuditChain>;
  verifiedArchives: number;
  unverifiedLegacyReferences: number;
  uploadCount: number;
  unreferencedUploads: number;
  issues: { record: string; issue: string }[];
  issueCount: number;
}

export async function inspectStorage(db: Database.Database, uploadDir: string, assetDir: string, full = false): Promise<StorageIntegrityResult> {
  // SQLite checks and reference enumeration run synchronously; file hashing yields to the event loop.
  const health = db.pragma(full ? 'integrity_check' : 'quick_check') as Record<string, unknown>[];
  const databaseOk = health.length === 1 && Object.values(health[0])[0] === 'ok';
  const foreignKeyViolations = (db.pragma('foreign_key_check') as unknown[]).length;
  const audit = verifyAuditChain(db);
  const rows = db.prepare('SELECT i.record_code,i.reference_image_url,i.captured_image_url,p.manifest_json FROM inspections i LEFT JOIN inspection_photo_sets p ON p.inspection_id=i.id').all() as {record_code:string;reference_image_url:string;captured_image_url:string;manifest_json:string|null}[];
  const components = db.prepare('SELECT component_code,reference_image_url FROM components').all() as {component_code:string;reference_image_url:string}[];
  let verifiedArchives = 0, unverifiedLegacyReferences = 0, issueCount = 0;
  const issues: StorageIntegrityResult['issues'] = [];
  const issue = (record:string, message:string) => { issueCount++; if(issues.length < 200) issues.push({record, issue:message}); };
  const referenced = new Set<string>();
  const cache = new Map<string, {size:number;hash?:string}>();
  async function check(record:string, url:string, expected?:{sha256:string;byteLength:number}) {
    try {
      let filename: string;
      if (typeof url !== 'string') throw new Error('Invalid image reference');
      if (url.startsWith('/api/uploads/') && SAFE_UPLOAD.test(url.slice(13))) {
        const name = url.slice(13); referenced.add(name); filename = path.join(uploadDir,name);
      } else if (url.startsWith('/src/assets/images/') && /^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/i.test(url.slice(19))) {
        filename = path.join(assetDir, url.slice(19));
      } else throw new Error('Invalid local image reference');
      if (expected && (!url.startsWith('/api/uploads/') || !hashPattern.test(expected.sha256) || !Number.isSafeInteger(expected.byteLength) || expected.byteLength <= 0)) throw new Error('Invalid archive integrity metadata');
      let actual = cache.get(filename);
      if (!actual) {
        const stat = fs.lstatSync(filename); if(!stat.isFile() || stat.size === 0) throw new Error('Not a readable regular image');
        fs.accessSync(filename,fs.constants.R_OK); actual={size:stat.size}; cache.set(filename,actual);
      }
      if(expected) {
        actual.hash ??= await sha256File(filename);
        if(actual.size !== expected.byteLength || actual.hash !== expected.sha256) throw new Error('Archive byte count or SHA-256 mismatch');
        verifiedArchives++;
      } else unverifiedLegacyReferences++;
    } catch(e) {
      const message = (e as NodeJS.ErrnoException)?.code === 'ENOENT' ? 'Referenced image missing' : (e as NodeJS.ErrnoException)?.code ? 'Referenced image inaccessible' : e instanceof Error ? e.message : 'Image verification failed';
      issue(record,message);
    }
  }
  for (const row of rows) {
    if (!row.manifest_json) {
      await check(row.record_code,row.reference_image_url);
      await check(row.record_code,row.captured_image_url);
      continue;
    }
    try {
      const m = JSON.parse(row.manifest_json) as InspectionPhotoSet;
      if (!Array.isArray(m.photos) || !m.photos.length || m.photos.find(p=>p.id===m.primaryPhotoId)?.imageUrl!==row.captured_image_url) throw new Error('Invalid primary photo manifest');
      await check(row.record_code,row.reference_image_url,{sha256:m.referenceSha256,byteLength:m.referenceBytes});
      for (const p of m.photos) await check(row.record_code,p.imageUrl,p);
      if (m.heatmap) await check(row.record_code,m.heatmap.imageUrl,m.heatmap);
      if (typeof m.referenceSourceUrl==='string' && m.referenceSourceUrl.startsWith('/api/uploads/') && SAFE_UPLOAD.test(m.referenceSourceUrl.slice(13))) referenced.add(m.referenceSourceUrl.slice(13));
    } catch { issue(row.record_code,'Invalid archived evidence manifest'); }
  }
  for(const c of components) await check(c.component_code,c.reference_image_url);
  let uploadCount = 0, unreferencedUploads = 0;
  try {
    for(const entry of fs.readdirSync(uploadDir,{withFileTypes:true})) {
      if(!entry.isFile() || !SAFE_UPLOAD.test(entry.name)) { issue('Upload inventory','Unexpected entry; preserve and investigate'); continue; }
      uploadCount++; if(!referenced.has(entry.name)) unreferencedUploads++;
    }
  } catch { issue('Upload inventory','Upload directory unavailable'); }
  return {checkedAt:new Date().toISOString(),databaseOk,foreignKeyViolations,audit,verifiedArchives,unverifiedLegacyReferences,uploadCount,unreferencedUploads,issues,issueCount};
}
