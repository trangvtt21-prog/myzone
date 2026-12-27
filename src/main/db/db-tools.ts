// Database tools used by Settings: details, integrity check, verified backups,
// export of a copy, and import from a copy. Plain Node so it can be tested.
import fs from 'node:fs';
import path from 'node:path';
import { collectionCounts } from '@shared/storage/rows';
import { migrateAndValidate } from '@shared/migrations';
import type { DatabaseDetails, IntegrityReport } from '@shared/ipc';
import type { AppData } from '@shared/types';
import type { DataService } from '../data-service';
import { BACKUP_DIR } from '../backups';
import { DB_FILE, SqliteStore } from './sqlite-store';

const stamp = (d = new Date()) => d.toISOString().replace(/[:.]/g, '-');

export function databaseDetails(ds: DataService): DatabaseDetails {
  const info = ds.snapshot().status?.database ?? { active: false, engine: 'json' as const };
  const db = ds.database;
  const file = path.join(ds.dataDir, DB_FILE);
  let size: number | null = null;
  try { size = fs.statSync(file).size + (fs.existsSync(`${file}-wal`) ? fs.statSync(`${file}-wal`).size : 0); } catch { /* none yet */ }
  return {
    info,
    location: file,
    sizeBytes: size,
    migrations: db ? db.appliedMigrations() : [],
    counts: db ? db.counts() : {},
    legacyFile: ds.filePath,
  };
}

export function checkDatabase(ds: DataService, libraryRoot: string | null): IntegrityReport {
  const db = ds.database;
  if (!db) {
    return { ok: false, errors: ['The database is not in use, so there is nothing to check. Your data is in the JSON file.'], warnings: [], counts: {}, checkedAt: new Date().toISOString() };
  }
  ds.flush(); // check what is really on disk
  const report = db.integrityCheck({ libraryRoot: libraryRoot ?? undefined });
  if (!db.matches(ds.current)) report.errors.push('The database does not match the data the app is showing.');
  report.ok = report.errors.length === 0;
  return report;
}

/** Verified copy of the database into backups/. Returns the file name. */
export function backupDatabase(ds: DataService): string {
  const db = ds.database;
  if (!db) throw new Error('The database is not in use');
  ds.flush();
  const dir = path.join(ds.dataDir, BACKUP_DIR);
  fs.mkdirSync(dir, { recursive: true });
  let name = `myzone.db.manual.${stamp()}.db`;
  for (let i = 1; fs.existsSync(path.join(dir, name)); i++) name = `myzone.db.manual.${stamp()}-${i}.db`;
  db.backupTo(path.join(dir, name));
  return name;
}

/** Copy of the database to a place the user chose (never overwrites an existing file). */
export function exportDatabase(ds: DataService, target: string): string {
  const db = ds.database;
  if (!db) throw new Error('The database is not in use');
  ds.flush();
  db.backupTo(target);
  return target;
}

/**
 * Read the data out of a database copy without touching the original file:
 * it is copied to a temporary file first (opening may apply newer migrations).
 * The data is validated like any import; damaged copies are refused.
 */
export function readDatabaseCopy(file: string, workDir: string): { data: AppData; counts: Record<string, number> } {
  const head = Buffer.alloc(16);
  const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, head, 0, 16, 0); } finally { fs.closeSync(fd); }
  if (head.toString('latin1') !== 'SQLite format 3\u0000') throw new Error('That file is not a Myzone database');
  fs.mkdirSync(workDir, { recursive: true });
  const temp = path.join(workDir, `.import-${stamp()}-${process.pid}.db`);
  fs.copyFileSync(file, temp, fs.constants.COPYFILE_EXCL);
  let store: SqliteStore | null = null;
  try {
    store = new SqliteStore(temp);
    if (store.isEmpty()) throw new Error('That database holds no Myzone data');
    const check = store.integrityCheck();
    if (!check.ok) throw new Error(`That database is damaged: ${check.errors.slice(0, 3).join('; ')}`);
    const result = migrateAndValidate(store.load());
    if (result.newerVersion) throw new Error('That database was made by a newer version of the app');
    if (result.dropped.length) throw new Error(`${result.dropped.length} item(s) in that database are not valid`);
    return { data: result.data, counts: collectionCounts(result.data) };
  } finally {
    try { store?.close(); } catch { /* ignore */ }
    for (const f of [temp, `${temp}-wal`, `${temp}-shm`]) fs.rmSync(f, { force: true });
  }
}
