// Opens the SQLite database next to the legacy JSON file and, the first time,
// moves the data into it safely.
//
// Safe migration (Phase 4):
//  1. Verified backup of the legacy JSON (byte-for-byte) + its SHA-256.
//  2. Import into a temporary database file, never the final one.
//  3. Validate row counts, relationships, dates and library file references.
//  4. Compare the data read back from the database with the original data.
//  5. Check the original JSON file is unchanged.
//  6. Only then rename the temporary file into place. On any failure the
//     temporary file is removed and the app keeps working from JSON.
// The legacy JSON file is never deleted: it keeps being written as a mirror,
// so an older app version (rollback) still finds current data.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { canonicalJson, collectionCounts, TABLES, type TableName } from '@shared/storage/rows';
import type { AppData } from '@shared/types';
import type { DatabaseInfo } from '@shared/ipc';
import { BACKUP_DIR, snapshotFile } from '../backups';
import { DB_FILE, NewerDatabaseError, SqliteStore, type IntegrityReport } from './sqlite-store';

export const MIRROR_KEY = 'json_mirror_content_sha256';
const stamp = (d: Date) => d.toISOString().replace(/[:.]/g, '-');
export const sha256 = (buf: Buffer | string) => createHash('sha256').update(buf).digest('hex');
/**
 * Hash of the data's content, independent of key order. Stored in the database
 * on every save; at startup it is compared with the JSON file's content to
 * notice edits made without the database (e.g. by an older app version).
 */
export const contentHash = (data: AppData) => sha256(canonicalJson(data));

export interface MigrationReport {
  format: 'myzone-database-migration';
  startedAt: string;
  finishedAt: string;
  ok: boolean;
  source: { file: string; sha256: string; size: number; schemaVersion: number };
  backupFile: string | null;
  database: string | null;
  expectedCounts: Record<string, number>;
  databaseCounts: Record<string, number>;
  checks: { name: string; ok: boolean; detail?: string }[];
  warnings: string[];
  error?: string;
}

/** Table row counts expressed in the same terms as collectionCounts(). */
export function databaseCounts(store: SqliteStore): Record<string, number> {
  const n = (sql: string) => (store.db.prepare(sql).get() as { n: number }).n;
  return {
    goalCategories: n("SELECT COUNT(*) AS n FROM categories WHERE kind = 'goal'"),
    goals: n('SELECT COUNT(*) AS n FROM goals'),
    milestones: n('SELECT COUNT(*) AS n FROM milestones'),
    tasks: n('SELECT COUNT(*) AS n FROM tasks'),
    categories: n("SELECT COUNT(*) AS n FROM categories WHERE kind = 'task'"),
    habits: n('SELECT COUNT(*) AS n FROM habits'),
    habitLogs: n('SELECT COUNT(*) AS n FROM habit_logs'),
    eventCategories: n("SELECT COUNT(*) AS n FROM categories WHERE kind = 'event'"),
    events: n('SELECT COUNT(*) AS n FROM events'),
    externalEvents: n('SELECT COUNT(*) AS n FROM external_events'),
    notes: n('SELECT COUNT(*) AS n FROM notes'),
    noteFolders: n("SELECT COUNT(*) AS n FROM folders WHERE kind = 'note'"),
    docFolders: n("SELECT COUNT(*) AS n FROM folders WHERE kind = 'document'"),
    documents: n('SELECT COUNT(*) AS n FROM documents'),
    goalProgress: n('SELECT COUNT(*) AS n FROM goal_progress'),
    activityLog: n('SELECT COUNT(*) AS n FROM activity_log'),
    reviews: n('SELECT COUNT(*) AS n FROM reviews'),
    countdowns: n('SELECT COUNT(*) AS n FROM countdowns'),
    migrationLog: n('SELECT COUNT(*) AS n FROM migration_log'),
  };
}

function removeDbFiles(file: string) {
  for (const f of [file, `${file}-wal`, `${file}-shm`, `${file}-journal`]) {
    try { fs.rmSync(f, { force: true }); } catch { /* ignore */ }
  }
}

function moveDbFiles(file: string, target: string) {
  for (const suffix of ['', '-wal', '-shm']) {
    if (fs.existsSync(file + suffix)) fs.renameSync(file + suffix, target + suffix);
  }
}

/**
 * Import `data` (already loaded from `jsonFile`) into a new database at
 * `<dir>/myzone.db`, following the safe-migration steps above.
 * Writes a report to backups/ and returns it. Never touches `jsonFile`.
 */
