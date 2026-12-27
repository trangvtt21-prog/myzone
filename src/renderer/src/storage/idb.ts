// Tiny promise wrapper around IndexedDB: one database, versioned stores.
//   kv    – settings, note history, and (v1–v1.3) the whole app data as one value,
//           kept from v1.4 on as a mirror for rollback
//   blobs – document library files (bytes, keyed by document id)
//   v2 (Phase 4): one store per table (goals, tasks, …, see TABLES) + meta,
//           the same tables as the SQLite database on Windows
//   v3 (Phase 6): cloud sync bookkeeping – sync_state, sync_parked, sync_fail,
//           sync_conflicts, sync_history (same roles as the SQLite sync tables)
//   v4: goal_progress, activity_log, reviews
//   v5: countdowns
// Used by the browser build (and a future mobile/PWA build); the desktop app
// keeps its data in files instead.

export const DB_NAME = 'myzone';
export const DB_VERSION = 5;
export const SYNC_STORES = ['sync_state', 'sync_parked', 'sync_fail', 'sync_conflicts', 'sync_history'] as const;
export type SyncStoreName = (typeof SYNC_STORES)[number];
export type StoreName = 'kv' | 'blobs' | 'meta' | TableName | SyncStoreName;

import { TABLES, V5_TABLES, V6_TABLES, type TableName } from '@shared/storage/rows';

/** Versioned upgrades: each step only adds stores, never drops data. */
export function upgradeIdb(db: IDBDatabase, oldVersion: number) {
  if (oldVersion < 1) {
    db.createObjectStore('kv');
    db.createObjectStore('blobs');
  }
  const createTable = (t: TableName) => {
    const s = db.createObjectStore(t, { keyPath: 'key' });
    s.createIndex('uuid', 'uuid', { unique: true });
    s.createIndex('deleted_at', 'deleted_at');
  };
  if (oldVersion < 2) {
    for (const t of TABLES) if (!([...V5_TABLES, ...V6_TABLES] as readonly string[]).includes(t)) createTable(t);
    db.createObjectStore('meta');
  }
  if (oldVersion < 3) {
    db.createObjectStore('sync_state', { keyPath: 'id' });
    db.createObjectStore('sync_parked', { keyPath: 'id' });
    db.createObjectStore('sync_fail', { keyPath: 'id' });
    db.createObjectStore('sync_conflicts', { keyPath: 'id', autoIncrement: true });
    db.createObjectStore('sync_history', { keyPath: 'id', autoIncrement: true });
  }
  if (oldVersion < 4) for (const t of V5_TABLES) createTable(t);
  if (oldVersion < 5) for (const t of V6_TABLES) createTable(t);
}

export class IdbStore {
  private dbp: Promise<IDBDatabase> | null = null;

  constructor(private name = DB_NAME, private factory: IDBFactory | undefined = globalThis.indexedDB) {}

  static available(factory: IDBFactory | undefined = globalThis.indexedDB): boolean {
    return !!factory;
  }

  get databaseName() { return this.name; }

  /** One transaction over several stores: all of it is written, or none of it. */
  async transaction(stores: StoreName[], mode: IDBTransactionMode, fn: (tx: IDBTransaction) => void): Promise<void> {
    const db = await this.db();
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('Transaction aborted'));
      try { fn(tx); } catch (err) { try { tx.abort(); } catch { /* ignore */ } reject(err); }
    });
  }

  getAll<T>(store: StoreName): Promise<T[]> {
    return this.run<T[]>(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>);
  }

  private db(): Promise<IDBDatabase> {
    if (!this.dbp) {
      this.dbp = new Promise((resolve, reject) => {
        if (!this.factory) { reject(new Error('IndexedDB is not available')); return; }
        const req = this.factory.open(this.name, DB_VERSION);
        // Versioned upgrades: each step only adds stores, never drops data.
        req.onupgradeneeded = (e) => upgradeIdb(req.result, e.oldVersion);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
        req.onblocked = () => reject(new Error('IndexedDB upgrade blocked by another tab'));
      });
    }
    return this.dbp;
  }

  private async run<T>(store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
    const db = await this.db();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(store, mode);
      let result: T;
      const req = fn(tx.objectStore(store));
      if (req) req.onsuccess = () => { result = req.result; };
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('Transaction aborted'));
    });
  }

  get<T>(store: StoreName, key: string): Promise<T | undefined> {
    return this.run<T | undefined>(store, 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>);
  }

  put(store: StoreName, key: string, value: unknown): Promise<void> {
    return this.run<void>(store, 'readwrite', (s) => { s.put(value, key); });
  }

  delete(store: StoreName, key: string): Promise<void> {
    return this.run<void>(store, 'readwrite', (s) => { s.delete(key); });
  }

  keys(store: StoreName): Promise<string[]> {
    return this.run<IDBValidKey[]>(store, 'readonly', (s) => s.getAllKeys()).then((k) => k.map(String));
  }

  close() {
    this.dbp?.then((db) => db.close()).catch(() => undefined);
    this.dbp = null;
  }
}
