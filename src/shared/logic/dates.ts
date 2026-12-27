import type { DateKey } from '../types';

export const DAY_MS = 86_400_000;
export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Local calendar key for a date, e.g. "2026-12-11". */
export function dateKey(d: Date | string | number = new Date()): DateKey {
  const date = d instanceof Date ? d : new Date(d);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Parse "YYYY-MM-DD" as local midnight. */
export function parseKey(key: DateKey): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function startOfDay(d: Date | string | number = new Date()): Date {
  const r = new Date(d);
  r.setHours(0, 0, 0, 0);
  return r;
}

export function addDays(d: Date, n: number): Date {
  const r = new Date(d);
  r.setDate(r.getDate() + n);
  return r;
}

/** Whole calendar days from a to b (DST-safe). */
export function daysBetween(a: Date, b: Date): number {
  return Math.round((startOfDay(b).getTime() - startOfDay(a).getTime()) / DAY_MS);
}

export function startOfWeek(d: Date, weekStartsOn: 0 | 1 = 1): Date {
  const r = startOfDay(d);
  const diff = (r.getDay() - weekStartsOn + 7) % 7;
  return addDays(r, -diff);
}

export function weekDays(weekStart: Date): Date[] {
  return Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
}

export function relativeDayLabel(key: DateKey, now = new Date()): string {
  const diff = daysBetween(now, parseKey(key));
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  if (diff < 0) return `${-diff} days overdue`;
  if (diff < 7) return `In ${diff} days`;
  return parseKey(key).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function formatDay(d: Date | string, opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' }): string {
  const date = typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? parseKey(d) : new Date(d);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(undefined, opts);
}

/** Value for <input type="datetime-local">. */
export function toLocalInputValue(d: Date | string): string {
  const date = new Date(d);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}T${p(date.getHours())}:${p(date.getMinutes())}`;
}

export function fromLocalInputValue(v: string): string {
  return new Date(v).toISOString();
}
