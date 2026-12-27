// IndexedDB database for the browser / mobile build: the same tables as the
// SQLite database on Windows (one object store per table), written through
// the shared rows mapping, only changed rows, in one transaction.
import { canonicalJson, collectionCounts, fromRows, rowKey, TABLES, toRows, V5_TABLES, type DocumentMeta, type Row, type RowSet, type TableName } from '@shared/storage/rows';
import { checkRows } from '@shared/storage/integrity';
import type { IntegrityReport } from '@shared/ipc';
import type { AppData } from '@shared/types';
import type { IdbStore, StoreName } from './idb';

/** More writes that must happen in the same transaction as a save. */
export interface ExtraWrites { stores: StoreName[]; write: (tx: IDBTransaction) => void }

/** A row as stored in IndexedDB: the shared Row plus its key and version. */
export interface IdbRow extends Row { key: string; version: number; row_updated_at: string }

export const IDB_MIRROR_KEY = 'json_mirror_content_sha256';
export const DATABASE_EXPORT_FORMAT = 'myzone-database-export';

export async function contentHash(data: AppData): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalJson(data));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const signature = (r: Row) => JSON.stringify([r.uuid, r.position, r.cols, r.data]);

export class IdbDatabase {
  private saved = new Map<TableName, Map<string, { sig: string; version: number }>>();
  private savedMeta = '';

  constructor(private idb: IdbStore, private now: () => Date = () => new Date()) {}

  /** Row version as last saved (1 when unknown). */
  versionOf(t: TableName, key: string): number {
    return this.saved.get(t)?.get(key)?.version ?? 1;
  }

  async readRows(): Promise<{ rows: RowSet; meta: DocumentMeta | null; versions: Map<TableName, Map<string, number>> }> {
    const rows = {} as RowSet;
    const versions = new Map<TableName, Map<string, number>>();
    for (const t of TABLES) {
      const list = await this.idb.getAll<IdbRow>(t);
      rows[t] = list.map(({ key: _k, version: _v, row_updated_at: _u, ...r }) => r);
      versions.set(t, new Map(list.map((r) => [r.key, r.version])));
    }
    const meta = (await this.idb.get<DocumentMeta>('meta', 'document')) ?? null;
    return { rows, meta, versions };
  }

  async getMeta<T = string>(key: string): Promise<T | undefined> {
    return this.idb.get<T>('meta', key);
  }

  /** null when nothing has been stored in the tables yet. */
  async load(): Promise<AppData | null> {
    const { rows, meta, versions } = await this.readRows();
    if (!meta) return null;
    this.saved.clear();
    for (const t of TABLES) {
      const v = versions.get(t)!;
      this.saved.set(t, new Map(rows[t].map((r) => { const k = rowKey(t, r); return [k, { sig: signature(r), version: v.get(k) ?? 1 }]; })));
    }
    this.savedMeta = JSON.stringify(meta);
    return fromRows(rows, meta);
  }

  /** Write the changed rows (version + 1) and remove deleted ones, in one transaction. */
  async save(data: AppData, extraMeta: Record<string, unknown> = {}, extra?: ExtraWrites): Promise<{ upserted: number; deleted: number }> {
    const { rows, meta } = toRows(data);
    const at = this.now().toISOString();
    const plan: { t: TableName; put: IdbRow[]; remove: string[] }[] = [];
    for (const t of TABLES) {
      const before = this.saved.get(t) ?? new Map();
      const seen = new Set<string>();
      const put: IdbRow[] = [];
      for (const r of rows[t]) {
        const key = rowKey(t, r);
        if (seen.has(key)) throw new Error(`Duplicate ${t} id "${r.id}"`);
        seen.add(key);
        const prev = before.get(key);
        if (!prev || prev.sig !== signature(r)) put.push({ ...r, key, version: (prev?.version ?? 0) + 1, row_updated_at: at });
      }
      plan.push({ t, put, remove: [...before.keys()].filter((k) => !seen.has(k)) });
    }
    const metaText = JSON.stringify(meta);
    const stores: StoreName[] = [...new Set<StoreName>([...TABLES, 'meta', ...(extra?.stores ?? [])])];
    await this.idb.transaction(stores, 'readwrite', (tx) => {
      extra?.write(tx);
      for (const { t, put, remove } of plan) {
        const s = tx.objectStore(t);
        for (const k of remove) s.delete(k);
        for (const r of put) s.put(r);
      }
      const m = tx.objectStore('meta');
      if (metaText !== this.savedMeta) m.put(meta, 'document');
      m.put(at, 'last_saved_at');
      for (const [k, v] of Object.entries(extraMeta)) m.put(v, k);
    });
    let upserted = 0;
    let deleted = 0;
    for (const { t, put, remove } of plan) {
      const m = this.saved.get(t) ?? new Map();
      for (const k of remove) { m.delete(k); deleted++; }
      for (const r of put) { m.set(r.key, { sig: signature(r), version: r.version }); upserted++; }
      this.saved.set(t, m);
    }
    this.savedMeta = metaText;
    return { upserted, deleted };
  }

