// The sync engine's view of this browser / phone. Rows come from the app data
// (the same rows mapping as Windows); bookkeeping lives in IndexedDB.
//
// There is no separate outbox here: a row is "waiting to sync" when its content
// differs from what was last confirmed by the server (sync_state.hash). That is
// worked out again every time, so a change can never be lost when the browser
// closes the app in the middle of a sync, and a retried change keeps the same
// op_id (made from its content), so the server never applies it twice.
import { rowKey, toRows, uuidV5, V5_TABLES, type Row, type RowSet } from '@shared/storage/rows';
import {
  backoffDelay, rowKeyOf, stripDeviceFields, SYNC_TABLES,
  type Decision, type LocalPort, type LocalView, type Pending, type PushChange, type SyncItem, type SyncTable,
} from '@shared/sync/engine';
import { applyTakes, changesData, syncedContentHash } from '@shared/sync/apply';
import type { AppData } from '@shared/types';
import type { IdbStore, StoreName } from '../storage/idb';

type Obj = Record<string, unknown>;

export interface StateRec { id: string; table: SyncTable; uuid: string; key: string; local_id: string; scope: string | null; server_version: number; hash: string | null; synced_at: string }
export interface FailRec { id: string; op_id: string; attempts: number; next_attempt_at: string; last_error: string }
export interface ParkedRec { id: string; item: SyncItem; parked_at: string }
export interface ConflictRec { id?: number; detected_at: string; table: string; uuid: string; row_key: string; kept: 'local' | 'remote'; reason: string; local_data: Obj | null; remote_data: Obj | null; dismissed_at: string | null }
export interface HistoryRec { id?: number; started_at: string; finished_at: string; ok: boolean; trigger: string; pulled: number; pushed: number; conflicts: number; files_up: number; files_down: number; error: string | null }

/** What the port needs from the browser app. */
export interface SyncHost {
  current(): AppData;
  /** Change rows and write sync bookkeeping in ONE IndexedDB transaction. */
  applyFromSync(mutate: (rows: RowSet) => void, extra: { stores: StoreName[]; write: (tx: IDBTransaction) => void }): Promise<void>;
  versionOf(t: SyncTable, key: string): number;
}

const BOOK: StoreName[] = ['sync_state', 'sync_parked', 'sync_fail', 'sync_conflicts', 'meta'];
const DELETED = syncedContentHash('goals', null, true);
const scopeOf = (t: SyncTable, r: Row): string | null =>
  t === 'categories' || t === 'folders' ? String(r.cols.kind) : t === 'milestones' ? String(r.cols.goal_id) : t === 'habit_logs' ? String(r.cols.habit_id) : null;

export class IdbLocalPort implements LocalPort {
  private cache: { data: AppData; index: Map<string, Row> } | null = null;
  private states: Map<string, StateRec> | null = null;

  constructor(private idb: IdbStore, private host: SyncHost, private now: () => Date = () => new Date()) {}

  async deviceId(): Promise<string> {
    let id = await this.idb.get<string>('meta', 'device_id');
    if (!id) { id = crypto.randomUUID(); await this.idb.put('meta', 'device_id', id); }
    return id;
  }

  async cursor(): Promise<number> {
    return Number((await this.idb.get<number>('meta', 'sync_cursor')) ?? 0);
  }

  async backfillTables(): Promise<readonly SyncTable[] | null> {
    return (await this.idb.get('meta', 'sync_backfill_v5')) ? null : V5_TABLES;
  }

  async backfillDone(): Promise<void> {
    await this.idb.put('meta', 'sync_backfill_v5', this.now().toISOString());
  }

  private rows() {
    const data = this.host.current();
    if (this.cache?.data !== data) {
      const { rows } = toRows(data);
      const index = new Map<string, Row>();
      for (const t of SYNC_TABLES) for (const r of rows[t]) index.set(`${t}|${rowKey(t, r)}`, r);
      this.cache = { data, index };
    }
    return this.cache.index;
  }

  private async stateMap(): Promise<Map<string, StateRec>> {
    if (!this.states) this.states = new Map((await this.idb.getAll<StateRec>('sync_state')).map((s) => [s.id, s]));
    return this.states;
  }

