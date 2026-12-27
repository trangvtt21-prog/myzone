// Growth calculations: goal progress against a plan, status, and the monthly /
// yearly reports. Pure functions; every figure is worked out from stored records
// (progress entries, completion dates, check-ins), never estimated.
//
// Definitions
//   Goal progress            total achieved ÷ goal target
//   Monthly achievement      achieved in the month ÷ the month's own target
//   Cumulative progress      achieved up to a day ÷ goal target
//   Habit completion         completed scheduled days ÷ scheduled days (not future, paused, archived; today only once done)
//   Task completion          tasks done by the end of the range ÷ tasks due in it or completed in it
// `null` always means "not enough recorded data", and is shown as such.
import type { ActivityRecord, AppData, Goal, GoalProgress, Habit, Milestone, MonthKey, Task } from '../types';
import { eventOccurrences, externalItems } from './calendar';
import { pausedOn, scheduledOnDay } from './habits';
import { addDaysKey, dayRange, daysBetweenKeys, daysInMonth, DEFAULT_TIME_ZONE, todayKeyIn, weekdayOfKey } from './tz';

export interface Range { from: string; to: string }
export interface Ctx { tz: string; today: string }

export const ctxOf = (tz: string = DEFAULT_TIME_ZONE, ms = Date.now()): Ctx => ({ tz, today: todayKeyIn(tz, ms) });

// ---------- days and months ----------
const dayCache = new Map<string, string>();
/** Calendar day of an instant in the configured time zone. */
export function dayOf(iso: string, tz: string): string {
  const k = `${tz}|${iso}`;
  let d = dayCache.get(k);
  if (d === undefined) {
    d = todayKeyIn(tz, Date.parse(iso));
    if (dayCache.size > 50_000) dayCache.clear();
    dayCache.set(k, d);
  }
  return d;
}
export const monthOf = (day: string): MonthKey => day.slice(0, 7);
export function monthRange(m: MonthKey): Range {
  const [y, mo] = m.split('-').map(Number);
  return { from: `${m}-01`, to: `${m}-${String(daysInMonth(y, mo)).padStart(2, '0')}` };
}
export const yearRange = (y: number): Range => ({ from: `${y}-01-01`, to: `${y}-12-31` });
export function addMonths(m: MonthKey, n: number): MonthKey {
  const [y, mo] = m.split('-').map(Number);
  const i = y * 12 + (mo - 1) + n;
  return `${String(Math.floor(i / 12)).padStart(4, '0')}-${String((i % 12) + 1).padStart(2, '0')}`;
}
export const monthsOfYear = (y: number): MonthKey[] => Array.from({ length: 12 }, (_, i) => `${y}-${String(i + 1).padStart(2, '0')}`);
export function monthsBetween(a: MonthKey, b: MonthKey, max = 240): MonthKey[] {
  const out: MonthKey[] = [];
  for (let m = a; m <= b && out.length < max; m = addMonths(m, 1)) out.push(m);
  return out;
}
const minKey = (a: string, b: string) => (a < b ? a : b);
const maxKey = (a: string, b: string) => (a > b ? a : b);
const sum = (l: number[]) => l.reduce((s, x) => s + x, 0);
/** Removes floating-point dust such as 0.30000000000000004. */
export const tidy = (n: number) => Math.round(n * 1e6) / 1e6;
export const pct = (part: number, whole: number): number | null => (whole > 0 ? (part / whole) * 100 : null);

// ---------- habits: schedule history and pauses ----------
/** Does this day count for the habit's completion rate? */
export function habitEligibleOn(h: Habit, day: string, ctx: Ctx, removedOn?: string): boolean {
  if (day > ctx.today || day < dayOf(h.createdAt, ctx.tz) || (removedOn && day >= removedOn)) return false;
  if (h.archived && !h.pauses?.length) return false; // archived before v2.0: when is not known
  return scheduledOnDay(h, day, weekdayOfKey(day));
}

// ---------- deleted items still count in the past ----------
const logged = <T,>(data: AppData, kind: ActivityRecord['kind']) => data.activityLog.filter((a) => a.kind === kind).map((a) => ({ rec: a, item: a.item as unknown as T }));

interface TaskRow { t: Task; removedOn?: string }
export function allTasks(data: AppData, ctx: Ctx): TaskRow[] {
  return [...data.tasks.map((t) => ({ t })), ...logged<Task>(data, 'task').map(({ rec, item }) => ({ t: item, removedOn: dayOf(rec.removedAt, ctx.tz) }))];
}
interface HabitRow { h: Habit; removedOn?: string }
export function allHabits(data: AppData, ctx: Ctx): HabitRow[] {
  return [...data.habits.map((h) => ({ h })), ...logged<Habit>(data, 'habit').map(({ rec, item }) => ({ h: item, removedOn: dayOf(rec.removedAt, ctx.tz) }))];
}

