import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export function acquireDataLock(root: string, purpose: string): () => void {
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  if (!fs.lstatSync(root).isDirectory()) throw new Error('Data root must be a real directory.');
  const lock = path.join(root, '.workstation.lock');
  const reservation = JSON.stringify({ pid: process.pid, purpose, acquiredAt: new Date().toISOString(), nonce: crypto.randomUUID() });
  let fd: number;
  try { fd = fs.openSync(lock, 'wx', 0o600); }
  catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('Data directory is locked. Stop the workstation and maintenance processes; see the recovery guide for stale locks.');
    throw err;
  }
  try { fs.writeFileSync(fd, reservation); fs.fsyncSync(fd); }
  catch (error) { fs.closeSync(fd); fs.unlinkSync(lock); throw error; }
  fs.closeSync(fd);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    try { if (fs.readFileSync(lock, 'utf8') === reservation) fs.unlinkSync(lock); } catch { /* do not remove another process's lock */ }
  };
  process.once('exit', release);
  return release;
}

// Manual recovery only. Never automatically remove a lock after a crash.
export function removeStaleLock(root: string): void {
  const filename = path.join(root, '.workstation.lock');
  if (!fs.lstatSync(filename).isFile()) throw new Error('Lock is not a regular file.');
  const raw = fs.readFileSync(filename, 'utf8');
  const lock = JSON.parse(raw) as { pid: number };
  if (!Number.isSafeInteger(lock.pid) || lock.pid <= 0) throw new Error('Invalid lock; investigate manually.');
  try { process.kill(lock.pid, 0); throw new Error('Recorded process is still alive; lock will not be removed.'); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; }
  if (fs.readFileSync(filename, 'utf8') !== raw) throw new Error('Lock changed; aborting.');
  fs.unlinkSync(filename);
}
