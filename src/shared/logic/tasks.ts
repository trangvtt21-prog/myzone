import type { Task, TaskStatus } from '../types';
import { weekKeys } from './calendar';
import { addDays, dateKey } from './dates';
import { matches } from './text';
import { todayKeyIn } from './tz';

export const PRIORITY_RANK = { high: 0, medium: 1, low: 2 } as const;

export type TaskFilter = 'all' | 'today' | 'upcoming' | 'overdue' | 'completed';

export function isOverdue(task: Task, now = new Date()): boolean {
  return !task.completed && !!task.dueDate && task.dueDate < dateKey(now);
}

export function filterTasks(tasks: Task[], filter: TaskFilter, categoryId: string | null, now = new Date()): Task[] {
  const today = dateKey(now);
  return tasks.filter((t) => {
    if (categoryId && t.categoryId !== categoryId) return false;
    switch (filter) {
      case 'today':
        return !t.completed ? !!t.dueDate && t.dueDate <= today : !!t.completedAt && dateKey(t.completedAt) === today;
      case 'upcoming':
        return !t.completed && !!t.dueDate && t.dueDate > today;
      case 'overdue':
        return isOverdue(t, now);
      case 'completed':
        return t.completed;
      default:
        return true;
    }
  });
}

/** Open tasks first (manual order, then due date, then priority), completed last. */
export function sortTasks(tasks: Task[]): Task[] {
  return [...tasks].sort((a, b) => {
    if (a.completed !== b.completed) return a.completed ? 1 : -1;
    if (a.completed && b.completed) return (b.completedAt ?? '').localeCompare(a.completedAt ?? '');
    if (a.order !== b.order) return a.order - b.order;
    const da = a.dueDate ?? '9999-12-31';
    const db = b.dueDate ?? '9999-12-31';
    if (da !== db) return da < db ? -1 : 1;
    return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
  });
}

/** Tasks for "today": due today or earlier and open, or completed today. */
export function todayTasks(tasks: Task[], now = new Date()): Task[] {
  return sortTasks(filterTasks(tasks, 'today', null, now));
}

export function todayTaskSummary(tasks: Task[], now = new Date()) {
  const list = todayTasks(tasks, now);
  const done = list.filter((t) => t.completed).length;
  return {
    total: list.length,
    done,
    pending: list.length - done,
    rate: list.length ? Math.round((done / list.length) * 100) : 0,
    overdue: tasks.filter((t) => isOverdue(t, now)).length,
  };
}

export function nextOrder(tasks: Task[]): number {
  return tasks.reduce((m, t) => Math.max(m, t.order), 0) + 1;
}

export function upcomingTasks(tasks: Task[], days: number, now = new Date()): Task[] {
  const limit = dateKey(addDays(now, days));
  return sortTasks(tasks.filter((t) => !t.completed && !!t.dueDate && t.dueDate <= limit));
}

// ---------- The To-do page: views, filters and sorting in the configured time zone ----------
export const TASK_VIEWS = ['today', 'upcoming', 'week', 'all', 'overdue', 'completed'] as const;
export type TaskView = (typeof TASK_VIEWS)[number];
export type TaskSort = 'manual' | 'due' | 'priority' | 'newest' | 'title';
export interface TaskQuery {
  view: TaskView;
  sort?: TaskSort;
  search?: string;
  categoryId?: string;
  priority?: Task['priority'];
  status?: TaskStatus;
  tag?: string;
  goalId?: string;
}
type DayCtx = { today: string; tz: string; weekStartsOn?: 0 | 1 };

export const taskStatus = (t: Task): TaskStatus => t.status ?? 'todo';
const doneDay = (t: Task, tz: string) => (t.completed && t.completedAt ? todayKeyIn(tz, Date.parse(t.completedAt)) : null);
export const isLate = (t: Task, today: string) => !t.completed && !!t.dueDate && t.dueDate < today;

export function inView(t: Task, view: TaskView, { today, tz, weekStartsOn = 1 }: DayCtx): boolean {
  switch (view) {
    case 'today': return t.completed ? doneDay(t, tz) === today : !!t.dueDate && t.dueDate <= today;
    case 'upcoming': return !t.completed && !!t.dueDate && t.dueDate > today;
    case 'week': { const [from, , , , , , to] = weekKeys(today, weekStartsOn); return !!t.dueDate && t.dueDate >= from && t.dueDate <= to; }
    case 'overdue': return isLate(t, today);
    case 'completed': return t.completed;
    default: return true;
  }
}

const dueKey = (t: Task) => `${t.dueDate ?? '9999-12-31'}T${t.dueTime ?? '99:99'}`;
const COMPARE: Record<Exclude<TaskSort, 'manual'>, (a: Task, b: Task) => number> = {
  due: (a, b) => dueKey(a).localeCompare(dueKey(b)) || PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority],
  priority: (a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || dueKey(a).localeCompare(dueKey(b)),
  newest: (a, b) => b.createdAt.localeCompare(a.createdAt),
  title: (a, b) => a.title.localeCompare(b.title),
};

export function queryTasks(tasks: Task[], q: TaskQuery, ctx: DayCtx): Task[] {
  const hit = tasks.filter((t) => inView(t, q.view, ctx)
    && (!q.categoryId || t.categoryId === q.categoryId) && (!q.priority || t.priority === q.priority)
    && (!q.status || (!t.completed && taskStatus(t) === q.status)) && (!q.tag || !!t.tags?.includes(q.tag)) && (!q.goalId || t.goalId === q.goalId)
    && (!q.search?.trim() || matches(`${t.title} ${t.notes ?? ''} ${(t.tags ?? []).join(' ')} ${(t.subtasks ?? []).map((s) => s.title).join(' ')}`, q.search)));
  const list = sortTasks(hit);
  if (!q.sort || q.sort === 'manual') return list;
  const cmp = COMPARE[q.sort];
  return list.sort((a, b) => Number(a.completed) - Number(b.completed) || cmp(a, b));
}

/** Today's list with its count, in the configured time zone. */
export function todaySummary(tasks: Task[], ctx: DayCtx) {
  const list = queryTasks(tasks, { view: 'today' }, ctx);
  const done = list.filter((t) => t.completed).length;
  return { list, total: list.length, done, left: list.length - done, rate: list.length ? Math.round((done / list.length) * 100) : null, overdue: tasks.filter((t) => isLate(t, ctx.today)).length };
}
