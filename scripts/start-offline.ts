import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';

const version = process.versions.node.split('.').map(Number);
if(version[0]<22||(version[0]===22&&version[1]<12))throw new Error('Node.js 22.12 or later is required (match the package build runtime).');
const manifestFile=path.resolve('offline-package.json');
if(fs.existsSync(manifestFile)){
  const m=JSON.parse(fs.readFileSync(manifestFile,'utf8')) as {format:string;platform:string;arch:string;nodeAbi:string};
  if(m.format!=='aeroqa-offline-v1'||m.platform!==process.platform||m.arch!==process.arch||m.nodeAbi!==process.versions.modules)throw new Error('Offline package is incompatible with this OS, architecture or Node native-module ABI. Prepare a matching package.');
}
if(!fs.existsSync(path.resolve('dist/index.html')))throw new Error('Built frontend missing. Prepare an offline package on a development machine first.');
process.env.NODE_ENV='production';
await import('../server');
