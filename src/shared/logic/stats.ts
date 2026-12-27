import type { AppData } from '../types';
import { addDays, dateKey, startOfDay, WEEKDAY_SHORT, weekDays } from './dates';
import { goalProgress } from './goals';
import { isDueOn } from './habits';

export interface DayStat {
  key: string;
  label: string;
  tasksCompleted: number;
  tasksDue: number;
  habitsDone: number;
  habitsDue: number;
  habitRate: number;
  isFuture: boolean;
}

export interface WeeklyStats {
  weekStart: Date;
  days: DayStat[];
  tasksCompleted: number;
  tasksCreated: number;
  taskCompletionRate: number;
  habitConsistency: number;
  habitsDone: number;
  habitsDue: number;
  goals: { id: string; title: string; emoji?: string; color: string; progress: number }[];
  averageGoalProgress: number;
  categories: { id: string; name: string; color: string; count: number }[];
  bestDay: string | null;
}

export function weeklyStats(data: AppData, weekStart: Date, now = new Date()): WeeklyStats {
  const start = startOfDay(weekStart);
  const endExclusive = addDays(start, 7);
  const today = startOfDay(now);
  // Archived habits still count for the days before they were archived (when that is known).
  const activeHabits = data.habits.filter((h) => !h.archived || h.pauses?.length);

  const days: DayStat[] = weekDays(start).map((date) => {
    const key = dateKey(date);
    const isFuture = date > today;
    const tasksCompleted = data.tasks.filter((t) => t.completed && t.completedAt && dateKey(t.completedAt) === key).length;
    const tasksDue = data.tasks.filter((t) => t.dueDate === key).length;
    const due = isFuture ? [] : activeHabits.filter((h) => isDueOn(h, date));
    const habitsDone = due.filter((h) => h.checkIns.includes(key)).length;
    return {
      key,
      label: WEEKDAY_SHORT[date.getDay()],
      tasksCompleted,
      tasksDue,
      habitsDone,
      habitsDue: due.length,
      habitRate: due.length ? Math.round((habitsDone / due.length) * 100) : 0,
      isFuture,
    };
  });

  const inWeek = (iso?: string) => !!iso && Date.parse(iso) >= start.getTime() && Date.parse(iso) < endExclusive.getTime();
  const tasksCompleted = days.reduce((s, d) => s + d.tasksCompleted, 0);
  const tasksCreated = data.tasks.filter((t) => inWeek(t.createdAt)).length;
  // Tasks that "belonged" to this week: due in it, or completed in it.
  const weekTasks = data.tasks.filter((t) => (t.dueDate && t.dueDate >= dateKey(start) && t.dueDate < dateKey(endExclusive)) || inWeek(t.completedAt));
  const weekTasksDone = weekTasks.filter((t) => t.completed).length;

  const habitsDone = days.reduce((s, d) => s + d.habitsDone, 0);
  const habitsDue = days.reduce((s, d) => s + d.habitsDue, 0);

  const refTime = Math.min(endExclusive.getTime() - 1, now.getTime());
  const goals = data.goals
    .filter((g) => g.status !== 'archived' && !g.deletedAt)
    .map((g) => ({ id: g.id, title: g.title, emoji: g.emoji, color: g.color, progress: Math.round(goalProgress(g, refTime, data.tasks)) }));

  const catCounts = new Map<string, number>();
  for (const t of data.tasks) if (t.completed && inWeek(t.completedAt)) catCounts.set(t.categoryId, (catCounts.get(t.categoryId) ?? 0) + 1);
  const categories = data.categories
    .map((c) => ({ id: c.id, name: c.name, color: c.color, count: catCounts.get(c.id) ?? 0 }))
    .filter((c) => c.count > 0);

  const best = days.reduce<DayStat | null>((b, d) => (d.tasksCompleted + d.habitsDone > (b ? b.tasksCompleted + b.habitsDone : 0) ? d : b), null);

  return {
    weekStart: start,
    days,
    tasksCompleted,
    tasksCreated,
    taskCompletionRate: weekTasks.length ? Math.round((weekTasksDone / weekTasks.length) * 100) : 0,
    habitConsistency: habitsDue ? Math.round((habitsDone / habitsDue) * 100) : 0,
    habitsDone,
    habitsDue,
    goals,
    averageGoalProgress: goals.length ? Math.round(goals.reduce((s, g) => s + g.progress, 0) / goals.length) : 0,
    categories,
    bestDay: best ? best.label : null,
  };
}
