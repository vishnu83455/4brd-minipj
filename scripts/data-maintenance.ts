import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { DATA_DIR, DB_PATH, UPLOADS_DIR } from '../src/server/dataPaths';
import { acquireDataLock, removeStaleLock } from '../src/server/dataLock';
import { inspectStorage, SAFE_UPLOAD, sha256File } from '../src/server/storageIntegrity';

type Entry = { path: string; bytes: number; sha256: string };
type Manifest = { format: 'aeroqa-backup-v1'; createdAt: string; files: Entry[] };
const assetDir = path.resolve('src/assets/images');
const manifestName = 'manifest.json';
const databaseName = 'aero_qa.db';
const exists = (p:string) => { try { fs.lstatSync(p); return true; } catch(e) { if((e as NodeJS.ErrnoException).code==='ENOENT')return false;throw e; } };
const inside = (child:string,parent:string) => { const rel=path.relative(parent,child);return !rel||(!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel)); };
function regular(p:string) { if(!fs.lstatSync(p).isFile())throw new Error('Not a regular file: '+path.basename(p)); }
function directory(p:string) { if(!fs.lstatSync(p).isDirectory())throw new Error('Not a real directory: '+path.basename(p)); }
function safeEntry(name:string) { return name===databaseName||(name.startsWith('uploads/')&&SAFE_UPLOAD.test(name.slice(8))); }
function listFiles(root:string):string[] {
  directory(root);directory(path.join(root,'uploads'));regular(path.join(root,databaseName));
  const rootEntries=fs.readdirSync(root);
  if(rootEntries.some(n=>![databaseName,'uploads',manifestName].includes(n)))throw new Error('Unexpected backup entry.');
  const names=fs.readdirSync(path.join(root,'uploads'));
  for(const n of names){if(!SAFE_UPLOAD.test(n))throw new Error('Unexpected upload filename; preserve and investigate before backup.'); regular(path.join(root,'uploads',n));}
  return [databaseName,...names.sort().map(n=>'uploads/'+n)];
}
async function entry(root:string,name:string):Promise<Entry>{
  const filename=path.join(root,name);regular(filename);
  return {path:name,bytes:fs.statSync(filename).size,sha256:await sha256File(filename)};
}
function newDestination(value:string):string{
  if(!value)throw new Error('A new destination directory is required.');
  const result=path.resolve(value);
  if(exists(result))throw new Error('Destination already exists; choose a new directory.');
  if(inside(result,DATA_DIR)||inside(DATA_DIR,result)||inside(DB_PATH,result))throw new Error('Destination must be separate from active data and database paths.');
  fs.mkdirSync(path.dirname(result),{recursive:true});
  return result;
}
function stage(destination:string){return fs.mkdtempSync(path.join(path.dirname(destination),'.aeroqa-stage-'));}
function copyRegular(src:string,dest:string){
  regular(src);fs.copyFileSync(src,dest,fs.constants.COPYFILE_EXCL);
  if(process.platform!=='win32')fs.chmodSync(dest,0o600);
}
async function verifyBundle(root:string):Promise<Manifest>{
  directory(root);regular(path.join(root,manifestName));
  const m=JSON.parse(fs.readFileSync(path.join(root,manifestName),'utf8')) as Manifest;
  if(m.format!=='aeroqa-backup-v1'||!Array.isArray(m.files)||!m.files.length)throw new Error('Invalid backup manifest.');
  const listed=new Set<string>();
  for(const f of m.files){
    if(!f||typeof f.path!=='string'||!safeEntry(f.path)||listed.has(f.path)||!Number.isSafeInteger(f.bytes)||f.bytes<0||!/^[a-f0-9]{64}$/.test(f.sha256))throw new Error('Invalid backup file entry.');
    listed.add(f.path);
  }
  const actual=listFiles(root);
  if(actual.length!==listed.size||actual.some(n=>!listed.has(n)))throw new Error('Backup file set differs from manifest.');
  for(const f of m.files){const v=await entry(root,f.path);if(v.bytes!==f.bytes||v.sha256!==f.sha256)throw new Error('Backup hash mismatch: '+f.path);}
  return m;
}
async function scan(database:string,uploads:string){
  regular(database);
  const connection=new Database(database,{readonly:true,fileMustExist:true});
  try{return await inspectStorage(connection,uploads,assetDir,true);}finally{connection.close();}
}
function print(value:unknown){console.log(JSON.stringify(value,null,2));}
function cleanDatabase(result:Awaited<ReturnType<typeof scan>>){return result.databaseOk&&result.foreignKeyViolations===0&&result.audit.valid;}
async function backup(destValue:string){
  const dest=newDestination(destValue),release=acquireDataLock(DATA_DIR,'backup');
  let temp='';
  try{
    regular(DB_PATH);directory(UPLOADS_DIR);
    temp=stage(dest); fs.mkdirSync(path.join(temp,'uploads'),{mode:0o700});
    const source=new Database(DB_PATH,{readonly:true,fileMustExist:true});
    try{await source.backup(path.join(temp,databaseName));}finally{source.close();}
    const copy=new Database(path.join(temp,databaseName),{fileMustExist:true});
    try{
      copy.pragma('journal_mode = DELETE');
      // Do not carry authentication sessions into portable backups or restored installations.
      copy.prepare('DELETE FROM sessions').run();
    }finally{copy.close();}
    if(process.platform!=='win32')fs.chmodSync(path.join(temp,databaseName),0o600);
    for(const n of fs.readdirSync(UPLOADS_DIR)){
      if(!SAFE_UPLOAD.test(n))throw new Error('Unexpected upload entry; preserve and investigate before backup.');
      copyRegular(path.join(UPLOADS_DIR,n),path.join(temp,'uploads',n));
    }
    const storage=await scan(path.join(temp,databaseName),path.join(temp,'uploads'));
    if(!cleanDatabase(storage))throw new Error('Database or audit integrity check failed. Preserve the original data for investigation.');
    const files:Entry[]=[];
    for(const n of listFiles(temp))files.push(await entry(temp,n));
    const manifest:Manifest={format:'aeroqa-backup-v1',createdAt:new Date().toISOString(),files};
    fs.writeFileSync(path.join(temp,manifestName),JSON.stringify(manifest,null,2),{flag:'wx',mode:0o600});
    await verifyBundle(temp);
    if(exists(dest))throw new Error('Destination appeared during backup; aborting.');
    fs.renameSync(temp,dest);temp='';
    print({backup:dest,files:files.length,storage,warning:storage.issueCount?'Backup preserved existing evidence issues; investigate before relying on it.':null});
  }finally{if(temp)fs.rmSync(temp,{recursive:true,force:true});release();}
}
async function restore(bundleValue:string,destValue:string){
  if(!bundleValue)throw new Error('A backup directory is required.');
  const bundle=path.resolve(bundleValue),dest=newDestination(destValue);
  if(inside(dest,bundle)||inside(bundle,dest))throw new Error('Restore destination must be separate from backup.');
  const manifest=await verifyBundle(bundle);
  const temp=stage(dest);
  try{
    fs.mkdirSync(path.join(temp,'uploads'),{mode:0o700});
    for(const f of manifest.files)copyRegular(path.join(bundle,f.path),path.join(temp,f.path));
    for(const f of manifest.files){const v=await entry(temp,f.path);if(v.sha256!==f.sha256||v.bytes!==f.bytes)throw new Error('Restore copy failed verification: '+f.path);}
    const restored=new Database(path.join(temp,databaseName),{fileMustExist:true});
    try{restored.pragma('journal_mode = DELETE');restored.prepare('DELETE FROM sessions').run();}finally{restored.close();}
    const storage=await scan(path.join(temp,databaseName),path.join(temp,'uploads'));
    if(!cleanDatabase(storage))throw new Error('Restored database or audit integrity check failed.');
    if(storage.issueCount)throw new Error('Restored evidence has '+storage.issueCount+' issue(s). Inspect the backup and use matching application assets; original data and backup are unchanged.');
    if(exists(dest))throw new Error('Destination appeared during restore; aborting.');
    fs.renameSync(temp,dest);
    print({restored:dest,storage,next:'Stop workstation, then set WORKSTATION_DATA_DIR to this directory and remove SQLITE_DB_PATH override (or point it at the restored aero_qa.db). Sign in again.'});
  }finally{if(exists(temp))fs.rmSync(temp,{recursive:true,force:true});}
}
async function main(){
  const [command,a,b]=process.argv.slice(2);
  if(command==='backup')return backup(a);
  if(command==='restore')return restore(a,b);
  if(command==='verify-backup'){
    if(!a)throw new Error('Provide the backup directory.');
    const m=await verifyBundle(path.resolve(a));
    const storage=await scan(path.join(path.resolve(a),databaseName),path.join(path.resolve(a),'uploads'));
    print({manifestVerified:true,createdAt:m.createdAt,files:m.files.length,storage});
    if(!cleanDatabase(storage)||storage.issueCount)process.exitCode=2;
    return;
  }
  if(command==='check'){
    const release=acquireDataLock(DATA_DIR,'integrity-check');
    try{const storage=await scan(DB_PATH,UPLOADS_DIR);print(storage);if(!cleanDatabase(storage)||storage.issueCount)process.exitCode=2;}finally{release();}
    return;
  }
  if(command==='unlock'&&a==='--confirm-stopped'){removeStaleLock(DATA_DIR);console.log('Stale lock removed.');return;}
  throw new Error('Usage: data:maintenance -- check | backup <new-directory> | verify-backup <directory> | restore <backup-directory> <new-data-directory> | unlock --confirm-stopped');
}
main().catch(error=>{console.error(error instanceof Error?error.message:error);process.exitCode=1;});
