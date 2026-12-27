// Phase 6: the phone / browser app (IndexedDB + IdbLocalPort) and the Windows
// app (DataService + SQLite) syncing through the same server rules.
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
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

(window as { __MYZONE_NO_SYNC_TIMERS__?: boolean }).__MYZONE_NO_SYNC_TIMERS__ = true;

const { DataService } = await import('../../src/main/data-service');
const { SqliteLocalPort } = await import('../../src/main/sync/sqlite-local');
const { SyncEngine, stripDeviceFields } = await import('../../src/shared/sync/engine');
const { canonicalJson } = await import('../../src/shared/storage/rows');
const { IdbStore } = await import('../../src/renderer/src/storage/idb');
const { createBrowserApi } = await import('../../src/renderer/src/api');
import type { AppData } from '../../src/shared/types';
import type { BrowserSync } from '../../src/renderer/src/sync/browser-sync';

const at = (m = 0) => new Date(Date.UTC(2026, 11, 14, 10, m)).toISOString();
const dirs: string[] = [];
const services: InstanceType<typeof DataService>[] = [];

function windows(initial?: AppData) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'myzone-pwa-'));
  dirs.push(dir);
  if (initial) fs.writeFileSync(path.join(dir, 'myzone-data.json'), JSON.stringify(initial, null, '\t'));
  const ds = new DataService(dir);
  services.push(ds);
  ds.database!.captureChanges = true;
  const port = new SqliteLocalPort(ds, ds.database!);
  port.queueAll();
  return { ds, port, sync: (r: FakeRemote) => new SyncEngine(r, port).run() };
}

async function phone(factory = new IDBFactory(), name = 'myzone') {
  const api = createBrowserApi(new IdbStore(name, factory));
  await api.getData();
  const bs = api.sync as unknown as BrowserSync;
  return { api, factory, port: bs.port, data: async () => (await api.getData()).data, sync: (r: FakeRemote) => new SyncEngine(r, bs.port).run() };
}

function synced(d: AppData) {
  const by = <T extends { id: string }>(l: T[]) => [...l].sort((a, b) => a.id.localeCompare(b.id));
  return canonicalJson({
    goalCategories: by(d.goalCategories), goals: by(d.goals), tasks: by(d.tasks), categories: by(d.categories), habits: by(d.habits),
    notes: by(d.notes), eventCategories: by(d.eventCategories), events: by(d.events), externalEvents: by(d.externalEvents),
    noteFolders: by(d.noteFolders), docFolders: by(d.docFolders), documents: by(d.documents).map((x) => stripDeviceFields('documents', x as never)),
  });
}

