// @vitest-environment node
// Phase 4: SQLite database, repositories, safe legacy migration, DataService
// dual-write, rollback, and a migration test on a copy of real user data.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fixture from './fixtures/v1-data.json';
import { richData } from './helpers/rich-data';

vi.mock('electron-store', () => {
  class FileStore {
    path: string;
    constructor(opts: { name: string; cwd: string; defaults: Record<string, unknown> }) {
      this.path = path.join(opts.cwd, `${opts.name}.json`);
      if (!fs.existsSync(this.path)) fs.writeFileSync(this.path, JSON.stringify(opts.defaults ?? {}));
      JSON.parse(fs.readFileSync(this.path, 'utf8'));
    }
    get store() { return JSON.parse(fs.readFileSync(this.path, 'utf8')); }
    set store(v: Record<string, unknown>) { fs.writeFileSync(this.path, JSON.stringify(v, null, '\t')); }
  }
  return { default: FileStore };
});

const { DataService } = await import('../../src/main/data-service');
const { SqliteStore, DB_FILE } = await import('../../src/main/db/sqlite-store');
const { migrateLegacy, openDatabase, MIRROR_KEY } = await import('../../src/main/db/database');
const { toRows, fromRows, canonicalJson, collectionCounts, stableUuid, isUuid, TABLES } = await import('../../src/shared/storage/rows');
const { migrateAndValidate } = await import('../../src/shared/migrations');
const { appDataSchema, SCHEMA_VERSION } = await import('../../src/shared/schema');
const { createEmptyData } = await import('../../src/shared/defaults');
const tools = await import('../../src/main/db/db-tools');

const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const at = '2026-12-14T10:00:00.000Z';
let dir: string;
const dataFile = () => path.join(dir, 'myzone-data.json');
const writeJson = (d: unknown) => fs.writeFileSync(dataFile(), JSON.stringify(d, null, '\t'));
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'myzone-db-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

describe('rows mapping (shared by SQLite and IndexedDB)', () => {
  it('round-trips the rich dataset exactly, key order included', () => {
    const d = richData();
    expect(appDataSchema.safeParse(d).success).toBe(true);
    const { rows, meta } = toRows(d);
    const back = fromRows(rows, meta);
    expect(JSON.stringify(back)).toBe(JSON.stringify(d));
  });

  it('gives every row a stable UUID; UUID ids are kept as they are', () => {
    const a = toRows(richData()).rows;
    const b = toRows(richData()).rows;
    for (const t of TABLES) {
      expect(a[t].map((r) => r.uuid)).toEqual(b[t].map((r) => r.uuid));
      expect(new Set(a[t].map((r) => r.uuid)).size).toBe(a[t].length);
      a[t].forEach((r) => expect(isUuid(r.uuid)).toBe(true));
    }
    const u = '1b4e28ba-2fa1-41d2-883f-0016d3cca427';
    expect(stableUuid('goals', u, u)).toBe(u);
    // Milestone ids repeat across goals but their UUIDs do not.
    const m = a.milestones.filter((r) => r.id === 'm1');
    expect(new Set(m.map((r) => r.uuid)).size).toBe(m.length);
  });
});

