// Mapping between the app's in-memory document (AppData) and database rows.
// Used by both the SQLite database (Windows) and the IndexedDB database
// (browser / mobile), so both store exactly the same tables.
//
// Rules:
// - Lossless: every row keeps the complete original object in `data` (JSON),
//   including fields this version does not know about. fromRows(toRows(d))
//   gives back d exactly (same arrays, same order, same fields).
// - Typed columns (goal_id, deleted_at, …) are copies for queries, indexes and
//   integrity checks. `data` is the source of truth when reading.
// - Every row has a stable UUID. Records created from v1.4 on use UUIDs as ids;
//   older ids are kept unchanged and get a deterministic UUID (v5-style), so
//   importing the same legacy data twice gives the same UUIDs.
import type { AppData } from '../types';

export const TABLES = [
  'categories', 'goals', 'milestones', 'tasks', 'habits', 'habit_logs', 'events', 'external_events',
  'notes', 'folders', 'documents',
  'goal_progress', 'activity_log', 'reviews', // v5
  'countdowns', // v6
  'migration_log',
] as const;
/** Tables added in data version 5 (app 2.0). */
export const V5_TABLES = ['goal_progress', 'activity_log', 'reviews'] as const;
/** Tables added in data version 6 (Myzone). */
export const V6_TABLES = ['countdowns'] as const;
export type TableName = (typeof TABLES)[number];

export type CategoryKind = 'goal' | 'task' | 'event';
export type FolderKind = 'note' | 'document';

export interface Row {
  /** primary key within its scope (see `key`) */
  id: string;
  uuid: string;
  /** array position in the document, so order is preserved */
  position: number;
  created_at: string | null;
  updated_at: string | null;
  deleted_at: string | null;
  /** typed columns for queries and checks */
  cols: Record<string, string | number | null>;
  /** the full original object */
  data: Record<string, unknown>;
}

export type RowSet = Record<TableName, Row[]>;

/** Unique key of a row inside its table (some tables are scoped by kind or parent). */
export function rowKey(table: TableName, r: Pick<Row, 'id' | 'cols'>): string {
  switch (table) {
    case 'categories': case 'folders': return `${r.cols.kind}:${r.id}`;
    case 'milestones': return `${r.cols.goal_id}:${r.id}`;
    case 'habit_logs': return `${r.cols.habit_id}:${r.id}`;
    default: return r.id;
  }
}

// ---------- UUIDs ----------
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const isUuid = (s: string) => UUID_RE.test(s);

/** Small synchronous SHA-1 (only used to derive stable UUIDs for legacy ids; not for security). */
function sha1(bytes: Uint8Array): Uint8Array {
  const ml = bytes.length * 8;
  const withPad = new Uint8Array(((bytes.length + 9 + 63) >> 6) << 6);
  withPad.set(bytes);
  withPad[bytes.length] = 0x80;
  const dv = new DataView(withPad.buffer);
  dv.setUint32(withPad.length - 4, ml >>> 0);
  dv.setUint32(withPad.length - 8, Math.floor(ml / 2 ** 32));
  let h0 = 0x67452301, h1 = 0xefcdab89, h2 = 0x98badcfe, h3 = 0x10325476, h4 = 0xc3d2e1f0;
  const w = new Uint32Array(80);
  for (let off = 0; off < withPad.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 80; i++) { const x = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]; w[i] = (x << 1) | (x >>> 31); }
    let a = h0, b = h1, c = h2, d = h3, e = h4;
    for (let i = 0; i < 80; i++) {
      const [f, k] = i < 20 ? [(b & c) | (~b & d), 0x5a827999] : i < 40 ? [b ^ c ^ d, 0x6ed9eba1] : i < 60 ? [(b & c) | (b & d) | (c & d), 0x8f1bbcdc] : [b ^ c ^ d, 0xca62c1d6];
      const t = (((a << 5) | (a >>> 27)) + f + e + k + w[i]) >>> 0;
      e = d; d = c; c = (b << 30) | (b >>> 2); b = a; a = t;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0; h4 = (h4 + e) >>> 0;
  }
  const out = new Uint8Array(20);
  const ov = new DataView(out.buffer);
  [h0, h1, h2, h3, h4].forEach((h, i) => ov.setUint32(i * 4, h));
  return out;
}

