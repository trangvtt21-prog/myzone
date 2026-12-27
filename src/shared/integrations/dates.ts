// Small date helpers for provider formats.
export const addDays = (key: string, n: number) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};
/** Any provider date-time (with or without zone / fraction) as a UTC ISO instant. */
export function toUtcIso(dateTime: string, assumeUtc = false): string {
  let s = dateTime.trim();
  if (assumeUtc && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(s)) s = `${s.replace(/(\.\d{3})\d+$/, '$1')}Z`;
  const ms = Date.parse(s);
  if (Number.isNaN(ms)) throw new Error('Unreadable date from the calendar provider');
  return new Date(ms).toISOString();
}
export const isDateKey = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