export function migrateLegacy(opts: {
  dir: string; jsonFile: string; data: AppData; libraryRoot?: string | null; now?: () => Date; reason?: string;
}): { report: MigrationReport; reportFile: string; store: SqliteStore | null } {
  const now = opts.now ?? (() => new Date());
  const started = now();
  const final = path.join(opts.dir, DB_FILE);
  const temp = path.join(opts.dir, `${DB_FILE}.importing-${stamp(started)}`);
  const sourceBytes = fs.readFileSync(opts.jsonFile);
  const report: MigrationReport = {
    format: 'myzone-database-migration',
    startedAt: started.toISOString(),
    finishedAt: '',
    ok: false,
    source: { file: path.basename(opts.jsonFile), sha256: sha256(sourceBytes), size: sourceBytes.length, schemaVersion: opts.data.schemaVersion },
    backupFile: null,
    database: null,
    expectedCounts: collectionCounts(opts.data),
    databaseCounts: {},
    checks: [],
    warnings: [],
  };
  const check = (name: string, ok: boolean, detail?: string) => {
    report.checks.push({ name, ok, ...(detail ? { detail } : {}) });
    if (!ok) throw new Error(`${name} failed${detail ? `: ${detail}` : ''}`);
  };
  let store: SqliteStore | null = null;
  try {
    // 1. Verified backup of the legacy data.
    report.backupFile = snapshotFile(opts.jsonFile, opts.dir, 'pre-database', `v${opts.data.schemaVersion}`);
    const backupBytes = fs.readFileSync(path.join(opts.dir, BACKUP_DIR, report.backupFile));
    check('Backup copy is identical to the original', sha256(backupBytes) === report.source.sha256);

    // 2. Import into a temporary database.
    removeDbFiles(temp);
    store = new SqliteStore(temp, now);
    store.replaceAll(opts.data);

    // 3. Validate counts, relationships, dates and file references.
    report.databaseCounts = databaseCounts(store);
    const diff = Object.keys(report.expectedCounts).filter((k) => report.expectedCounts[k] !== report.databaseCounts[k]);
    check('Row counts match', diff.length === 0, diff.map((k) => `${k}: ${report.expectedCounts[k]} vs ${report.databaseCounts[k]}`).join(', '));
    const integrity: IntegrityReport = store.integrityCheck({ libraryRoot: opts.libraryRoot ?? undefined });
    check('Database integrity, dates and relationships', integrity.ok, integrity.errors.join('; '));
    report.warnings.push(...integrity.warnings);
    check('Every row has a unique UUID', TABLES.every((t: TableName) => {
      const r = store!.db.prepare(`SELECT COUNT(*) AS n, COUNT(DISTINCT uuid) AS u FROM ${t}`).get() as { n: number; u: number };
      return r.n === r.u;
    }));

    // 4. Compare old and new data.
    const roundTrip = store.load();
    check('Data read back from the database equals the original', canonicalJson(roundTrip) === canonicalJson(opts.data));
    check('Field order is preserved too', JSON.stringify(roundTrip) === JSON.stringify(opts.data));

    // 5. The original is unchanged.
    check('Original data file is unchanged', sha256(fs.readFileSync(opts.jsonFile)) === report.source.sha256);

    store.setMeta(MIRROR_KEY, contentHash(opts.data));
    store.setMeta('migrated_at', now().toISOString());
    store.setMeta('migrated_from', `${report.source.file} (data version ${report.source.schemaVersion}, sha256 ${report.source.sha256})`);
    store.close();
    store = null;

    // 6. Put the database in place. An existing one was moved to backups/ by the caller.
    if (fs.existsSync(final)) throw new Error('A database file is already in place');
    moveDbFiles(temp, final);
    store = new SqliteStore(final, now);
    store.load(); // prime the change cache
    check('Database opens after being put in place', store.quickCheck());
    report.database = DB_FILE;
    report.ok = true;
  } catch (err) {
    report.error = (err as Error).message;
    try { store?.close(); } catch { /* ignore */ }
    store = null;
    removeDbFiles(temp);
  }
  report.finishedAt = now().toISOString();
  const backups = path.join(opts.dir, BACKUP_DIR);
  fs.mkdirSync(backups, { recursive: true });
  let reportFile = `database-migration.${stamp(started)}.json`;
  for (let i = 1; fs.existsSync(path.join(backups, reportFile)); i++) reportFile = `database-migration.${stamp(started)}-${i}.json`;
  try {
    fs.writeFileSync(path.join(backups, reportFile), JSON.stringify({ ...report, reason: opts.reason }, null, 2), { flag: 'wx' });
  } catch (err) {
    console.error('[db] could not write migration report:', (err as Error).message);
  }
  return { report, reportFile, store };
}

/**
 * Open (or create, by safe migration) the database for the data that was just
 * loaded from the legacy JSON file. Returns the store to use, or null to keep
 * working from JSON only (with the reason in `info`).
 */
