// The sync engine's view of this Windows device: rows come from the app data
// (through the shared rows mapping), bookkeeping lives in SQLite (sync_outbox,
// sync_state, sync_parked, sync_conflicts), and cloud rows are applied through
// DataService so the screens update and nothing is queued back.
import { createHash, randomUUID } from 'node:crypto';
import { canonicalJson, rowKey, toRows, V5_TABLES, type Row, type RowSet } from '@shared/storage/rows';
import {
  backoffDelay, isSyncTable, rowKeyOf, stripDeviceFields,
  type Decision, type LocalPort, type LocalView, type Pending, type PushChange, type SyncItem, type SyncTable,
} from '@shared/sync/engine';
import { applyTakes, changesData } from '@shared/sync/apply';
import type { DataService } from '../data-service';
import type { SqliteStore } from '../db/sqlite-store';

type Obj = Record<string, unknown>;
const contentHash = (data: Obj | null, deleted: boolean) => createHash('sha256').update(deleted ? 'deleted' : canonicalJson(data)).digest('hex');

interface OutboxRow { table_name: string; row_key: string; uuid: string; local_id: string; scope: string | null; op_id: string; attempts: number }

export class SqliteLocalPort implements LocalPort {
  /** built once per apply/view round from the in-memory data */
  private rowsCache: { revision: number; rows: RowSet; index: Map<string, Row> } | null = null;

  constructor(private ds: DataService, private db: SqliteStore, private now: () => Date = () => new Date()) {}

  deviceId(): string {
    let id = this.db.getMeta('device_id');
    if (!id) { id = randomUUID(); this.db.setMeta('device_id', id); }
    return id;
  }

  cursor(): number {
    return Number(this.db.getMeta('sync_cursor') ?? 0);
  }

  private rows() {
    const rev = this.ds.snapshot().revision;
    if (!this.rowsCache || this.rowsCache.revision !== rev) {
      const { rows } = toRows(this.ds.current);
      const index = new Map<string, Row>();
      for (const t of Object.keys(rows) as (keyof RowSet)[]) for (const r of rows[t]) index.set(`${t}|${rowKey(t, r)}`, r);
      this.rowsCache = { revision: rev, rows, index };
    }
    return this.rowsCache;
  }

  private outbox(table: string, key: string): OutboxRow | undefined {
    return this.db.db.prepare('SELECT * FROM sync_outbox WHERE table_name = ? AND row_key = ?').get(table, key) as OutboxRow | undefined;
  }

  view(table: SyncTable, _uuid: string, key: string): LocalView {
    const r = this.rows().index.get(`${table}|${key}`);
    const ob = this.outbox(table, key);
    return { exists: !!r, data: r?.data ?? null, pending: !!ob, pendingDelete: !!ob && !r };
  }

  pending(limit: number): Pending[] {
    const nowIso = this.now().toISOString();
    const list = this.db.db.prepare('SELECT * FROM sync_outbox WHERE next_attempt_at IS NULL OR next_attempt_at <= ? ORDER BY queued_at LIMIT ?').all(nowIso, limit) as unknown as OutboxRow[];
    const { index } = this.rows();
    const out: Pending[] = [];
    for (const o of list) {
      if (!isSyncTable(o.table_name)) { this.db.db.prepare('DELETE FROM sync_outbox WHERE table_name = ? AND row_key = ?').run(o.table_name, o.row_key); continue; }
      const t = o.table_name;
      const r = index.get(`${t}|${o.row_key}`);
      const base = this.db.db.prepare('SELECT server_version, data_hash FROM sync_state WHERE table_name = ? AND uuid = ?').get(t, o.uuid) as { server_version: number; data_hash: string | null } | undefined;
      const stripped = r ? stripDeviceFields(t, r.data) : null;
      if (base?.data_hash && base.data_hash === contentHash(stripped, !r)) {
        // Only this device's own fields changed (e.g. a local file check): nothing to send.
        this.db.db.prepare('DELETE FROM sync_outbox WHERE table_name = ? AND row_key = ? AND op_id = ?').run(t, o.row_key, o.op_id);
        continue;
      }
      const change: PushChange = {
        op_id: o.op_id, table: t, uuid: o.uuid, local_id: o.local_id, scope: o.scope,
        position: r?.position ?? 0, data: stripped,
        created_at: r?.created_at ?? null, updated_at: r?.updated_at ?? null, deleted_at: r?.deleted_at ?? null,
        deleted: !r, version: 1, base_server_version: base?.server_version ?? null,
      };
      if (t === 'documents' && r) Object.assign(change, this.fileColumns(r.data));
      const v = this.db.db.prepare(`SELECT version FROM ${t} WHERE uuid = ?`).get(o.uuid) as { version: number } | undefined;
      change.version = v?.version ?? 1;
      out.push({ table: t, key: o.row_key, opId: o.op_id, change });
    }
    return out;
  }

  /** Storage object of an uploaded library file (set by the file sync). */
  private fileColumns(doc: Obj): Partial<PushChange> {
    const f = doc.cloudFile as { path?: string; sha256?: string; size?: number } | undefined;
    return f?.path ? { file_path: f.path, file_sha256: f.sha256 ?? null, file_size: f.size ?? null } : { file_path: null, file_sha256: null, file_size: null };
  }

  acknowledge(p: Pending, serverVersion: number): void {
    const at = this.now().toISOString();
    this.db.transaction(() => {
      this.setState(p.table, p.change.uuid, p.key, serverVersion, at, contentHash(p.change.data, p.change.deleted));
      // Only if nothing newer was queued for this row meanwhile.
      this.db.db.prepare('DELETE FROM sync_outbox WHERE table_name = ? AND row_key = ? AND op_id = ?').run(p.table, p.key, p.opId);
    });
  }

