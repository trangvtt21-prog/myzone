// Calendar engine: event validation, recurring-event expansion, linked items
// (tasks, goal deadlines, milestones, habit schedules) and reminders.
// Everything here is pure, so the main process and the UI share it.
import type { AppData, CalendarEvent, ExternalEvent, Recurrence, Task } from '../types';
import { dateKey } from './dates';
import { scheduledOnDay } from './habits';
import {
  addDaysKey, daysBetweenKeys, daysInMonth, dayRange, instantToWall, parseWall, todayKeyIn, wallDateKey, wallToInstant, weekdayOfKey,
  type Wall,
} from './tz';

export type CalSource = 'internal' | 'task' | 'goal' | 'milestone' | 'habit' | 'external';
export const CAL_SOURCES: { value: CalSource; label: string }[] = [
  { value: 'internal', label: 'Events' },
  { value: 'task', label: 'Tasks' },
  { value: 'goal', label: 'Goal deadlines' },
  { value: 'milestone', label: 'Milestones' },
  { value: 'habit', label: 'Habits' },
  { value: 'external', label: 'Google & Outlook' },
];
export type CalStatus = 'confirmed' | 'tentative' | 'cancelled' | 'open' | 'done';

export interface CalItem {
  /** unique per displayed item, stable across renders */
  key: string;
  source: CalSource;
  /** id of the underlying record: event, task, goal, habit */
  refId: string;
  title: string;
  allDay: boolean;
  /** timed items only */
  startMs?: number;
  endMs?: number;
  /** first and last day (inclusive) the item covers, in the display time zone */
  startKey: string;
  endKey: string;
  color?: string;
  status: CalStatus;
  categoryId?: string;
  event?: CalendarEvent;
  /** recurring events: start date of this occurrence in the event's own time zone */
  occurrenceDate?: string;
  recurring?: boolean;
  goalId?: string;
  /** a copy of a Google / Outlook event (read-only unless the user edits it there through the app) */
  external?: ExternalEvent;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const WALL_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/** Start/end must match allDay and end must not be before start. */
export function eventTimesValid(e: Pick<CalendarEvent, 'allDay' | 'start' | 'end' | 'timeZone'>): boolean {
  if (e.allDay) return DATE_RE.test(e.start) && DATE_RE.test(e.end) && e.end >= e.start;
  if (!WALL_RE.test(e.start) || !WALL_RE.test(e.end)) return false;
  try {
    return wallToInstant(parseWall(e.end), e.timeZone) > wallToInstant(parseWall(e.start), e.timeZone);
  } catch {
    return false;
  }
}

/** Duration of a timed event in ms (real elapsed time). */
export function eventDurationMs(e: CalendarEvent): number {
  return wallToInstant(parseWall(e.end), e.timeZone) - wallToInstant(parseWall(e.start), e.timeZone);
}

// ---------------- Recurrence ----------------

const MAX_STEPS = 20_000;

/**
 * Occurrence start dates (in the event's own zone) of a recurring rule, from
 * the first date up to `lastKey` inclusive. Follows RFC 5545 conventions:
 * monthly on the 31st skips shorter months, yearly on Feb 29 skips non-leap
 * years, COUNT includes skipped (exdate) occurrences.
 */
export function recurrenceDates(firstKey: string, rule: Recurrence, lastKey: string, fromKey?: string): string[] {
  const out: string[] = [];
  const stopKey = rule.until && rule.until < lastKey ? rule.until : lastKey;
  const ex = new Set(rule.exdates ?? []);
  let produced = 0;
  const emit = (k: string): boolean => {
    if (k < firstKey) return true;
    if (k > stopKey) return false;
    produced++;
    if (rule.count && produced > rule.count) return false;
    if (!ex.has(k) && (!fromKey || k >= fromKey)) out.push(k);
    return true;
  };
  const [fy, fm, fd] = firstKey.split('-').map(Number);
  const interval = Math.max(1, rule.interval);
  // Without COUNT we may jump close to the range start (much faster for old daily events).
  const skipTo = !rule.count && fromKey && fromKey > firstKey ? daysBetweenKeys(firstKey, fromKey) : 0;

  switch (rule.freq) {
    case 'daily': {
      let k = Math.max(0, Math.floor(skipTo / interval) - 1);
      for (let i = 0; i < MAX_STEPS; i++, k++) if (!emit(addDaysKey(firstKey, k * interval))) break;
      break;
    }
    case 'weekly': {
      const days = [...new Set(rule.byWeekday?.length ? rule.byWeekday : [weekdayOfKey(firstKey)])].sort();
      const weekStart = addDaysKey(firstKey, -weekdayOfKey(firstKey)); // Sunday of the first week
      let w = Math.max(0, Math.floor(skipTo / (7 * interval)) - 1);
      outer: for (let i = 0; i < MAX_STEPS; i++, w++) {
        const ws = addDaysKey(weekStart, w * 7 * interval);
        for (const d of days) if (!emit(addDaysKey(ws, d))) break outer;
      }
      break;
    }
    case 'monthly': {
      for (let k = 0; k < MAX_STEPS; k++) {
        const total = fm - 1 + k * interval;
        const y = fy + Math.floor(total / 12);
        const m = (total % 12) + 1;
        if (`${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-01` > stopKey) break;
        if (fd > daysInMonth(y, m)) continue; // e.g. no 31st this month
        if (!emit(wallDateKey({ year: y, month: m, day: fd }))) break;
      }
      break;
    }
    case 'yearly': {
      for (let k = 0; k < MAX_STEPS; k++) {
        const y = fy + k * interval;
        if (`${String(y).padStart(4, '0')}-01-01` > stopKey) break;
        if (fd > daysInMonth(y, fm)) continue; // Feb 29 in a non-leap year
        if (!emit(wallDateKey({ year: y, month: fm, day: fd }))) break;
      }
      break;
    }
  }
  return out;
}

export const occurrenceKey = (eventId: string, date: string) => `${eventId}::${date}`;

/** Live internal events (not in the bin). */
export const liveEvents = (events: CalendarEvent[]) => events.filter((e) => !e.deletedAt);

/**
 * All occurrences of internal events that touch the days fromKey..toKey
 * (inclusive) as seen in the display time zone `tz`.
 */
export function eventOccurrences(events: CalendarEvent[], fromKey: string, toKey: string, tz: string): CalItem[] {
  const [rangeStart] = dayRange(fromKey, tz);
  const [, rangeEnd] = dayRange(toKey, tz);
  const out: CalItem[] = [];
  for (const e of liveEvents(events)) {
    if (!eventTimesValid(e)) continue;
    const startDate = e.allDay ? e.start : e.start.slice(0, 10);
    const spanDays = e.allDay ? daysBetweenKeys(e.start, e.end) : 0;
    const durationMs = e.allDay ? 0 : eventDurationMs(e);
    const spanBefore = e.allDay ? spanDays : Math.ceil(durationMs / 86_400_000);
    // Look a little wider than the range: zones can shift dates by a day.
    const dates = e.recurrence
      ? recurrenceDates(startDate, e.recurrence, addDaysKey(toKey, 2), addDaysKey(fromKey, -spanBefore - 2))
      : [startDate];
    const startWall: Wall | null = e.allDay ? null : parseWall(e.start);
    for (const d of dates) {
      const base = { source: 'internal' as const, refId: e.id, title: e.title, color: e.color, status: e.status, categoryId: e.categoryId, event: e, occurrenceDate: d, recurring: !!e.recurrence, goalId: e.goalId };
      if (e.allDay) {
        const endKey = addDaysKey(d, spanDays);
        if (endKey < fromKey || d > toKey) continue;
        out.push({ ...base, key: occurrenceKey(e.id, d), allDay: true, startKey: d, endKey });
      } else {
        const [y, m, day] = d.split('-').map(Number);
        const startMs = wallToInstant({ year: y, month: m, day, hour: startWall!.hour, minute: startWall!.minute }, e.timeZone);
        const endMs = startMs + durationMs;
        if (endMs <= rangeStart || startMs >= rangeEnd) continue;
        out.push({ ...base, key: occurrenceKey(e.id, d), allDay: false, startMs, endMs, startKey: todayKeyIn(tz, startMs), endKey: todayKeyIn(tz, Math.max(startMs, endMs - 1)) });
      }
    }
  }
  return out;
}

/**
 * Tasks, goal deadlines, milestones and habit schedules, read straight from
 * their own data. They are never stored as events, so nothing is duplicated
 * and deleting from the calendar can never delete a task.
 */
export function linkedItems(data: AppData, fromKey: string, toKey: string, tz: string): CalItem[] {
  const out: CalItem[] = [];
  const inRange = (k: string) => k >= fromKey && k <= toKey;
  const catColor = new Map(data.categories.map((c) => [c.id, c.color]));

  for (const t of data.tasks) {
    if (!t.dueDate || !inRange(t.dueDate)) continue;
    out.push({ key: `task:${t.id}`, source: 'task', refId: t.id, title: t.title, ...taskTime(t, tz), startKey: t.dueDate, endKey: t.dueDate, color: catColor.get(t.categoryId), status: t.completed ? 'done' : 'open', goalId: t.goalId });
  }
  for (const g of data.goals) {
    if (g.deletedAt || g.status === 'archived') continue;
    const ms = Date.parse(g.deadline);
    const k = todayKeyIn(tz, ms);
    if (inRange(k)) out.push({ key: `goal:${g.id}`, source: 'goal', refId: g.id, title: `${g.emoji ?? '🎯'} ${g.title}`, allDay: false, startMs: ms, endMs: ms, startKey: k, endKey: k, color: g.color, status: g.status === 'completed' ? 'done' : 'open', goalId: g.id });
    for (const m of g.milestones) {
      if (m.deletedAt || !m.dueDate || !inRange(m.dueDate)) continue;
      out.push({ key: `milestone:${g.id}:${m.id}`, source: 'milestone', refId: m.id, title: m.title, allDay: true, startKey: m.dueDate, endKey: m.dueDate, color: g.color, status: m.done ? 'done' : 'open', goalId: g.id });
    }
  }
  for (const h of data.habits) {
    if (h.archived) continue;
    const created = dateKey(h.createdAt);
    const done = new Set(h.checkIns);
    for (let k = fromKey < created ? created : fromKey; k <= toKey; k = addDaysKey(k, 1)) {
      const due = scheduledOnDay(h, k, weekdayOfKey(k));
      if (!due) continue;
      out.push({ key: `habit:${h.id}:${k}`, source: 'habit', refId: h.id, title: `${h.emoji ?? '🌱'} ${h.name}`, allDay: true, startKey: k, endKey: k, color: h.color, status: done.has(k) ? 'done' : 'open' });
    }
  }
  return out;
}

/** A task with a time sits on the time grid at that moment; one without a time is an all-day item. */
function taskTime(t: Task, tz: string): Pick<CalItem, 'allDay' | 'startMs' | 'endMs'> {
  if (!t.dueDate || !t.dueTime) return { allDay: true };
  const ms = wallToInstant(parseWall(`${t.dueDate}T${t.dueTime}`), tz);
  return { allDay: false, startMs: ms, endMs: ms };
}

/** Google / Outlook events (copies kept by calendar sync). */
export function externalItems(events: ExternalEvent[], fromKey: string, toKey: string, tz: string): CalItem[] {
  const out: CalItem[] = [];
  for (const x of events) {
    if (x.deletedAt || x.status === 'cancelled') continue;
    const base = { key: `external:${x.id}`, source: 'external' as const, refId: x.id, title: x.title || '(no title)', color: x.color, status: (x.status ?? 'confirmed') as CalStatus, external: x };
    if (x.allDay) {
      if (!DATE_RE.test(x.start) || !DATE_RE.test(x.end) || x.end < fromKey || x.start > toKey) continue;
      out.push({ ...base, allDay: true, startKey: x.start, endKey: x.end < x.start ? x.start : x.end });
    } else {
      const startMs = Date.parse(x.start);
      const endMs = Math.max(startMs, Date.parse(x.end));
      if (Number.isNaN(startMs) || Number.isNaN(endMs)) continue;
      const startKey = todayKeyIn(tz, startMs);
      const endKey = todayKeyIn(tz, Math.max(startMs, endMs - 1));
      if (endKey < fromKey || startKey > toKey) continue;
      out.push({ ...base, allDay: false, startMs, endMs, startKey, endKey });
    }
  }
  return out;
}

export interface CalFilter {
  sources?: Set<CalSource>;
  /** event category ids to show (internal events only); undefined = all */
  categoryIds?: Set<string>;
  statuses?: Set<CalStatus>;
  search?: string;
}

export function filterItems(items: CalItem[], f: CalFilter): CalItem[] {
  const q = f.search?.trim().toLowerCase() ?? '';
  return items.filter((it) => {
    if (f.sources && !f.sources.has(it.source)) return false;
    if (f.categoryIds && it.source === 'internal' && !f.categoryIds.has(it.categoryId ?? '')) return false;
    if (f.statuses && !f.statuses.has(it.status)) return false;
    if (q) {
      const e = it.event;
      const x = it.external;
      const hay = [it.title, e?.notes ?? '', e?.location ?? '', ...(e?.documents ?? []).map((d) => d.title), x?.notes ?? '', x?.location ?? '', x?.calendar_name ?? ''].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

/** Everything the calendar shows for the days fromKey..toKey. */
export function calendarItems(data: AppData, fromKey: string, toKey: string, tz: string, f: CalFilter = {}): CalItem[] {
  return filterItems([...eventOccurrences(data.events, fromKey, toKey, tz), ...linkedItems(data, fromKey, toKey, tz), ...externalItems(data.externalEvents ?? [], fromKey, toKey, tz)], f)
    .sort(compareItems);
}

export function compareItems(a: CalItem, b: CalItem): number {
  if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
  if (a.startKey !== b.startKey) return a.startKey < b.startKey ? -1 : 1;
  return (a.startMs ?? 0) - (b.startMs ?? 0) || a.title.localeCompare(b.title);
}

/** Items that touch a given day. */
export const itemsOnDay = (items: CalItem[], key: string) => items.filter((it) => it.startKey <= key && it.endKey >= key);

// ---------------- Duplicates ----------------

/** Two internal events are duplicates when everything that defines "when and what" is the same. */
export function sameEvent(a: CalendarEvent, b: CalendarEvent): boolean {
  return a.title.trim().toLowerCase() === b.title.trim().toLowerCase()
    && a.allDay === b.allDay && a.start === b.start && a.end === b.end && a.timeZone === b.timeZone
    && JSON.stringify(a.recurrence ?? null) === JSON.stringify(b.recurrence ?? null)
    && (a.recurringEventId ?? '') === (b.recurringEventId ?? '') && (a.originalStart ?? '') === (b.originalStart ?? '');
}

export const findDuplicate = (events: CalendarEvent[], e: CalendarEvent) => events.find((x) => !x.deletedAt && x.id !== e.id && sameEvent(x, e));

// ---------------- Reminders ----------------

export interface DueReminder { key: string; fireAt: number; startMs: number; event: CalendarEvent; occurrenceDate: string; minutesBefore: number }

/** All-day events remind relative to 09:00 on their first day. */
export const ALL_DAY_REMINDER_HOUR = 9;

/** Reminders whose fire time falls in [fromMs, toMs). */
export function remindersBetween(events: CalendarEvent[], fromMs: number, toMs: number): DueReminder[] {
  const out: DueReminder[] = [];
  for (const e of liveEvents(events)) {
    if (!e.reminders.length || e.status === 'cancelled' || !eventTimesValid(e)) continue;
    const maxBefore = Math.max(...e.reminders.map((r) => r.minutesBefore)) * 60_000;
    // Occurrences starting between fromMs and toMs + the longest reminder lead.
    const fromKey = todayKeyIn(e.timeZone, fromMs);
    const toKey = todayKeyIn(e.timeZone, toMs + maxBefore);
    const startDate = e.allDay ? e.start : e.start.slice(0, 10);
    const dates = e.recurrence ? recurrenceDates(startDate, e.recurrence, addDaysKey(toKey, 1), addDaysKey(fromKey, -1)) : [startDate];
    const sw = e.allDay ? { hour: ALL_DAY_REMINDER_HOUR, minute: 0 } : parseWall(e.start);
    for (const d of dates) {
      const [y, m, day] = d.split('-').map(Number);
      const startMs = wallToInstant({ year: y, month: m, day, hour: sw.hour, minute: sw.minute }, e.timeZone);
      for (const r of e.reminders) {
        const fireAt = startMs - r.minutesBefore * 60_000;
        if (fireAt >= fromMs && fireAt < toMs) out.push({ key: `${occurrenceKey(e.id, d)}:${r.id}`, fireAt, startMs, event: e, occurrenceDate: d, minutesBefore: r.minutesBefore });
      }
    }
  }
  return out.sort((a, b) => a.fireAt - b.fireAt);
}

// ---------------- Views ----------------

/** The 42 day keys shown in a month grid. */
export function monthGridKeys(year: number, month: number, weekStartsOn: 0 | 1): string[] {
  const first = wallDateKey({ year, month, day: 1 });
  const lead = (weekdayOfKey(first) - weekStartsOn + 7) % 7;
  const start = addDaysKey(first, -lead);
  return Array.from({ length: 42 }, (_, i) => addDaysKey(start, i));
}

export function weekKeys(anyKey: string, weekStartsOn: 0 | 1): string[] {
  const lead = (weekdayOfKey(anyKey) - weekStartsOn + 7) % 7;
  const start = addDaysKey(anyKey, -lead);
  return Array.from({ length: 7 }, (_, i) => addDaysKey(start, i));
}

/** Minutes from the start of `dayKey` (display zone) to an instant, clamped to the day. */
export function minutesIntoDay(ms: number, dayKey: string, tz: string): number {
  const [s, e] = dayRange(dayKey, tz);
  const clamped = Math.min(Math.max(ms, s), e);
  return (clamped - s) / 60_000;
}

/** Wall time "YYYY-MM-DDTHH:mm" of an instant in a zone. */
export function wallAt(ms: number, tz: string): string {
  const w = instantToWall(ms, tz);
  return `${wallDateKey(w)}T${String(w.hour).padStart(2, '0')}:${String(w.minute).padStart(2, '0')}`;
}