export function openDatabase(opts: {
  dir: string; jsonFile: string; data: AppData; libraryRoot?: string | null; now?: () => Date;
  /** content hash of the JSON file as it was before this start upgraded it to a newer data version */
  beforeUpgradeHash?: string;
}): { store: SqliteStore | null; data: AppData; info: DatabaseInfo } {
  const now = opts.now ?? (() => new Date());
  const final = path.join(opts.dir, DB_FILE);
  const info: DatabaseInfo = { active: false, engine: 'json', file: DB_FILE };
  if (!SqliteStore.available()) {
    info.reason = 'SQLite is not available, so the app keeps using its JSON file.';
    return { store: null, data: opts.data, info };
  }
  let reimportReason: string | undefined;
  if (fs.existsSync(final)) {
    let store: SqliteStore | null = null;
    try {
      store = new SqliteStore(final, now);
      if (!store.quickCheck()) throw new Error('quick_check failed');
    } catch (err) {
      try { store?.close(); } catch { /* ignore */ }
      store = null;
      if (err instanceof NewerDatabaseError) {
        info.reason = `${err.message} It was left untouched and the app keeps using its JSON file.`;
        return { store: null, data: opts.data, info };
      }
      // Damaged: keep it aside (never delete) and rebuild from the JSON file.
      const aside = path.join(opts.dir, BACKUP_DIR, `myzone.db.damaged.${stamp(now())}`);
      fs.mkdirSync(path.dirname(aside), { recursive: true });
      moveDbFiles(final, aside);
      reimportReason = `The database could not be opened (${(err as Error).message}); it was moved to ${path.join(BACKUP_DIR, path.basename(aside))} and rebuilt from the JSON file.`;
    }
    if (store) {
      if (!store.isEmpty() && store.getMeta(MIRROR_KEY) === contentHash(opts.data)) {
        // Normal start: the database and the JSON mirror agree.
        const data = store.load();
        if (canonicalJson(data) === canonicalJson(opts.data)) {
          Object.assign(info, { active: true, engine: 'sqlite', schemaVersion: store.schemaVersion(), lastSavedAt: store.getMeta('last_saved_at') ?? undefined, migratedAt: store.getMeta('migrated_at') ?? undefined });
          return { store, data, info };
        }
        reimportReason = 'The database and the JSON file disagreed; the database was backed up and rebuilt from the JSON file.';
      } else if (!store.isEmpty() && opts.beforeUpgradeHash && store.getMeta(MIRROR_KEY) === opts.beforeUpgradeHash) {
        // The database agreed with the JSON file before this start upgraded the
        // data version: upgrade it in place, so sync bookkeeping is kept.
        try {
          store.backupTo(path.join(opts.dir, BACKUP_DIR, `myzone.db.pre-upgrade.${stamp(now())}.db`));
          store.load();
          store.save(opts.data, { [MIRROR_KEY]: contentHash(opts.data) }, { capture: false });
          if (!store.matches(opts.data)) throw new Error('the upgraded database does not match');
          Object.assign(info, { active: true, engine: 'sqlite', schemaVersion: store.schemaVersion(), lastSavedAt: store.getMeta('last_saved_at') ?? undefined, migratedAt: store.getMeta('migrated_at') ?? undefined });
          return { store, data: opts.data, info };
        } catch (err) {
          reimportReason = `The database could not be upgraded in place (${(err as Error).message}); it was backed up and rebuilt from the JSON file.`;
        }
      } else {
        // The JSON file was changed without the database (e.g. an older app
        // version ran after a rollback, or the app stopped mid-save).
        reimportReason = 'The JSON file was changed since the database was last saved (for example by an older version of the app); the database was backed up and rebuilt from the JSON file.';
      }
      try {
        const copy = path.join(opts.dir, BACKUP_DIR, `myzone.db.pre-reimport.${stamp(now())}.db`);
        fs.mkdirSync(path.dirname(copy), { recursive: true });
        store.backupTo(copy);
        store.close();
        moveDbFiles(final, `${copy}.replaced`);
      } catch (err) {
        try { store.close(); } catch { /* ignore */ }
        info.reason = `Could not back up the database before rebuilding it (${(err as Error).message}). The app keeps using its JSON file.`;
        return { store: null, data: opts.data, info };
      }
    }
  }
  const { report, reportFile, store } = migrateLegacy({ ...opts, now, reason: reimportReason ?? 'first start with the database' });
  info.reportFile = reportFile;
  if (!store) {
    info.reason = `Moving your data into the database did not pass its checks (${report.error}). Nothing was changed; the app keeps using its JSON file.`;
    return { store: null, data: opts.data, info };
  }
  Object.assign(info, {
    active: true, engine: 'sqlite', schemaVersion: store.schemaVersion(), migratedNow: true, migratedAt: store.getMeta('migrated_at') ?? undefined,
    lastSavedAt: store.getMeta('last_saved_at') ?? undefined, ...(reimportReason ? { reimported: true, reason: reimportReason } : {}),
  });
  return { store, data: opts.data, info };
}
