import path from 'node:path';
export const DATA_DIR = path.resolve(process.cwd(), process.env.WORKSTATION_DATA_DIR || 'data');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
export const DB_PATH = process.env.SQLITE_DB_PATH
  ? path.resolve(process.cwd(), process.env.SQLITE_DB_PATH)
  : path.join(DATA_DIR, 'aero_qa.db');
