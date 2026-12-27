// @vitest-environment node
// Phase 5: the sync engine with two real devices (DataService + SQLite each)
// against an in-memory server that follows the same rules as the SQL functions.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { richData } from './helpers/rich-data';
import { FakeRemote } from './helpers/fake-remote';

vi.mock('electron-store', () => {
  class FileStore {
    path: string;
    constructor(opts: { name: string; cwd: string; defaults: Record<string, unknown> }) {
      this.path = path.join(opts.cwd, `${opts.name}.json`);
      if (!fs.existsSync(this.path)) fs.writeFileSync(this.path, JSON.stringify(opts.defaults ?? {}));
    }
    get store() { return JSON.parse(fs.readFileSync(this.path, 'utf8')); }
    set store(v: Record<string, unknown>) { fs.writeFileSync(this.path, JSON.stringify(v, null, '\t')); }
  }
  return { default: FileStore };
});

const { DataService } = await import('../../src/main/data-service');
const { SqliteLocalPort } = await import('../../src/main/sync/sqlite-local');
const { SyncEngine, decide, backoffDelay, stripDeviceFields } = await import('../../src/shared/sync/engine');
const { canonicalJson } = await import('../../src/shared/storage/rows');
import type { AppData } from '../../src/shared/types';

const at = (m = 0) => new Date(Date.UTC(2026, 11, 14, 10, m)).toISOString();
let dirs: string[] = [];
const services: InstanceType<typeof DataService>[] = [];

function device(initial?: AppData) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'myzone-sync-'));
  dirs.push(dir);
  if (initial) fs.writeFileSync(path.join(dir, 'myzone-data.json'), JSON.stringify(initial, null, '\t'));
  const ds = new DataService(dir);
  services.push(ds);
  const db = ds.database!;
  db.captureChanges = true;
  const port = new SqliteLocalPort(ds, db);
  port.queueAll();
  return { dir, ds, db, port, engine: (remote: FakeRemote) => new SyncEngine(remote, port) };
}

/** Everything that syncs, sorted, without this-device-only fields. */
function synced(d: AppData) {
  const by = <T extends { id: string }>(l: T[]) => [...l].sort((a, b) => a.id.localeCompare(b.id));
  return canonicalJson({
    goalCategories: by(d.goalCategories), goals: by(d.goals), tasks: by(d.tasks), categories: by(d.categories), habits: by(d.habits),
    notes: by(d.notes), eventCategories: by(d.eventCategories), events: by(d.events), externalEvents: by(d.externalEvents),
    noteFolders: by(d.noteFolders), docFolders: by(d.docFolders), documents: by(d.documents).map((x) => stripDeviceFields('documents', x as never)),
  });
}

beforeEach(() => { dirs = []; });
afterEach(() => {
  for (const s of services.splice(0)) { try { s.dispose(); } catch { /* ignore */ } }
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
});

