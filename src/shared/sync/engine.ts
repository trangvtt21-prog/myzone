// Local-first sync engine, shared by the Windows app (SQLite) and the browser /
// mobile app (IndexedDB). It never talks to Supabase or the disk directly:
// it uses a RemotePort (the server) and a LocalPort (this device's database).
//
// Cycle: pull everything new since the cursor -> decide per row -> apply in one
// local transaction -> push the outbox in batches -> handle conflicts -> repeat
// until nothing is left. Every push operation has a stable op_id, so a retried
// batch (e.g. after a lost response) is never applied twice on the server.
import { canonicalJson, TABLES, type TableName } from '../storage/rows';

export const SYNC_TABLES = TABLES.filter((t) => t !== 'migration_log') as Exclude<TableName, 'migration_log'>[];
export type SyncTable = (typeof SYNC_TABLES)[number];
export const isSyncTable = (t: string): t is SyncTable => (SYNC_TABLES as string[]).includes(t);

/**
 * Fields that describe this device only (paths on this computer, local file
 * checks). They are never uploaded, and a remote change never overwrites them.
 */
export const DEVICE_LOCAL_FIELDS: Partial<Record<SyncTable, string[]>> = {
  documents: ['missingSince', 'lastVerifiedAt', 'trashRelPath', 'importedFrom'],
};

type Obj = Record<string, unknown>;

export function stripDeviceFields(table: SyncTable, data: Obj | null): Obj | null {
  const f = DEVICE_LOCAL_FIELDS[table];
  if (!data || !f) return data;
  const out = { ...data };
  for (const k of f) delete out[k];
  return out;
}

/** A row as stored on the server (and returned by pull). */
export interface SyncItem {
  table: SyncTable;
  uuid: string;
  local_id: string;
  scope: string | null;
  position: number;
  data: Obj | null;
  created_at: string | null;
  updated_at: string | null;
  deleted_at: string | null;
  /** tombstone: removed for good */
  deleted: boolean;
  version: number;
  server_version: number;
  device_id?: string | null;
  file_path?: string | null;
  file_sha256?: string | null;
  file_size?: number | null;
}

export interface PushChange extends Omit<SyncItem, 'server_version'> {
  op_id: string;
  base_server_version: number | null;
}

export type PushStatus = 'applied' | 'duplicate' | 'unchanged' | 'conflict' | 'error';
export interface PushResult { op_id: string; status: PushStatus; server_version?: number; row?: Omit<SyncItem, 'table'> & { table?: SyncTable }; error?: string }

export interface RemotePort {
  push(deviceId: string, changes: PushChange[]): Promise<PushResult[]>;
  pull(since: number, limit: number): Promise<SyncItem[]>;
}

/** One queued local change, with the row as it is now. */
export interface Pending { table: SyncTable; key: string; opId: string; change: PushChange }

/** What this device knows about one row when a remote version arrives. */
export interface LocalView {
  exists: boolean;
  data: Obj | null;
  /** queued local change not yet accepted by the server */
  pending: boolean;
  /** the queued change removes the row for good */
  pendingDelete: boolean;
}

export type DecisionKind = 'take-remote' | 'keep-local' | 'same';
export interface ConflictRecord {
  table: SyncTable;
  uuid: string;
  key: string;
  kept: 'local' | 'remote';
  reason: string;
  local: Obj | null;
  remote: Obj | null;
}
export interface Decision { kind: DecisionKind; item: SyncItem; conflict?: ConflictRecord }

type MaybePromise<T> = T | Promise<T>;

