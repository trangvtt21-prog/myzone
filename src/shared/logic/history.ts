// Keeps the progress history. Runs inside the shared reducer after every action,
// so Windows and the phone record exactly the same things. Ids are derived from
// what they describe, so two devices recording the same day make one row.
import type { Action, ActivityRecord, AppData, Goal, GoalProgress, Habit } from '../types';
import { uuidV5 } from '../storage/rows';
import { goalProgress } from './goals';
import {
  achievedBy, addMonths, completedOn, dayOf, endOfDayIso, goalMonths, isCountdownGoal, isNumberGoal, monthOf, monthRange, monthRow, progressOf, contributions, type Ctx,
} from './growth';
import { addDaysKey, DEFAULT_TIME_ZONE } from './tz';

const round1 = (n: number) => Math.round(n * 10) / 10;

const activityId = (kind: string, ref: string) => uuidV5(`activity:${kind}:${ref}`);
function record(kind: ActivityRecord['kind'], refId: string, item: object, at: string, goalId?: string): ActivityRecord {
  // Free text (notes, email links) is not kept: reports do not need it.
  const { notes: _n, sourceEmail: _s, description: _d, reflection: _r, ...rest } = item as Record<string, unknown>;
  return { id: activityId(kind, refId), kind, refId, ...(goalId ? { goalId } : {}), removedAt: at, item: JSON.parse(JSON.stringify(rest)) };
}

/** Items that disappeared are remembered; items that came back (Undo) are forgotten again. */
function trackRemovals(before: AppData, next: AppData, at: string, action: Action): AppData {
  if (before.tasks === next.tasks && before.habits === next.habits && before.goals === next.goals) return next;
  const add: ActivityRecord[] = [];
  const back = new Set<string>();
  const diff = <T extends { id: string }>(kind: 'task' | 'habit' | 'goal', a: T[], b: T[]) => {
    if (a === b) return;
    const now = new Set(b.map((x) => x.id));
    const was = new Set(a.map((x) => x.id));
    for (const x of a) if (!now.has(x.id)) add.push(record(kind, x.id, x, at, (x as { goalId?: string }).goalId));
    for (const x of b) if (!was.has(x.id)) back.add(activityId(kind, x.id));
  };
  // Reopening a repeating task takes back the repeat it made: that one never happened, so nothing is remembered.
  if (action.type !== 'task/toggle' && action.type !== 'task/update') diff('task', before.tasks, next.tasks);
  diff('habit', before.habits, next.habits);
  diff('goal', before.goals, next.goals);
  if (before.goals !== next.goals) {
    const old = new Map(before.goals.map((g) => [g.id, g]));
    for (const g of next.goals) {
      const o = old.get(g.id);
      if (!o || o === g || o.milestones === g.milestones) continue;
      const left = new Set(g.milestones.map((m) => m.id));
      for (const m of o.milestones) if (!left.has(m.id) && m.done && m.completedAt) add.push(record('milestone', `${m.id}`.slice(0, 64), m, at, g.id));
    }
  }
  const known = next.activityLog.some((a) => back.has(a.id));
  if (!add.length && !known) return next;
  const ids = new Set(add.map((a) => a.id));
  const goalsGone = new Set(add.filter((a) => a.kind === 'goal').map((a) => a.refId));
  return {
    ...next,
    activityLog: [...next.activityLog.filter((a) => !back.has(a.id) && !ids.has(a.id)), ...add],
    goalProgress: goalsGone.size ? next.goalProgress.filter((p) => !goalsGone.has(p.goalId)) : next.goalProgress,
  };
}

function upsertLevel(list: GoalProgress[], g: Goal, value: number, at: string, day: string): GoalProgress[] {
  const id = uuidV5(`level:${g.id}:${day}`);
  const i = list.findIndex((p) => p.id === id);
  if (i >= 0) {
    // Only today's own row may change; earlier days are never touched.
    if (list[i].value === value) return list;
    const next = [...list];
    next[i] = { ...next[i], value, updatedAt: at };
    return next;
  }
  return [...list, { id, goalId: g.id, kind: 'level', date: day, value, createdAt: at, updatedAt: at }];
}

/** Daily percentage of milestone / manual goals, whenever it changes. */
function trackLevels(before: AppData, next: AppData, at: string, ctx: Ctx, force = false): AppData {
  if (!force && before.goals === next.goals && before.tasks === next.tasks) return next;
  const old = new Map(before.goals.map((g) => [g.id, g]));
  const ms = Date.parse(at);
  let list = next.goalProgress;
  for (const g of next.goals) {
    if (g.deletedAt || isNumberGoal(g) || isCountdownGoal(g)) continue;
    const value = round1(goalProgress(g, ms, next.tasks));
    const o = old.get(g.id);
    if (!force && o && round1(goalProgress(o, ms, before.tasks)) === value) continue; // this action did not change it
    if (achievedBy(g, next, ctx.today, ctx) === value) continue;
    list = upsertLevel(list, g, value, at, ctx.today);
  }
  return list === next.goalProgress ? next : { ...next, goalProgress: list };
}

