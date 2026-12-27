import fs from 'node:fs';
import { applyAction } from '@shared/actions';
import { createEmptyData } from '@shared/defaults';
import { migrateAndValidate, type LoadResult } from '@shared/migrations';
import { actionSchema, MAIN_ONLY_ACTIONS, SCHEMA_VERSION } from '@shared/schema';
import type { Action, AppData } from '@shared/types';
import type { DataSnapshot, DataStatus } from '@shared/ipc';
import type Store from 'electron-store';
import { openStore, writeBackup } from './persistence';
import { backupPath, snapshotFile, snapshotText, writeQuarantine } from './backups';
import { contentHash, MIRROR_KEY, openDatabase } from './db/database';
import type { SqliteStore } from './db/sqlite-store';
import { fromRows, toRows, type RowSet } from '@shared/storage/rows';

const FILE = 'myzone-data';
const SAVE_DELAY_MS = 150;
const BACKUP_INTERVAL_MS = 10 * 60_000;

/**
 * Single source of truth for app data. Renderers send actions; this class
 * validates them, applies the shared reducer, saves, and notifies listeners.
 *
 * Safety rules (v1.1):
 * - Before a schema migration the original file is copied to backups/ (never overwritten).
 *   If that copy fails, the app runs read-only instead of migrating on disk.
 * - Data written by a newer app version is opened read-only, never saved over.
 * - Items that fail validation are written to a quarantine file, not dropped.
 */
export class DataService {
  private store: Store<Record<string, unknown>>;
  private data: AppData;
  private revision = 0;
  private saveTimer: NodeJS.Timeout | null = null;
  private backupTimer: NodeJS.Timeout;
  private listeners = new Set<(s: DataSnapshot) => void>();
  private status: DataStatus = { readOnly: false };
  private beforeApply = new Set<(action: Action, data: AppData) => void>();
  private db: SqliteStore | null = null;
  private beforeUpgradeHash: string | undefined;

  /**
   * Phase 4: data lives in a SQLite database (myzone.db). The legacy
   * JSON file is still written on every save as a mirror, so older app
   * versions (rollback) keep working with current data.
   */
  constructor(private dir: string, private opts: { database?: boolean; libraryRoot?: () => string | null; timeZone?: () => string } = {}) {
    this.store = openStore<Record<string, unknown>>(FILE, dir, {});
    this.data = this.load(this.store.store, true);
    this.attachDatabase();
    this.backupTimer = setInterval(() => { if (!this.status.readOnly) writeBackup(FILE, dir); }, BACKUP_INTERVAL_MS);
  }

  /** Load a raw document into memory, taking backups and quarantining as needed. */
  private load(raw: Record<string, unknown>, startup: boolean): AppData {
    const isNew = Object.keys(raw).length === 0;
    if (isNew) {
      this.status = { readOnly: false };
      const data = createEmptyData();
      this.data = data;
      this.flush();
      return data;
    }
    if (startup) writeBackup(FILE, this.dir); // rolling copy, as in v1
    const result: LoadResult = migrateAndValidate(raw);
    const status: DataStatus = { readOnly: false };

    if (result.newerVersion) {
      status.readOnly = true;
      status.reason = `This data was saved by a newer version of Myzone (data version ${result.fromVersion}, this app understands ${SCHEMA_VERSION}). Nothing will be saved until you update the app.`;
    }
    if (result.migrated && !status.readOnly) {
      this.beforeUpgradeHash = contentHash(raw as unknown as AppData);
      try {
        status.migrationBackup = snapshotFile(this.store.path, this.dir, 'pre-migration', `v${result.fromVersion}`);
        const last = result.data.migrationLog?.at(-1);
        if (last) last.backupFile = status.migrationBackup;
      } catch (err) {
        status.readOnly = true;
        status.reason = `Could not back up your data before upgrading it (${(err as Error).message}). The app is read-only so nothing changes on disk.`;
      }
    }
    if (result.dropped.length) {
      try {
        status.quarantineFile = writeQuarantine(this.dir, result.dropped) ?? undefined;
        status.droppedCount = result.dropped.length;
      } catch (err) {
        status.readOnly = true;
        status.reason = `Some items could not be loaded and could not be set aside (${(err as Error).message}). The app is read-only so nothing is lost.`;
      }
    }
    this.status = status;
    this.data = result.data;
    if (!status.readOnly && (result.migrated || result.repaired)) this.flush();
    return result.data;
  }

  private attachDatabase() {
    if (this.opts.database === false) return;
    if (this.status.readOnly) {
      this.status.database = { active: false, engine: 'json', reason: 'The data is read-only, so the database was not opened.' };
      return;
    }
    try {
      let libraryRoot: string | null = null;
      try { libraryRoot = this.opts.libraryRoot?.() ?? null; } catch { /* checked later from Settings */ }
      const { store, data, info } = openDatabase({ dir: this.dir, jsonFile: this.store.path, data: this.data, libraryRoot, beforeUpgradeHash: this.beforeUpgradeHash });
      this.db = store;
      this.data = data;
      this.status.database = info;
    } catch (err) {
      this.db = null;
      this.status.database = { active: false, engine: 'json', reason: `The database could not be opened (${(err as Error).message}). The app keeps using its JSON file.` };
    }
  }