/** This device's database. Methods may be synchronous (SQLite) or async (IndexedDB). */
export interface LocalPort {
  deviceId(): MaybePromise<string>;
  cursor(): MaybePromise<number>;
  /** The local view of a row, by table + uuid. */
  view(table: SyncTable, uuid: string, key: string): MaybePromise<LocalView>;
  /** Apply decisions in one local transaction and move the cursor. */
  apply(decisions: Decision[], cursor: number | null): MaybePromise<void>;
  pending(limit: number): MaybePromise<Pending[]>;
  /** The server accepted this change. */
  acknowledge(p: Pending, serverVersion: number): MaybePromise<void>;
  failed(p: Pending, error: string): MaybePromise<void>;
  /**
   * Tables this device could not read before an app update. Older versions skip
   * unknown tables but still move their cursor, so these are read once from the
   * beginning. Returns null when there is nothing to catch up.
   */
  backfillTables?(): MaybePromise<readonly SyncTable[] | null>;
  backfillDone?(): MaybePromise<void>;
}

export const rowKeyOf = (table: SyncTable, item: { scope: string | null; local_id: string }) =>
  table === 'categories' || table === 'folders' || table === 'milestones' || table === 'habit_logs' ? `${item.scope}:${item.local_id}` : item.local_id;

const stamp = (d: Obj | null, fallback: string | null) => {
  const v = (d?.updatedAt ?? d?.updated_at ?? fallback) as string | null | undefined;
  const t = v ? Date.parse(v) : NaN;
  return Number.isNaN(t) ? 0 : t;
};

/**
 * Conflict rules (per row):
 * - no local change waiting: the remote version is taken;
 * - same content: nothing to do;
 * - removed for good on one side, edited on the other: the edit wins
 *   (nothing is lost; the removal can be repeated);
 * - edited on both sides: the newer edit (updatedAt) wins, ties go to the
 *   server; the other version is kept in the conflict log so it can be brought back.
 */
export function decide(table: SyncTable, key: string, local: LocalView, remote: SyncItem): Decision {
  const remoteData = stripDeviceFields(table, remote.data);
  const localData = stripDeviceFields(table, local.data);
  if (!local.pending) {
    if (local.exists === !remote.deleted && canonicalJson(localData) === canonicalJson(remoteData)) return { kind: 'same', item: remote };
    return { kind: 'take-remote', item: remote };
  }
  // History rows are recorded by the app itself, often by both devices for the same day; the newer one
  // is taken without asking the user to look at a "conflict" they did not cause.
  const automatic = table === 'goal_progress' || table === 'activity_log';
  const conflict = (kept: 'local' | 'remote', reason: string): ConflictRecord | undefined => (automatic ? undefined : { table, uuid: remote.uuid, key, kept, reason, local: localData, remote: remoteData });
  if (local.pendingDelete && remote.deleted) return { kind: 'same', item: remote };
  if (!local.pendingDelete && !remote.deleted && canonicalJson(localData) === canonicalJson(remoteData)) return { kind: 'same', item: remote };
  if (remote.deleted) return { kind: 'keep-local', item: remote, conflict: conflict('local', 'Removed on another device but changed here; kept your change.') };
  if (local.pendingDelete) return { kind: 'take-remote', item: remote, conflict: conflict('remote', 'Removed here but changed on another device; kept the changed version.') };
  const l = stamp(localData, null);
  const r = stamp(remoteData, remote.updated_at);
  return l > r
    ? { kind: 'keep-local', item: remote, conflict: conflict('local', 'Changed on two devices; kept the newer change from this device.') }
    : { kind: 'take-remote', item: remote, conflict: conflict('remote', 'Changed on two devices; kept the newer change from the other device.') };
}

export function backoffDelay(attempt: number, baseMs = 2000, maxMs = 5 * 60_000, random: () => number = Math.random): number {
  const exp = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt));
  return Math.round(exp * (0.5 + random() / 2));
}

export interface SyncRunResult {
  ok: boolean;
  pulled: number;
  pushed: number;
  conflicts: ConflictRecord[];
  errors: string[];
  startedAt: string;
  finishedAt: string;
}

export const PULL_PAGE = 500;
export const PUSH_BATCH = 200;

export class SyncEngine {
  constructor(private remote: RemotePort, private local: LocalPort, private now: () => Date = () => new Date()) {}

