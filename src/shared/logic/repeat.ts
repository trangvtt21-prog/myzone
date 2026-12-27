// When a repeating task is due next. Works on calendar days only (no clock times,
// no time zones), always counted from the first day of the series so nothing drifts.
import type { DateKey, TaskRepeat } from '../types';
import { addDaysKey, daysBetweenKeys, daysInMonth, weekdayOfKey } from './tz';

const MAX_STEPS = 5000;

/** The first repeat after `after` that is not before `today`, or null when the series has ended. */
export function nextRepeat(r: TaskRepeat, after: DateKey, today: DateKey): DateKey | null {
  const anchor = r.anchor ?? after;
  const from = addDaysKey(after, 1) > today ? addDaysKey(after, 1) : today;
  const due = firstOnOrAfter(r, anchor, from);
  return due && (!r.until || due <= r.until) ? due : null;
}

function firstOnOrAfter(r: TaskRepeat, anchor: DateKey, from: DateKey): DateKey | null {
  if (r.freq === 'daily') {
    const gap = Math.max(0, daysBetweenKeys(anchor, from));
    return addDaysKey(anchor, Math.ceil(gap / r.interval) * r.interval);
  }
  if (r.freq === 'weekly') {
    const days = r.byWeekday?.length ? r.byWeekday : [weekdayOfKey(anchor)];
    // Weeks are counted from the Monday of the first week.
    const week0 = addDaysKey(anchor, -((weekdayOfKey(anchor) + 6) % 7));
    for (let d = from < anchor ? anchor : from, i = 0; i < MAX_STEPS; i++, d = addDaysKey(d, 1)) {
      if (days.includes(weekdayOfKey(d)) && Math.floor(daysBetweenKeys(week0, d) / 7) % r.interval === 0) return d;
    }
    return null;
  }
  const [y, m, day] = anchor.split('-').map(Number);
  const step = r.freq === 'yearly' ? 12 * r.interval : r.interval;
  const [fy, fm] = from.split('-').map(Number);
  // Jump close to the wanted month instead of walking there.
  const start = Math.max(0, Math.floor(((fy - y) * 12 + (fm - m)) / step));
  for (let k = start; k < start + 3; k++) {
    const idx = y * 12 + (m - 1) + k * step;
    const yy = Math.floor(idx / 12), mm = (idx % 12) + 1;
    const key = `${String(yy).padStart(4, '0')}-${String(mm).padStart(2, '0')}-${String(Math.min(day, daysInMonth(yy, mm))).padStart(2, '0')}`;
    if (key >= from) return key;
  }
  return null;
}

const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export function describeRepeat(r: TaskRepeat): string {
  const unit = { daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year' }[r.freq];
  const base = r.interval === 1 ? `Every ${unit}` : `Every ${r.interval} ${unit}s`;
  const days = r.freq === 'weekly' && r.byWeekday?.length ? ` on ${[...r.byWeekday].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => DAY[d]).join(', ')}` : '';
  return base + days;
}
