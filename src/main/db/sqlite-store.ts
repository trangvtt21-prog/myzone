// SQLite database for the Windows app, using the SQLite engine built into
// Electron's Node (node:sqlite): no native add-on to compile or ship.
//
// The app still works on one in-memory document (AppData) through the same
// actions and reducer as before; this store persists that document as rows in
// proper tables, writing only the rows that changed, in one transaction.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync as DatabaseSyncType, StatementSync } from 'node:sqlite';
import { TABLES, canonicalJson, fromRows, rowKey, toRows, type DocumentMeta, type Row, type RowSet, type TableName } from '@shared/storage/rows';
import type { AppData } from '@shared/types';
import { checkRows } from '@shared/storage/integrity';
import type { IntegrityReport } from '@shared/ipc';
import { SQL_MIGRATIONS, TABLE_SPEC, checksum } from './schema';

// Loaded lazily so the rest of the app still starts if SQLite is unavailable.
const loadSqlite = (): typeof import('node:sqlite') => {
  const mod = process.getBuiltinModule?.('node:sqlite') as typeof import('node:sqlite') | undefined;
  if (!mod) throw new Error('SQLite is not available in this runtime');
  return mod;
};

export const DB_FILE = 'myzone.db';

/** The database was written by a newer app version: leave it alone. */
export class NewerDatabaseError extends Error {}

type SqlValue = string | number | null;

export type { IntegrityReport };

export class SqliteStore {
  readonly db: DatabaseSyncType;
  /** last saved signature of every row, per table, to write only what changed */
  private saved = new Map<TableName, Map<string, string>>();
  private savedMeta = '';
  private stmts = new Map<string, StatementSync>();
  readonly repos: Repositories;
  /** When on, every saved change is also queued in sync_outbox (same transaction). */
  captureChanges = false;

  constructor(readonly file: string, readonly now: () => Date = () => new Date()) {
    const { DatabaseSync } = loadSqlite();
    this.db = new DatabaseSync(file);
    try {
      this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
      this.migrate();
    } catch (err) {
      try { this.db.close(); } catch { /* ignore */ }
      throw err;
    }
    this.repos = makeRepositories(this);
  }

  static available(): boolean {
    try { loadSqlite(); return true; } catch { return false; }
  }

  quickCheck(): boolean {
    const r = this.db.prepare('PRAGMA quick_check').all() as { quick_check: string }[];
    return r.length === 1 && r[0].quick_check === 'ok';
  }