describe('two devices, one account', () => {
  it('first upload, then a fresh second device gets everything without duplicates', async () => {
    const remote = new FakeRemote();
    const a = device(richData());
    const ra = await a.engine(remote).run();
    expect(ra.ok).toBe(true);
    expect(ra.pushed).toBeGreaterThan(700);
    expect(a.port.pendingCount()).toBe(0);
    // Device-only fields never leave the device.
    for (const r of remote.live('documents')) expect(r.data!.importedFrom).toBeUndefined();

    const b = device(); // fresh install: default categories with the same ids
    const rb = await b.engine(remote).run();
    expect(rb.ok).toBe(true);
    expect(rb.conflicts).toEqual([]);
    expect(synced(b.ds.current)).toBe(synced(a.ds.current));
    expect(b.port.pendingCount()).toBe(0);
    // Default categories exist once on the server.
    const cats = remote.live('categories').map((r) => `${r.scope}:${r.local_id}`);
    expect(new Set(cats).size).toBe(cats.length);
    // A second run on either side changes nothing.
    expect((await a.engine(remote).run()).pushed).toBe(0);
    expect((await b.engine(remote).run()).pushed).toBe(0);
  });

  it('edits, soft deletes, recovery and hard deletes travel both ways', async () => {
    const remote = new FakeRemote();
    const a = device(richData());
    await a.engine(remote).run();
    const b = device();
    await b.engine(remote).run();

    a.ds.dispatch({ type: 'task/update', id: 'task-1', patch: { title: 'Edited on A' }, at: at(1) });
    a.ds.dispatch({ type: 'goal/delete', id: 'goal-2', at: at(1) });
    a.ds.dispatch({ type: 'note/delete', id: 'note-11', at: at(1) });
    a.ds.dispatch({ type: 'note/purge', id: 'note-10', at: at(1) });
    a.ds.dispatch({ type: 'habit/toggleCheckIn', id: 'habit-1', date: '2026-12-14', at: at(1) });
    a.ds.flush();
    await a.engine(remote).run();
    await b.engine(remote).run();
    expect(b.ds.current.tasks.find((t) => t.id === 'task-1')!.title).toBe('Edited on A');
    expect(b.ds.current.goals.find((g) => g.id === 'goal-2')!.deletedAt).toBe(at(1));
    expect(b.ds.current.notes.some((n) => n.id === 'note-10')).toBe(false);
    expect(b.ds.current.habits.find((h) => h.id === 'habit-1')!.checkIns).toContain('2026-12-14');

    b.ds.dispatch({ type: 'goal/restore', id: 'goal-2', at: at(2) });
    b.ds.flush();
    await b.engine(remote).run();
    await a.engine(remote).run();
    expect(a.ds.current.goals.find((g) => g.id === 'goal-2')!.deletedAt).toBeUndefined();
    expect(synced(a.ds.current)).toBe(synced(b.ds.current));
  });

  it('same edit on both: newer wins, the other version is kept in the conflict log', async () => {
    const remote = new FakeRemote();
    const a = device(richData());
    await a.engine(remote).run();
    const b = device();
    await b.engine(remote).run();
    a.ds.dispatch({ type: 'task/update', id: 'task-5', patch: { title: 'A version' }, at: at(5) });
    b.ds.dispatch({ type: 'task/update', id: 'task-5', patch: { title: 'B version (newer)' }, at: at(9) });
    a.ds.flush(); b.ds.flush();
    await a.engine(remote).run();
    const rb = await b.engine(remote).run(); // B pulls A's older edit while its own is pending
    expect(rb.conflicts).toHaveLength(1);
    expect(rb.conflicts[0].kept).toBe('local');
    await a.engine(remote).run();
    expect(a.ds.current.tasks.find((t) => t.id === 'task-5')!.title).toBe('B version (newer)');
    expect(b.ds.current.tasks.find((t) => t.id === 'task-5')!.title).toBe('B version (newer)');
    const log = b.db.db.prepare('SELECT kept, local_data, remote_data FROM sync_conflicts').all() as { kept: string; remote_data: string }[];
    expect(log).toHaveLength(1);
    expect(JSON.parse(log[0].remote_data).title).toBe('A version');
  });

  it('removed on one device but edited on the other: the edit wins', async () => {
    const remote = new FakeRemote();
    const a = device(richData());
    await a.engine(remote).run();
    const b = device();
    await b.engine(remote).run();
    a.ds.dispatch({ type: 'note/delete', id: 'note-4', at: at(3) });
    a.ds.dispatch({ type: 'note/purge', id: 'note-4', at: at(3) });
    b.ds.dispatch({ type: 'note/update', id: 'note-4', patch: { title: 'Still needed' }, at: at(4) });
    a.ds.flush(); b.ds.flush();
    await a.engine(remote).run();
    const rb = await b.engine(remote).run();
    expect(rb.conflicts[0].reason).toMatch(/Removed on another device/);
    await a.engine(remote).run();
    expect(a.ds.current.notes.find((n) => n.id === 'note-4')!.title).toBe('Still needed');
  });

  it('network failures leave the outbox intact; a lost answer never duplicates', async () => {
    const remote = new FakeRemote();
    const a = device(richData());
    remote.failNext = 1;
    await expect(a.engine(remote).run()).rejects.toThrow(/network/);
    const pending = a.port.pendingCount();
    expect(pending).toBeGreaterThan(700);
    remote.loseNextAnswer = true;
    await expect(a.engine(remote).run()).rejects.toThrow(/reset/);
    const rowsAfterLost = remote.rows.size;
    const r = await a.engine(remote).run(); // replays the same op_ids: "duplicate", not new rows
    expect(r.ok).toBe(true);
    expect(a.port.pendingCount()).toBe(0);
    expect(remote.rows.size).toBe(pending);
    expect(rowsAfterLost).toBeGreaterThan(0);
    expect(new Set([...remote.rows.values()].map((x) => `${x.table}:${x.uuid}`)).size).toBe(remote.rows.size);
  });

  it('cloud changes are not sent back (no echo) and versions go up per change', async () => {
    const remote = new FakeRemote();
    const a = device(richData());
    await a.engine(remote).run();
    const b = device();
    await b.engine(remote).run();
    const pushesBefore = remote.pushes;
    a.ds.dispatch({ type: 'task/toggle', id: 'task-3', at: at(1) });
    a.ds.flush();
    await a.engine(remote).run();
    await b.engine(remote).run();
    expect(b.port.pendingCount()).toBe(0);
    expect(remote.pushes).toBe(pushesBefore + 1); // only A pushed
    const task = [...remote.rows.values()].find((r) => r.table === 'tasks' && r.local_id === 'task-3')!;
    expect(task.version).toBe(2);
  });

  it('check-ins made on both devices for the same day become one', async () => {
    const remote = new FakeRemote();
    const a = device(richData());
    await a.engine(remote).run();
    const b = device();
    await b.engine(remote).run();
    a.ds.dispatch({ type: 'habit/toggleCheckIn', id: 'habit-2', date: '2026-12-20', at: at(1) });
    b.ds.dispatch({ type: 'habit/toggleCheckIn', id: 'habit-2', date: '2026-12-20', at: at(2) });
    a.ds.flush(); b.ds.flush();
    await a.engine(remote).run();
    const rb = await b.engine(remote).run();
    expect(rb.conflicts).toEqual([]);
    const logs = remote.live('habit_logs').filter((r) => r.scope === 'habit-2' && r.local_id === '2026-12-20');
    expect(logs).toHaveLength(1);
  });

  it('a milestone that arrives before its goal waits, then appears', async () => {
    const remote = new FakeRemote();
    const a = device(richData());
    await a.engine(remote).run();
    // Hide goal-3 on the server for a moment (as if it were still being uploaded).
    const goalKey = [...remote.rows.keys()].find((k) => remote.rows.get(k)!.table === 'goals' && remote.rows.get(k)!.local_id === 'goal-3')!;
    const goal = remote.rows.get(goalKey)!;
    remote.rows.delete(goalKey);
    const b = device();
    await b.engine(remote).run();
    expect(b.ds.current.goals.some((g) => g.id === 'goal-3')).toBe(false);
    expect((b.db.db.prepare('SELECT COUNT(*) AS n FROM sync_parked').get() as { n: number }).n).toBe(3);
    remote.rows.set(goalKey, { ...goal, server_version: ++remote.seq });
    await b.engine(remote).run();
    expect(b.ds.current.goals.find((g) => g.id === 'goal-3')!.milestones.map((m) => m.id)).toEqual(a.ds.current.goals.find((g) => g.id === 'goal-3')!.milestones.map((m) => m.id));
    expect((b.db.db.prepare('SELECT COUNT(*) AS n FROM sync_parked').get() as { n: number }).n).toBe(0);
  });

  it('this device keeps its own file checks when a document arrives', async () => {
    const remote = new FakeRemote();
    const a = device(richData());
    await a.engine(remote).run();
    const b = device();
    await b.engine(remote).run();
    // B notices a file is not on this computer.
    const doc = b.ds.current.documents[0];
    b.ds.dispatch({ type: 'document/upsert', document: { ...doc, missingSince: at(1) }, at: at(1) }, 'main');
    b.ds.flush();
    const pushes = remote.pushes;
    await b.engine(remote).run();
    expect(remote.pushes).toBe(pushes); // only this device's own field changed: nothing uploaded
    expect(b.port.pendingCount()).toBe(0);
    a.ds.dispatch({ type: 'document/setTags', id: doc.id, tags: ['shared'], at: at(2) });
    a.ds.flush();
    await a.engine(remote).run();
    await b.engine(remote).run();
    const onB = b.ds.current.documents.find((d) => d.id === doc.id)!;
    expect(onB.tags).toEqual(['shared']);
    expect(onB.missingSince).toBe(at(1));
    expect(a.ds.current.documents.find((d) => d.id === doc.id)!.missingSince).toBeUndefined();
  });
});

