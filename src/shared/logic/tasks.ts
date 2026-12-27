import type { Task } from '../types';
import { addDays, dateKey } from './dates';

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
