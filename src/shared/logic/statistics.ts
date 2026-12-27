// The Statistics page and the Home figures: how one day, week or month went, next to
// the ones before it. Everything is counted from recorded completions and check-ins.
import type { AppData, Habit } from '../types';
import { weekKeys } from './calendar';
import { firstRecordedDay, goalReport, habitEligibleOn, habitReport, taskReport, type Ctx, type GoalReport, type HabitReport, type Range, type TaskReport } from './growth';
import { addDaysKey, daysInMonth, todayKeyIn } from './tz';

export const STAT_KINDS = ['day', 'week', 'month'] as const;
export type StatKind = (typeof STAT_KINDS)[number];

export function statRange(kind: StatKind, day: string, weekStartsOn: 0 | 1): Range {
  if (kind === 'day') return { from: day, to: day };
  if (kind === 'week') { const w = weekKeys(day, weekStartsOn); return { from: w[0], to: w[6] }; }
  const [y, m] = day.split('-').map(Number);
  return { from: `${day.slice(0, 8)}01`, to: `${day.slice(0, 8)}${String(daysInMonth(y, m)).padStart(2, '0')}` };
}

/** The same day `n` periods away; always lands inside the wanted month. */
export function shiftPeriod(kind: StatKind, day: string, n: number): string {
  if (kind !== 'month') return addDaysKey(day, kind === 'day' ? n : 7 * n);
  const [y, m] = day.split('-').map(Number);
  const i = y * 12 + (m - 1) + n;
  return `${String(Math.floor(i / 12)).padStart(4, '0')}-${String((i % 12) + 1).padStart(2, '0')}-01`;
}

export interface DayCount { day: string; tasks: number | null; habitDue: number; habitDone: number; habitRate: number | null }
export interface Statistics {
  range: Range;
  tasks: TaskReport;
  habits: HabitReport;
  goals: GoalReport;
  /** average of the task and habit completion rates; null when neither had anything to do */
  productivity: number | null;
  /** every day of the range; days to come and days before the first record have no numbers */
  days: DayCount[];
  bestDay: DayCount | null;
}

export function combine(...rates: (number | null)[]): number | null {
  const known = rates.filter((r): r is number => r !== null);
  return known.length ? Math.round(known.reduce((s, r) => s + r, 0) / known.length) : null;
}

export function statistics(data: AppData, range: Range, ctx: Ctx): Statistics {
  const tasks = taskReport(data, range, ctx);
  const habits = habitReport(data, range, ctx);
  const first = firstRecordedDay(data, ctx);
  const byDay = new Map<string, number>();
  for (const t of tasks.completedTasks) { const d = todayKeyIn(ctx.tz, Date.parse(t.completedAt!)); byDay.set(d, (byDay.get(d) ?? 0) + 1); }
  const habitDays = new Map(habits.daily.map((d) => [d.day, d]));
  const days: DayCount[] = [];
  for (let day = range.from; day <= range.to; day = addDaysKey(day, 1)) {
    const known = day <= ctx.today && !!first && day >= first;
    const h = habitDays.get(day);
    days.push({ day, tasks: known ? byDay.get(day) ?? 0 : null, habitDue: h?.due ?? 0, habitDone: h?.done ?? 0, habitRate: h?.rate ?? null });
  }
  const best = days.reduce<DayCount | null>((b, d) => ((d.tasks ?? 0) + d.habitDone > (b ? (b.tasks ?? 0) + b.habitDone : 0) ? d : b), null);
  return { range, tasks, habits, goals: goalReport(data, range, ctx), productivity: combine(tasks.rate, habits.rate), days, bestDay: best };
}

export interface TrendPoint { from: string; to: string; tasks: number | null; taskRate: number | null; habitRate: number | null; productivity: number | null }
/** The last `n` periods up to the one holding `day`. Periods before the first record stay empty. */
export function trend(data: AppData, kind: StatKind, day: string, n: number, ctx: Ctx, weekStartsOn: 0 | 1): TrendPoint[] {
  const first = firstRecordedDay(data, ctx);
  return Array.from({ length: n }, (_, i) => {
    const r = statRange(kind, shiftPeriod(kind, day, i - n + 1), weekStartsOn);
    if (!first || r.to < first || r.from > ctx.today) return { ...r, tasks: null, taskRate: null, habitRate: null, productivity: null };
    const t = taskReport(data, r, ctx);
    const h = habitReport(data, r, ctx);
    return { ...r, tasks: t.completed, taskRate: t.rate, habitRate: h.rate, productivity: combine(t.rate, h.rate) };
  });
}

/** Scheduled and completed days of one habit in a range. A day it was not scheduled never counts, and today only counts once done. */
export function habitProgress(h: Habit, r: Range, ctx: Ctx): { due: number; done: number; rate: number | null } {
  const checks = new Set(h.checkIns);
  let due = 0, done = 0;
  for (let d = r.from; d <= r.to && d <= ctx.today; d = addDaysKey(d, 1)) {
    if (!habitEligibleOn(h, d, ctx)) continue;
    if (checks.has(d)) { due++; done++; } else if (d !== ctx.today) due++;
  }
  return { due, done, rate: due ? Math.round((done / due) * 100) : null };
}