// ---------- goals ----------
export const goalStart = (g: Goal, tz: string) => dayOf(g.startDate, tz);
export const goalEnd = (g: Goal, tz: string) => dayOf(g.deadline, tz);
export const isNumberGoal = (g: Goal): g is Goal & { target: NonNullable<Goal['target']> } => g.measure === 'number' && !!g.target;
/** Time-based goals fill up by waiting, so they are countdowns, not achievements. */
export const isCountdownGoal = (g: Goal) => !isNumberGoal(g) && g.progressMode === 'time';
/** What 100% means: the target of a number goal, or 100 (percent) for the others. */
export const goalTarget = (g: Goal) => (isNumberGoal(g) ? g.target.value : 100);
export const goalUnit = (g: Goal) => (isNumberGoal(g) ? g.target.unit : '%');

const byGoal = new WeakMap<GoalProgress[], Map<string, GoalProgress[]>>();
export function progressOf(data: Pick<AppData, 'goalProgress'>, goalId: string): GoalProgress[] {
  let m = byGoal.get(data.goalProgress);
  if (!m) {
    m = new Map();
    for (const p of data.goalProgress) { const l = m.get(p.goalId); if (l) l.push(p); else m.set(p.goalId, [p]); }
    byGoal.set(data.goalProgress, m);
  }
  return m.get(goalId) ?? [];
}

/** Entries that count: not cancelled and not replaced by a correction. */
export function activeEntries(data: Pick<AppData, 'goalProgress'>, goalId: string): GoalProgress[] {
  const all = progressOf(data, goalId);
  const gone = new Set(all.filter((p) => p.replaces && (p.kind === 'void' || p.kind === 'entry')).map((p) => p.replaces!));
  return all.filter((p) => p.kind === 'entry' && !gone.has(p.id)).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
}

export interface Contribution { day: string; value: number; source: 'entry' | 'habit'; id: string; note?: string; habitId?: string }

/** Everything that adds to a number goal: recorded entries, plus check-ins of explicitly linked habits. */
export function contributions(g: Goal, data: AppData, tz: string): Contribution[] {
  const out: Contribution[] = activeEntries(data, g.id).map((p) => ({ day: p.date, value: p.value, source: 'entry', id: p.id, note: p.note }));
  if (g.habitLinks?.length) {
    const from = goalStart(g, tz);
    const to = goalEnd(g, tz);
    for (const l of g.habitLinks) {
      const h = data.habits.find((x) => x.id === l.habitId) ?? logged<Habit>(data, 'habit').find((x) => x.rec.refId === l.habitId)?.item;
      for (const day of new Set(h?.checkIns ?? [])) if (day >= from && day <= to) out.push({ day, value: l.perCheckIn, source: 'habit', id: `${l.habitId}:${day}`, habitId: l.habitId });
    }
  }
  return out.sort((a, b) => a.day.localeCompare(b.day));
}

/** Total achieved up to and including a day. null = nothing was recorded by then (milestone / manual goals). */
export function achievedBy(g: Goal, data: AppData, day: string, ctx: Ctx, contrib?: Contribution[]): number | null {
  if (isCountdownGoal(g)) return null;
  if (isNumberGoal(g)) return tidy(sum((contrib ?? contributions(g, data, ctx.tz)).filter((c) => c.day <= day).map((c) => c.value)));
  let last: GoalProgress | null = null;
  for (const p of progressOf(data, g.id)) if (p.kind === 'level' && p.date <= day && (!last || p.date > last.date)) last = p;
  return last ? last.value : null;
}

/** Day the completion criteria were met, or null. Number goals: the day the total reached the target. */
export function completedOn(g: Goal, data: AppData, tz: string): string | null {
  if (isNumberGoal(g)) {
    let total = 0;
    let reached: string | null = null;
    for (const c of contributions(g, data, tz)) {
      total = tidy(total + c.value);
      if (total >= g.target.value) reached ??= c.day; else reached = null;
    }
    return reached;
  }
  return g.status === 'completed' && g.completedAt ? dayOf(g.completedAt, tz) : null;
}

const planTo = (g: Goal, m: MonthKey) => tidy(sum((g.monthlyPlan ?? []).filter((p) => p.month <= m).map((p) => p.target)));
export const planTotal = (g: Goal) => tidy(sum((g.monthlyPlan ?? []).map((p) => p.target)));

export interface MonthRow {
  month: MonthKey;
  state: 'past' | 'current' | 'future';
  /** this month's own target; null = no target set */
  planned: number | null;
  /** achieved in this month; null = no data recorded */
  actual: number | null;
  achievement: number | null;
  difference: number | null;
  cumulativePlanned: number | null;
  cumulativeActual: number | null;
  /** share of the whole goal target */
  cumulativePercent: number | null;
  plannedPercent: number | null;
  status: 'future' | 'in-progress' | 'met' | 'partly' | 'missed' | 'no-target' | 'no-data';
}

export const goalMonths = (g: Goal, tz: string): MonthKey[] => monthsBetween(monthOf(goalStart(g, tz)), monthOf(goalEnd(g, tz)));

