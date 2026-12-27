// Phase 4: IndexedDB database for the browser / mobile build.
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { canonicalJson, TABLES } from '../../src/shared/storage/rows';
import { createEmptyData } from '../../src/shared/defaults';
import { IdbStore } from '../../src/renderer/src/storage/idb';
import { IdbDatabase, IDB_MIRROR_KEY, parseTablesExport, type IdbRow } from '../../src/renderer/src/storage/idb-database';
import { createBrowserApi } from '../../src/renderer/src/api';
import { richData } from './helpers/rich-data';

const at = '2026-12-14T10:00:00.000Z';
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

/** An IndexedDB database exactly as v1.3 left it (version 1: kv + blobs). */
async function makeV13(factory: IDBFactory, name: string, data: unknown) {
  await new Promise<void>((resolve, reject) => {
    const req = factory.open(name, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore('kv'); req.result.createObjectStore('blobs'); };
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(['kv', 'blobs'], 'readwrite');
      tx.objectStore('kv').put(data, 'data');
      tx.objectStore('blobs').put({ type: 'text/plain', bytes: new TextEncoder().encode('hello').buffer }, 'doc-1');
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => reject(tx.error);
    };
    req.onerror = () => reject(req.error);
  });
}

describe('IdbDatabase', () => {
  it('upgrades a v1.3 IndexedDB (version 1) without touching kv or blobs', async () => {
    const factory = new IDBFactory();
    const d = richData();
    await makeV13(factory, 'myzone', d);
    const idb = new IdbStore('myzone', factory);
    expect(canonicalJson(await idb.get('kv', 'data'))).toBe(canonicalJson(d));
    expect(await idb.keys('blobs')).toEqual(['doc-1']);
    for (const t of TABLES) expect(await idb.getAll(t)).toEqual([]);
    idb.close();
  });

  it('saves the rich dataset into tables, diffs, versions and round-trips exactly', async () => {
    const idb = new IdbStore('t1', new IDBFactory());
    const db = new IdbDatabase(idb, () => new Date(at));
    const d = richData();
    await db.save(d);
    const db2 = new IdbDatabase(idb);
    expect(JSON.stringify(await db2.load())).toBe(JSON.stringify(d));
    expect(await db2.save(d)).toEqual({ upserted: 0, deleted: 0 });
    const next = clone(d);
    next.tasks[0].title = 'Changed';
    next.notes.pop();
    expect(await db2.save(next)).toEqual({ upserted: 1, deleted: 1 });
    const row = (await idb.getAll<IdbRow>('tasks')).find((r) => r.id === next.tasks[0].id)!;
    expect(row.version).toBe(2);
    expect(JSON.stringify(await new IdbDatabase(idb).load())).toBe(JSON.stringify(next));
    const report = await db2.integrityCheck(next);
    expect(report.ok).toBe(true);
    expect(report.counts.tasks.total).toBe(next.tasks.length);
  });

  it('writes nothing when one row is invalid (single transaction)', async () => {
    const idb = new IdbStore('t2', new IDBFactory());
    const db = new IdbDatabase(idb);
    const d = richData();
    await db.save(d);
    const bad = clone(d);
    bad.goals[0].title = 'not saved';
    bad.tasks.push(clone(bad.tasks[0])); // duplicate id
    await expect(db.save(bad)).rejects.toThrow(/Duplicate/);
    expect((await new IdbDatabase(idb).load())!.goals[0].title).toBe(d.goals[0].title);
  });

  it('safe legacy migration keeps a verified copy and compares the result', async () => {
    const idb = new IdbStore('t3', new IDBFactory());
    const db = new IdbDatabase(idb);
    const d = richData();
    await idb.put('kv', 'data', d);
    const r = await db.migrateLegacy(d, d);
    expect(r.ok).toBe(true);
    expect(canonicalJson(await idb.get('kv', r.backupKey!))).toBe(canonicalJson(d));
    expect(canonicalJson(await idb.get('kv', 'data'))).toBe(canonicalJson(d)); // legacy value kept
    expect(await db.getMeta(IDB_MIRROR_KEY)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('exports all tables and imports them back; damaged exports are refused', async () => {
    const idb = new IdbStore('t4', new IDBFactory());
    const db = new IdbDatabase(idb);
    const d = richData();
    await db.save(d);
    const text = await db.exportTables('test');
    const back = parseTablesExport(text);
    expect(back.ok && JSON.stringify(back.data)).toBe(JSON.stringify(d));
    const broken = JSON.parse(text);
    broken.rows.tasks.push(broken.rows.tasks[0]);
    expect(parseTablesExport(JSON.stringify(broken)).ok).toBe(false);
    expect(parseTablesExport('{"format":"other"}').ok).toBe(false);
  });
});

describe('browser API on IndexedDB tables', () => {
  it('moves v1.3 browser data into tables, keeps the legacy value as a mirror, survives reload', async () => {
    const factory = new IDBFactory();
    const d = richData();
    await makeV13(factory, 'app', d);
    const api = createBrowserApi(new IdbStore('app', factory));
    const snap = await api.getData();
    expect(snap.status?.database).toMatchObject({ active: true, engine: 'indexeddb', migratedNow: true });
    expect(canonicalJson(snap.data)).toBe(canonicalJson(d));
    await api.dispatch({ type: 'task/toggle', id: 'task-1', at });
    await api.dispatch({ type: 'note/delete', id: 'note-1', at });
    const check = await api.database.check(); // waits for pending saves
    expect(check.errors).toEqual([]);

    // Reload: data comes from the tables; the legacy value matches (rollback-safe).
    const idb2 = new IdbStore('app', factory);
    const api2 = createBrowserApi(idb2);
    const snap2 = await api2.getData();
    expect(snap2.status?.database?.active).toBe(true);
    expect(snap2.status?.database?.migratedNow).toBeUndefined();
    expect(snap2.data.tasks.find((t) => t.id === 'task-1')!.completed).toBe(true);
    expect(snap2.data.notes.find((n) => n.id === 'note-1')!.deletedAt).toBe(at);
    expect(canonicalJson(await idb2.get('kv', 'data'))).toBe(canonicalJson(snap2.data));
    // Recovery from the bin.
    await api2.dispatch({ type: 'note/restore', id: 'note-1', at });
    expect((await api2.getData()).data.notes.find((n) => n.id === 'note-1')!.deletedAt).toBeUndefined();
    const details = await api2.database.details();
    expect(details.counts.notes.total).toBe(d.notes.length);
  });

  it('re-imports when an older version changed the legacy value (rollback)', async () => {
    const factory = new IDBFactory();
    const api = createBrowserApi(new IdbStore('app', factory));
    await api.dispatch({ type: 'note/add', note: { id: 'n1', title: 'First', content: '', color: 'cream', pinned: false, createdAt: at, updatedAt: at }, at });
    await api.database.check();
    // v1.3 writes only kv 'data'.
    const idb = new IdbStore('app', factory);
    const legacy = clone(await idb.get<ReturnType<typeof createEmptyData>>('kv', 'data'))!;
    legacy.notes[0].title = 'Edited by older version';
    await idb.put('kv', 'data', legacy);
    const api2 = createBrowserApi(idb);
    const snap = await api2.getData();
    expect(snap.status?.database).toMatchObject({ active: true, reimported: true });
    expect(snap.data.notes[0].title).toBe('Edited by older version');
  });
});
