// Returns the secure preload API inside Electron. In a plain browser (tests,
// design preview, and the base for a future mobile/PWA build) it falls back to
// an implementation with exactly the same shape that keeps data in IndexedDB
// (or localStorage when IndexedDB is unavailable). No file-system APIs are used
// there: library files are stored as bytes in IndexedDB.
import { applyAction } from '@shared/actions';
import { createEmptyData, DEFAULT_SETTINGS } from '@shared/defaults';
import { migrateAndValidate } from '@shared/migrations';
import type { DatabaseInfo, DataSnapshot, MyzoneApi, NoteVersion } from '@shared/ipc';
import { collectionCounts, fromRows, toRows, type RowSet } from '@shared/storage/rows';
import type { Action, AppData, Settings } from '@shared/types';
import { DB_VERSION, IdbStore } from './storage/idb';
import { BrowserLibrary } from './storage/browser-library';
import { contentHash, IDB_MIRROR_KEY, IdbDatabase, parseTablesExport, type ExtraWrites } from './storage/idb-database';
import { BrowserSync } from './sync/browser-sync';
import { saveFile } from './storage/save-file';
import type { SyncTable } from '@shared/sync/engine';

declare global {
  interface Window { api?: MyzoneApi }
}

const LS_DATA = 'myzone:data';
const LS_SETTINGS = 'myzone:settings';
const MAX_VERSIONS = 100;
const VERSION_INTERVAL_MS = 2 * 60_000;