export function monthRow(g: Goal, data: AppData, month: MonthKey, ctx: Ctx, contrib?: Contribution[]): MonthRow {
  const cur = monthOf(ctx.today);
  const state = month < cur ? 'past' : month === cur ? 'current' : 'future';
  const plan = g.monthlyPlan?.find((p) => p.month === month);
  const planned = plan ? plan.target : null;
  const target = goalTarget(g);
  const end = minKey(monthRange(month).to, ctx.today);
  let actual: number | null = null;
  let cumulativeActual: number | null = null;
  if (state !== 'future') {
    cumulativeActual = achievedBy(g, data, end, ctx, contrib);
    if (cumulativeActual !== null) {
      const before = achievedBy(g, data, monthRange(addMonths(month, -1)).to, ctx, contrib);
      // Milestone / manual goals: without a level from before, the month's own share is only known if the goal began in it.
      if (before !== null) actual = tidy(cumulativeActual - before);
      else if (monthOf(dayOf(g.createdAt, ctx.tz)) === month) actual = cumulativeActual;
      // A number goal has no data for months that ended before it was created, unless something was entered for them.
      if (isNumberGoal(g) && month < monthOf(dayOf(g.createdAt, ctx.tz)) && !(contrib ?? contributions(g, data, ctx.tz)).some((c) => monthOf(c.day) <= month)) { actual = null; cumulativeActual = null; }
    }
  }
  const achievement = planned !== null && actual !== null ? pct(actual, planned) : null;
  const hasPlan = !!g.monthlyPlan?.length;
  const status: MonthRow['status'] = state === 'future' ? 'future' : actual === null ? 'no-data' : planned === null || planned === 0 ? 'no-target'
    : actual >= planned ? 'met' : state === 'current' ? 'in-progress' : actual > 0 ? 'partly' : 'missed';
  return {
    month, state, planned, actual, achievement,
    difference: planned !== null && actual !== null ? tidy(actual - planned) : null,
    cumulativePlanned: hasPlan ? planTo(g, month) : null,
    cumulativeActual,
    cumulativePercent: cumulativeActual === null ? null : pct(cumulativeActual, target),
    plannedPercent: hasPlan ? pct(planTo(g, month), target) : null,
    status,
  };
}

/** Achieved within any range of days; null = not known. */
export function achievedIn(g: Goal, data: AppData, r: Range, ctx: Ctx): number | null {
  const end = achievedBy(g, data, minKey(r.to, ctx.today), ctx);
  if (end === null || r.from > ctx.today) return null;
  const before = achievedBy(g, data, addDaysKey(r.from, -1), ctx);
  if (before !== null) return tidy(end - before);
  return dayOf(g.createdAt, ctx.tz) >= r.from ? end : null;
}

export function monthRows(g: Goal, data: AppData, ctx: Ctx): MonthRow[] {
  const contrib = isNumberGoal(g) ? contributions(g, data, ctx.tz) : undefined;
  return goalMonths(g, ctx.tz).map((m) => monthRow(g, data, m, ctx, contrib));
}

/**
 * Fills in the displayed percentage of number goals from their recorded entries, so every
 * screen that shows a goal agrees. Read-only view: the stored goal is not changed.
 */
const views = new WeakMap<AppData, { tz: string; view: AppData }>();
export function withGoalProgress(data: AppData, tz: string): AppData {
  if (!data.goals.some(isNumberGoal)) return data;
  let v = views.get(data);
  if (v?.tz !== tz) {
    v = { tz, view: { ...data, goals: data.goals.map((g) => (isNumberGoal(g)
      ? { ...g, progressMode: 'manual' as const, manualProgress: Math.min(100, Math.max(0, (sum(contributions(g, data, tz).map((c) => c.value)) / g.target.value) * 100)) } : g)) } };
    views.set(data, v);
  }
  return v.view;
}

// ---------- goal status ----------
export type GoalStatusValue = 'not-started' | 'on-track' | 'behind' | 'at-risk' | 'completed' | 'paused' | 'cancelled' | 'archived' | 'countdown';
export const ON_TRACK_FROM = 0.9;
export const BEHIND_FROM = 0.6;

export interface GoalStanding {
  /** what to show: the user's own status if set, otherwise the calculated one */
  status: GoalStatusValue;
  auto: GoalStatusValue;
  manual: boolean;
  achieved: number | null;
  target: number;
  /** achieved ÷ target, 0–100 (can exceed 100 for number goals) */
  percent: number | null;
  /** expected by the end of the last finished month (or day, for short goals) */
  expected: number | null;
  expectedPercent: number | null;
  overdue: boolean;
  completedOn: string | null;
}

/** Share of the goal's days that have passed by `day`, leaving out paused days. */
function elapsedShare(g: Goal, day: string, tz: string): number {
  const start = goalStart(g, tz);
  const end = goalEnd(g, tz);
  if (day < start) return 0;
  const upTo = minKey(day, end);
  let total = daysBetweenKeys(start, end) + 1;
  let gone = daysBetweenKeys(start, upTo) + 1;
  for (const p of g.pauses ?? []) {
    const overlap = (last: string) => Math.max(0, daysBetweenKeys(maxKey(p.from, start), minKey(p.to ?? '9999-12-31', last)) + 1);
    total -= overlap(end);
    gone -= overlap(upTo);
  }
  return total > 0 ? Math.max(0, gone) / total : 1;
}