  failed(p: Pending, error: string): void {
    const o = this.outbox(p.table, p.key);
    if (!o || o.op_id !== p.opId) return;
    const next = new Date(this.now().getTime() + backoffDelay(o.attempts)).toISOString();
    this.db.db.prepare('UPDATE sync_outbox SET attempts = attempts + 1, last_error = ?, next_attempt_at = ? WHERE table_name = ? AND row_key = ? AND op_id = ?')
      .run(error.slice(0, 300), next, p.table, p.key, p.opId);
  }

  private setState(table: string, uuid: string, key: string, sv: number, at: string, hash: string | null) {
    this.db.db.prepare(`INSERT INTO sync_state (table_name, uuid, row_key, server_version, synced_at, data_hash) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (table_name, uuid) DO UPDATE SET row_key = excluded.row_key, server_version = excluded.server_version, synced_at = excluded.synced_at, data_hash = excluded.data_hash`)
      .run(table, uuid, key, sv, at, hash);
  }

  backfillTables(): readonly SyncTable[] | null {
    return this.db.getMeta('sync_backfill_v5') ? null : V5_TABLES;
  }

  backfillDone(): void {
    this.db.setMeta('sync_backfill_v5', this.now().toISOString());
  }

  apply(decisions: Decision[], cursor: number | null): void {
    const at = this.now().toISOString();
    // Rows waiting for their parent from earlier rounds get another chance.
    const parked = (this.db.db.prepare('SELECT table_name, item FROM sync_parked').all() as { table_name: string; item: string }[])
      .map((p) => JSON.parse(p.item) as SyncItem);
    let toPark: SyncItem[] = [];
    let unpark: SyncItem[] = [];
    const mutate = (rows: RowSet) => {
      const r = applyTakes(rows, decisions, parked);
      toPark = r.park;
      unpark = r.unpark;
    };

    const bookkeeping = () => {
      for (const d of decisions) {
        const t = d.item.table;
        const key = rowKeyOf(t, d.item);
        if (toPark.includes(d.item)) continue;
        // keep-local: the server version is the new base, but our content still differs (no hash)
        this.setState(t, d.item.uuid, key, d.item.server_version, at, d.kind === 'keep-local' ? null : contentHash(stripDeviceFields(t, d.item.data), d.item.deleted));
        if (d.kind !== 'keep-local') this.db.db.prepare('DELETE FROM sync_outbox WHERE table_name = ? AND row_key = ?').run(t, key);
        if (d.conflict) {
          this.db.db.prepare('INSERT INTO sync_conflicts (detected_at, table_name, uuid, row_key, kept, reason, local_data, remote_data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
            .run(at, t, d.item.uuid, key, d.conflict.kept, d.conflict.reason, JSON.stringify(d.conflict.local), JSON.stringify(d.conflict.remote));
        }
      }
      for (const item of unpark) {
        this.db.db.prepare('DELETE FROM sync_parked WHERE table_name = ? AND uuid = ?').run(item.table, item.uuid);
        if (parked.includes(item)) this.setState(item.table, item.uuid, rowKeyOf(item.table, item), item.server_version, at, contentHash(stripDeviceFields(item.table, item.data), item.deleted));
      }
      for (const item of toPark) {
        this.db.db.prepare(`INSERT INTO sync_parked (table_name, uuid, item, parked_at) VALUES (?, ?, ?, ?)
          ON CONFLICT (table_name, uuid) DO UPDATE SET item = excluded.item, parked_at = excluded.parked_at`).run(item.table, item.uuid, JSON.stringify(item), at);
      }
      if (cursor !== null) this.db.setMeta('sync_cursor', String(cursor));
    };

    const needsData = parked.length > 0 || changesData(decisions, (d) => this.view(d.item.table, d.item.uuid, rowKeyOf(d.item.table, d.item)));
    if (needsData) this.ds.applyFromSync(mutate, bookkeeping);
    else this.db.transaction(bookkeeping);
    this.rowsCache = null;
  }

  // ---------- status ----------
  pendingCount(): number {
    return (this.db.db.prepare('SELECT COUNT(*) AS n FROM sync_outbox').get() as { n: number }).n;
  }

  failingCount(): number {
    return (this.db.db.prepare('SELECT COUNT(*) AS n FROM sync_outbox WHERE last_error IS NOT NULL').get() as { n: number }).n;
  }

  /** Queue every local row (first upload after the user agreed). Rows already on the server are matched, not duplicated. */
  queueAll(): number {
    const at = this.now().toISOString();
    const { rows } = toRows(this.ds.current);
    let n = 0;
    this.db.transaction(() => {
      for (const t of Object.keys(rows) as (keyof RowSet)[]) {
        if (!isSyncTable(t)) continue;
        for (const r of rows[t]) {
          const key = rowKey(t, r);
          const synced = this.db.db.prepare('SELECT 1 FROM sync_state WHERE table_name = ? AND uuid = ?').get(t, r.uuid);
          if (synced) continue;
          const scope = t === 'categories' || t === 'folders' ? String(r.cols.kind) : t === 'milestones' ? String(r.cols.goal_id) : t === 'habit_logs' ? String(r.cols.habit_id) : null;
          this.db.queue(t, key, r.uuid, r.id, scope, at);
          n++;
        }
      }
    });
    return n;
  }

  /** Forget all sync bookkeeping (disconnect). Local data is not touched. */
  reset() {
    this.db.transaction(() => {
      for (const t of ['sync_outbox', 'sync_state', 'sync_parked']) this.db.db.exec(`DELETE FROM ${t}`);
      this.db.db.exec("DELETE FROM meta WHERE key IN ('sync_cursor', 'sync_user_id', 'sync_consent_at')");
    });
  }
}