  private changed(t: SyncTable, r: Row | undefined, st: StateRec | undefined): boolean {
    if (!r) return !!st && st.hash !== DELETED;
    return !st || st.hash !== syncedContentHash(t, r.data, false);
  }

  async view(table: SyncTable, uuid: string, key: string): Promise<LocalView> {
    const r = this.rows().get(`${table}|${key}`);
    const st = (await this.stateMap()).get(`${table}|${uuid}`);
    const pending = this.changed(table, r, st);
    return { exists: !!r, data: r?.data ?? null, pending, pendingDelete: pending && !r };
  }

  /** Every row whose content differs from what the server last confirmed. */
  private async diff(): Promise<{ t: SyncTable; key: string; uuid: string; row?: Row; st?: StateRec }[]> {
    const index = this.rows();
    const states = await this.stateMap();
    const out: { t: SyncTable; key: string; uuid: string; row?: Row; st?: StateRec }[] = [];
    const seen = new Set<string>();
    for (const t of SYNC_TABLES) {
      for (const [k, r] of index) {
        if (!k.startsWith(`${t}|`)) continue;
        const id = `${t}|${r.uuid}`;
        seen.add(id);
        const st = states.get(id);
        if (this.changed(t, r, st)) out.push({ t, key: k.slice(t.length + 1), uuid: r.uuid, row: r, st });
      }
    }
    for (const st of states.values()) if (!seen.has(st.id) && this.changed(st.table, undefined, st)) out.push({ t: st.table, key: st.key, uuid: st.uuid, st });
    return out;
  }

  async pending(limit: number): Promise<Pending[]> {
    const fails = new Map((await this.idb.getAll<FailRec>('sync_fail')).map((f) => [f.id, f]));
    const nowIso = this.now().toISOString();
    const out: Pending[] = [];
    for (const { t, key, uuid, row: r, st } of await this.diff()) {
      if (out.length >= limit) break;
      const data = r ? stripDeviceFields(t, r.data) : null;
      const hash = syncedContentHash(t, r?.data ?? null, !r);
      const base = st?.server_version ?? null;
      const opId = uuidV5(`op|${t}|${uuid}|${base ?? 0}|${hash}`);
      const f = fails.get(`${t}|${key}`);
      if (f && f.op_id === opId && f.next_attempt_at > nowIso) continue;
      const change: PushChange = {
        op_id: opId, table: t, uuid, local_id: r?.id ?? st!.local_id, scope: r ? scopeOf(t, r) : st!.scope,
        position: r?.position ?? 0, data, created_at: r?.created_at ?? null, updated_at: r?.updated_at ?? null, deleted_at: r?.deleted_at ?? null,
        deleted: !r, version: this.host.versionOf(t, key), base_server_version: base,
      };
      if (t === 'documents' && r) {
        const cf = r.data.cloudFile as { path?: string; sha256?: string; size?: number } | undefined;
        Object.assign(change, cf?.path ? { file_path: cf.path, file_sha256: cf.sha256 ?? null, file_size: cf.size ?? null } : { file_path: null, file_sha256: null, file_size: null });
      }
      out.push({ table: t, key, opId, change });
    }
    return out;
  }

  private stateOf(t: SyncTable, uuid: string, key: string, local_id: string, scope: string | null, sv: number, hash: string | null): StateRec {
    return { id: `${t}|${uuid}`, table: t, uuid, key, local_id, scope, server_version: sv, hash, synced_at: this.now().toISOString() };
  }

  async acknowledge(p: Pending, serverVersion: number): Promise<void> {
    const c = p.change;
    const st = this.stateOf(p.table, c.uuid, p.key, c.local_id, c.scope, serverVersion, syncedContentHash(p.table, c.data, c.deleted));
    await this.idb.transaction(['sync_state', 'sync_fail'], 'readwrite', (tx) => {
      tx.objectStore('sync_state').put(st);
      tx.objectStore('sync_fail').delete(`${p.table}|${p.key}`);
    });
    (await this.stateMap()).set(st.id, st);
  }

