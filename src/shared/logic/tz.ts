// Time-zone math with no dependencies (uses the Intl/ICU data built into
// Electron and Node). Calendar events are stored as *wall-clock* times in
// their own IANA time zone ("2026-12-14T09:00" in "Asia/Ho_Chi_Minh"), so a
// recurring 9:00 meeting stays at 9:00 across daylight-saving changes. These
// helpers convert between wall-clock times and absolute instants.

export const DEFAULT_TIME_ZONE = 'Asia/Ho_Chi_Minh';
const MINUTE = 60_000;

export interface Wall { year: number; month: number; day: number; hour: number; minute: number }

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string) {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    fmtCache.set(tz, f);
  }
  return f;
}

export function isValidTimeZone(tz: string): boolean {
  try { formatter(tz); return true; } catch { return false; }
}

/** Wall-clock parts of an instant in a time zone. */
export function instantToWall(ms: number, tz: string): Wall {
  const parts = formatter(tz).formatToParts(new Date(ms));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour') % 24, minute: get('minute') };
}

/** Offset of the zone from UTC at an instant, in minutes (Asia/Ho_Chi_Minh = +420). */
export function offsetMinutes(ms: number, tz: string): number {
  const w = instantToWall(ms, tz);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute);
  return Math.round((asUtc - Math.floor(ms / MINUTE) * MINUTE) / MINUTE);
}

/**
 * The instant at which the wall clock in `tz` shows `w`.
 * - Times skipped by a spring-forward change (e.g. 02:30 on the DST start day) move forward by the gap (→ 03:30).
 * - Times that happen twice at a fall-back change resolve to the earlier one.
 */
export function wallToInstant(w: Wall, tz: string): number {
  const naive = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute);
  const o1 = offsetMinutes(naive, tz);
  let t = naive - o1 * MINUTE;
  const o2 = offsetMinutes(t, tz);
  if (o2 !== o1) {
    const t2 = naive - o2 * MINUTE;
    // If t2 maps back to the same wall time, it is the right answer.
    if (sameWall(instantToWall(t2, tz), w)) t = t2;
    else if (!sameWall(instantToWall(t, tz), w)) {
      // Non-existent wall time (spring forward): shift forward by the gap.
      t = naive - Math.min(o1, o2) * MINUTE;
    }
  }
  // Ambiguous wall time (fall back): prefer the earlier instant.
  const earlier = t - 60 * MINUTE;
  if (sameWall(instantToWall(earlier, tz), w)) t = earlier;
  return t;
}

const sameWall = (a: Wall, b: Wall) => a.year === b.year && a.month === b.month && a.day === b.day && a.hour === b.hour && a.minute === b.minute;

const pad = (n: number, l = 2) => String(n).padStart(l, '0');

/** "YYYY-MM-DDTHH:mm" ⇄ Wall */
export function parseWall(s: string): Wall {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(s);
  if (!m) throw new Error(`Invalid date-time: ${s}`);
  return { year: +m[1], month: +m[2], day: +m[3], hour: m[4] ? +m[4] : 0, minute: m[5] ? +m[5] : 0 };
}
export const formatWall = (w: Wall) => `${pad(w.year, 4)}-${pad(w.month)}-${pad(w.day)}T${pad(w.hour)}:${pad(w.minute)}`;
export const wallDateKey = (w: Pick<Wall, 'year' | 'month' | 'day'>) => `${pad(w.year, 4)}-${pad(w.month)}-${pad(w.day)}`;

/** Calendar arithmetic on date keys (no time zone involved). */
/** Values of a date-and-time field, read as a wall clock in `tz` (not the device's zone). */
export function toWallInput(iso: string, tz: string): string {
  const w = instantToWall(Date.parse(iso), tz);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${w.year}-${p(w.month)}-${p(w.day)}T${p(w.hour)}:${p(w.minute)}`;
}
export const fromWallInput = (value: string, tz: string) => new Date(wallToInstant(parseWall(value), tz)).toISOString();

export function addDaysKey(key: string, n: number): string {
  const [y, m, d] = key.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${pad(t.getUTCFullYear(), 4)}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}
export function weekdayOfKey(key: string): number {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}
export function daysBetweenKeys(a: string, b: string): number {
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000);
}
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Start (inclusive) and end (exclusive) instants of a calendar day in a zone. Days can be 23 or 25 hours long. */
export function dayRange(key: string, tz: string): [number, number] {
  const w = parseWall(key);
  return [wallToInstant(w, tz), wallToInstant(parseWall(addDaysKey(key, 1)), tz)];
}

/** Date key of "today" (or of any instant) in a zone. */
export const todayKeyIn = (tz: string, ms = Date.now()) => wallDateKey(instantToWall(ms, tz));

/** Convert a wall time from one zone to the wall time in another. */
export function convertWall(s: string, fromTz: string, toTz: string): string {
  return formatWall(instantToWall(wallToInstant(parseWall(s), fromTz), toTz));
}

export function formatOffset(minutes: number): string {
  const sign = minutes >= 0 ? '+' : '-';
  const a = Math.abs(minutes);
  return `UTC${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}

/** A short list of common zones for pickers; any valid IANA zone is accepted. */
export const COMMON_TIME_ZONES = [
  'Asia/Ho_Chi_Minh', 'Asia/Bangkok', 'Asia/Singapore', 'Asia/Shanghai', 'Asia/Tokyo', 'Asia/Seoul', 'Australia/Sydney',
  'Asia/Kolkata', 'Asia/Dubai', 'Europe/London', 'Europe/Paris', 'Europe/Berlin', 'America/New_York', 'America/Chicago',
  'America/Denver', 'America/Los_Angeles', 'UTC',
];