  /**
   * Apply rows that came from the cloud. Local edits are saved (and queued)
   * first; the cloud rows are then saved without being queued again, and
   * `inTransaction` runs inside the same database transaction (sync bookkeeping).
   */
  applyFromSync(mutate: (rows: RowSet) => void, inTransaction: () => void, opts: { capture?: boolean } = {}): { dropped: number } {
    if (this.status.readOnly) throw new Error(this.status.reason ?? 'Data is read-only');
    if (!this.db) throw new Error('Sync needs the database');
    this.flush();
    const { rows, meta } = toRows(this.data);
    mutate(rows);
    const result = migrateAndValidate(fromRows(rows, meta));
    if (result.dropped.length) {
      try { writeQuarantine(this.dir, result.dropped); } catch (err) { console.error('[sync] quarantine failed:', (err as Error).message); }
    }
    const next = result.data;
    this.store.store = next as unknown as Record<string, unknown>;
    try {
      this.db.save(next, { [MIRROR_KEY]: contentHash(next) }, { capture: opts.capture ?? false, inTransaction });
    } catch (err) {
      this.store.store = this.data as unknown as Record<string, unknown>; // nothing applied; the next sync tries again
      throw err;
    }
    this.data = next;
    this.revision++;
    this.emit();
    return { dropped: result.dropped.length };
  }

  /** The open database, if any (for integrity checks, backups and repositories). */
  get database(): SqliteStore | null {
    return this.db;
  }

  snapshot(): DataSnapshot {
    return { data: this.data, revision: this.revision, status: this.status };
  }

  /**
   * Apply one action. `source` is 'renderer' for anything that came over IPC:
   * those may not use the main-only actions that describe files on disk.
   */
  dispatch(input: unknown, source: 'renderer' | 'main' = 'renderer'): { ok: boolean; revision: number; error?: string } {
    if (this.status.readOnly) return { ok: false, revision: this.revision, error: this.status.reason ?? 'Data is read-only' };
    const parsed = actionSchema.safeParse(input);
    if (!parsed.success) {
      return { ok: false, revision: this.revision, error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') };
    }
    if (source === 'renderer' && MAIN_ONLY_ACTIONS.has(parsed.data.type)) {
      return { ok: false, revision: this.revision, error: `${parsed.data.type} is handled by the app itself` };
    }
    for (const hook of this.beforeApply) {
      try { hook(parsed.data, this.data); } catch (err) { console.error('beforeApply hook failed', err); }
    }
    if (parsed.data.type === 'data/restore' || parsed.data.type === 'knowledge/restore') {
      // Save pending changes first, so the "pre-import" backup really holds the data as it is now.
      try { this.flush(); snapshotFile(this.store.path, this.dir, 'pre-import'); } catch (err) {
        return { ok: false, revision: this.revision, error: `Could not back up current data first: ${(err as Error).message}` };
      }
    }
    const next = applyAction(this.data, parsed.data, this.opts.timeZone?.());
    if (next !== this.data) {
      this.data = next;
      this.revision++;
      this.scheduleSave();
      this.emit();
    }
    return { ok: true, revision: this.revision };
  }

  /**
   * Roll back to a file in backups/ (e.g. the pre-migration copy). The current
   * data is snapshotted first, so a rollback can itself be undone.
   */
  restoreBackup(file: string): { ok: boolean; error?: string; backup?: string } {
    try {
      const source = backupPath(this.dir, file);
      const text = fs.readFileSync(source, 'utf8');
      const raw = JSON.parse(text);
      this.flush();
      const backup = snapshotText(JSON.stringify(this.store.store, null, '\t'), this.dir, 'pre-restore');
      // Write the backup's original text back as the data file, then load it as at startup.
      this.store.store = raw;
      const wasReadOnly = this.status.readOnly;
      this.status = { readOnly: false };
      this.load(raw, false);
      if (wasReadOnly && !this.status.readOnly) this.status.reason = undefined;
      this.flush();
      this.revision++;
      this.emit();
      return { ok: true, backup };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }

  onChange(listener: (s: DataSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Called with every valid action before it is applied (e.g. to keep note history). */
  onBeforeApply(hook: (action: Action, data: AppData) => void): () => void {
    this.beforeApply.add(hook);
    return () => this.beforeApply.delete(hook);
  }

  get current(): AppData {
    return this.data;
  }

  get isReadOnly(): boolean {
    return this.status.readOnly;
  }

  get filePath(): string {
    return this.store.path;
  }

  get dataDir(): string {
    return this.dir;
  }

  private emit() {
    const snap = this.snapshot();
    this.listeners.forEach((l) => l(snap));
  }

  private scheduleSave() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.flush(), SAVE_DELAY_MS);
  }

  /** Write immediately (also called on quit). Never writes in read-only mode. */
  flush() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    if (this.status.readOnly) return;
    // JSON mirror first: if the app stops between the two writes, the next
    // start sees the mirror checksum differ and rebuilds the database from it.
    this.store.store = this.data as unknown as Record<string, unknown>;
    if (!this.db) return;
    try {
      this.db.save(this.data, { [MIRROR_KEY]: contentHash(this.data) });
      if (this.status.database) {
        this.status.database.lastSavedAt = this.db.getMeta('last_saved_at') ?? undefined;
        delete this.status.database.lastError;
      }
    } catch (err) {
      // The JSON file has the data; the database is rebuilt from it at next start.
      console.error('[db] save failed:', (err as Error).message);
      if (this.status.database) this.status.database.lastError = (err as Error).message;
    }
  }

  dispose() {
    this.flush();
    try { this.db?.close(); } catch { /* ignore */ }
    this.db = null;
    clearInterval(this.backupTimer);
    if (!this.status.readOnly) writeBackup(FILE, this.dir);
  }
}