  /** Remove every table row (used when an import into the tables failed). */
  async clear(): Promise<void> {
    await this.idb.transaction([...TABLES, 'meta'], 'readwrite', (tx) => {
      for (const t of TABLES) tx.objectStore(t).clear();
      tx.objectStore('meta').delete('document');
    });
    this.saved.clear();
    this.savedMeta = '';
  }

  async counts(): Promise<Record<string, { total: number; deleted: number }>> {
    const out: Record<string, { total: number; deleted: number }> = {};
    for (const t of TABLES) {
      const list = await this.idb.getAll<IdbRow>(t);
      out[t] = { total: list.length, deleted: list.filter((r) => r.deleted_at).length };
    }
    return out;
  }

  async integrityCheck(current?: AppData): Promise<IntegrityReport> {
    const { rows, meta } = await this.readRows();
    const { errors, warnings } = checkRows(rows);
    if (!meta) errors.push('The database tables are empty.');
    else if (current && canonicalJson(fromRows(rows, meta)) !== canonicalJson(current)) errors.push('The database does not match the data the app is showing.');
    return { ok: errors.length === 0, errors, warnings, counts: await this.counts(), checkedAt: this.now().toISOString() };
  }

  /**
   * One-time safe move of the legacy single-value data into the tables:
   * keep a verified copy of the legacy value, import, compare, and only then
   * mark the tables as the place the data lives. The legacy value is kept.
   */
  async migrateLegacy(data: AppData, legacyRaw: unknown): Promise<{ ok: boolean; backupKey?: string; error?: string; counts: Record<string, number> }> {
    const counts = collectionCounts(data);
    try {
      const backupKey = `data.pre-database.${this.now().toISOString()}`;
      if (legacyRaw !== undefined) {
        await this.idb.put('kv', backupKey, legacyRaw);
        const back = await this.idb.get<unknown>('kv', backupKey);
        if (canonicalJson(back) !== canonicalJson(legacyRaw)) throw new Error('Backup verification failed');
      }
      await this.clear();
      await this.save(data, { [IDB_MIRROR_KEY]: await contentHash(data) });
      const { rows, meta } = await this.readRows();
      const { errors } = checkRows(rows);
      if (errors.length) throw new Error(errors.slice(0, 3).join('; '));
      if (!meta || canonicalJson(fromRows(rows, meta)) !== canonicalJson(data)) throw new Error('Data read back from the tables differs from the original');
      for (const t of TABLES) if (rows[t].length !== toRows(data).rows[t].length) throw new Error(`Row count differs in ${t}`);
      await this.idb.put('meta', 'migrated_at', this.now().toISOString());
      return { ok: true, backupKey: legacyRaw !== undefined ? backupKey : undefined, counts };
    } catch (err) {
      await this.clear().catch(() => undefined);
      return { ok: false, error: (err as Error).message, counts };
    }
  }

  /** Portable export of every table (browser equivalent of a .db copy). */
  async exportTables(appVersion: string): Promise<string> {
    const { rows, meta } = await this.readRows();
    return JSON.stringify({ format: DATABASE_EXPORT_FORMAT, version: 1, exportedAt: this.now().toISOString(), appVersion, meta, rows }, null, 2);
  }
}

/** Read a portable database export back into app data (validated by the caller). */
export function parseTablesExport(text: string): { ok: true; data: AppData } | { ok: false; error: string } {
  let raw: { format?: string; version?: number; meta?: DocumentMeta; rows?: RowSet };
  try { raw = JSON.parse(text); } catch { return { ok: false, error: 'That file is not valid JSON' }; }
  if (raw?.format !== DATABASE_EXPORT_FORMAT || raw.version !== 1 || !raw.meta || !raw.rows) return { ok: false, error: 'That file is not a Myzone database export' };
  // Exports made before app 2.0 do not have the newer tables.
  for (const t of V5_TABLES) raw.rows[t] ??= [];
  for (const t of TABLES) if (!Array.isArray(raw.rows[t])) return { ok: false, error: `The export is missing the ${t} table` };
  const { errors } = checkRows(raw.rows);
  if (errors.length) return { ok: false, error: `The export is damaged: ${errors.slice(0, 3).join('; ')}` };
  return { ok: true, data: fromRows(raw.rows, raw.meta) };
}