export function createBrowserApi(idb: IdbStore | null = IdbStore.available() ? new IdbStore() : null): MyzoneApi {
  const readLs = <T,>(key: string, fallback: T): T => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
    } catch {
      return fallback;
    }
  };
  let data: AppData = migrateAndValidate(readLs<unknown>(LS_DATA, createEmptyData())).data;
  let settings: Settings = readLs(LS_SETTINGS, DEFAULT_SETTINGS);
  let revision = 0;
  const dataListeners = new Set<(s: DataSnapshot) => void>();
  const settingsListeners = new Set<(s: Settings) => void>();
  const noop = () => {};

  // Phase 4: data lives in IndexedDB tables (same tables as the SQLite database
  // on Windows). The single 'data' value used up to v1.3 is still written as a
  // mirror, so an older version keeps working after a rollback.
  let db: IdbDatabase | null = null;
  let beforeUpgradeHash: string | null = null;
  let dbInfo: DatabaseInfo = { active: false, engine: idb ? 'indexeddb' : 'json', reason: idb ? undefined : 'IndexedDB is not available; data is kept in localStorage.' };

  // IndexedDB is the primary store; anything saved earlier in localStorage is carried over once.
  const loaded: Promise<void> = (async () => {
    if (!idb) return;
    try {
      const stored = await idb.get<unknown>('kv', 'data');
      if (stored) {
        const r = migrateAndValidate(stored);
        data = r.data;
        if (r.migrated) {
          // Upgrading the data version: keep the value exactly as it was first.
          await idb.put('kv', `data.pre-migration.v${r.fromVersion}.${new Date().toISOString()}`, stored);
          beforeUpgradeHash = await contentHash(stored as AppData);
        }
      }
      else await idb.put('kv', 'data', data);
      const s = await idb.get<Settings>('kv', 'settings');
      if (s) settings = { ...DEFAULT_SETTINGS, ...s };
    } catch (err) {
      console.warn('IndexedDB unavailable, using localStorage', err);
      idb = null;
      dbInfo = { active: false, engine: 'json', reason: 'IndexedDB is not available; data is kept in localStorage.' };
      return;
    }
    try {
      const tables = new IdbDatabase(idb);
      const fromTables = await tables.load();
      const hash = await contentHash(data);
      if (fromTables && beforeUpgradeHash && (await tables.getMeta(IDB_MIRROR_KEY)) === beforeUpgradeHash) {
        // The tables agreed with the data before this upgrade: upgrade them in place, keeping sync state.
        await idb.put('kv', 'data', data);
        await tables.save(data, { [IDB_MIRROR_KEY]: hash });
      }
      if (fromTables && (await tables.getMeta(IDB_MIRROR_KEY)) === hash) {
        data = (await tables.load()) ?? data;
        db = tables;
        dbInfo = { active: true, engine: 'indexeddb', schemaVersion: DB_VERSION, migratedAt: await tables.getMeta<string>('migrated_at'), lastSavedAt: await tables.getMeta<string>('last_saved_at') };
      } else {
        // First start with tables, or the legacy value changed without them (older version): import safely.
        const r = await tables.migrateLegacy(data, await idb.get<unknown>('kv', 'data'));
        if (r.ok) {
          db = tables;
          dbInfo = { active: true, engine: 'indexeddb', schemaVersion: DB_VERSION, migratedNow: true, reimported: !!fromTables, migratedAt: await tables.getMeta<string>('migrated_at') };
        } else {
          dbInfo = { active: false, engine: 'indexeddb', reason: `Moving your data into the database did not pass its checks (${r.error}). The app keeps using its previous storage.` };
        }
      }
    } catch (err) {
      db = null;
      dbInfo = { active: false, engine: 'indexeddb', reason: `The database could not be opened (${(err as Error).message}).` };
    }
  })();

  let saveChain: Promise<void> = Promise.resolve();
  const persist = () => {
    const snapshot = data;
    saveChain = saveChain.then(async () => {
      if (idb) {
        try {
          await idb.put('kv', 'data', snapshot); // mirror first (see Windows DataService.flush)
          if (db) {
            try {
              await db.save(snapshot, { [IDB_MIRROR_KEY]: await contentHash(snapshot) });
              dbInfo.lastSavedAt = new Date().toISOString();
              delete dbInfo.lastError;
            } catch (err) { dbInfo.lastError = (err as Error).message; }
          }
          return;
        } catch { /* fall through */ }
      }
      try { localStorage.setItem(LS_DATA, JSON.stringify(snapshot)); } catch { /* ignore */ }
    });
  };
  const status = () => ({ readOnly: false, database: { ...dbInfo } });

  const history = {
    async list(noteId: string): Promise<NoteVersion[]> {
      if (!idb) return [];
      return (await idb.get<NoteVersion[]>('kv', `history:${noteId}`)) ?? [];
    },
    async record(noteId: string, v: Omit<NoteVersion, 'id' | 'savedAt'>, force: boolean) {
      if (!idb || (!v.title && !v.content)) return;
      const list = await history.list(noteId);
      const last = list.at(-1);
      if (last && last.title === v.title && last.content === v.content) return;
      if (!force && last && Date.now() - Date.parse(last.savedAt) < VERSION_INTERVAL_MS) return;
      await idb.put('kv', `history:${noteId}`, [...list, { ...v, id: crypto.randomUUID(), savedAt: new Date().toISOString() }].slice(-MAX_VERSIONS));
    },
  };

  const apply = async (action: Action) => {
    await loaded;
    if (action.type === 'note/update' || action.type === 'note/delete') {
      const n = data.notes.find((x) => x.id === action.id);
      const changes = action.type === 'note/delete' || (action.patch.content !== undefined && action.patch.content !== n?.content) || (action.patch.title !== undefined && action.patch.title !== n?.title);
      if (n && changes) await history.record(n.id, { editedAt: n.updatedAt, title: n.title, content: n.content, format: n.format ?? 'plain', reason: action.type === 'note/delete' ? 'delete' : 'edit' }, action.type === 'note/delete').catch(() => undefined);
    }
    const next = applyAction(data, action, settings.calendar?.timeZone);
    if (next === data) return;
    data = next;
    revision++;
    persist();
    const snap = { data, revision, status: status() };
    queueMicrotask(() => dataListeners.forEach((l) => l(snap)));
  };

  /**
   * Cloud rows arriving: change the tables, the mirror and the sync bookkeeping
   * in ONE IndexedDB transaction (all or nothing), then refresh the screens.
   */
  const applyFromSync = async (mutate: (rows: RowSet) => void, extra: ExtraWrites) => {
    await loaded;
    await saveChain;
    if (!db || !idb) throw new Error('The database is not in use.');
    const { rows, meta } = toRows(data);
    mutate(rows);
    const fixed = migrateAndValidate(fromRows(rows, meta));
    if (fixed.newerVersion) throw new Error('Data from a newer version of the app arrived; update this app first.');
    const next = fixed.data;
    await db.save(next, { [IDB_MIRROR_KEY]: await contentHash(next) }, {
      stores: [...extra.stores, 'kv'],
      write: (tx) => { tx.objectStore('kv').put(next, 'data'); extra.write(tx); },
    });
    data = next;
    revision++;
    const snap = { data, revision, status: status() };
    queueMicrotask(() => dataListeners.forEach((l) => l(snap)));
  };

  const library = new BrowserLibrary({ get current() { return data; }, apply }, idb ?? noIdb());

  const pickFile = (accept: string) => new Promise<File | null>((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.click();
  });

  const writeSettings = (next: Settings) => {
    settings = next;
    if (idb) idb.put('kv', 'settings', settings).catch(() => undefined);
    else try { localStorage.setItem(LS_SETTINGS, JSON.stringify(settings)); } catch { /* ignore */ }
    queueMicrotask(() => settingsListeners.forEach((l) => l(settings)));
  };

  const sync = idb
    ? new BrowserSync({
      idb, ready: loaded, hasDatabase: () => !!db, current: () => data,
      applyFromSync, versionOf: (t: SyncTable, key: string) => db?.versionOf(t, key) ?? 1,
      dispatch: (a) => apply(a), onDataChange: (cb) => { const l = () => cb(); dataListeners.add(l); return () => dataListeners.delete(l); },
      recoverLibrary: () => library.recover(),
      importCopy: async (file, folderId) => { await library.importFiles([file], folderId); },
      download: (name, text) => download(name, text),
      appearance: {
        get: () => ({ palette: settings.appearance?.palette ?? 'classic', mode: settings.theme, updatedAt: settings.appearance?.updatedAt ?? null }),
        apply: (a) => {
          writeSettings({ ...settings, theme: a.mode, appearance: { palette: a.palette, updatedAt: a.updatedAt } });
        },
      },
      appVersion: typeof __APP_VERSION__ !== 'undefined' && __APP_VERSION__ ? __APP_VERSION__ : 'web',
      background: typeof window !== 'undefined' && !(window as { __MYZONE_NO_SYNC_TIMERS__?: boolean }).__MYZONE_NO_SYNC_TIMERS__,
    })
    : browserSyncPlaceholder();

  return {
    getData: async () => { await loaded; return { data, revision, status: status() }; },
    dispatch: async (action) => { await apply(action); return { ok: true, revision }; },
    onDataChanged: (cb) => { dataListeners.add(cb); return () => dataListeners.delete(cb); },
    getSettings: async () => { await loaded; return settings; },
    setSetting: async (key, value) => {
      writeSettings({ ...settings, [key]: value });
      if (key === 'appearance' && sync instanceof BrowserSync) sync.appearanceChanged();
      return { ok: true };
    },
    onSettingsChanged: (cb) => { settingsListeners.add(cb); return () => settingsListeners.delete(cb); },
    window: {
      minimize: noop, toggleMaximize: noop, close: noop,
      getState: async () => ({ isMaximized: false, alwaysOnTop: false, kind: location.hash.startsWith('#/widget') ? 'widget' : 'dashboard' }),
      onState: () => noop,
    },
    widget: { show: noop, hide: noop, toggle: noop },
    dashboard: { open: noop },
    onNavigate: () => noop,
    backup: {
      exportData: async () => ({ ok: false, error: 'Only available in the desktop app' }),
      importData: async () => ({ ok: false, error: 'Only available in the desktop app' }),
      openDataFolder: noop,
      list: async () => [],
      restore: async () => ({ ok: false, error: 'Only available in the desktop app' }),
      openBackupsFolder: noop,
    },
    saveReport: async () => ({ ok: false, error: 'Only available in the desktop app' }), // browsers download or print instead
    app: { info: async () => ({ version: 'browser', platform: 'web', dataPath: idb ? 'IndexedDB' : 'localStorage' }), openDocument: async () => ({ ok: false, error: 'Only available in the desktop app' }) },
    library,
    notes: {
      history: (noteId) => history.list(noteId),
      restoreVersion: async (noteId, versionId) => {
        const v = (await history.list(noteId)).find((x) => x.id === versionId);
        const n = data.notes.find((x) => x.id === noteId);
        if (!v || !n) return { ok: false, error: 'That version was not found' };
        await history.record(n.id, { editedAt: n.updatedAt, title: n.title, content: n.content, format: n.format ?? 'plain', reason: 'restore-version' }, true);
        await apply({ type: 'note/update', id: noteId, patch: { title: v.title, content: v.content, format: v.format }, at: new Date().toISOString() });
        return { ok: true };
      },
    },
    sync,
    integrations: browserIntegrations(),
    mail: browserMail(),
    database: {
      details: async () => {
        await loaded;
        return {
          info: { ...dbInfo }, location: idb ? `IndexedDB: ${idb.databaseName}` : 'localStorage', sizeBytes: null,
          migrations: db ? [{ id: 1, name: 'key-value store', applied_at: '' }, { id: 2, name: 'tables', applied_at: dbInfo.migratedAt ?? '' }] : [],
          counts: db ? await db.counts() : {},
        };
      },
      check: async () => {
        await loaded;
        await saveChain;
        if (!db) return { ok: false, errors: ['The database is not in use.'], warnings: [], counts: {}, checkedAt: new Date().toISOString() };
        return db.integrityCheck(data);
      },
      backup: async () => {
        await loaded;
        await saveChain;
        if (!db) return { ok: false, error: 'The database is not in use.' };
        const name = `myzone-database-${new Date().toISOString().slice(0, 10)}.json`;
        download(name, await db.exportTables('browser'));
        return { ok: true, file: name };
      },
      exportCopy: async () => {
        await loaded;
        await saveChain;
        if (!db) return { ok: false, error: 'The database is not in use.' };
        const name = `myzone-database-${new Date().toISOString().slice(0, 10)}.json`;
        download(name, await db.exportTables('browser'));
        return { ok: true, path: name };
      },
      importCopy: async () => {
        const file = await pickFile('.json,application/json');
        if (!file) return { ok: false, canceled: true };
        const parsed = parseTablesExport(await file.text());
        if (!parsed.ok) return parsed;
        const fixed = migrateAndValidate(parsed.data);
        if (fixed.newerVersion) return { ok: false, error: 'That export was made by a newer version of the app.' };
        if (fixed.dropped.length) return { ok: false, error: `${fixed.dropped.length} item(s) in that export are not valid.` };
        // Keep the current data first, like the desktop app's pre-import backup.
        const backup = `data.pre-import.${new Date().toISOString()}`;
        if (idb) await idb.put('kv', backup, data);
        await apply({ type: 'data/restore', data: fixed.data, at: new Date().toISOString() });
        await saveChain;
        return { ok: true, counts: collectionCounts(fixed.data), backup };
      },
    },
    knowledge: {
      exportBackup: async () => {
        const histories: Record<string, NoteVersion[]> = {};
        for (const n of data.notes) { const h = await history.list(n.id); if (h.length) histories[n.id] = h; }
        const backup = {
          format: 'myzone-knowledge', version: 1, exportedAt: new Date().toISOString(), appSchemaVersion: data.schemaVersion,
          notes: data.notes, noteFolders: data.noteFolders, docFolders: data.docFolders, documents: data.documents, noteHistory: histories,
        };
        const name = `myzone-notes-documents-${backup.exportedAt.slice(0, 10)}.json`;
        download(name, JSON.stringify(backup, null, 1));
        const summary = { notes: data.notes.filter((n) => !n.deletedAt).length, noteFolders: data.noteFolders.filter((f) => !f.deletedAt).length, documents: data.documents.filter((d) => !d.deletedAt).length, docFolders: data.docFolders.length, versions: Object.values(histories).reduce((s, v) => s + v.length, 0) };
        return { ok: true, path: name, summary };
      },
      importBackup: async () => {
        const file = await pickFile('.json,application/json');
        if (!file) return { ok: false, canceled: true };
        try {
          const raw = JSON.parse(await file.text());
          if (raw?.format !== 'myzone-knowledge') return { ok: false, error: 'This is not a notes & documents backup.' };
          const fixed = migrateAndValidate({ ...data, notes: raw.notes, noteFolders: raw.noteFolders, docFolders: raw.docFolders, documents: raw.documents });
          await apply({ type: 'knowledge/restore', notes: fixed.data.notes, noteFolders: fixed.data.noteFolders, docFolders: fixed.data.docFolders, documents: fixed.data.documents, at: new Date().toISOString() });
          const report = await library.recover();
          const summary = { notes: fixed.data.notes.length, noteFolders: fixed.data.noteFolders.length, documents: fixed.data.documents.length, docFolders: fixed.data.docFolders.length, versions: 0 };
          return { ok: true, summary, missingFiles: report.missing.length };
        } catch (err) {
          return { ok: false, error: `Could not read that file: ${(err as Error).message}` };
        }
      },
    },
  };
}