afterEach(() => {
  for (const s of services.splice(0)) { try { s.dispose(); } catch { /* ignore */ } }
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe('Windows <-> phone sync', () => {
  it('everything made on Windows appears on a fresh phone, with nothing sent back', async () => {
    const remote = new FakeRemote();
    const w = windows(richData());
    expect((await w.sync(remote)).ok).toBe(true);
    const p = await phone();
    const r = await p.sync(remote);
    expect(r.ok).toBe(true);
    expect(r.conflicts).toEqual([]);
    expect(synced(await p.data())).toBe(synced(w.ds.current));
    expect(await p.port.pendingCount()).toBe(0);
    expect((await p.sync(remote)).pushed).toBe(0);
    expect((await w.sync(remote)).pushed).toBe(0);
  });

  it('changes made on the phone appear on Windows and the other way round', async () => {
    const remote = new FakeRemote();
    const w = windows(richData());
    await w.sync(remote);
    const p = await phone();
    await p.sync(remote);

    await p.api.dispatch({ type: 'task/update', id: 'task-1', patch: { title: 'Edited on the phone' }, at: at(1) });
    await p.api.dispatch({ type: 'note/delete', id: 'note-3', at: at(1) });
    await p.api.dispatch({ type: 'habit/toggleCheckIn', id: 'habit-2', date: '2026-12-14', at: at(1) });
    expect(await p.port.pendingCount()).toBeGreaterThanOrEqual(3);
    const rp = await p.sync(remote);
    expect(rp.ok).toBe(true);
    expect(await p.port.pendingCount()).toBe(0);
    await w.sync(remote);
    expect(w.ds.current.tasks.find((t) => t.id === 'task-1')!.title).toBe('Edited on the phone');
    expect(w.ds.current.notes.find((n) => n.id === 'note-3')!.deletedAt).toBe(at(1));
    expect(w.ds.current.habits.find((h) => h.id === 'habit-2')!.checkIns).toContain('2026-12-14');

    w.ds.dispatch({ type: 'goal/update', id: 'goal-1', patch: { title: 'Edited on Windows' }, at: at(2) });
    w.ds.dispatch({ type: 'note/purge', id: 'note-3', at: at(2) });
    w.ds.flush();
    await w.sync(remote);
    await p.sync(remote);
    const d = await p.data();
    expect(d.goals.find((g) => g.id === 'goal-1')!.title).toBe('Edited on Windows');
    expect(d.notes.some((n) => n.id === 'note-3')).toBe(false);
    expect(synced(d)).toBe(synced(w.ds.current));
    expect(await p.port.pendingCount()).toBe(0);
  });

  it('a sync cut off by the phone closing the app loses nothing and duplicates nothing', async () => {
    const remote = new FakeRemote();
    const w = windows(richData());
    await w.sync(remote);
    const factory = new IDBFactory();
    const p = await phone(factory, 'cut');
    await p.sync(remote);
    await p.api.dispatch({ type: 'task/add', task: { id: 'phone-task', title: 'Made offline', categoryId: 'cat-personal', priority: 'medium', completed: false, order: 0, createdAt: at(3), updatedAt: at(3) }, at: at(3) });
    // offline: nothing goes out, the change waits
    remote.failNext = 1;
    await expect(p.sync(remote)).rejects.toThrow('network down');
    expect(await p.port.pendingCount()).toBe(1);
    // back online, the server applies the push but the answer is lost (app closed)
    remote.loseNextAnswer = true;
    await p.sync(remote).catch(() => undefined);
    // the app is opened again later: same IndexedDB, new app instance
    const again = await phone(factory, 'cut');
    expect((await again.data()).tasks.some((t) => t.id === 'phone-task')).toBe(true);
    const r = await again.sync(remote);
    expect(r.ok).toBe(true);
    expect(remote.live('tasks').filter((t) => t.local_id === 'phone-task')).toHaveLength(1);
    expect(await again.port.pendingCount()).toBe(0);
    await w.sync(remote);
    expect(w.ds.current.tasks.filter((t) => t.id === 'phone-task')).toHaveLength(1);
  });

  it('same item edited on both: the newer edit wins everywhere and the other is kept on the phone', async () => {
    const remote = new FakeRemote();
    const w = windows(richData());
    await w.sync(remote);
    const p = await phone();
    await p.sync(remote);
    w.ds.dispatch({ type: 'task/update', id: 'task-7', patch: { title: 'Windows (older)' }, at: at(4) });
    w.ds.flush();
    await w.sync(remote);
    await p.api.dispatch({ type: 'task/update', id: 'task-7', patch: { title: 'Phone (newer)' }, at: at(8) });
    const r = await p.sync(remote);
    expect(r.conflicts).toHaveLength(1);
    expect(r.conflicts[0].kept).toBe('local');
    await w.sync(remote);
    expect(w.ds.current.tasks.find((t) => t.id === 'task-7')!.title).toBe('Phone (newer)');
    const list = await p.api.sync.conflicts();
    expect(list).toHaveLength(1);
    expect((list[0].remote as { title: string }).title).toBe('Windows (older)');
    // bring the other version back: it becomes a new change and syncs
    expect((await p.api.sync.useConflictVersion(list[0].id)).ok).toBe(true);
    expect(await p.api.sync.conflicts()).toHaveLength(0);
    await p.sync(remote);
    await w.sync(remote);
    expect(w.ds.current.tasks.find((t) => t.id === 'task-7')!.title).toBe('Windows (older)');
  });

  it('this-device-only document fields never leave the phone', async () => {
    const remote = new FakeRemote();
    const w = windows(richData());
    await w.sync(remote);
    const p = await phone();
    await p.sync(remote);
    const doc = (await p.data()).documents.find((d) => !d.deletedAt)!;
    await p.api.dispatch({ type: 'document/upsert', document: { ...doc, missingSince: at(5) }, at: at(5) });
    expect(await p.port.pendingCount()).toBe(0);
    expect((await p.sync(remote)).pushed).toBe(0);
  });

  it('status without sign-in: nothing pending is reported and nothing is uploaded', async () => {
    const p = await phone();
    const s = await p.api.sync.status();
    expect(s.available).toBe(true);
    expect(s.enabled).toBe(false);
    expect(s.pending).toBe(0);
    expect(s.secureStorage).toBe('browser');
    expect((await p.api.sync.syncNow()).ok).toBe(false);
  });
});