  /** Pull, then push until the outbox is empty (or only failing items remain). */
  async run(): Promise<SyncRunResult> {
    const started = this.now().toISOString();
    const result: SyncRunResult = { ok: true, pulled: 0, pushed: 0, conflicts: [], errors: [], startedAt: started, finishedAt: started };
    result.pulled += await this.backfill(result);
    result.pulled += await this.pullAll(result);
    for (let round = 0; round < 20; round++) {
      const batch = await this.local.pending(PUSH_BATCH);
      if (!batch.length) break;
      const results = await this.remote.push(await this.local.deviceId(), batch.map((p) => p.change));
      const byOp = new Map(results.map((r) => [r.op_id, r]));
      const conflicts: Decision[] = [];
      let progress = false;
      for (const p of batch) {
        const r = byOp.get(p.opId);
        if (!r) { await this.local.failed(p, 'No answer from the server for this change'); result.errors.push(`${p.table}: no answer`); continue; }
        if (r.status === 'applied' || r.status === 'duplicate' || r.status === 'unchanged') {
          await this.local.acknowledge(p, r.server_version ?? 0);
          result.pushed++;
          progress = true;
        } else if (r.status === 'conflict' && r.row) {
          const item = { ...r.row, table: p.table } as SyncItem;
          const d = decide(p.table, p.key, await this.local.view(p.table, item.uuid, p.key), item);
          conflicts.push(d);
          progress = true;
        } else {
          await this.local.failed(p, r.error ?? 'Rejected by the server');
          result.errors.push(`${p.table}: ${r.error ?? 'rejected'}`);
        }
      }
      if (conflicts.length) {
        await this.local.apply(conflicts, null);
        for (const d of conflicts) if (d.conflict) result.conflicts.push(d.conflict);
      }
      if (!progress) break;
    }
    // Anything that changed on the server while we pushed.
    result.pulled += await this.pullAll(result);
    result.ok = result.errors.length === 0;
    result.finishedAt = this.now().toISOString();
    return result;
  }

  private async backfill(result: SyncRunResult): Promise<number> {
    const tables = await this.local.backfillTables?.();
    if (!tables) return 0;
    const upTo = await this.local.cursor();
    let since = 0;
    const latest = new Map<string, SyncItem>();
    while (since < upTo) {
      const page = await this.remote.pull(since, PULL_PAGE);
      for (const item of page) {
        since = Math.max(since, item.server_version);
        if (item.server_version <= upTo && tables.includes(item.table)) latest.set(`${item.table}:${item.uuid}`, item);
      }
      if (page.length < PULL_PAGE) break;
    }
    const decisions: Decision[] = [];
    for (const item of latest.values()) {
      const key = rowKeyOf(item.table, item);
      decisions.push(decide(item.table, key, await this.local.view(item.table, item.uuid, key), item));
    }
    if (decisions.length) await this.local.apply(decisions, null);
    for (const d of decisions) if (d.conflict) result.conflicts.push(d.conflict);
    await this.local.backfillDone?.();
    return decisions.length;
  }

  private async pullAll(result: SyncRunResult): Promise<number> {
    let cursor = await this.local.cursor();
    const latest = new Map<string, SyncItem>();
    for (;;) {
      const page = await this.remote.pull(cursor, PULL_PAGE);
      for (const item of page) {
        if (!isSyncTable(item.table)) continue;
        latest.set(`${item.table}:${item.uuid}`, item);
        cursor = Math.max(cursor, item.server_version);
      }
      if (page.length < PULL_PAGE) break;
    }
    if (latest.size === 0) return 0;
    // Parents before children, so milestones / check-ins find their goal / habit.
    const order = new Map(SYNC_TABLES.map((t, i) => [t, i]));
    const items = [...latest.values()].sort((a, b) => order.get(a.table)! - order.get(b.table)! || a.server_version - b.server_version);
    const decisions: Decision[] = [];
    for (const item of items) {
      const key = rowKeyOf(item.table, item);
      decisions.push(decide(item.table, key, await this.local.view(item.table, item.uuid, key), item));
    }
    await this.local.apply(decisions, cursor);
    for (const d of decisions) if (d.conflict) result.conflicts.push(d.conflict);
    return items.length;
  }
}
