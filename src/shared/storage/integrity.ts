// Integrity checks on database rows, shared by SQLite (Windows) and IndexedDB
// (browser / mobile). Errors mean the stored data is damaged; warnings are
// links that point to something that no longer exists, which the app tolerates.
import { TABLES, rowKey, type RowSet, type TableName } from './rows';

export interface RowCheck { errors: string[]; warnings: string[] }

const isIso = (v: unknown) => v === null || v === undefined || (typeof v === 'string' && !Number.isNaN(Date.parse(v)));
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

export function checkRows(rows: RowSet): RowCheck {
  const errors: string[] = [];
  const warnings: string[] = [];
  for (const t of TABLES) {
    const keys = new Set<string>();
    const uuids = new Set<string>();
    for (const r of rows[t]) {
      const k = rowKey(t, r);
      if (keys.has(k)) errors.push(`${t}: duplicate id ${r.id}`);
      keys.add(k);
      if (uuids.has(r.uuid)) errors.push(`${t}: duplicate UUID ${r.uuid}`);
      uuids.add(r.uuid);
      if (!r.data || typeof r.data !== 'object') { errors.push(`${t} ${r.id}: stored object is missing`); continue; }
      for (const c of ['created_at', 'updated_at', 'deleted_at'] as const) if (!isIso(r[c])) errors.push(`${t} ${r.id}: ${c} is not a valid date (${r[c]})`);
      if (t !== 'habit_logs' && t !== 'migration_log' && (r.deleted_at ?? null) !== ((r.data.deletedAt as string | undefined) ?? null)) {
        errors.push(`${t}: deleted_at column out of step with stored data (${r.id})`);
      }
    }
  }
  const ids = (t: TableName, filter: (r: RowSet[TableName][number]) => boolean = () => true) => new Set(rows[t].filter(filter).map((r) => r.id));
  const goals = ids('goals');
  const goalCats = ids('categories', (r) => r.cols.kind === 'goal');
  const taskCats = ids('categories', (r) => r.cols.kind === 'task');
  const eventCats = ids('categories', (r) => r.cols.kind === 'event');
  const tasks = ids('tasks');
  const habits = ids('habits');
  const noteFolders = ids('folders', (r) => r.cols.kind === 'note');
  const docFolders = ids('folders', (r) => r.cols.kind === 'document');
  const milestones = new Set(rows.milestones.map((m) => `${m.cols.goal_id}:${m.id}`));
  const s = (v: unknown) => (typeof v === 'string' && v ? v : null);

  for (const m of rows.milestones) if (!goals.has(String(m.cols.goal_id))) errors.push(`Milestone ${m.id} belongs to a missing goal (${m.cols.goal_id})`);
  for (const l of rows.habit_logs) {
    if (!habits.has(String(l.cols.habit_id))) errors.push(`Habit check-in belongs to a missing habit (${l.cols.habit_id})`);
    if (!DATE_KEY.test(String(l.cols.date))) errors.push(`Habit ${l.cols.habit_id}: invalid check-in date ${l.cols.date}`);
  }
  for (const g of rows.goals) {
    const c = s(g.cols.category_id);
    if (c && !goalCats.has(c)) warnings.push(`Goal ${g.id} uses a goal category that no longer exists (${c})`);
    if (!isIso(g.data.deadline) || !isIso(g.data.startDate)) errors.push(`Goal ${g.id}: invalid start date or deadline`);
  }
  for (const t of rows.tasks) {
    const goal = s(t.cols.goal_id);
    const ms = s(t.cols.milestone_id);
    const cat = s(t.cols.category_id);
    if (goal && !goals.has(goal)) warnings.push(`Task ${t.id} links to a missing goal (${goal})`);
    if (ms && !milestones.has(`${goal}:${ms}`)) warnings.push(`Task ${t.id} links to a missing milestone (${ms})`);
    if (cat && !taskCats.has(cat)) warnings.push(`Task ${t.id} uses a missing category (${cat})`);
    const due = s(t.cols.due_date);
    if (due && !DATE_KEY.test(due)) errors.push(`Task ${t.id}: invalid due date ${due}`);
  }
  for (const p of rows.goal_progress) {
    if (!goals.has(String(p.cols.goal_id))) warnings.push(`Progress record ${p.id} belongs to a goal that no longer exists (${p.cols.goal_id})`);
    if (!DATE_KEY.test(String(p.data.date))) errors.push(`Progress record ${p.id}: invalid date ${p.data.date}`);
  }
  for (const e of rows.events) {
    const cat = s(e.cols.category_id);
    if (cat && !eventCats.has(cat)) warnings.push(`Event ${e.id} uses a missing category (${cat})`);
    const task = s(e.cols.task_id);
    if (task && !tasks.has(task)) warnings.push(`Event ${e.id} links to a missing task (${task})`);
    const goal = s(e.cols.goal_id);
    if (goal && !goals.has(goal)) warnings.push(`Event ${e.id} links to a missing goal (${goal})`);
  }
  for (const n of rows.notes) {
    const f = s(n.cols.folder_id);
    if (f && !noteFolders.has(f)) warnings.push(`Note ${n.id} is in a missing folder (${f})`);
  }
  for (const f of rows.folders) {
    const p = s(f.cols.parent_id);
    if (p && !(f.cols.kind === 'note' ? noteFolders : docFolders).has(p)) warnings.push(`Folder ${f.id} has a missing parent (${p})`);
  }
  for (const d of rows.documents) {
    const f = s(d.cols.folder_id);
    if (f && !docFolders.has(f)) warnings.push(`Document ${d.id} is in a missing folder (${f})`);
    const rel = String(d.cols.rel_path ?? '');
    if (!rel || rel.startsWith('/') || /^[a-zA-Z]:/.test(rel) || rel.split('/').some((p) => p === '..' || p === '.' || p === '')) errors.push(`Document ${d.id} has an unsafe path`);
    if (!/^[0-9a-f]{64}$/.test(String(d.cols.sha256))) errors.push(`Document ${d.id} has an invalid checksum`);
  }
  return { errors, warnings };
}