describe('SqliteStore', () => {
  it('applies versioned migrations once, records checksums, and refuses newer databases', () => {
    const file = path.join(dir, 'a.db');
    const s = new SqliteStore(file);
    expect(s.schemaVersion()).toBe(4);
    expect(s.appliedMigrations().map((m) => m.name)).toEqual(['initial schema', 'sync bookkeeping', 'progress history, deleted-item history, reviews', 'countdowns']);
    s.close();
    const s2 = new SqliteStore(file); // re-open: nothing re-applied
    expect(s2.appliedMigrations()).toHaveLength(4);
    s2.db.exec("INSERT INTO schema_migrations (id, name, checksum, applied_at) VALUES (99, 'future', 'x', 'now')");
    s2.close();
    expect(() => new SqliteStore(file)).toThrow(/newer version/);
  });

  it('detects an edited migration', () => {
    const file = path.join(dir, 'a.db');
    const s = new SqliteStore(file);
    s.db.exec("UPDATE schema_migrations SET checksum = 'tampered' WHERE id = 1");
    s.close();
    expect(() => new SqliteStore(file)).toThrow(/does not match/);
  });

  it('saves and loads the rich dataset losslessly in real tables', () => {
    const s = new SqliteStore(path.join(dir, 'a.db'));
    const d = richData();
    s.save(d);
    expect(JSON.stringify(s.load())).toBe(JSON.stringify(d));
    expect((s.db.prepare('SELECT COUNT(*) AS n FROM tasks').get() as { n: number }).n).toBe(d.tasks.length);
    expect((s.db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE goal_id = 'goal-1'").get() as { n: number }).n).toBe(d.tasks.filter((t) => t.goalId === 'goal-1').length);
    expect((s.db.prepare('SELECT COUNT(*) AS n FROM habit_logs').get() as { n: number }).n).toBe(collectionCounts(d).habitLogs);
    const ok = s.integrityCheck();
    expect(ok.errors).toEqual([]);
    expect(ok.warnings.some((w) => w.includes('gcat-missing'))).toBe(true);
    s.close();
  });

  it('writes only changed rows and bumps their version', () => {
    const s = new SqliteStore(path.join(dir, 'a.db'));
    const d = richData();
    s.save(d);
    expect(s.save(d)).toEqual({ upserted: 0, deleted: 0 });
    const next = clone(d);
    next.tasks[3].title = 'Changed';
    next.notes.splice(0, 1);
    const r = s.save(next);
    expect(r.deleted).toBe(1);
    expect(r.upserted).toBeGreaterThanOrEqual(1);
    const v = s.db.prepare("SELECT version FROM tasks WHERE id = 'task-3'").get() as { version: number };
    expect(v.version).toBe(2);
    expect((s.db.prepare("SELECT version FROM tasks WHERE id = 'task-4'").get() as { version: number }).version).toBe(1);
    expect(JSON.stringify(s.load())).toBe(JSON.stringify(next));
    s.close();
  });

  it('rolls back the whole save when any row fails (transactions)', () => {
    const s = new SqliteStore(path.join(dir, 'a.db'));
    const d = richData();
    s.save(d);
    const bad = clone(d);
    bad.goals[0].title = 'Should not be saved';
    bad.documents[0].storageStatus = 'BROKEN' as never; // violates the CHECK constraint
    expect(() => s.save(bad)).toThrow();
    expect(s.load().goals[0].title).toBe(d.goals[0].title);
    // The cache was not updated, so a good save afterwards still writes the goal.
    const good = clone(d);
    good.goals[0].title = 'Saved';
    s.save(good);
    expect(s.load().goals[0].title).toBe('Saved');
    s.close();
  });

  it('removes milestones and habit logs together with their goal / habit', () => {
    const s = new SqliteStore(path.join(dir, 'a.db'));
    const d = richData();
    s.save(d);
    const next = clone(d);
    next.goals = next.goals.filter((g) => g.id !== 'goal-5');
    next.habits = next.habits.filter((h) => h.id !== 'habit-3');
    s.save(next);
    expect((s.db.prepare("SELECT COUNT(*) AS n FROM milestones WHERE goal_id = 'goal-5'").get() as { n: number }).n).toBe(0);
    expect((s.db.prepare("SELECT COUNT(*) AS n FROM habit_logs WHERE habit_id = 'habit-3'").get() as { n: number }).n).toBe(0);
    expect(s.integrityCheck().ok).toBe(true);
    s.close();
  });

  it('finds damage: broken JSON, bad dates, foreign keys, missing library files', () => {
    const lib = path.join(dir, 'lib');
    fs.mkdirSync(path.join(lib, 'Study'), { recursive: true });
    fs.writeFileSync(path.join(lib, 'Study', 'File 1.docx'), 'x'.repeat(1001));
    const s = new SqliteStore(path.join(dir, 'a.db'));
    s.save(richData());
    const r = s.integrityCheck({ libraryRoot: lib });
    expect(r.ok).toBe(true);
    expect(r.warnings.filter((w) => w.startsWith('Library file is missing')).length).toBeGreaterThan(5);
    expect(r.warnings.some((w) => w.includes('File 1.docx'))).toBe(false);
    s.db.exec('PRAGMA foreign_keys = OFF');
    s.db.exec("UPDATE tasks SET created_at = 'not a date' WHERE id = 'task-1'");
    s.db.exec("INSERT INTO milestones (id, uuid, position, row_updated_at, data, goal_id) VALUES ('mx', 'u-x', 0, 'now', '{}', 'no-such-goal')");
    s.db.exec("UPDATE notes SET deleted_at = '2026-01-01T00:00:00.000Z' WHERE id = 'note-1'");
    const bad = s.integrityCheck();
    expect(bad.ok).toBe(false);
    expect(bad.errors.join('\n')).toMatch(/task-1: created_at/);
    expect(bad.errors.join('\n')).toMatch(/Broken link in milestones/);
    expect(bad.errors.join('\n')).toMatch(/notes: deleted_at column out of step/);
    s.close();
  });

  it('makes a verified backup copy with VACUUM INTO and never overwrites', () => {
    const s = new SqliteStore(path.join(dir, 'a.db'));
    s.save(richData());
    const copy = path.join(dir, 'copy.db');
    s.backupTo(copy);
    expect(() => s.backupTo(copy)).toThrow(/already exists/);
    const c = new SqliteStore(copy);
    expect(JSON.stringify(c.load())).toBe(JSON.stringify(s.load()));
    c.close();
    s.close();
  });
});

describe('repositories', () => {
  it('cover every entity, list/count, soft delete and recovery', () => {
    const s = new SqliteStore(path.join(dir, 'a.db'));
    const d = richData();
    s.save(d);
    const r = s.repos;
    expect(r.goals.count({ includeDeleted: true })).toBe(d.goals.length);
    expect(r.goals.count()).toBe(d.goals.filter((g) => !g.deletedAt).length);
    expect(r.categories.count({ scope: 'task' })).toBe(d.categories.length);
    expect(r.milestones.list({ scope: 'goal-3', includeDeleted: true }).map((m) => m.id)).toEqual(d.goals[3].milestones.map((m) => m.id));
    expect(r.habitLogs.count({ scope: 'habit-1' })).toBe(d.habits[1].checkIns.length);
    expect(r.folders.count({ scope: 'document' })).toBe(2);
    expect(r.documents.get('doc-1')?.name).toBe('File 1.docx');
    expect(r.events.get('event-1')?._version).toBe(1);
    expect(r.notes.list().length + d.notes.filter((n) => n.deletedAt).length).toBe(d.notes.length);

    expect(r.tasks.softDelete('task-2', at)).toBe(true);
    expect(r.tasks.softDelete('task-2', at)).toBe(false); // already deleted
    expect(r.tasks.get('task-2')?.deletedAt).toBe(at);
    expect(r.tasks.get('task-2')?._version).toBe(2);
    expect(r.tasks.list().some((t) => t.id === 'task-2')).toBe(false);
    expect(r.tasks.restore('task-2')).toBe(true);
    expect(r.tasks.get('task-2')?.deletedAt).toBeUndefined();
    expect(r.milestones.softDelete('m1', at, 'goal-3')).toBe(true);
    expect(r.milestones.get('m1', 'goal-3')?.deletedAt).toBe(at);
    expect(r.milestones.get('m1', 'goal-2')?.deletedAt).toBeUndefined();
    expect(() => r.habitLogs.softDelete('0', at, 'habit-1')).toThrow();
    expect(s.integrityCheck().ok).toBe(true);
    // The document read back reflects repository changes, and a later full save keeps them consistent.
    const loaded = s.load();
    expect(loaded.goals[3].milestones.find((m) => m.id === 'm1')?.deletedAt).toBe(at);
    s.close();
  });
});

describe('safe legacy migration', () => {
  it('backs up, imports into a temp file, validates, compares, then puts the db in place', () => {
    const d = richData();
    writeJson(d);
    const before = sha(fs.readFileSync(dataFile()));
    const { report, reportFile, store } = migrateLegacy({ dir, jsonFile: dataFile(), data: d });
    expect(report.ok).toBe(true);
    expect(store).not.toBeNull();
    expect(report.checks.every((c) => c.ok)).toBe(true);
    expect(report.checks.map((c) => c.name)).toEqual(expect.arrayContaining(['Row counts match', 'Data read back from the database equals the original', 'Original data file is unchanged']));
    expect(report.databaseCounts).toEqual(report.expectedCounts);
    expect(sha(fs.readFileSync(dataFile()))).toBe(before);
    expect(sha(fs.readFileSync(path.join(dir, 'backups', report.backupFile!)))).toBe(before);
    expect(fs.existsSync(path.join(dir, 'backups', reportFile))).toBe(true);
    expect(fs.readdirSync(dir).filter((f) => f.includes('.importing-'))).toEqual([]);
    expect(store!.getMeta(MIRROR_KEY)).toBe(sha(canonicalJson(d)));
    store!.close();
  });

  it('leaves no database and keeps JSON when validation fails', () => {
    const d = richData();
    d.documents[0].storageStatus = 'BROKEN' as never;
    writeJson(d);
    const { report, store } = migrateLegacy({ dir, jsonFile: dataFile(), data: d });
    expect(report.ok).toBe(false);
    expect(store).toBeNull();
    expect(fs.existsSync(path.join(dir, DB_FILE))).toBe(false);
    expect(fs.readdirSync(dir).filter((f) => f.includes('.importing-'))).toEqual([]);
  });

  it('openDatabase moves a damaged database aside and rebuilds it from JSON', () => {
    const d = richData();
    writeJson(d);
    fs.writeFileSync(path.join(dir, DB_FILE), 'this is not a database');
    const { store, info } = openDatabase({ dir, jsonFile: dataFile(), data: d });
    expect(info.active).toBe(true);
    expect(info.reimported).toBe(true);
    expect(fs.readdirSync(path.join(dir, 'backups')).some((f) => f.startsWith('myzone.db.damaged.'))).toBe(true);
    expect(JSON.stringify(store!.load())).toBe(JSON.stringify(d));
    store!.close();
  });
});

describe('DataService with the database', () => {
  it('migrates on first start, then loads from SQLite and keeps the JSON mirror current', () => {
    writeJson(richData());
    const ds = new DataService(dir);
    const st = ds.snapshot().status!.database!;
    expect(st).toMatchObject({ active: true, engine: 'sqlite', migratedNow: true });
    ds.dispatch({ type: 'task/toggle', id: 'task-1', at });
    ds.dispatch({ type: 'goal/delete', id: 'goal-1', at });
    ds.dispose();

    const json = JSON.parse(fs.readFileSync(dataFile(), 'utf8'));
    expect(json.tasks.find((t: { id: string }) => t.id === 'task-1').completed).toBe(true);
    const ds2 = new DataService(dir);
    expect(ds2.snapshot().status!.database).toMatchObject({ active: true, engine: 'sqlite' });
    expect(ds2.snapshot().status!.database!.migratedNow).toBeUndefined();
    expect(ds2.current.tasks.find((t) => t.id === 'task-1')!.completed).toBe(true);
    expect(ds2.current.goals.find((g) => g.id === 'goal-1')!.deletedAt).toBe(at);
    expect(canonicalJson(ds2.current)).toBe(canonicalJson(json));
    // Recovery of the soft-deleted goal goes through the same actions.
    ds2.dispatch({ type: 'goal/restore', id: 'goal-1', at });
    ds2.flush();
    expect(ds2.database!.repos.goals.get('goal-1')!.deletedAt).toBeUndefined();
    ds2.dispose();
  });

  it('rollback: an older version edits the JSON file; the next start backs up the db and re-imports', () => {
    writeJson(richData());
    new DataService(dir).dispose();
    // Simulate v1.3.0 running after a rollback: it only knows the JSON file.
    const json = JSON.parse(fs.readFileSync(dataFile(), 'utf8'));
    json.tasks[0].title = 'Edited by the older version';
    writeJson(json);
    const ds = new DataService(dir);
    const st = ds.snapshot().status!.database!;
    expect(st.reimported).toBe(true);
    expect(ds.current.tasks[0].title).toBe('Edited by the older version');
    const backups = fs.readdirSync(path.join(dir, 'backups'));
    expect(backups.some((f) => /^myzone\.db\.pre-reimport\..+\.db$/.test(f))).toBe(true);
    ds.dispose();
  });

  it('can be turned off (JSON only), as before', () => {
    writeJson(richData());
    const ds = new DataService(dir, { database: false });
    expect(ds.database).toBeNull();
    ds.dispose();
    expect(fs.existsSync(path.join(dir, DB_FILE))).toBe(false);
  });

  it('a fresh install gets a database straight away', () => {
    const ds = new DataService(dir);
    expect(ds.snapshot().status!.database!.active).toBe(true);
    expect(ds.current.schemaVersion).toBe(SCHEMA_VERSION);
    ds.dispose();
  });

  it('does not open the database for read-only (newer) data', () => {
    writeJson({ ...createEmptyData(), schemaVersion: SCHEMA_VERSION + 1 });
    const ds = new DataService(dir);
    expect(ds.snapshot().status!.readOnly).toBe(true);
    expect(ds.database).toBeNull();
    expect(fs.existsSync(path.join(dir, DB_FILE))).toBe(false);
    ds.dispose();
  });

  it('v1 file: schema migration and database migration both keep verified copies of the untouched original', () => {
    const original = JSON.stringify(fixture, null, 2);
    fs.writeFileSync(dataFile(), original);
    const ds = new DataService(dir);
    expect(ds.snapshot().status!.database!.active).toBe(true);
    const backups = fs.readdirSync(path.join(dir, 'backups'));
    const pre = backups.find((f) => f.includes('pre-migration.v1'))!;
    expect(fs.readFileSync(path.join(dir, 'backups', pre), 'utf8')).toBe(original);
    expect(backups.some((f) => f.includes('pre-database.v6'))).toBe(true);
    expect(collectionCounts(ds.database!.load())).toEqual(collectionCounts(migrateAndValidate(JSON.parse(original), at).data));
    ds.dispose();
  });
});

describe('Settings database tools', () => {
  it('details, check, verified backup, export copy, and restore from a copy', () => {
    writeJson(richData());
    const ds = new DataService(dir);
    const details = tools.databaseDetails(ds);
    expect(details.info.active).toBe(true);
    expect(details.migrations.map((m) => m.id)).toEqual([1, 2, 3, 4]);
    expect(details.counts.goals.total).toBe(20);
    expect(details.sizeBytes).toBeGreaterThan(0);
    expect(tools.checkDatabase(ds, null).ok).toBe(true);

    const name = tools.backupDatabase(ds);
    expect(fs.existsSync(path.join(dir, 'backups', name))).toBe(true);
    const target = path.join(dir, 'export.db');
    tools.exportDatabase(ds, target);
    expect(() => tools.exportDatabase(ds, target)).toThrow(/already exists/);
    const exportedBytes = sha(fs.readFileSync(target));

    // Change data, then restore from the exported copy.
    ds.dispatch({ type: 'goal/purge', id: 'goal-0', at });
    expect(ds.current.goals).toHaveLength(19);
    const copy = tools.readDatabaseCopy(target, path.join(dir, 'backups'));
    expect(copy.counts.goals).toBe(20);
    expect(sha(fs.readFileSync(target))).toBe(exportedBytes); // copy file untouched
    expect(ds.dispatch({ type: 'data/restore', data: copy.data, at }, 'main').ok).toBe(true);
    ds.flush();
    expect(ds.current.goals).toHaveLength(20);
    expect(tools.checkDatabase(ds, null).ok).toBe(true);
    expect(fs.readdirSync(path.join(dir, 'backups')).some((f) => f.includes('pre-import'))).toBe(true);
    ds.dispose();
  });

  it('refuses files that are not databases', () => {
    const f = path.join(dir, 'x.db');
    fs.writeFileSync(f, 'hello');
    expect(() => tools.readDatabaseCopy(f, dir)).toThrow(/not a Myzone database/);
    const empty = path.join(dir, 'empty.db');
    new SqliteStore(empty).close();
    expect(() => tools.readDatabaseCopy(empty, dir)).toThrow(/holds no/);
  });
});

// A copy of Chang's real backup (2026-12-14_150916). Kept out of git and the
// source zip (tests/private is gitignored); skipped where it is not present.
const REAL = path.resolve(__dirname, '../private/real-backup-2026-12-14_150916.json');
const REAL_SHA = 'decd9556f36830c69b81e6cde99c4cf9c8f4d28abd4fd72dc1867ff201d50c2a';
describe.skipIf(!fs.existsSync(REAL))('real user data (copy of backup 2026-12-14_150916)', () => {
  it('migrates v1 -> v4 -> SQLite with every check passing and the original unchanged', () => {
    const bytes = fs.readFileSync(REAL);
    expect(sha(bytes)).toBe(REAL_SHA);
    fs.copyFileSync(REAL, dataFile());
    const raw = JSON.parse(bytes.toString('utf8'));

    const ds = new DataService(dir);
    const db = ds.snapshot().status!.database!;
    expect(db.active).toBe(true);
    const report = JSON.parse(fs.readFileSync(path.join(dir, 'backups', db.reportFile!), 'utf8'));
    expect(report.ok).toBe(true);
    expect(report.checks.every((c: { ok: boolean }) => c.ok)).toBe(true);
    expect(report.databaseCounts.goals).toBe(1);

    // The real goal came through untouched (v4 adds category/priority/order only).
    const goal = ds.current.goals[0];
    const old = raw.goals[0];
    for (const k of Object.keys(old)) expect(goal[k as keyof typeof goal]).toEqual(old[k]);
    expect(ds.database!.repos.goals.get(old.id)!.title).toBe('LH 60 Ngay');
    expect(ds.database!.repos.categories.count({ scope: 'task' })).toBe(raw.categories.length);

    // The verified pre-migration copy is byte-identical to the real backup.
    const pre = fs.readdirSync(path.join(dir, 'backups')).find((f) => f.includes('pre-migration.v1'))!;
    expect(sha(fs.readFileSync(path.join(dir, 'backups', pre)))).toBe(REAL_SHA);

    // Use it, restart, and everything is still there.
    ds.dispatch({ type: 'task/add', task: { id: 'real-t1', title: 'Chạy 5km', categoryId: 'cat-personal', priority: 'medium', completed: false, order: 0, goalId: old.id, createdAt: at, updatedAt: at }, at });
    ds.dispose();
    const ds2 = new DataService(dir);
    expect(ds2.snapshot().status!.database!.migratedNow).toBeUndefined();
    expect(ds2.current.tasks.map((t) => t.title)).toEqual(['Chạy 5km']);
    expect(ds2.database!.integrityCheck().ok).toBe(true);
    ds2.dispose();
    // The source copy in tests/private is never written to.
    expect(sha(fs.readFileSync(REAL))).toBe(REAL_SHA);
  });
});
