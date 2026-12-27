import type { Goal, Milestone, Task } from '../types';
import { DAY_MS } from './dates';

export interface Countdown {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  remainingMs: number;
  /** 0 – 100 */
  progress: number;
  /** progress of time elapsed, regardless of mode */
  timeProgress: number;
  state: 'upcoming' | 'active' | 'overdue' | 'completed' | 'archived';
}

export function timeProgress(goal: Pick<Goal, 'startDate' | 'deadline'>, now: number): number {
  const start = Date.parse(goal.startDate);
  const end = Date.parse(goal.deadline);
  if (now <= start) return 0;
  if (now >= end || end <= start) return 100;
  return ((now - start) / (end - start)) * 100;
}

// ---------- Weighted progress model ("Automatic: milestones + tasks") ----------
//
// For a goal in automatic mode (progressMode "milestones"):
//   • Each live milestone m has a weight w(m) (1–10, default 1) and a progress p(m):
//       p(m) = 1                                   if the milestone is ticked done
//       p(m) = done tasks of m / all tasks of m    if it has tasks
//       p(m) = 0                                   otherwise
//   • Tasks linked to the goal but not to a live milestone form one extra
//     "General tasks" part with weight 1 and p = done / all (only if there are any).
//   • Goal progress = Σ w·p / Σ w × 100.   No milestones and no tasks → 0%.
// A goal whose status is "completed" is always 100%. Deleted milestones and their
// tasks do not count. "time" and "manual" modes are unchanged from v1.

export interface ProgressPart {
  id: string;
  label: string;
  weight: number;
  /** 0 – 1 */
  progress: number;
  doneTasks: number;
  totalTasks: number;
  done: boolean;
  /** share of the goal, 0 – 100 */
  contribution: number;
}

export interface ProgressBreakdown {
  progress: number;
  parts: ProgressPart[];
}

export const liveMilestones = (goal: Goal): Milestone[] => goal.milestones.filter((m) => !m.deletedAt);
export const milestoneWeight = (m: Milestone) => m.weight ?? 1;

export function goalTasks(goal: Goal, tasks: Task[]): Task[] {
  return tasks.filter((t) => t.goalId === goal.id);
}

export function progressBreakdown(goal: Goal, tasks: Task[] = []): ProgressBreakdown {
  const own = goalTasks(goal, tasks);
  const live = liveMilestones(goal);
  const liveIds = new Set(live.map((m) => m.id));
  const deletedIds = new Set(goal.milestones.filter((m) => m.deletedAt).map((m) => m.id));
  const parts: ProgressPart[] = live.map((m) => {
    const mt = own.filter((t) => t.milestoneId === m.id);
    const doneTasks = mt.filter((t) => t.completed).length;
    const progress = m.done ? 1 : mt.length ? doneTasks / mt.length : 0;
    return { id: m.id, label: m.title, weight: milestoneWeight(m), progress, doneTasks, totalTasks: mt.length, done: m.done, contribution: 0 };
  });
  const loose = own.filter((t) => !t.milestoneId || (!liveIds.has(t.milestoneId) && !deletedIds.has(t.milestoneId)));
  if (loose.length) {
    const doneTasks = loose.filter((t) => t.completed).length;
    parts.push({ id: 'general', label: 'General tasks', weight: 1, progress: doneTasks / loose.length, doneTasks, totalTasks: loose.length, done: doneTasks === loose.length, contribution: 0 });
  }
  const total = parts.reduce((s, p) => s + p.weight, 0);
  for (const p of parts) p.contribution = total ? (p.weight * p.progress * 100) / total : 0;
  const progress = total ? parts.reduce((s, p) => s + p.weight * p.progress, 0) / total * 100 : 0;
  return { progress: clamp(progress), parts };
}

export function goalProgress(goal: Goal, now: number, tasks: Task[] = []): number {
  if (goal.status === 'completed') return 100;
  switch (goal.progressMode) {
    case 'manual':
      return clamp(goal.manualProgress);
    case 'milestones':
      return progressBreakdown(goal, tasks).progress;
    default:
      return clamp(timeProgress(goal, now));
  }
}

/** Always computed from the deadline, never decremented, so it stays right after sleep. */
export function countdown(goal: Goal, now: number = Date.now(), tasks: Task[] = []): Countdown {
  const end = Date.parse(goal.deadline);
  const remainingMs = Math.max(0, end - now);
  let state: Countdown['state'];
  if (goal.status === 'completed') state = 'completed';
  else if (goal.status === 'archived') state = 'archived';
  else if (now >= end) state = 'overdue';
  else if (now < Date.parse(goal.startDate)) state = 'upcoming';
  else state = 'active';

  return {
    days: Math.floor(remainingMs / DAY_MS),
    hours: Math.floor((remainingMs % DAY_MS) / 3_600_000),
    minutes: Math.floor((remainingMs % 3_600_000) / 60_000),
    seconds: Math.floor((remainingMs % 60_000) / 1000),
    remainingMs,
    progress: Math.round(goalProgress(goal, now, tasks)),
    timeProgress: Math.round(clamp(timeProgress(goal, now))),
    state,
  };
}

export function sortGoalsByDeadline(goals: Goal[]): Goal[] {
  return [...goals].sort((a, b) => Date.parse(a.deadline) - Date.parse(b.deadline));
}

/** Goals that are not in the bin. */
export const liveGoals = (goals: Goal[]): Goal[] => goals.filter((g) => !g.deletedAt);

export function activeGoals(goals: Goal[]): Goal[] {
  return sortGoalsByDeadline(goals.filter((g) => g.status === 'active' && !g.deletedAt));
}

const PRIORITY_RANK = { high: 0, medium: 1, low: 2 } as const;
export type GoalSort = 'deadline' | 'progress' | 'priority' | 'title' | 'created' | 'manual';

export function sortGoals(goals: Goal[], by: GoalSort, progressOf: (g: Goal) => number): Goal[] {
  const list = [...goals];
  const byDeadline = (a: Goal, b: Goal) => Date.parse(a.deadline) - Date.parse(b.deadline);
  switch (by) {
    case 'progress': return list.sort((a, b) => progressOf(b) - progressOf(a) || byDeadline(a, b));
    case 'priority': return list.sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || byDeadline(a, b));
    case 'title': return list.sort((a, b) => a.title.localeCompare(b.title));
    case 'created': return list.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    case 'manual': return list.sort((a, b) => a.order - b.order || byDeadline(a, b));
    default: return list.sort(byDeadline);
  }
}

export interface GoalFilter {
  search?: string;
  categoryId?: string | 'all' | 'uncategorized';
  status?: Goal['status'] | 'all';
  priority?: Goal['priority'] | 'all';
}

/** Live goals matching a filter. Search looks in title, description and milestone titles. */
export function filterGoals(goals: Goal[], f: GoalFilter, liveCategoryIds: Set<string>): Goal[] {
  const q = f.search?.trim().toLowerCase() ?? '';
  return liveGoals(goals).filter((g) => {
    if (f.status && f.status !== 'all' && g.status !== f.status) return false;
    if (f.priority && f.priority !== 'all' && g.priority !== f.priority) return false;
    if (f.categoryId === 'uncategorized' && liveCategoryIds.has(g.categoryId)) return false;
    if (f.categoryId && f.categoryId !== 'all' && f.categoryId !== 'uncategorized' && g.categoryId !== f.categoryId) return false;
    if (q) {
      const hay = [g.title, g.description ?? '', ...liveMilestones(g).map((m) => m.title)].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

const clamp = (n: number) => Math.min(100, Math.max(0, n));
