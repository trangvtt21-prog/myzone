// Putting rows that came from the cloud into this device's data. Shared by the
// Windows app (SQLite) and the browser / mobile app (IndexedDB).
import { canonicalJson, rowKey, sha1Hex, type Row, type RowSet } from '../storage/rows';
import { DEVICE_LOCAL_FIELDS, rowKeyOf, stripDeviceFields, type Decision, type SyncItem, type SyncTable } from './engine';

type Obj = Record<string, unknown>;

/** Change-detection key of synced content (without this-device-only fields). */
export const syncedContentHash = (table: SyncTable, data: Obj | null, deleted: boolean) =>
  sha1Hex(deleted ? 'deleted' : canonicalJson(stripDeviceFields(table, data)));

/** Columns fromRows() needs to put a row back in the right place. */
function colsFor(table: SyncTable, item: SyncItem): Row['cols'] {
  switch (table) {
    case 'categories': case 'folders': return { kind: item.scope };
    case 'milestones': return { goal_id: item.scope };
    case 'habit_logs': return { habit_id: item.scope, date: (item.data?.date as string) ?? null };
    default: return {};
  }
}

const isChild = (t: SyncTable) => t === 'milestones' || t === 'habit_logs';

/**
 * Apply every "take-remote" decision (and earlier parked rows) to `rows`.
 * Children whose goal / habit is not here yet are returned as `park`.
 */
export function applyTakes(rows: RowSet, decisions: Decision[], parked: SyncItem[]): { park: SyncItem[]; unpark: SyncItem[] } {
  const takes = [...parked, ...decisions.filter((d) => d.kind === 'take-remote').map((d) => d.item)]
    .sort((a, b) => Number(isChild(a.table)) - Number(isChild(b.table)));
  const park: SyncItem[] = [];
  const unpark: SyncItem[] = [];
  for (const item of takes) {
    const t = item.table;
    const key = rowKeyOf(t, item);
    const list = rows[t];
    const idx = list.findIndex((r) => rowKey(t, r) === key);
    if (item.deleted || !item.data) {
      if (idx >= 0) list.splice(idx, 1);
      unpark.push(item);
      continue;
    }
    if ((t === 'milestones' && !rows.goals.some((g) => g.id === item.scope)) || (t === 'habit_logs' && !rows.habits.some((h) => h.id === item.scope))) {
      park.push(item);
      continue;
    }
    unpark.push(item);
    const data: Obj = { ...item.data };
    const keepLocal = DEVICE_LOCAL_FIELDS[t];
    if (keepLocal && idx >= 0) for (const f of keepLocal) { if (list[idx].data[f] !== undefined) data[f] = list[idx].data[f]; }
    if (t === 'documents' && item.file_path) data.cloudFile = { path: item.file_path, sha256: item.file_sha256, size: item.file_size };
    const row: Row = {
      id: item.local_id, uuid: item.uuid, position: item.position, created_at: item.created_at, updated_at: item.updated_at,
      deleted_at: item.deleted_at, cols: colsFor(t, item), data,
    };
    if (idx >= 0) list[idx] = row; else list.push(row);
  }
  return { park, unpark };
}

/** Would these decisions change the data the screens show? */
export function changesData(decisions: Decision[], view: (d: Decision) => { exists: boolean; data: Obj | null }): boolean {
  return decisions.some((d) => {
    if (d.kind !== 'take-remote') return false;
    const v = view(d);
    if (d.item.deleted) return v.exists;
    return !v.exists || d.item.table === 'documents' || canonicalJson(stripDeviceFields(d.item.table, v.data)) !== canonicalJson(stripDeviceFields(d.item.table, d.item.data));
  });
}