describe('rules', () => {
  const item = (data: Record<string, unknown> | null, deleted = false) => ({ table: 'tasks' as const, uuid: 'u', local_id: 't', scope: null, position: 0, data, created_at: null, updated_at: null, deleted_at: null, deleted, version: 1, server_version: 5 });
  it('decide()', () => {
    const none = { exists: true, data: { a: 1 }, pending: false, pendingDelete: false };
    expect(decide('tasks', 't', none, item({ a: 2 })).kind).toBe('take-remote');
    expect(decide('tasks', 't', none, item({ a: 1 })).kind).toBe('same');
    const edited = { exists: true, data: { a: 3, updatedAt: at(5) }, pending: true, pendingDelete: false };
    expect(decide('tasks', 't', edited, item({ a: 2, updatedAt: at(4) })).kind).toBe('keep-local');
    expect(decide('tasks', 't', edited, item({ a: 2, updatedAt: at(6) })).kind).toBe('take-remote');
    expect(decide('tasks', 't', edited, item({ a: 2, updatedAt: at(5) })).kind).toBe('take-remote'); // tie: server
    expect(decide('tasks', 't', edited, item(null, true)).kind).toBe('keep-local');
    expect(decide('tasks', 't', { exists: false, data: null, pending: true, pendingDelete: true }, item({ a: 1 })).kind).toBe('take-remote');
  });
  it('backoff grows, is capped and jittered', () => {
    expect(backoffDelay(0, 1000, 60_000, () => 1)).toBe(1000);
    expect(backoffDelay(3, 1000, 60_000, () => 1)).toBe(8000);
    expect(backoffDelay(20, 1000, 60_000, () => 1)).toBe(60_000);
    expect(backoffDelay(3, 1000, 60_000, () => 0)).toBe(4000);
  });
});