/** Where a goal stood on `ctx.today` (pass an earlier day to look back). */
export function goalStanding(g: Goal, data: AppData, ctx: Ctx): GoalStanding {
  const { tz, today } = ctx;
  const start = goalStart(g, tz);
  const end = goalEnd(g, tz);
  const target = goalTarget(g);
  const done = completedOn(g, data, tz);
  const isDone = !!done && done <= today;
  const achieved = achievedBy(g, data, today, ctx);
  const percent = isDone && !isNumberGoal(g) ? 100 : achieved === null ? null : (achieved / target) * 100;
  const overdue = !isDone && today > end;

  // Compare with the plan at the end of the last finished month; goals of up to a month use the last finished day.
  const lastMonthEnd = addDaysKey(`${monthOf(today)}-01`, -1);
  const short = daysBetweenKeys(start, end) < 32;
  const ref = short ? addDaysKey(today, -1) : lastMonthEnd;
  let expected: number | null = null;
  if (!isCountdownGoal(g) && ref >= start) {
    expected = g.monthlyPlan?.length && !short ? planTo(g, monthOf(ref)) : tidy(target * elapsedShare(g, ref, tz));
  }

  let auto: GoalStatusValue;
  if (isDone) auto = 'completed';
  else if (g.cancelledAt && dayOf(g.cancelledAt, tz) <= today) auto = 'cancelled';
  else if (g.status === 'archived' && !g.cancelledAt) auto = 'archived';
  else if (pausedOn(g, today)) auto = 'paused';
  else if (today < start) auto = 'not-started';
  else if (overdue) auto = 'at-risk';
  else if (isCountdownGoal(g)) auto = 'countdown';
  else if (!achieved && !expected) auto = 'not-started';
  else if (!expected) auto = 'on-track';
  else if (achieved === null) auto = 'not-started'; // nothing recorded yet, so nothing to judge
  else {
    const ratio = achieved / expected;
    auto = ratio >= ON_TRACK_FROM ? 'on-track' : ratio >= BEHIND_FROM ? 'behind' : 'at-risk';
  }
  const canOverride = auto === 'not-started' || auto === 'on-track' || auto === 'behind' || auto === 'at-risk';
  const manual = canOverride && !!g.manualStatus && dayOf(g.manualStatus.setAt, tz) <= today;
  return {
    status: manual ? g.manualStatus!.status : auto, auto, manual, achieved, target, percent, expected,
    expectedPercent: expected === null ? null : (expected / target) * 100, overdue, completedOn: done,
  };
}

export const STATUS_LABEL: Record<GoalStatusValue, string> = {
  'not-started': 'Not started', 'on-track': 'On track', behind: 'Behind schedule', 'at-risk': 'At risk', completed: 'Completed',
  paused: 'Paused', cancelled: 'Cancelled', archived: 'Archived', countdown: 'Countdown',
};

export const nextMilestone = (g: Goal): Milestone | null =>
  g.milestones.filter((m) => !m.deletedAt && !m.done).sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'))[0] ?? null;

/** Years an annual goal belongs to: every calendar year it overlaps. */
export const inYear = (g: Goal, year: number, tz: string) => goalStart(g, tz) <= `${year}-12-31` && goalEnd(g, tz) >= `${year}-01-01`;
export const annualGoals = (data: AppData, year: number, tz: string) => data.goals.filter((g) => !g.deletedAt && g.period === 'annual' && inYear(g, year, tz));

/** Evenly split a target over months; the last month takes the rounding difference. Only used when the user asks for it. */
export function splitEvenly(target: number, months: MonthKey[], whole = Number.isInteger(target)): { month: MonthKey; target: number }[] {
  if (!months.length) return [];
  if (whole) return months.map((month, i) => ({ month, target: Math.floor(((i + 1) * target) / months.length) - Math.floor((i * target) / months.length) }));
  const each = Math.floor((target / months.length) * 100) / 100;
  return months.map((month, i) => ({ month, target: i === months.length - 1 ? tidy(target - each * (months.length - 1)) : each }));
}

// ---------- reports ----------
export interface TaskReport {
  created: number; completed: number; eligible: number; done: number; remaining: number; overdue: number; rate: number | null;
  weekly: { label: string; from: string; to: string; completed: number }[];
  byCategory: { id: string; name: string; color: string; completed: number }[];
  byGoal: { id: string; title: string; completed: number }[];
  completedTasks: Task[]; remainingTasks: Task[]; overdueTasks: Task[];
}

