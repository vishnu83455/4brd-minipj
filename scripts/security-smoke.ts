import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

async function main(){
  const dir=mkdtempSync(path.join(tmpdir(),'aero-security-'));
  process.env.SQLITE_DB_PATH=path.join(dir,'test.db');
  process.env.ADMIN_PASSCODE='';
  const {db,initializeDatabase}=await import('../src/server/db');
  try{
    initializeDatabase();
    const auth=await import('../src/server/auth');
    const password='Test-only-password-123!';
    const {hash,salt}=auth.hashPassword(password);
    assert(auth.verifyPassword(password,hash,salt));
    assert(!auth.verifyPassword('wrong',hash,salt));
    const id=Number(db.prepare("INSERT INTO users(username,full_name,role,badge_number,password_hash,salt,active,created_at) VALUES(?,?,?,?,?,?,1,?)").run('test-tech','Test Technician','technician','TEST',hash,salt,new Date().toISOString()).lastInsertRowid);
    const session=auth.createSession(id);
    assert.equal(auth.getUserBySessionToken(session.token)?.role,'technician');
    assert.equal(db.prepare('SELECT token FROM sessions WHERE token=?').get(session.token),undefined);
    function status(token:string|null,roles?:('admin'|'inspector'|'technician')[]){
      let code=200;
      const req={headers:token?{authorization:'Bearer '+token}:{}};
      const res={status(n:number){code=n;return this;},json(){}};
      auth.requireAuth(roles)(req as any,res as any,()=>{code=200;});
      return code;
    }
    assert.equal(status(null),401);
    assert.equal(status(session.token,['admin']),403);
    assert.equal(status(session.token,['inspector']),403);
    assert.equal(status(session.token,['technician']),200);
    auth.deleteSession(session.token);
    assert.equal(status(session.token),401);
    const expired=auth.createSession(id);
    db.prepare('UPDATE sessions SET expires_at=? WHERE user_id=?').run('2000-01-01T00:00:00.000Z',id);
    assert.equal(status(expired.token),401);
    auth.writeAuditLog('test-tech','TEST','test','1','first');
    auth.writeAuditLog('test-tech','TEST','test','2','second');
    assert.equal(auth.verifyAuditIntegrity().valid,true);
    assert.equal(auth.verifyAuditIntegrity().checked,2);
    assert.throws(()=>db.exec("UPDATE audit_logs SET details='changed'"));
    assert.throws(()=>db.exec('DELETE FROM audit_logs'));
    // Deliberately bypass the trigger only in the disposable database.
    db.exec('DROP TRIGGER audit_logs_no_update');
    db.exec("UPDATE audit_logs SET details='tampered' WHERE id=(SELECT MIN(audit_id) FROM audit_chain)");
    assert.equal(auth.verifyAuditIntegrity().valid,false);
    console.log('PASS: password hashing, session storage, role middleware, logout, expiry, audit triggers and tamper detection');
  }finally{db.close();rmSync(dir,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