/** Hex SHA-1 of a string (change detection only, not security). */
export function sha1Hex(text: string): string {
  return [...sha1(new TextEncoder().encode(text))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Fixed namespace for Myzone legacy ids. */
const NAMESPACE = '7d0c4b52-91ae-4c3b-8f16-5e2ab90d7c41';

/** RFC 4122 version-5 UUID of `name` in our namespace. */
export function uuidV5(name: string): string {
  const ns = NAMESPACE.replace(/-/g, '').match(/../g)!.map((h) => parseInt(h, 16));
  const nameBytes = new TextEncoder().encode(name);
  const buf = new Uint8Array(16 + nameBytes.length);
  buf.set(ns);
  buf.set(nameBytes, 16);
  const h = sha1(buf).slice(0, 16);
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  const hex = [...h].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function stableUuid(table: string, scopedKey: string, id: string): string {
  return isUuid(id) ? id.toLowerCase() : uuidV5(`${table}:${scopedKey}`);
}

// ---------- AppData -> rows ----------
type Obj = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' ? v : typeof v === 'boolean' ? (v ? 1 : 0) : null);

function row(table: TableName, obj: Obj, position: number, cols: Row['cols'], idOverride?: string): Row {
  const id = idOverride ?? String(obj.id);
  const r: Row = {
    id,
    uuid: '',
    position,
    created_at: str(obj.createdAt),
    updated_at: str(obj.updatedAt),
    deleted_at: str(obj.deletedAt),
    cols,
    data: obj,
  };
  r.uuid = stableUuid(table, rowKey(table, r), id);
  return r;
}

const COLLECTION_KEYS = new Set([
  'schemaVersion', 'goalCategories', 'goals', 'tasks', 'categories', 'habits', 'notes', 'migrationLog',
  'eventCategories', 'events', 'externalEvents', 'noteFolders', 'docFolders', 'documents', 'goalProgress', 'activityLog', 'reviews', 'countdowns',
]);

export interface DocumentMeta { schemaVersion: number; extras: Obj }

export function toRows(data: AppData): { rows: RowSet; meta: DocumentMeta } {
  const rows = Object.fromEntries(TABLES.map((t) => [t, [] as Row[]])) as RowSet;
  const cat = (kind: CategoryKind, list: Obj[]) => list.forEach((c, i) => rows.categories.push(row('categories', c, i, { kind, name: str(c.name), sort_order: num(c.order) })));
  cat('goal', data.goalCategories as Obj[]);
  cat('task', data.categories as Obj[]);
  cat('event', data.eventCategories as Obj[]);

  data.goals.forEach((g, i) => {
    const milestones = (g as Obj & { milestones: Obj[] }).milestones;
    // `milestones` lives in its own table; a null marker keeps the key position for an exact round trip.
    rows.goals.push(row('goals', { ...g, milestones: null }, i, { category_id: str(g.categoryId), status: g.status, deadline: g.deadline, priority: g.priority }));
    (milestones ?? []).forEach((m, j) => rows.milestones.push(row('milestones', m, j, { goal_id: g.id, done: num(m.done), due_date: str(m.dueDate) })));
  });
  data.tasks.forEach((t, i) => rows.tasks.push(row('tasks', t as Obj, i, { goal_id: str(t.goalId), milestone_id: str(t.milestoneId), category_id: str(t.categoryId), due_date: str(t.dueDate), completed: num(t.completed) })));
  data.habits.forEach((h, i) => {
    const checkIns = (h as Obj & { checkIns: string[] }).checkIns;
    rows.habits.push(row('habits', { ...h, checkIns: null }, i, { archived: num(h.archived) }));
    // Keyed by date (one check-in per habit per day), so two devices that
    // check in on the same day produce the same row instead of a clash.
    const seen = new Map<string, number>();
    (checkIns ?? []).forEach((date, j) => {
      const n = (seen.get(date) ?? 0) + 1;
      seen.set(date, n);
      rows.habit_logs.push(row('habit_logs', { date }, j, { habit_id: h.id, date }, n === 1 ? date : `${date}#${n}`));
    });
  });
  data.events.forEach((e, i) => rows.events.push(row('events', e as Obj, i, { category_id: e.categoryId, start: e.start, end: e.end, time_zone: e.timeZone, task_id: str(e.taskId), goal_id: str(e.goalId), recurring_event_id: str(e.recurringEventId) })));
  data.externalEvents.forEach((e, i) => rows.external_events.push(row('external_events', e as Obj, i, { source_provider: e.source_provider, external_event_id: e.external_event_id })));
  data.notes.forEach((n, i) => rows.notes.push(row('notes', n as Obj, i, { folder_id: str(n.folderId), format: str(n.format), pinned: num(n.pinned) })));
  data.noteFolders.forEach((f, i) => rows.folders.push(row('folders', f as Obj, i, { kind: 'note', parent_id: str(f.parentId), name: f.name })));
  data.docFolders.forEach((f, i) => rows.folders.push(row('folders', f as Obj, i, { kind: 'document', parent_id: str(f.parentId), name: f.name, rel_path: f.relPath })));
  data.documents.forEach((d, i) => rows.documents.push(row('documents', d as Obj, i, { folder_id: str(d.folderId), rel_path: d.relPath, sha256: d.sha256, size: d.size, storage_status: d.storageStatus, mime_type: d.mimeType })));
  (data.goalProgress ?? []).forEach((p, i) => rows.goal_progress.push(row('goal_progress', p as Obj, i, { goal_id: p.goalId, kind: p.kind, date: p.date, month: str(p.month), value: p.value })));
  (data.activityLog ?? []).forEach((a, i) => rows.activity_log.push(row('activity_log', a as Obj, i, { kind: a.kind, ref_id: a.refId, goal_id: str(a.goalId), removed_at: a.removedAt })));
  (data.reviews ?? []).forEach((r, i) => rows.reviews.push(row('reviews', r as Obj, i, { period: r.period, key: r.key })));
  (data.countdowns ?? []).forEach((c, i) => rows.countdowns.push(row('countdowns', c as Obj, i, { target: c.target, event_id: str(c.eventId), pinned: num(c.pinned) })));
  (data.migrationLog ?? []).forEach((m, i) => rows.migration_log.push(row('migration_log', m as Obj, i, { from_version: m.from, to_version: m.to }, String(i))));

  const extras: Obj = {};
  const order: string[] = [];
  for (const [k, v] of Object.entries(data)) {
    order.push(k);
    if (!COLLECTION_KEYS.has(k)) extras[k] = v;
  }
  return { rows, meta: { schemaVersion: data.schemaVersion, extras: { ...extras, __keyOrder: order, __hasMigrationLog: data.migrationLog !== undefined } } };
}

// ---------- rows -> AppData ----------
const byPos = (a: Row, b: Row) => a.position - b.position;

export function fromRows(rows: RowSet, meta: DocumentMeta): AppData {
  const sorted = (t: TableName) => [...rows[t]].sort(byPos);
  const cats = (kind: CategoryKind) => sorted('categories').filter((r) => r.cols.kind === kind).map((r) => r.data);
  const milestonesOf = new Map<string, Row[]>();
  for (const m of rows.milestones) milestonesOf.set(String(m.cols.goal_id), [...(milestonesOf.get(String(m.cols.goal_id)) ?? []), m]);
  const logsOf = new Map<string, Row[]>();
  for (const l of rows.habit_logs) logsOf.set(String(l.cols.habit_id), [...(logsOf.get(String(l.cols.habit_id)) ?? []), l]);

  const goals = sorted('goals').map((r) => ({ ...r.data, milestones: (milestonesOf.get(r.id) ?? []).sort(byPos).map((m) => m.data) }));
  const habits = sorted('habits').map((r) => ({ ...r.data, checkIns: (logsOf.get(r.id) ?? []).sort(byPos).map((l) => String(l.data.date)) }));
  const folders = (kind: FolderKind) => sorted('folders').filter((r) => r.cols.kind === kind).map((r) => r.data);

  const { __keyOrder, __hasMigrationLog, ...extras } = meta.extras as Obj & { __keyOrder?: string[]; __hasMigrationLog?: boolean };
  const values: Obj = {
    ...extras,
    schemaVersion: meta.schemaVersion,
    goalCategories: cats('goal'),
    goals,
    tasks: sorted('tasks').map((r) => r.data),
    categories: cats('task'),
    habits,
    notes: sorted('notes').map((r) => r.data),
    eventCategories: cats('event'),
    events: sorted('events').map((r) => r.data),
    externalEvents: sorted('external_events').map((r) => r.data),
    noteFolders: folders('note'),
    docFolders: folders('document'),
    documents: sorted('documents').map((r) => r.data),
    // absent in documents written before data version 5 (the migration adds them)
    ...(meta.schemaVersion >= 5 ? {
      goalProgress: sorted('goal_progress').map((r) => r.data),
      activityLog: sorted('activity_log').map((r) => r.data),
      reviews: sorted('reviews').map((r) => r.data),
    } : {}),
    ...(meta.schemaVersion >= 6 ? { countdowns: sorted('countdowns').map((r) => r.data) } : {}),
  };
  if (__hasMigrationLog !== false && (__hasMigrationLog || rows.migration_log.length)) values.migrationLog = sorted('migration_log').map((r) => r.data);
  // Same key order as the original document, so the JSON text round-trips too.
  const out: Obj = {};
  for (const k of __keyOrder ?? []) if (k in values) out[k] = values[k];
  for (const [k, v] of Object.entries(values)) if (!(k in out)) out[k] = v;
  return out as AppData;
}

/** Canonical JSON (sorted keys) for comparing documents regardless of key order. */
export function canonicalJson(v: unknown): string {
  return JSON.stringify(v, (_k, val) => (val && typeof val === 'object' && !Array.isArray(val)
    ? Object.fromEntries(Object.keys(val).sort().map((k) => [k, (val as Obj)[k]]))
    : val));
}

/** Count of items per collection, for migration reports. */
export function collectionCounts(d: AppData): Record<string, number> {
  return {
    goalCategories: d.goalCategories.length, goals: d.goals.length, milestones: d.goals.reduce((s, g) => s + g.milestones.length, 0),
    tasks: d.tasks.length, categories: d.categories.length, habits: d.habits.length, habitLogs: d.habits.reduce((s, h) => s + h.checkIns.length, 0),
    eventCategories: d.eventCategories.length, events: d.events.length, externalEvents: d.externalEvents.length, notes: d.notes.length,
    noteFolders: d.noteFolders.length, docFolders: d.docFolders.length, documents: d.documents.length,
    goalProgress: d.goalProgress?.length ?? 0, activityLog: d.activityLog?.length ?? 0, reviews: d.reviews?.length ?? 0, countdowns: d.countdowns?.length ?? 0, migrationLog: d.migrationLog?.length ?? 0,
  };
}