export function taskReport(data: AppData, r: Range, ctx: Ctx): TaskReport {
  const ref = minKey(r.to, ctx.today);
  const inR = (d?: string | null) => !!d && d >= r.from && d <= r.to;
  const rows = allTasks(data, ctx).map(({ t, removedOn }) => ({
    t, removedOn, createdOn: dayOf(t.createdAt, ctx.tz),
    // Completed without a recorded time: counted as done, but never placed in a month.
    doneOn: t.completed && t.completedAt ? dayOf(t.completedAt, ctx.tz) : null,
    doneUnknown: t.completed && !t.completedAt,
  }));
  const present = (x: (typeof rows)[number]) => !x.removedOn || x.removedOn > ref;
  const doneBy = (x: (typeof rows)[number]) => x.doneUnknown || (!!x.doneOn && x.doneOn <= ref);
  const completed = rows.filter((x) => inR(x.doneOn));
  const eligible = rows.filter((x) => inR(x.doneOn) || (inR(x.t.dueDate) && (doneBy(x) || present(x))));
  const done = eligible.filter(doneBy);
  const remaining = eligible.filter((x) => !doneBy(x));
  const overdue = r.from > ctx.today ? [] : rows.filter((x) => x.t.dueDate && x.createdOn <= ref && present(x) && !doneBy(x) && (x.t.dueDate < ref || (r.to < ctx.today && x.t.dueDate <= r.to)));

  const weekly: TaskReport['weekly'] = [];
  const long = daysBetweenKeys(r.from, r.to) > 45;
  if (!long) {
    for (let from = r.from; from <= r.to; from = addDaysKey(from, 7)) {
      const to = minKey(addDaysKey(from, 6), r.to);
      weekly.push({ label: `${Number(from.slice(8))}–${Number(to.slice(8))}`, from, to, completed: completed.filter((x) => x.doneOn! >= from && x.doneOn! <= to).length });
    }
  }
  const count = (key: (t: Task) => string | undefined) => {
    const m = new Map<string, number>();
    for (const { t } of completed) { const k = key(t); if (k) m.set(k, (m.get(k) ?? 0) + 1); }
    return m;
  };
  const cats = count((t) => t.categoryId);
  const goals = count((t) => t.goalId);
  return {
    created: rows.filter((x) => inR(x.createdOn)).length, completed: completed.length, eligible: eligible.length, done: done.length,
    remaining: remaining.length, overdue: overdue.length, rate: pct(done.length, eligible.length), weekly,
    byCategory: [...cats].map(([id, n]) => { const c = data.categories.find((x) => x.id === id); return { id, name: c?.name ?? 'Deleted category', color: c?.color ?? 'lavender', completed: n }; }).sort((a, b) => b.completed - a.completed),
    byGoal: [...goals].map(([id, n]) => ({ id, title: goalTitle(data, id), completed: n })).sort((a, b) => b.completed - a.completed),
    completedTasks: completed.map((x) => x.t), remainingTasks: remaining.map((x) => x.t), overdueTasks: overdue.map((x) => x.t),
  };
}

const goalTitle = (data: AppData, id: string) => data.goals.find((g) => g.id === id)?.title ?? String(data.activityLog.find((a) => a.kind === 'goal' && a.refId === id)?.item.title ?? 'Deleted goal');

export interface HabitStat { id: string; name: string; emoji?: string; color: string; due: number; done: number; rate: number | null; currentStreak: number; longestStreak: number; removed: boolean; archived: boolean }
export interface HabitReport { due: number; done: number; rate: number | null; habits: HabitStat[]; daily: { day: string; due: number; done: number; rate: number | null }[] }

/** Streaks count scheduled days in a row; paused, unscheduled and unfinished "today" days neither add nor break. */
export function habitStreaks(h: Habit, ctx: Ctx, r?: Range): { current: number; longest: number } {
  const checks = new Set(h.checkIns);
  if (!checks.size) return { current: 0, longest: 0 };
  const first = [...checks].sort()[0];
  const from = r ? maxKey(r.from, first) : first;
  const to = r ? minKey(r.to, ctx.today) : ctx.today;
  let run = 0;
  let longest = 0;
  for (let d = from; d <= to; d = addDaysKey(d, 1)) {
    if (checks.has(d)) { run++; longest = Math.max(longest, run); }
    else if (d !== ctx.today && scheduledOnDay(h, d, weekdayOfKey(d))) run = 0;
  }
  return { current: run, longest };
}

export function habitReport(data: AppData, r: Range, ctx: Ctx): HabitReport {
  const daily = new Map<string, { due: number; done: number }>();
  const last = minKey(r.to, ctx.today);
  for (let d = r.from; d <= last; d = addDaysKey(d, 1)) daily.set(d, { due: 0, done: 0 });
  const habits: HabitStat[] = [];
  for (const { h, removedOn } of allHabits(data, ctx)) {
    const checks = new Set(h.checkIns);
    let due = 0;
    let done = 0;
    for (const [d, cell] of daily) {
      if (!habitEligibleOn(h, d, ctx, removedOn)) continue;
      const ok = checks.has(d);
      if (!ok && d === ctx.today) continue; // the day is not over yet
      due++; cell.due++;
      if (ok) { done++; cell.done++; }
    }
    if (!due) continue;
    habits.push({
      id: h.id, name: h.name, emoji: h.emoji, color: h.color, due, done, rate: pct(done, due),
      currentStreak: removedOn || h.archived ? 0 : habitStreaks(h, ctx).current, longestStreak: habitStreaks(h, ctx, r).longest, removed: !!removedOn, archived: h.archived,
    });
  }
  habits.sort((a, b) => (b.rate ?? 0) - (a.rate ?? 0) || b.done - a.done);
  const due = sum(habits.map((h) => h.due));
  const done = sum(habits.map((h) => h.done));
  return { due, done, rate: pct(done, due), habits, daily: [...daily].map(([day, c]) => ({ day, ...c, rate: pct(c.done, c.due) })) };
}