  close() {
    try { this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { /* ignore */ }
    this.db.close();
  }

  private stmt(sql: string): StatementSync {
    let s = this.stmts.get(sql);
    if (!s) { s = this.db.prepare(sql); this.stmts.set(sql, s); }
    return s;
  }

  /** Run `fn` in one transaction; everything is rolled back if it throws. */
  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const r = fn();
      this.db.exec('COMMIT');
      return r;
    } catch (err) {
      try { this.db.exec('ROLLBACK'); } catch { /* already rolled back */ }
      throw err;
    }
  }

  // ---------------- schema migrations ----------------

  private migrate() {
    this.db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, checksum TEXT NOT NULL, applied_at TEXT NOT NULL)');
    const known = Math.max(...SQL_MIGRATIONS.map((m) => m.id));
    const existingTop = (this.db.prepare('SELECT MAX(id) AS v FROM schema_migrations').get() as { v: number | null }).v ?? 0;
    if (existingTop > known) throw new NewerDatabaseError(`This database was made by a newer version of the app (database version ${existingTop}).`);
    const applied = new Map((this.db.prepare('SELECT id, checksum FROM schema_migrations').all() as { id: number; checksum: string }[]).map((r) => [r.id, r.checksum]));
    for (const m of SQL_MIGRATIONS) {
      const sum = checksum(m);
      if (applied.has(m.id)) {
        if (applied.get(m.id) !== sum) throw new Error(`Database migration ${m.id} (${m.name}) does not match the one applied earlier`);
        continue;
      }
      this.transaction(() => {
        this.db.exec(m.sql);
        this.db.prepare('INSERT INTO schema_migrations (id, name, checksum, applied_at) VALUES (?, ?, ?, ?)').run(m.id, m.name, sum, this.now().toISOString());
      });
    }
  }

  schemaVersion(): number {
    return (this.db.prepare('SELECT MAX(id) AS v FROM schema_migrations').get() as { v: number }).v;
  }

  appliedMigrations(): { id: number; name: string; applied_at: string }[] {
    return this.db.prepare('SELECT id, name, applied_at FROM schema_migrations ORDER BY id').all() as never;
  }

  // ---------------- meta ----------------

  getMeta(key: string): string | null {
    const r = this.stmt('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined;
    return r?.value ?? null;
  }

  setMeta(key: string, value: string) {
    this.stmt('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  isEmpty(): boolean {
    return this.getMeta('document') === null;
  }

  // ---------------- read ----------------

  readRows(): { rows: RowSet; meta: DocumentMeta } {
    const rows = {} as RowSet;
    for (const t of TABLES) {
      const spec = TABLE_SPEC[t];
      const list = this.db.prepare(`SELECT id, uuid, position, created_at, updated_at, deleted_at, data, ${spec.cols.map(q).join(', ')} FROM ${t}`).all() as Record<string, SqlValue>[];
      rows[t] = list.map((r) => ({
        id: String(r.id), uuid: String(r.uuid), position: Number(r.position),
        created_at: r.created_at as string | null, updated_at: r.updated_at as string | null, deleted_at: r.deleted_at as string | null,
        cols: Object.fromEntries(spec.cols.map((c) => [c, r[c] ?? null])),
        data: JSON.parse(String(r.data)),
      }));
    }
    const metaText = this.getMeta('document');
    const meta: DocumentMeta = metaText ? JSON.parse(metaText) : { schemaVersion: 0, extras: {} };
    return { rows, meta };
  }

  load(): AppData {
    const { rows, meta } = this.readRows();
    this.remember(rows, meta);
    return fromRows(rows, meta);
  }

  /** A repository changed rows directly: make the next save() compare them again. */
  markStale(table: TableName, id: string) {
    const m = this.saved.get(table);
    if (!m) return;
    for (const k of m.keys()) if (k === id || k.endsWith(`:${id}`)) m.set(k, '\u0000stale');
  }

  private remember(rows: RowSet, meta: DocumentMeta) {
    this.saved.clear();
    for (const t of TABLES) this.saved.set(t, new Map(rows[t].map((r) => [rowKey(t, r), signature(r)])));
    this.savedMeta = JSON.stringify(meta);
  }

  // ---------------- write ----------------

  /**
   * Save the document: rows that changed are upserted (their `version` goes up
   * by one), rows that disappeared are deleted, all in one transaction.
   * Returns how many rows were written.
   */
  save(data: AppData, extraMeta: Record<string, string> = {}, opts: { capture?: boolean; inTransaction?: () => void } = {}): { upserted: number; deleted: number } {
    const capture = opts.capture ?? this.captureChanges;
    const { rows, meta } = toRows(data);
    const at = this.now().toISOString();
    const plan: { t: TableName; upsert: Row[]; remove: string[] }[] = [];
    for (const t of TABLES) {
      const before = this.saved.get(t) ?? new Map<string, string>();
      const seen = new Set<string>();
      const upsert: Row[] = [];
      for (const r of rows[t]) {
        const k = rowKey(t, r);
        if (seen.has(k)) throw new Error(`Duplicate ${t} id "${r.id}"`);
        seen.add(k);
        if (before.get(k) !== signature(r)) upsert.push(r);
      }
      const remove = [...before.keys()].filter((k) => !seen.has(k));
      plan.push({ t, upsert, remove });
    }
    const metaText = JSON.stringify(meta);
    let upserted = 0;
    let deleted = 0;
    this.transaction(() => {
      // Children first for deletes, parents first for inserts (foreign keys).
      for (const { t, remove } of [...plan].reverse()) for (const k of remove) { if (capture) this.queueDelete(t, k, at); this.deleteRow(t, k); deleted++; }
      for (const { t, upsert } of plan) for (const r of upsert) {
        this.upsertRow(t, r, at);
        if (capture && t !== 'migration_log') this.queue(t, rowKey(t, r), r.uuid, r.id, scopeOf(t, r.cols), at);
        upserted++;
      }
      opts.inTransaction?.();
      if (metaText !== this.savedMeta) this.setMeta('document', metaText);
      this.setMeta('last_saved_at', at);
      for (const [k, v] of Object.entries(extraMeta)) this.setMeta(k, v);
    });
    // Only after a successful commit.
    for (const { t, upsert, remove } of plan) {
      const m = this.saved.get(t) ?? new Map<string, string>();
      for (const k of remove) m.delete(k);
      for (const r of upsert) m.set(rowKey(t, r), signature(r));
      this.saved.set(t, m);
    }
    this.savedMeta = metaText;
    return { upserted, deleted };
  }

  /** Replace everything (used for imports); still one transaction. */
  replaceAll(data: AppData, extraMeta: Record<string, string> = {}) {
    this.transaction(() => {
      for (const t of [...TABLES].reverse()) this.db.exec(`DELETE FROM ${t}`);
      this.db.exec("DELETE FROM meta WHERE key = 'document'");
    });
    this.saved.clear();
    this.savedMeta = '';
    return this.save(data, extraMeta);
  }

  private upsertRow(t: TableName, r: Row, at: string) {
    const spec = TABLE_SPEC[t];
    const cols = ['id', 'uuid', 'position', 'created_at', 'updated_at', 'deleted_at', 'row_updated_at', 'data', ...spec.cols.filter((c) => c !== 'id')];
    const values: SqlValue[] = [r.id, r.uuid, r.position, r.created_at, r.updated_at, r.deleted_at, at, JSON.stringify(r.data), ...spec.cols.filter((c) => c !== 'id').map((c) => toSql(r.cols[c]))];
    const updates = cols.filter((c) => !spec.pk.includes(c)).map((c) => `${q(c)} = excluded.${q(c)}`);
    const sql = `INSERT INTO ${t} (${cols.map(q).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})
      ON CONFLICT (${spec.pk.map(q).join(', ')}) DO UPDATE SET ${updates.join(', ')}, version = ${t}.version + 1`;
    this.stmt(sql).run(...values);
  }

  /** Queue a row for the cloud (a newer change replaces an older queued one). */
  queue(t: TableName, key: string, uuid: string, localId: string, scope: string | null, at: string) {
    this.stmt(`INSERT INTO sync_outbox (table_name, row_key, uuid, local_id, scope, op_id, queued_at) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (table_name, row_key) DO UPDATE SET uuid = excluded.uuid, op_id = excluded.op_id, queued_at = excluded.queued_at,
      attempts = 0, next_attempt_at = NULL, last_error = NULL`).run(t, key, uuid, localId, scope, randomUUID(), at);
  }

  private queueDelete(t: TableName, key: string, at: string) {
    if (t === 'migration_log') return;
    const spec = TABLE_SPEC[t];
    const parts = spec.pk.length === 2 ? splitKey(key) : [key];
    const r = this.stmt(`SELECT uuid, id FROM ${t} WHERE ${spec.pk.map((c) => `${q(c)} = ?`).join(' AND ')}`).get(...parts) as { uuid: string; id: string } | undefined;
    if (r) this.queue(t, key, r.uuid, r.id, spec.pk.length === 2 ? parts[0] : null, at);
  }

  private deleteRow(t: TableName, key: string) {
    const spec = TABLE_SPEC[t];
    const parts = spec.pk.length === 2 ? splitKey(key) : [key];
    this.stmt(`DELETE FROM ${t} WHERE ${spec.pk.map((c) => `${q(c)} = ?`).join(' AND ')}`).run(...parts);
  }

  // ---------------- checks, backups ----------------

  counts(): IntegrityReport['counts'] {
    const out = {} as IntegrityReport['counts'];
    for (const t of TABLES) {
      const r = this.db.prepare(`SELECT COUNT(*) AS total, SUM(deleted_at IS NOT NULL) AS deleted FROM ${t}`).get() as { total: number; deleted: number | null };
      out[t] = { total: r.total, deleted: r.deleted ?? 0 };
    }
    return out;
  }

  /**
   * Database integrity: SQLite's own checks, foreign keys, valid JSON, that the
   * typed columns agree with the stored objects, relationships, dates and
   * (optionally) that library files exist where their records say.
   */
  integrityCheck(opts: { libraryRoot?: string } = {}): IntegrityReport {
    const errors: string[] = [];
    const warnings: string[] = [];
    const ic = this.db.prepare('PRAGMA integrity_check').all() as { integrity_check: string }[];
    if (ic.length !== 1 || ic[0].integrity_check !== 'ok') errors.push(`SQLite integrity check: ${ic.map((r) => r.integrity_check).join('; ')}`);
    const fk = this.db.prepare('PRAGMA foreign_key_check').all() as { table: string; rowid: number; parent: string }[];
    for (const f of fk) errors.push(`Broken link in ${f.table} (row ${f.rowid}) to ${f.parent}`);
    let invalidJson = false;
    for (const t of TABLES) {
      const bad = this.db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE NOT json_valid(data)`).get() as { n: number };
      if (bad.n) { invalidJson = true; errors.push(`${bad.n} row(s) in ${t} hold invalid JSON`); }
    }
    if (!invalidJson) {
      const rows = this.readRows().rows;
      const r = checkRows(rows);
      errors.push(...r.errors);
      warnings.push(...r.warnings);
    }
    const each = (sql: string) => this.db.prepare(sql).all() as Record<string, string | null>[];
    // File references (library files stay outside the database)
    if (opts.libraryRoot) {
      const root = path.resolve(opts.libraryRoot);
      for (const d of each('SELECT id, rel_path, size, deleted_at FROM documents')) {
        if (d.deleted_at) continue;
        const rel = String(d.rel_path ?? '');
        const parts = rel.split('/');
        if (!rel || parts.some((p) => p === '..' || p === '' || p === '.') || path.isAbsolute(rel)) continue; // reported above
        const abs = path.join(root, ...parts);
        try {
          const st = fs.statSync(abs);
          if (Number(d.size) !== st.size) warnings.push(`Library file ${rel} changed size since it was recorded`);
        } catch { warnings.push(`Library file is missing: ${rel}`); }
      }
    }
    return { ok: errors.length === 0, errors, warnings, counts: this.counts(), checkedAt: this.now().toISOString() };
  }

  /** Consistent copy of the whole database while it is in use (VACUUM INTO). Never overwrites. */
  backupTo(file: string): string {
    if (fs.existsSync(file)) throw new Error('A file with that name already exists');
    this.db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    // Verify the copy opens and passes SQLite's own check.
    const { DatabaseSync } = loadSqlite();
    const copy = new DatabaseSync(file, { readOnly: true });
    try {
      const r = copy.prepare('PRAGMA integrity_check').get() as { integrity_check: string };
      if (r.integrity_check !== 'ok') throw new Error('The backup copy failed its integrity check');
    } finally { copy.close(); }
    return file;
  }

  /** Same content as `data`? (canonical comparison, ignores key order) */
  matches(data: AppData): boolean {
    const { rows, meta } = this.readRows();
    return canonicalJson(fromRows(rows, meta)) === canonicalJson(data);
  }
}

const q = (c: string) => `"${c}"`;
const toSql = (v: unknown): SqlValue => (v === undefined || v === null ? null : typeof v === 'boolean' ? (v ? 1 : 0) : (v as SqlValue));
export function scopeOf(t: TableName, cols: Row['cols']): string | null {
  switch (t) {
    case 'categories': case 'folders': return String(cols.kind);
    case 'milestones': return String(cols.goal_id);
    case 'habit_logs': return String(cols.habit_id);
    default: return null;
  }
}
const signature = (r: Row) => JSON.stringify([r.uuid, r.position, r.cols, r.data]);
/** "kind:id" / "goal:id" keys; the first part never contains ':' for kinds, ids may. */
function splitKey(k: string): [string, string] {
  const i = k.indexOf(':');
  return [k.slice(0, i), k.slice(i + 1)];
}

// ---------------- repositories ----------------

export interface Repository<T = Record<string, unknown>> {
  readonly table: TableName;
  get(id: string, scope?: string): (T & { _uuid: string; _version: number }) | null;
  list(opts?: { includeDeleted?: boolean; scope?: string }): T[];
  count(opts?: { includeDeleted?: boolean; scope?: string }): number;
  /** Soft delete: sets deletedAt in the stored object and deleted_at, bumps the version. */
  softDelete(id: string, at: string, scope?: string): boolean;
  /** Recovery of a soft-deleted row. */
  restore(id: string, scope?: string): boolean;
}

export type Repositories = Record<'goals' | 'categories' | 'milestones' | 'tasks' | 'habits' | 'habitLogs' | 'events' | 'notes' | 'folders' | 'documents', Repository>;

function makeRepositories(store: SqliteStore): Repositories {
  const repo = (table: TableName): Repository => {
    const spec = TABLE_SPEC[table];
    const scopeCol = spec.pk.length === 2 ? spec.pk[0] : null;
    const where = (scope?: string) => (scopeCol && scope !== undefined ? { sql: ` AND ${q(scopeCol)} = ?`, args: [scope] } : { sql: '', args: [] as string[] });
    const soft = table !== 'habit_logs' && table !== 'migration_log';
    return {
      table,
      get(id, scope) {
        const w = where(scope);
        const r = store.db.prepare(`SELECT data, uuid, version FROM ${table} WHERE id = ?${w.sql}`).get(id, ...w.args) as { data: string; uuid: string; version: number } | undefined;
        return r ? { ...JSON.parse(r.data), _uuid: r.uuid, _version: r.version } : null;
      },
      list(opts = {}) {
        const w = where(opts.scope);
        const del = opts.includeDeleted || !soft ? '' : ' AND deleted_at IS NULL';
        return (store.db.prepare(`SELECT data FROM ${table} WHERE 1 = 1${w.sql}${del} ORDER BY position`).all(...w.args) as { data: string }[]).map((r) => JSON.parse(r.data));
      },
      count(opts = {}) {
        const w = where(opts.scope);
        const del = opts.includeDeleted || !soft ? '' : ' AND deleted_at IS NULL';
        return (store.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE 1 = 1${w.sql}${del}`).get(...w.args) as { n: number }).n;
      },
      softDelete(id, at, scope) {
        if (!soft) throw new Error(`${table} rows are not soft-deleted`);
        const w = where(scope);
        const done = store.transaction(() => Number(store.db.prepare(`UPDATE ${table} SET data = json_set(data, '$.deletedAt', ?), deleted_at = ?, version = version + 1, row_updated_at = ? WHERE id = ?${w.sql} AND deleted_at IS NULL`).run(at, at, store.now().toISOString(), id, ...w.args).changes) > 0);
        store.markStale(table, id);
        return done;
      },
      restore(id, scope) {
        if (!soft) throw new Error(`${table} rows are not soft-deleted`);
        const w = where(scope);
        const done = store.transaction(() => Number(store.db.prepare(`UPDATE ${table} SET data = json_remove(data, '$.deletedAt'), deleted_at = NULL, version = version + 1, row_updated_at = ? WHERE id = ?${w.sql} AND deleted_at IS NOT NULL`).run(store.now().toISOString(), id, ...w.args).changes) > 0);
        store.markStale(table, id);
        return done;
      },
    };
  };
  return {
    goals: repo('goals'), categories: repo('categories'), milestones: repo('milestones'), tasks: repo('tasks'), habits: repo('habits'),
    habitLogs: repo('habit_logs'), events: repo('events'), notes: repo('notes'), folders: repo('folders'), documents: repo('documents'),
  };
}