/** When IndexedDB is missing, sync cannot keep its bookkeeping: say so clearly. */
function browserSyncPlaceholder(): MyzoneApi['sync'] {
  const no = async () => ({ ok: false as const, error: 'This browser does not allow app storage (IndexedDB), so cloud sync is not available here.' });
  const status = {
    available: false, reason: 'This browser does not allow app storage (IndexedDB), so cloud sync is not available here.', configured: false, url: null, signedIn: false, email: null,
    enabled: false, autoSync: false, syncing: false, lastSyncAt: null, lastOk: null, lastError: null, nextRetryAt: null, pending: 0, failing: 0,
    conflicts: 0, filesWaiting: 0, filesCloudOnly: 0, deviceId: null, deviceName: 'This browser', secureStorage: 'browser' as const,
  };
  return {
    status: async () => status, onStatus: () => () => undefined, configure: no, clearConfig: no, signIn: no, signUp: no, sendPasswordReset: no,
    completePasswordReset: no, enable: no, setAutoSync: no, syncNow: no, history: async () => [], conflicts: async () => [], dismissConflict: no,
    useConflictVersion: no, devices: async () => [], downloadFile: no, downloadAllFiles: no, exportAccount: no, disconnect: no,
  };
}

/** Calendars are connected in the Windows app; their events reach this device through cloud sync. */
function browserIntegrations(): MyzoneApi['integrations'] {
  const why = 'Connect Google or Outlook calendars in the Windows app. Their events then appear here through your private cloud sync.';
  const no = async () => ({ ok: false as const, error: why });
  const empty = { configured: false, clientId: null, needsBackend: false, backendReady: false };
  return {
    status: async () => ({ available: false, reason: why, providers: { google: { ...empty, needsBackend: true }, microsoft: empty }, connections: [], syncing: false, secureStorage: 'browser' as const }),
    onStatus: () => () => undefined,
    configure: no, connect: no, refreshCalendars: no, selectCalendar: no, syncNow: no, setWriteAccess: no, createEvent: no, updateEvent: no, deleteEvent: no, disconnect: no,
  };
}

/** Email is read in the Windows app only (tokens stay in Windows-encrypted storage). */
function browserMail(): MyzoneApi['mail'] {
  const why = 'Turning emails into tasks, notes or events works in the Windows app. What you create there appears here through your private cloud sync.';
  const no = async () => ({ ok: false as const, error: why });
  return {
    status: async () => ({ available: false, reason: why, providers: { google: { configured: false, backendReady: false }, microsoft: { configured: false, backendReady: false } }, connections: [], secureStorage: 'browser' as const }),
    onStatus: () => () => undefined,
    connect: no, disconnect: no, search: no, open: no,
  };
}

function download(name: string, text: string) {
  void saveFile(name, new Blob([text], { type: 'application/json' }));
}

/** Stand-in when IndexedDB is missing entirely: library features report that clearly. */
function noIdb(): IdbStore {
  const err = async () => { throw new Error('This browser does not support offline file storage (IndexedDB).'); };
  return { get: err, put: err, delete: err, keys: async () => [], close: () => undefined } as unknown as IdbStore;
}

export const api: MyzoneApi = window.api ?? createBrowserApi();
export const isDesktop = !!window.api;