export interface GoalReportRow { goal: Goal; standing: GoalStanding; month?: MonthRow }
export interface MilestoneDone { goalId: string; goalTitle: string; title: string; day: string; weight: number }
export interface GoalReport {
  completed: { goal: Goal; day: string; removed?: boolean }[];
  created: Goal[]; inProgress: GoalReportRow[]; behind: GoalReportRow[]; overdue: GoalReportRow[];
  milestones: MilestoneDone[];
  byCategory: { id: string; name: string; color: string; total: number; completed: number }[];
  distribution: { label: string; count: number }[];
}

/** Goals as they stood at the end of the range (or today, if it is still running). */
export function goalReport(data: AppData, r: Range, ctx: Ctx): GoalReport {
  const inR = (d?: string | null) => !!d && d >= r.from && d <= r.to;
  const at: Ctx = { tz: ctx.tz, today: minKey(r.to, ctx.today) };
  const live = data.goals.filter((g) => !g.deletedAt);
  const removed = logged<Goal>(data, 'goal').map((x) => x.item);
  const removedMilestones = logged<Milestone>(data, 'milestone');
  const completed = [
    ...live.map((goal) => ({ goal, day: completedOn(goal, data, ctx.tz) })),
    ...removed.map((goal) => ({ goal, day: goal.status === 'completed' && goal.completedAt ? dayOf(goal.completedAt, ctx.tz) : null, removed: true })),
  ].filter((x): x is { goal: Goal; day: string; removed?: boolean } => inR(x.day)).sort((a, b) => a.day.localeCompare(b.day));
  const rows: GoalReportRow[] = r.from > ctx.today ? [] : live
    .filter((g) => goalStart(g, ctx.tz) <= at.today && dayOf(g.createdAt, ctx.tz) <= at.today)
    .map((goal) => ({ goal, standing: goalStanding(goal, data, at) }));
  const open = rows.filter((x) => !['completed', 'cancelled', 'archived', 'paused'].includes(x.standing.auto));
  const milestones: MilestoneDone[] = [
    ...[...live, ...removed].flatMap((g) => (g.milestones ?? []).filter((m) => m.done && m.completedAt && !m.deletedAt)
      .map((m) => ({ goalId: g.id, goalTitle: g.title, title: m.title, day: dayOf(m.completedAt!, ctx.tz), weight: m.weight ?? 1 }))),
    ...removedMilestones.filter((x) => x.item.done && x.item.completedAt)
      .map((x) => ({ goalId: x.rec.goalId ?? '', goalTitle: goalTitle(data, x.rec.goalId ?? ''), title: x.item.title, day: dayOf(x.item.completedAt!, ctx.tz), weight: x.item.weight ?? 1 })),
  ].filter((m) => inR(m.day)).sort((a, b) => a.day.localeCompare(b.day));
  // Category view: goals that ran during the range.
  const during = rows.filter((x) => goalEnd(x.goal, ctx.tz) >= r.from && x.standing.auto !== 'cancelled' && !(x.standing.completedOn && x.standing.completedOn < r.from));
  const cats = new Map<string, { total: number; completed: number }>();
  for (const x of during) {
    const c = cats.get(x.goal.categoryId) ?? { total: 0, completed: 0 };
    c.total++;
    if (x.standing.auto === 'completed') c.completed++;
    cats.set(x.goal.categoryId, c);
  }
  const buckets = [['0–24%', 0, 25], ['25–49%', 25, 50], ['50–74%', 50, 75], ['75–99%', 75, 100], ['100%', 100, Infinity]] as const;
  const measured = during.filter((x) => x.standing.percent !== null);
  return {
    completed, created: live.filter((g) => inR(dayOf(g.createdAt, ctx.tz))), inProgress: open,
    behind: open.filter((x) => x.standing.status === 'behind' || x.standing.status === 'at-risk'), overdue: open.filter((x) => x.standing.overdue), milestones,
    byCategory: [...cats].map(([id, v]) => { const c = data.goalCategories.find((x) => x.id === id && !x.deletedAt); return { id, name: c?.name ?? 'Uncategorized', color: c?.color ?? 'lavender', ...v }; }).sort((a, b) => b.total - a.total),
    distribution: measured.length ? buckets.map(([label, lo, hi]) => ({ label, count: measured.filter((x) => x.standing.percent! >= lo && x.standing.percent! < hi).length })) : [],
  };
}

export interface PeriodReport { range: Range; tasks: TaskReport; habits: HabitReport; goals: GoalReport; events: number; annual: GoalReportRow[] }

export function periodReport(data: AppData, r: Range, ctx: Ctx): PeriodReport {
  const oneMonth = monthOf(r.from) === monthOf(r.to) ? monthOf(r.from) : null;
  const at: Ctx = { tz: ctx.tz, today: minKey(r.to, ctx.today) };
  const annual = data.goals
    .filter((g) => !g.deletedAt && g.period === 'annual' && goalStart(g, ctx.tz) <= r.to && goalEnd(g, ctx.tz) >= r.from)
    .filter((g) => !(g.cancelledAt && dayOf(g.cancelledAt, ctx.tz) < r.from) && !(g.status === 'archived' && !g.cancelledAt))
    .map((goal) => ({ goal, standing: goalStanding(goal, data, at), month: oneMonth ? monthRow(goal, data, oneMonth, ctx) : undefined }));
  const events = eventOccurrences(data.events, r.from, r.to, ctx.tz).filter((e) => e.status !== 'cancelled').length
    + externalItems(data.externalEvents, r.from, r.to, ctx.tz).filter((e) => e.status !== 'cancelled').length;
  return { range: r, tasks: taskReport(data, r, ctx), habits: habitReport(data, r, ctx), goals: goalReport(data, r, ctx), events, annual };
}