  async failed(p: Pending, error: string): Promise<void> {
    const id = `${p.table}|${p.key}`;
    const prev = await this.idb.get<FailRec>('sync_fail', id);
    const attempts = prev?.op_id === p.opId ? prev.attempts : 0;
    const next = new Date(this.now().getTime() + backoffDelay(attempts)).toISOString();
    await this.idb.transaction(['sync_fail'], 'readwrite', (tx) => {
      tx.objectStore('sync_fail').put({ id, op_id: p.opId, attempts: attempts + 1, next_attempt_at: next, last_error: error.slice(0, 300) } satisfies FailRec);
    });
  }

  async apply(decisions: Decision[], cursor: number | null): Promise<void> {
    const at = this.now().toISOString();
    const parked = (await this.idb.getAll<ParkedRec>('sync_parked')).map((p) => p.item);
    const newStates: StateRec[] = [];
    let toPark: SyncItem[] = [];
    let unpark: SyncItem[] = [];
    const mutate = (rows: RowSet) => { ({ park: toPark, unpark } = applyTakes(rows, decisions, parked)); };
    const write = (tx: IDBTransaction) => {
      const state = tx.objectStore('sync_state');
      const put = (item: SyncItem, hash: string | null) => {
        const s = this.stateOf(item.table, item.uuid, rowKeyOf(item.table, item), item.local_id, item.scope, item.server_version, hash);
        state.put(s);
        newStates.push(s);
      };
      for (const d of decisions) {
        if (toPark.includes(d.item)) continue;
        // keep-local: the server version becomes the base, but our content still differs (no hash)
        put(d.item, d.kind === 'keep-local' ? null : syncedContentHash(d.item.table, d.item.data, d.item.deleted));
        if (d.conflict) {
          tx.objectStore('sync_conflicts').add({
            detected_at: at, table: d.item.table, uuid: d.item.uuid, row_key: rowKeyOf(d.item.table, d.item), kept: d.conflict.kept,
            reason: d.conflict.reason, local_data: d.conflict.local, remote_data: d.conflict.remote, dismissed_at: null,
          } satisfies ConflictRec);
        }
      }
      for (const item of unpark) {
        tx.objectStore('sync_parked').delete(`${item.table}|${item.uuid}`);
        if (parked.includes(item)) put(item, syncedContentHash(item.table, item.data, item.deleted));
      }
      for (const item of toPark) tx.objectStore('sync_parked').put({ id: `${item.table}|${item.uuid}`, item, parked_at: at } satisfies ParkedRec);
      if (cursor !== null) tx.objectStore('meta').put(cursor, 'sync_cursor');
    };
    const views = new Map<string, LocalView>();
    for (const d of decisions) views.set(`${d.item.table}|${d.item.uuid}`, await this.view(d.item.table, d.item.uuid, rowKeyOf(d.item.table, d.item)));
    const needsData = parked.length > 0 || changesData(decisions, (d) => views.get(`${d.item.table}|${d.item.uuid}`)!);
    try {
      if (needsData) await this.host.applyFromSync(mutate, { stores: BOOK, write });
      else await this.idb.transaction(BOOK, 'readwrite', write);
    } catch (err) {
      this.states = null; // re-read: nothing of the failed transaction was kept
      throw err;
    }
    const map = await this.stateMap();
    for (const s of newStates) map.set(s.id, s);
    this.cache = null;
  }

  /** Rows waiting to be sent (for the status chip). */
  async pendingCount(): Promise<number> {
    return (await this.diff()).length;
  }

  async failingCount(): Promise<number> {
    const nowIso = this.now().toISOString();
    return (await this.idb.getAll<FailRec>('sync_fail')).filter((f) => f.next_attempt_at > nowIso || f.attempts > 0).length;
  }

  /** Forget everything about the previous account (never mixes accounts). */
  async reset(): Promise<void> {
    await this.idb.transaction(['sync_state', 'sync_parked', 'sync_fail', 'meta'], 'readwrite', (tx) => {
      for (const s of ['sync_state', 'sync_parked', 'sync_fail'] as const) tx.objectStore(s).clear();
      for (const k of ['sync_cursor', 'sync_user_id', 'sync_consent_at']) tx.objectStore('meta').delete(k);
    });
    this.states = null;
    this.cache = null;
  }
}
