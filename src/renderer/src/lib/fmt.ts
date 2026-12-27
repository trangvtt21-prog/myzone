import type { MonthKey } from '@shared/types';

/** Shown wherever nothing was recorded, so a gap never looks like a zero. */
export const NO_DATA = 'No data recorded';
export const num = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 2 });
/** 20.833 -> "20.8%", 25 -> "25%". Never rounds up to 100% before it is reached. */
export function percent(n: number | null, none = '–'): string {
  if (n === null) return none;
  const r = Math.round(n * 10) / 10;
  return `${num(n < 100 && r >= 100 ? 99.9 : r)}%`;
}
export const signed = (n: number) => (n > 0 ? `+${num(n)}` : num(n));
export const withUnit = (n: number, unit?: string) => (unit === '%' ? `${num(n)}%` : `${num(n)}${unit ? ` ${unit}` : ''}`);
const utc = (key: string) => new Date(`${key}T00:00:00Z`);
export const dayName = (key: string, o: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' }) => utc(key).toLocaleDateString(undefined, { ...o, timeZone: 'UTC' });
export const monthName = (m: MonthKey, o: Intl.DateTimeFormatOptions = { month: 'long', year: 'numeric' }) => dayName(`${m}-01`, o);
export const shortMonth = (m: MonthKey) => monthName(m, { month: 'short' });
export const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
