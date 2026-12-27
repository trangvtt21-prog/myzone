import type { AppData } from '../types';
import { ALL_DAY_REMINDER_HOUR, remindersBetween } from './calendar';
import { habitEligibleOn } from './growth';
import { addDaysKey, parseWall, todayKeyIn, wallToInstant } from './tz';

export interface Reminder { key: string; fireAt: number; title: string; body: string; route: string }

const lead = (minutes: number) => (minutes === 0 ? 'Now' : minutes < 60 ? `In ${minutes} min` : minutes % 1440 === 0 ? `In ${minutes / 1440} day${minutes === 1440 ? '' : 's'}` : `In ${Math.round((minutes / 60) * 10) / 10} h`);

/** Task and habit reminders that fall in [fromMs, toMs). Finished tasks and checked-in habits stay quiet. */
export function itemReminders(data: Pick<AppData, 'tasks' | 'habits'>, fromMs: number, toMs: number, tz: string): Reminder[] {
  const out: Reminder[] = [];
  for (const t of data.tasks) {
    if (t.completed || !t.dueDate || t.reminderMinutes === undefined) continue;
    const time = t.dueTime ?? `${String(ALL_DAY_REMINDER_HOUR).padStart(2, '0')}:00`;
    const fireAt = wallToInstant(parseWall(`${t.dueDate}T${time}`), tz) - t.reminderMinutes * 60_000;
    if (fireAt >= fromMs && fireAt < toMs) out.push({ key: `task:${t.id}:${fireAt}`, fireAt, title: t.title, body: t.dueTime ? `Task · ${lead(t.reminderMinutes)}, due ${t.dueTime}` : `Task due ${t.dueDate}`, route: `/tasks?open=${encodeURIComponent(t.id)}` });
  }
  for (const h of data.habits) {
    if (h.archived || !h.reminderTime) continue;
    for (let day = todayKeyIn(tz, fromMs); day <= todayKeyIn(tz, toMs); day = addDaysKey(day, 1)) {
      const fireAt = wallToInstant(parseWall(`${day}T${h.reminderTime}`), tz);
      if (fireAt < fromMs || fireAt >= toMs || h.checkIns.includes(day) || !habitEligibleOn(h, day, { today: day, tz })) continue;
      out.push({ key: `habit:${h.id}:${day}`, fireAt, title: `${h.emoji ?? ''} ${h.name}`.trim(), body: 'Habit reminder', route: '/habits' });
    }
  }
  return out.sort((a, b) => a.fireAt - b.fireAt);
}

/** Calendar, task and habit reminders together, for showing inside the app. */
export function allReminders(data: AppData, fromMs: number, toMs: number, tz: string): Reminder[] {
  return [
    ...remindersBetween(data.events, fromMs, toMs).map((r) => ({ key: r.key, fireAt: r.fireAt, title: r.event.title, body: `Event · ${lead(r.minutesBefore)}`, route: `/calendar?date=${todayKeyIn(tz, r.startMs)}` })),
    ...itemReminders(data, fromMs, toMs, tz),
  ].sort((a, b) => a.fireAt - b.fireAt);
}
