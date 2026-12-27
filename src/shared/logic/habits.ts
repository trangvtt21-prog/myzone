import type { DateKey, Habit, HabitSchedule } from '../types';
import { daysBetweenKeys } from './tz';
import { addDays, dateKey, parseKey, startOfDay, startOfWeek } from './dates';

const MAX_LOOKBACK_DAYS = 3660;

type Scheduled = Pick<Habit, 'schedule' | 'scheduleHistory' | 'pauses'>;

/** The schedule that applied on a day (changing it later does not rewrite the past). */
export function scheduleOn(h: Pick<Habit, 'schedule' | 'scheduleHistory'>, day: DateKey): HabitSchedule {
  const hist = h.scheduleHistory;
  if (!hist?.length) return h.schedule;
  let cur = hist[0].schedule;
  for (const x of hist) { if (x.from <= day) cur = x.schedule; else break; }
  return cur;
}
export const pausedOn = (x: { pauses?: { from: string; to?: string }[] }, day: DateKey) => !!x.pauses?.some((p) => p.from <= day && (!p.to || day <= p.to));

/** Same as isScheduledOn for a plain calendar day. `weekday`: 0 = Sunday. */
export function scheduledOnDay(h: Scheduled, day: DateKey, weekday: number): boolean {
  if (pausedOn(h, day)) return false;
  const s = scheduleOn(h, day);
  if (s.type === 'interval') return day >= s.from && daysBetweenKeys(s.from, day) % s.every === 0;
  return s.type === 'daily' || s.days.includes(weekday);
}

export function isScheduledOn(habit: Scheduled, date: Date): boolean {
  return scheduledOnDay(habit, dateKey(date), date.getDay());
}

/** Scheduled and the habit already existed on that day. */
export function isDueOn(habit: Habit, date: Date): boolean {
  return startOfDay(date) >= startOfDay(habit.createdAt) && isScheduledOn(habit, date);
}

export function isDoneOn(habit: Habit, date: Date | DateKey): boolean {
  return habit.checkIns.includes(typeof date === 'string' ? date : dateKey(date));
}

/**
 * Consecutive scheduled days completed, counting back from today.
 * Today only breaks a streak once it's over, so an unchecked today is skipped.
 * Check-ins on unscheduled days still count as a bonus but never break the run.
 */
export function currentStreak(habit: Habit, now = new Date()): number {
  const checks = new Set(habit.checkIns);
  const created = startOfDay(habit.createdAt);
  let d = startOfDay(now);
  if (!checks.has(dateKey(d))) d = addDays(d, -1);
  // Allow check-ins made before createdAt (e.g. backfilled) to count.
  const earliest = habit.checkIns.length ? Math.min(created.getTime(), parseKey(habit.checkIns[0]).getTime()) : created.getTime();
  let streak = 0;
  for (let i = 0; i < MAX_LOOKBACK_DAYS && d.getTime() >= earliest; i++) {
    const done = checks.has(dateKey(d));
    if (done) streak++;
    else if (isScheduledOn(habit, d)) break;
    d = addDays(d, -1);
  }
  return streak;
}

export function bestStreak(habit: Habit): number {
  if (!habit.checkIns.length) return 0;
  const checks = new Set(habit.checkIns);
  const sorted = [...habit.checkIns].sort();
  const end = parseKey(sorted[sorted.length - 1]);
  let best = 0;
  let run = 0;
  for (let d = parseKey(sorted[0]); d <= end; d = addDays(d, 1)) {
    if (checks.has(dateKey(d))) {
      run++;
      best = Math.max(best, run);
    } else if (isScheduledOn(habit, d)) {
      run = 0;
    }
  }
  return best;
}

export interface RangeProgress { due: number; done: number; rate: number }

/** Completion over [from, to], counting only days up to today. */
export function rangeProgress(habit: Habit, from: Date, to: Date, now = new Date()): RangeProgress {
  const last = startOfDay(to) > startOfDay(now) ? startOfDay(now) : startOfDay(to);
  const checks = new Set(habit.checkIns);
  let due = 0;
  let done = 0;
  for (let d = startOfDay(from); d <= last; d = addDays(d, 1)) {
    if (!isDueOn(habit, d)) continue;
    due++;
    if (checks.has(dateKey(d))) done++;
  }
  return { due, done, rate: due ? Math.round((done / due) * 100) : 0 };
}

export function weekProgress(habit: Habit, now = new Date(), weekStartsOn: 0 | 1 = 1): RangeProgress {
  const start = startOfWeek(now, weekStartsOn);
  return rangeProgress(habit, start, addDays(start, 6), now);
}

export function monthProgress(habit: Habit, now = new Date()): RangeProgress {
  return rangeProgress(habit, new Date(now.getFullYear(), now.getMonth(), 1), new Date(now.getFullYear(), now.getMonth() + 1, 0), now);
}

export type HistoryCell = { key: DateKey; date: Date; status: 'done' | 'missed' | 'off' | 'future' | 'before' };

/** Cells for a heatmap covering the last `weeks` weeks, aligned to week start. */
export function habitHistory(habit: Habit, weeks = 12, now = new Date(), weekStartsOn: 0 | 1 = 1): HistoryCell[][] {
  const start = addDays(startOfWeek(now, weekStartsOn), -(weeks - 1) * 7);
  const today = startOfDay(now);
  const checks = new Set(habit.checkIns);
  const cols: HistoryCell[][] = [];
  for (let w = 0; w < weeks; w++) {
    const col: HistoryCell[] = [];
    for (let i = 0; i < 7; i++) {
      const date = addDays(start, w * 7 + i);
      const key = dateKey(date);
      let status: HistoryCell['status'];
      if (checks.has(key)) status = 'done';
      else if (date > today) status = 'future';
      else if (date < startOfDay(habit.createdAt)) status = 'before';
      else if (!isScheduledOn(habit, date)) status = 'off';
      else status = date.getTime() === today.getTime() ? 'future' : 'missed';
      col.push({ key, date, status });
    }
    cols.push(col);
  }
  return cols;
}

export function todayHabitSummary(habits: Habit[], now = new Date()) {
  const due = habits.filter((h) => !h.archived && isDueOn(h, now));
  const done = due.filter((h) => isDoneOn(h, now)).length;
  return { due: due.length, done, rate: due.length ? Math.round((done / due.length) * 100) : 0 };
}

export function describeSchedule(habit: Pick<Habit, 'schedule'>): string {
  if (habit.schedule.type === 'interval') return `Every ${habit.schedule.every} days`;
  if (habit.schedule.type === 'daily' || habit.schedule.days.length === 7) return 'Every day';
  const days = [...habit.schedule.days].sort();
  if (days.join() === '1,2,3,4,5') return 'Weekdays';
  if (days.join() === '0,6') return 'Weekends';
  const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return days.map((d) => names[d]).join(', ');
}