/** First day anything was recorded in the app; null when it is empty. */
export function firstRecordedDay(data: AppData, ctx: Ctx): string | null {
  const days = [
    ...data.goals.map((g) => g.createdAt), ...data.activityLog.map((a) => String(a.item.createdAt ?? a.removedAt)),
    ...data.tasks.map((t) => t.createdAt), ...data.habits.map((h) => h.createdAt),
  ].filter((x) => !Number.isNaN(Date.parse(x))).map((x) => dayOf(x, ctx.tz)).concat(data.goalProgress.filter((p) => p.kind === 'entry').map((p) => p.date), data.habits.flatMap((h) => h.checkIns.slice(0, 1)));
  return days.length ? days.reduce(minKey) : null;
}

export interface Comparison { tasks: number | null; taskRate: number | null; habits: number | null; milestones: number | null; goals: number | null }

/** Change against the month before; each value is null unless both months have data to compare. */
export function compareMonths(cur: PeriodReport, prev: PeriodReport, data: AppData, ctx: Ctx): Comparison {
  const first = firstRecordedDay(data, ctx);
  const prevUsed = !!first && first <= prev.range.from; // the app was in use for the whole previous month
  const known = !!first && first <= prev.range.to;
  return {
    tasks: prev.tasks.completed > 0 && known ? pct(cur.tasks.completed - prev.tasks.completed, prev.tasks.completed) : null,
    taskRate: prev.tasks.rate !== null && cur.tasks.rate !== null ? cur.tasks.rate - prev.tasks.rate : null,
    habits: prev.habits.rate !== null && cur.habits.rate !== null ? cur.habits.rate - prev.habits.rate : null,
    milestones: prevUsed || prev.goals.milestones.length ? cur.goals.milestones.length - prev.goals.milestones.length : null,
    goals: prevUsed || prev.goals.completed.length ? cur.goals.completed.length - prev.goals.completed.length : null,
  };
}

const n0 = (x: number) => Math.round(x);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Sentences built only from the report's own numbers. */
export function highlights(cur: PeriodReport, cmp: Comparison): string[] {
  const out: string[] = [];
  if (cur.goals.completed.length) out.push(`You completed ${plural(cur.goals.completed.length, 'goal')}: ${cur.goals.completed.slice(0, 3).map((x) => x.goal.title).join(', ')}.`);
  if (cur.goals.milestones.length) out.push(`You reached ${plural(cur.goals.milestones.length, 'milestone')}${cmp.milestones && cmp.milestones > 0 ? `, ${cmp.milestones} more than the month before` : ''}.`);
  const best = cur.habits.habits.find((h) => h.due >= 4 && (h.rate ?? 0) >= 50);
  if (best) out.push(`You kept “${best.name}” on ${best.done} of ${best.due} scheduled days.`);
  if (cmp.taskRate !== null && n0(cmp.taskRate) >= 1) out.push(`Your task completion rate went up by ${plural(n0(cmp.taskRate), 'point')}.`);
  if (cmp.habits !== null && n0(cmp.habits) >= 1) out.push(`Your habit consistency went up by ${plural(n0(cmp.habits), 'point')}.`);
  const [a, b] = cur.tasks.byCategory;
  if (a && a.completed >= 2 && a.completed > (b?.completed ?? 0)) out.push(`Your most productive category was ${a.name}, with ${a.completed} completed tasks.`);
  const met = cur.annual.filter((x) => x.month?.status === 'met');
  if (met.length) out.push(`You reached this month’s target for ${met.slice(0, 3).map((x) => `“${x.goal.title}”`).join(', ')}.`);
  const moved = cur.annual.filter((x) => x.month?.status !== 'met' && (x.month?.actual ?? 0) > 0);
  if (moved.length) out.push(`You moved forward on ${plural(moved.length, 'more annual goal', 'more annual goals').replace(met.length ? '' : 'more ', '')}.`);
  return out;
}

// ---------- year ----------
export interface YearMonth { month: MonthKey; report: PeriodReport; hasData: boolean; goalAchievement: number | null; goalProgress: number | null }
export interface YearReport {
  year: number; total: PeriodReport; months: YearMonth[]; annual: GoalReportRow[];
  completedAnnual: number; inProgressAnnual: number; behindAnnual: number; overdueAnnual: number;
  /** completed annual goals ÷ annual goals that were not cancelled */
  completionRate: number | null; eligibleAnnual: number;
  /** average progress of annual goals, each counted up to 100% */
  overallProgress: number | null; measuredAnnual: number;
  activeDays: number; firstDay: string | null;
}

