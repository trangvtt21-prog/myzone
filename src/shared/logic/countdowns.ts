import type { AppData, Countdown } from '../types';
import { eventOccurrences } from './calendar';
import { dayRange } from './tz';

export interface Left { days: number; hours: number; minutes: number; seconds: number; done: boolean }
/** Always worked out from the target moment, so it is right again after the computer slept. */
export function timeLeft(target: string, now: number): Left {
  const s = Math.max(0, Math.floor((Date.parse(target) - now) / 1000));
  return { days: Math.floor(s / 86_400), hours: Math.floor((s % 86_400) / 3600), minutes: Math.floor((s % 3600) / 60), seconds: s % 60, done: s === 0 };
}

/** Share of the time between start and target that has passed, 0 to 100. */
export function timePassed(c: Pick<Countdown, 'start' | 'target'>, now: number): number {
  const a = Date.parse(c.start), b = Date.parse(c.target);
  return b <= a ? 100 : Math.max(0, Math.min(100, Math.round(((now - a) / (b - a)) * 100)));
}

/** Pinned first, then the soonest; the ones already reached come last, latest first. */
export function sortCountdowns(list: Countdown[], now: number): Countdown[] {
  return list.filter((c) => !c.deletedAt).sort((a, b) => {
    const pa = Date.parse(a.target) <= now, pb = Date.parse(b.target) <= now;
    if (pa !== pb) return pa ? 1 : -1;
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return pa ? b.target.localeCompare(a.target) : a.target.localeCompare(b.target);
  });
}

/** When the linked event starts next (its first day for a repeating one), so a moved event moves its countdown. */
export function countdownTarget(c: Countdown, data: Pick<AppData, 'events'>, tz: string, today: string): string {
  if (!c.eventId) return c.target;
  const e = data.events.find((x) => x.id === c.eventId && !x.deletedAt);
  if (!e) return c.target;
  const end = `${Number(today.slice(0, 4)) + 2}${today.slice(4)}`;
  const next = eventOccurrences([e], today, end, tz).filter((o) => o.status !== 'cancelled').sort((a, b) => a.startKey.localeCompare(b.startKey))[0];
  if (!next) return c.target;
  return next.startMs !== undefined ? new Date(next.startMs).toISOString() : new Date(dayStart(next.startKey, tz)).toISOString();
}
const dayStart = (key: string, tz: string) => dayRange(key, tz)[0];
