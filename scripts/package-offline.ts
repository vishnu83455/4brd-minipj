import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const outputArg=process.argv[2];
if(!outputArg)throw new Error('Usage: npm run package:offline -- <new-package-directory>');
const root=path.resolve('.');
const dest=path.resolve(outputArg);
const rel=path.relative(root,dest);
if(!rel||(!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel)))throw new Error('Package destination must be outside the source repository.');
if(fs.existsSync(dest))throw new Error('Package destination already exists.');
const version=process.versions.node.split('.').map(Number);
if(version[0]<22||(version[0]===22&&version[1]<12))throw new Error('Node.js 22.12 or later required.');
for(const name of ['node_modules','src','scripts','tests','docs','server.ts','README.md','package.json','package-lock.json','tsconfig.json','.env.example']){
  if(!fs.existsSync(path.join(root,name)))throw new Error('Missing required package input: '+name);
}
// Native SQLite must be installed for the packaging host. This is a package
// preparation prerequisite, not an application acceptance test.
require('better-sqlite3');
const result=spawnSync(process.execPath,[path.resolve('node_modules/vite/bin/vite.js'),'build'],{cwd:root,stdio:'inherit'});
if(result.error||result.status!==0)throw new Error('Production frontend build failed.');
if(!fs.existsSync(path.resolve('dist/index.html')))throw new Error('Frontend build output missing.');
fs.mkdirSync(path.dirname(dest),{recursive:true});
const stage=fs.mkdtempSync(path.join(path.dirname(dest),'.aeroqa-package-'));
try{
  // Explicit allowlist: never package local data, credentials, .git, or backups.
  for(const name of ['dist','src','scripts','tests','docs','server.ts','README.md','package.json','package-lock.json','tsconfig.json','.env.example']){
    fs.cpSync(path.join(root,name),path.join(stage,name),{recursive:true,errorOnExist:true,force:false,verbatimSymlinks:true});
  }
  fs.cpSync(path.resolve('node_modules'),path.join(stage,'node_modules'),{recursive:true,errorOnExist:true,force:false,verbatimSymlinks:true});
  fs.writeFileSync(path.join(stage,'offline-package.json'),JSON.stringify({format:'aeroqa-offline-v1',createdAt:new Date().toISOString(),platform:process.platform,arch:process.arch,nodeVersion:process.version,nodeAbi:process.versions.modules},null,2),{flag:'wx'});
  if(fs.existsSync(dest))throw new Error('Package destination appeared during preparation.');
  fs.renameSync(stage,dest);
  console.log('Portable package created: '+dest+' (copy separately from data backups; Node.js runtime not included).');
}finally{if(fs.existsSync(stage))fs.rmSync(stage,{recursive:true,force:true});}