const mean = (l: number[]) => (l.length ? sum(l) / l.length : null);

export function yearReport(data: AppData, year: number, ctx: Ctx): YearReport {
  const range = yearRange(year);
  const total = periodReport(data, range, ctx);
  const first = firstRecordedDay(data, ctx);
  const annual = total.annual;
  const months = monthsOfYear(year).map((month): YearMonth => {
    const report = periodReport(data, monthRange(month), ctx);
    const rows = report.annual.map((x) => x.month!).filter((m) => m.state !== 'future');
    const ach = rows.filter((m) => m.achievement !== null).map((m) => Math.min(100, Math.max(0, m.achievement!)));
    const cum = rows.filter((m) => m.cumulativePercent !== null).map((m) => Math.min(100, Math.max(0, m.cumulativePercent!)));
    const hasData = monthRange(month).from <= ctx.today && !!first && first <= monthRange(month).to;
    return { month, report, hasData, goalAchievement: mean(ach), goalProgress: mean(cum) };
  });
  const counted = annual.filter((x) => x.standing.auto !== 'cancelled');
  const measured = counted.filter((x) => x.standing.percent !== null);
  const days = new Set<string>();
  const add = (d?: string | null) => { if (d && d >= range.from && d <= range.to) days.add(d); };
  for (const { t } of allTasks(data, ctx)) if (t.completed && t.completedAt) add(dayOf(t.completedAt, ctx.tz));
  for (const { h } of allHabits(data, ctx)) h.checkIns.forEach(add);
  for (const g of data.goals) if (!g.deletedAt) activeEntries(data, g.id).forEach((p) => add(p.date));
  total.goals.milestones.forEach((m) => add(m.day));
  const is = (s: string[]) => counted.filter((x) => s.includes(x.standing.status)).length;
  return {
    year, total, months, annual,
    completedAnnual: counted.filter((x) => x.standing.auto === 'completed').length,
    inProgressAnnual: is(['on-track', 'behind', 'at-risk', 'not-started', 'countdown']),
    behindAnnual: is(['behind', 'at-risk']), overdueAnnual: counted.filter((x) => x.standing.overdue).length,
    completionRate: pct(counted.filter((x) => x.standing.auto === 'completed').length, counted.length), eligibleAnnual: counted.length,
    overallProgress: mean(measured.map((x) => Math.min(100, Math.max(0, x.standing.percent!)))), measuredAnnual: measured.length,
    activeDays: days.size, firstDay: first,
  };
}

export interface YearInReview {
  completed: GoalReportRow[]; partly: GoalReportRow[]; notCompleted: GoalReportRow[];
  biggestMilestones: MilestoneDone[]; consistentHabits: HabitStat[];
  productiveMonth: { month: MonthKey; tasks: number } | null;
  improvedCategory: { name: string; before: number; after: number; beforeLabel: string; afterLabel: string } | null;
}

export function yearInReview(y: YearReport, data: AppData): YearInReview {
  const goals = y.annual.filter((x) => x.standing.auto !== 'cancelled');
  const completed = goals.filter((x) => x.standing.auto === 'completed');
  const rest = goals.filter((x) => x.standing.auto !== 'completed');
  const partly = rest.filter((x) => (x.standing.percent ?? 0) > 0);
  const best = y.months.reduce<YearMonth | null>((b, m) => (m.report.tasks.completed > (b?.report.tasks.completed ?? 0) ? m : b), null);
  // Most improved: first half of the recorded months against the second half (at least two months each).
  const rec = y.months.filter((m) => m.hasData);
  const half = Math.floor(rec.length / 2);
  let improvedCategory: YearInReview['improvedCategory'] = null;
  const mon = (m: YearMonth) => new Date(`${m.month}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });
  if (half >= 2) {
    const a = rec.slice(0, half);
    const b = rec.slice(-half);
    const count = (l: YearMonth[], id: string) => sum(l.map((m) => m.report.tasks.byCategory.find((c) => c.id === id)?.completed ?? 0));
    for (const c of data.categories) {
      const before = count(a, c.id);
      const after = count(b, c.id);
      if (after - before > (improvedCategory ? improvedCategory.after - improvedCategory.before : 0)) {
        improvedCategory = { name: c.name, before, after, beforeLabel: `${mon(a[0])} to ${mon(a.at(-1)!)}`, afterLabel: `${mon(b[0])} to ${mon(b.at(-1)!)}` };
      }
    }
  }
  return {
    completed, partly, notCompleted: rest.filter((x) => !((x.standing.percent ?? 0) > 0)),
    biggestMilestones: [...y.total.goals.milestones].sort((a, b) => b.weight - a.weight || a.day.localeCompare(b.day)).slice(0, 5),
    consistentHabits: y.total.habits.habits.filter((h) => h.due >= 7 && (h.rate ?? 0) > 0).slice(0, 3),
    productiveMonth: best ? { month: best.month, tasks: best.report.tasks.completed } : null, improvedCategory,
  };
}

/** Instant used as completion time for a day in the past: the last second of that day. */
export const endOfDayIso = (day: string, tz: string) => new Date(dayRange(day, tz)[1] - 1000).toISOString();