/** A number goal is completed exactly when its total reaches the target, and is active again if a correction takes it below. */
function trackCompletion(before: AppData, next: AppData, at: string, ctx: Ctx): AppData {
  if (before.goals === next.goals && before.goalProgress === next.goalProgress && before.habits === next.habits) return next;
  let changed = false;
  const goals = next.goals.map((g) => {
    if (!isNumberGoal(g) || g.deletedAt || g.status === 'archived') return g;
    const day = completedOn(g, next, ctx.tz);
    if (day) {
      const wanted = day === ctx.today ? (g.completedAt && dayOf(g.completedAt, ctx.tz) === day ? g.completedAt : at) : endOfDayIso(day, ctx.tz);
      if (g.status === 'completed' && g.completedAt && dayOf(g.completedAt, ctx.tz) === day) return g;
      changed = true;
      return { ...g, status: 'completed' as const, completedAt: wanted, updatedAt: at };
    }
    if (g.status !== 'completed') return g;
    changed = true;
    return { ...g, status: 'active' as const, completedAt: undefined, updatedAt: at };
  });
  return changed ? { ...next, goals } : next;
}

/** Saves planned / achieved for every finished month. A later change adds a new version next to the old record. */
export function closeMonths(data: AppData, at: string, ctx: Ctx): AppData {
  const last = addMonths(monthOf(ctx.today), -1);
  const add: GoalProgress[] = [];
  for (const g of data.goals) {
    if (g.deletedAt || isCountdownGoal(g) || (!isNumberGoal(g) && !g.monthlyPlan?.length && g.period !== 'annual')) continue;
    const contrib = isNumberGoal(g) ? contributions(g, data, ctx.tz) : undefined;
    const saved = progressOf(data, g.id).filter((p) => p.kind === 'month');
    for (const month of goalMonths(g, ctx.tz)) {
      if (month > last) break;
      const row = monthRow(g, data, month, ctx, contrib);
      if (row.actual === null || row.cumulativeActual === null) continue;
      const prev = saved.filter((p) => p.month === month).sort((a, b) => (b.version ?? 1) - (a.version ?? 1))[0];
      const planned = row.planned ?? undefined;
      if (prev && prev.value === row.actual && prev.planned === planned && prev.cumulativeActual === row.cumulativeActual) continue;
      if (!prev && (g.status === 'archived' || (g.completedAt && monthOf(dayOf(g.completedAt, ctx.tz)) < month))) continue;
      const version = (prev?.version ?? 0) + 1;
      add.push({
        id: uuidV5(`month:${g.id}:${month}:${version}`), goalId: g.id, kind: 'month', date: monthRange(month).to, month, version, value: row.actual,
        ...(planned !== undefined ? { planned } : {}), ...(row.cumulativePlanned !== null ? { cumulativePlanned: row.cumulativePlanned } : {}),
        cumulativeActual: row.cumulativeActual, ...(row.cumulativePercent !== null ? { percent: round1(row.cumulativePercent) } : {}),
        createdAt: at, updatedAt: at,
      });
    }
  }
  return add.length ? { ...data, goalProgress: [...data.goalProgress, ...add] } : data;
}

/** Remember from which day a new schedule applies, and when a habit was archived. */
export function habitWithHistory(old: Habit, next: Habit, at: string, tz: string): Habit {
  const today = dayOf(at, tz);
  let out = next;
  if (JSON.stringify(old.schedule) !== JSON.stringify(next.schedule)) {
    const hist = old.scheduleHistory?.length ? old.scheduleHistory : [{ from: dayOf(old.createdAt, tz), schedule: old.schedule }];
    out = { ...out, scheduleHistory: [...hist.filter((h) => h.from < today), { from: today, schedule: next.schedule }] };
  }
  if (old.archived !== next.archived) out = { ...out, pauses: next.archived ? openPause(old.pauses, today) : closePause(old.pauses, today) };
  return out;
}

type Pauses = Goal['pauses'];
export const openPause = (p: Pauses, day: string): Pauses => (p?.some((x) => !x.to) ? p : [...(p ?? []), { from: day }]);
/** Active again from `day`; a pause that began the same day leaves no trace. */
export const closePause = (p: Pauses, day: string): Pauses => {
  const out = (p ?? []).filter((x) => x.to || x.from < day).map((x) => (x.to ? x : { ...x, to: addDaysKey(day, -1) }));
  return out.length ? out : undefined;
};

/** Actions that replace whole documents, or describe other things, are stored as they are. */
const SKIP = new Set<Action['type']>(['data/restore', 'knowledge/restore', 'activity/remove', 'review/save']);

export function withHistory(before: AppData, next: AppData, action: Action, tz: string = DEFAULT_TIME_ZONE): AppData {
  const tick = action.type === 'history/tick';
  if ((next === before && !tick) || SKIP.has(action.type)) return next;
  const ctx: Ctx = { tz, today: dayOf(action.at, tz) };
  let out = trackRemovals(before, next, action.at, action);
  out = trackCompletion(before, out, action.at, ctx);
  out = trackLevels(before, out, action.at, ctx, tick);
  return tick ? closeMonths(out, action.at, ctx) : out;
}
