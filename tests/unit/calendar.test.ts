import { describe, expect, it } from 'vitest';
import fixture from './fixtures/v1-data.json';
import { applyAction } from '@shared/actions';
import { createEmptyData, DEFAULT_EVENT_CATEGORIES } from '@shared/defaults';
import { migrateAndValidate } from '@shared/migrations';
import { actionSchema, SCHEMA_VERSION } from '@shared/schema';
import {
  calendarItems, eventOccurrences, eventTimesValid, filterItems, itemsOnDay, linkedItems, monthGridKeys, recurrenceDates, remindersBetween, weekKeys,
} from '@shared/logic/calendar';
import { addDaysKey, convertWall, dayRange, instantToWall, offsetMinutes, parseWall, todayKeyIn, wallToInstant } from '@shared/logic/tz';
import type { ActionInput, AppData, CalendarEvent, Habit, Recurrence, Task } from '@shared/types';

const at = '2026-12-14T10:00:00.000Z';
const HCM = 'Asia/Ho_Chi_Minh';
const NY = 'America/New_York';
const LON = 'Europe/London';
const iso = (ms: number) => new Date(ms).toISOString();
const ev = (over: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id: 'e1', source: 'internal', title: 'Meeting', categoryId: 'ecat-work', allDay: false, start: '2026-12-15T09:00', end: '2026-12-15T10:00',
  timeZone: HCM, status: 'confirmed', reminders: [], documents: [], createdAt: at, updatedAt: at, ...over,
});
const run = (d: AppData, ...actions: ActionInput[]) => actions.reduce((acc, a) => {
  const full = { ...a, at };
  expect(actionSchema.safeParse(full).success, `${a.type} validates`).toBe(true);
  return applyAction(acc, full as never);
}, d);

describe('time zones', () => {
  it('Asia/Ho_Chi_Minh is UTC+7 all year, no DST', () => {
    expect(offsetMinutes(Date.UTC(2026, 0, 15), HCM)).toBe(420);
    expect(offsetMinutes(Date.UTC(2026, 6, 15), HCM)).toBe(420);
    expect(iso(wallToInstant(parseWall('2026-12-15T09:00'), HCM))).toBe('2026-12-15T02:00:00.000Z');
  });
  it('converts across zones and date lines', () => {
    expect(convertWall('2026-12-15T09:00', HCM, NY)).toBe('2026-12-14T21:00'); // previous day in New York
    expect(convertWall('2026-12-15T23:30', HCM, 'UTC')).toBe('2026-12-15T16:30');
    expect(convertWall('2026-12-15T00:30', HCM, 'UTC')).toBe('2026-12-14T17:30');
  });
  it('handles the spring-forward gap (New York, 8 Mar 2026): 02:30 does not exist → 03:30 EDT', () => {
    expect(iso(wallToInstant(parseWall('2026-03-08T02:30'), NY))).toBe('2026-03-08T07:30:00.000Z');
    expect(instantToWall(wallToInstant(parseWall('2026-03-08T02:30'), NY), NY)).toMatchObject({ hour: 3, minute: 30 });
  });
  it('handles the fall-back overlap (London, 25 Oct 2026): 01:30 happens twice → the earlier (BST)', () => {
    expect(iso(wallToInstant(parseWall('2026-10-25T01:30'), LON))).toBe('2026-10-25T00:30:00.000Z');
  });
  it('days are 23 or 25 hours long on DST change days', () => {
    const [a, b] = dayRange('2026-03-08', NY);
    expect((b - a) / 3_600_000).toBe(23);
    const [c, d] = dayRange('2026-11-01', NY);
    expect((d - c) / 3_600_000).toBe(25);
    const [e, f] = dayRange('2026-12-15', HCM);
    expect((f - e) / 3_600_000).toBe(24);
  });
  it('knows "today" per zone at a date boundary', () => {
    const ms = Date.parse('2026-12-14T18:30:00.000Z'); // 01:30 on the 15th in HCM
    expect(todayKeyIn(HCM, ms)).toBe('2026-12-15');
    expect(todayKeyIn('UTC', ms)).toBe('2026-12-14');
    expect(todayKeyIn(NY, ms)).toBe('2026-12-14');
  });
});

describe('event validation', () => {
  it('accepts timed and all-day events and rejects bad times', () => {
    expect(eventTimesValid(ev())).toBe(true);
    expect(eventTimesValid(ev({ allDay: true, start: '2026-12-15', end: '2026-12-15' }))).toBe(true);
    expect(eventTimesValid(ev({ end: '2026-12-15T09:00' }))).toBe(false);
    expect(eventTimesValid(ev({ allDay: true, start: '2026-12-15', end: '2026-12-14' }))).toBe(false);
    expect(eventTimesValid(ev({ allDay: true }))).toBe(false); // datetime given for all-day
    expect(actionSchema.safeParse({ type: 'event/add', event: ev({ timeZone: 'Mars/Olympus' }), at }).success).toBe(false);
    expect(actionSchema.safeParse({ type: 'event/add', event: { ...ev(), source: 'google' }, at }).success).toBe(false);
  });
});

describe('recurrence', () => {
  const r = (o: Partial<Recurrence>): Recurrence => ({ freq: 'daily', interval: 1, ...o });
  it('daily with interval, count and until', () => {
    expect(recurrenceDates('2026-12-30', r({ interval: 2 }), '2027-01-06')).toEqual(['2026-12-30', '2027-01-01', '2027-01-03', '2027-01-05']);
    expect(recurrenceDates('2026-12-01', r({ count: 3 }), '2027-12-31')).toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
    expect(recurrenceDates('2026-12-01', r({ until: '2026-12-03' }), '2027-12-31')).toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
  });
  it('weekly on chosen weekdays, every 2 weeks', () => {
    // 2026-12-14 is a Monday. Mon + Thu, every other week.
    expect(recurrenceDates('2026-12-14', r({ freq: 'weekly', interval: 2, byWeekday: [1, 4] }), '2027-01-10'))
      .toEqual(['2026-12-14', '2026-12-17', '2026-12-28', '2026-12-31']);
  });
  it('monthly on the 31st skips short months; yearly on Feb 29 only in leap years', () => {
    expect(recurrenceDates('2027-01-31', r({ freq: 'monthly' }), '2027-06-30')).toEqual(['2027-01-31', '2027-03-31', '2027-05-31']);
    expect(recurrenceDates('2028-02-29', r({ freq: 'yearly' }), '2036-12-31')).toEqual(['2028-02-29', '2032-02-29', '2036-02-29']);
  });
  it('exdates remove occurrences but still count toward COUNT', () => {
    expect(recurrenceDates('2026-12-01', r({ count: 4, exdates: ['2026-12-02'] }), '2027-12-31')).toEqual(['2026-12-01', '2026-12-03', '2026-12-04']);
  });
  it('can start far in the past without slowing down or drifting', () => {
    const dates = recurrenceDates('2000-01-01', r({ freq: 'weekly', byWeekday: [6] }), '2026-12-31', '2026-12-20');
    expect(dates).toEqual(['2026-12-26']);
  });
  it('a weekly 09:00 event stays at 09:00 local across DST, so its UTC time shifts by an hour', () => {
    const e = ev({ timeZone: NY, start: '2026-03-02T09:00', end: '2026-03-02T10:00', recurrence: r({ freq: 'weekly' }) });
    const occ = eventOccurrences([e], '2026-03-01', '2026-03-14', NY);
    expect(occ.map((o) => iso(o.startMs!))).toEqual(['2026-03-02T14:00:00.000Z', '2026-03-09T13:00:00.000Z']);
    expect(occ.every((o) => o.endMs! - o.startMs! === 3_600_000)).toBe(true);
    // Seen from Ho Chi Minh City (no DST) the local time moves from 21:00 to 20:00.
    const fromHcm = eventOccurrences([e], '2026-03-01', '2026-03-14', HCM);
    expect(fromHcm.map((o) => instantToWall(o.startMs!, HCM).hour)).toEqual([21, 20]);
  });
  it('a recurring event at a non-existent time (02:30 on DST day) shifts that one occurrence to 03:30', () => {
    const e = ev({ timeZone: NY, start: '2026-03-07T02:30', end: '2026-03-07T03:00', recurrence: r({ count: 3 }) });
    const occ = eventOccurrences([e], '2026-03-07', '2026-03-09', NY);
    expect(occ.map((o) => `${o.occurrenceDate} ${instantToWall(o.startMs!, NY).hour}:${instantToWall(o.startMs!, NY).minute}`))
      .toEqual(['2026-03-07 2:30', '2026-03-08 3:30', '2026-03-09 2:30']);
  });
});

describe('date boundaries', () => {
  it('an event crossing midnight shows on both days, and only on those', () => {
    const e = ev({ start: '2026-12-15T22:00', end: '2026-12-16T01:00' });
    const items = eventOccurrences([e], '2026-12-14', '2026-12-17', HCM);
    expect(items).toHaveLength(1);
    expect(itemsOnDay(items, '2026-12-15')).toHaveLength(1);
    expect(itemsOnDay(items, '2026-12-16')).toHaveLength(1);
    expect(itemsOnDay(items, '2026-12-17')).toHaveLength(0);
  });
  it('an event ending exactly at midnight does not spill into the next day', () => {
    const e = ev({ start: '2026-12-15T23:00', end: '2026-12-16T00:00' });
    const items = eventOccurrences([e], '2026-12-15', '2026-12-16', HCM);
    expect(items[0]).toMatchObject({ startKey: '2026-12-15', endKey: '2026-12-15' });
  });
  it('a Ho Chi Minh event lands on the right day when viewed in another zone', () => {
    const e = ev({ start: '2026-12-15T06:00', end: '2026-12-15T07:00' });
    expect(eventOccurrences([e], '2026-12-14', '2026-12-14', NY)[0].startKey).toBe('2026-12-14');
    expect(eventOccurrences([e], '2026-12-15', '2026-12-15', NY)).toHaveLength(0);
  });
  it('multi-day all-day events cover each day inclusive and ignore time zones', () => {
    const e = ev({ allDay: true, start: '2026-12-31', end: '2027-01-02' });
    const items = eventOccurrences([e], '2027-01-01', '2027-01-01', NY);
    expect(items[0]).toMatchObject({ startKey: '2026-12-31', endKey: '2027-01-02' });
    expect(eventOccurrences([e], '2027-01-03', '2027-01-09', HCM)).toHaveLength(0);
  });
  it('month and week grids start on the configured weekday', () => {
    const grid = monthGridKeys(2026, 12, 1);
    expect(grid[0]).toBe('2026-11-30'); // Monday
    expect(grid).toHaveLength(42);
    expect(weekKeys('2026-12-17', 0)[0]).toBe('2026-12-13'); // Sunday
  });
});

describe('linked tasks, goals and habits', () => {
  const task = (over: Partial<Task> = {}): Task => ({ id: 't1', title: 'Pay rent', categoryId: 'cat-personal', priority: 'medium', completed: false, order: 0, createdAt: at, updatedAt: at, ...over });
  const habit: Habit = { id: 'h1', name: 'Gym', color: 'mint', schedule: { type: 'weekdays', days: [1, 3] }, checkIns: ['2026-12-14'], archived: false, createdAt: '2026-12-01T00:00:00.000' };
  const base = () => ({ ...createEmptyData(), tasks: [task({ dueDate: '2026-12-16' }), task({ id: 't2', title: 'No date' })], habits: [habit] });

  it('shows tasks with a due date, goal deadlines, milestones and scheduled habit days', () => {
    const d = migrateAndValidate(JSON.parse(JSON.stringify(fixture)), at).data;
    d.tasks.push(task({ id: 'tx', dueDate: '2027-01-10' }));
    d.goals[0].milestones[1].dueDate = '2027-01-05';
    const items = linkedItems(d, '2027-01-01', '2027-01-31', HCM);
    expect(items.map((i) => i.key).sort()).toEqual(['goal:g-portfolio', 'habit:h1:2027-01-01', 'habit:h1:2027-01-02', 'habit:h1:2027-01-03', 'habit:h1:2027-01-04', 'habit:h1:2027-01-05', 'habit:h1:2027-01-06', 'habit:h1:2027-01-07', 'habit:h1:2027-01-08', 'habit:h1:2027-01-09', 'habit:h1:2027-01-10', 'habit:h1:2027-01-11', 'habit:h1:2027-01-12', 'habit:h1:2027-01-13', 'habit:h1:2027-01-14', 'habit:h1:2027-01-15', 'habit:h1:2027-01-16', 'habit:h1:2027-01-17', 'habit:h1:2027-01-18', 'habit:h1:2027-01-19', 'habit:h1:2027-01-20', 'habit:h1:2027-01-21', 'habit:h1:2027-01-22', 'habit:h1:2027-01-23', 'habit:h1:2027-01-24', 'habit:h1:2027-01-25', 'habit:h1:2027-01-26', 'habit:h1:2027-01-27', 'habit:h1:2027-01-28', 'habit:h1:2027-01-29', 'habit:h1:2027-01-30', 'habit:h1:2027-01-31', 'milestone:g-portfolio:m2', 'task:tx'].sort());
    // the goal deadline is 2027-01-10 11:00 UTC = 18:00 in HCM
    const g = items.find((i) => i.key === 'goal:g-portfolio')!;
    expect(g).toMatchObject({ startKey: '2027-01-10', allDay: false });
  });
  it('habit days follow the weekday schedule and check-ins', () => {
    const items = linkedItems(base(), '2026-12-14', '2026-12-20', HCM).filter((i) => i.source === 'habit');
    expect(items.map((i) => [i.startKey, i.status])).toEqual([['2026-12-14', 'done'], ['2026-12-16', 'open']]);
  });
  it('tasks are read live: completing, re-dating or deleting the task updates the calendar, and the calendar never stores a copy', () => {
    let d = base();
    expect(calendarItems(d, '2026-12-16', '2026-12-16', HCM).filter((i) => i.source === 'task')).toHaveLength(1);
    d = run(d, { type: 'task/toggle', id: 't1' });
    expect(calendarItems(d, '2026-12-16', '2026-12-16', HCM).find((i) => i.refId === 't1')?.status).toBe('done');
    // "Dragging" a task on the calendar is just a due-date change on the original task.
    d = run(d, { type: 'task/update', id: 't1', patch: { dueDate: '2026-12-18' } });
    expect(d.tasks.map((t) => t.id)).toEqual(['t1', 't2']);
    expect(calendarItems(d, '2026-12-18', '2026-12-18', HCM).find((i) => i.refId === 't1')).toBeTruthy();
    expect(d.events).toHaveLength(0);
  });
  it('deleting or purging an event linked to a task never deletes the task', () => {
    let d = run(base(), { type: 'event/add', event: ev({ taskId: 't1' }) });
    d = run(d, { type: 'event/delete', id: 'e1' }, { type: 'event/purge', id: 'e1' });
    expect(d.events).toHaveLength(0);
    expect(d.tasks.map((t) => t.id)).toEqual(['t1', 't2']);
  });
  it('filters by source, category, status and search', () => {
    let d = run(base(),
      { type: 'event/add', event: ev({ notes: 'Bring the budget sheet' }) },
      { type: 'event/add', event: ev({ id: 'e2', title: 'Yoga', categoryId: 'ecat-health', status: 'tentative', start: '2026-12-16T07:00', end: '2026-12-16T08:00' }) });
    const all = calendarItems(d, '2026-12-14', '2026-12-20', HCM);
    expect(filterItems(all, { sources: new Set(['internal']) })).toHaveLength(2);
    expect(filterItems(all, { sources: new Set(['task']) }).map((i) => i.refId)).toEqual(['t1']);
    expect(filterItems(all, { categoryIds: new Set(['ecat-health']), sources: new Set(['internal']) }).map((i) => i.refId)).toEqual(['e2']);
    expect(filterItems(all, { statuses: new Set(['tentative']) }).map((i) => i.refId)).toEqual(['e2']);
    expect(filterItems(all, { search: 'budget' }).map((i) => i.refId)).toEqual(['e1']);
    d = run(d, { type: 'event/delete', id: 'e2' });
    expect(calendarItems(d, '2026-12-14', '2026-12-20', HCM, { sources: new Set(['internal']) })).toHaveLength(1);
  });
});

describe('event CRUD, duplicates and recurring exceptions', () => {
  it('creates, edits, moves, deletes, restores and purges', () => {
    let d = run(createEmptyData(), { type: 'event/add', event: ev() });
    d = run(d, { type: 'event/update', id: 'e1', patch: { title: 'Standup', color: '#ff8899', location: 'Room 2' } });
    expect(d.events[0]).toMatchObject({ title: 'Standup', color: '#ff8899', location: 'Room 2' });
    d = run(d, { type: 'event/move', id: 'e1', start: '2026-12-17T14:00', end: '2026-12-17T15:00' });
    expect(d.events[0]).toMatchObject({ start: '2026-12-17T14:00', end: '2026-12-17T15:00' });
    // an invalid move is ignored
    expect(run(d, { type: 'event/move', id: 'e1', start: '2026-12-17T14:00', end: '2026-12-17T13:00' })).toBe(d);
    d = run(d, { type: 'event/move', id: 'e1', start: '2026-12-18', end: '2026-12-18', allDay: true });
    expect(d.events[0]).toMatchObject({ allDay: true, start: '2026-12-18' });
    d = run(d, { type: 'event/delete', id: 'e1' });
    expect(eventOccurrences(d.events, '2026-12-18', '2026-12-18', HCM)).toHaveLength(0);
    d = run(d, { type: 'event/restore', id: 'e1' });
    expect(eventOccurrences(d.events, '2026-12-18', '2026-12-18', HCM)).toHaveLength(1);
  });
  it('prevents duplicate events: same id, or same title/time/zone/repeat', () => {
    let d = run(createEmptyData(), { type: 'event/add', event: ev() });
    expect(run(d, { type: 'event/add', event: ev() })).toBe(d);
    expect(run(d, { type: 'event/add', event: ev({ id: 'e9', title: '  meeting ' }) })).toBe(d);
    d = run(d, { type: 'event/add', event: ev({ id: 'e9', start: '2026-12-15T11:00', end: '2026-12-15T12:00' }) });
    expect(d.events).toHaveLength(2);
    // a deleted event does not block re-creating it
    d = run(d, { type: 'event/delete', id: 'e9' }, { type: 'event/add', event: ev({ id: 'e10', start: '2026-12-15T11:00', end: '2026-12-15T12:00' }) });
    expect(d.events.filter((e) => !e.deletedAt)).toHaveLength(2);
  });
  it('skips, restores and changes single occurrences without duplicating them', () => {
    const series = ev({ recurrence: { freq: 'daily', interval: 1, count: 5 } });
    let d = run(createEmptyData(), { type: 'event/add', event: series });
    d = run(d, { type: 'event/skipOccurrence', id: 'e1', date: '2026-12-16' });
    expect(eventOccurrences(d.events, '2026-12-15', '2026-12-31', HCM).map((o) => o.occurrenceDate)).toEqual(['2026-12-15', '2026-12-17', '2026-12-18', '2026-12-19']);
    d = run(d, { type: 'event/unskipOccurrence', id: 'e1', date: '2026-12-16' });
    const moved = ev({ id: 'x1', start: '2026-12-17T15:00', end: '2026-12-17T16:00' });
    d = run(d, { type: 'event/detachOccurrence', id: 'e1', date: '2026-12-17', event: moved });
    d = run(d, { type: 'event/detachOccurrence', id: 'e1', date: '2026-12-17', event: { ...moved, id: 'x2', start: '2026-12-17T16:00', end: '2026-12-17T17:00' } });
    const occ = eventOccurrences(d.events, '2026-12-17', '2026-12-17', HCM);
    expect(occ).toHaveLength(1);
    expect(occ[0]).toMatchObject({ refId: 'x1' });
    expect(instantToWall(occ[0].startMs!, HCM).hour).toBe(16);
    // purging the series removes its exceptions too
    d = run(d, { type: 'event/purge', id: 'e1' });
    expect(d.events).toHaveLength(0);
  });
  it('event categories: add, rename, reorder, delete and restore, keeping at least one', () => {
    let d = run(createEmptyData(), { type: 'eventCategory/add', category: { id: 'c1', name: 'Travel', color: '#88ccee', order: 9, createdAt: at } });
    d = run(d, { type: 'eventCategory/update', id: 'c1', patch: { name: 'Trips' } }, { type: 'eventCategory/reorder', ids: ['c1'] });
    expect(d.eventCategories.find((c) => c.id === 'c1')).toMatchObject({ name: 'Trips', order: 0 });
    d = run(d, { type: 'eventCategory/delete', id: 'c1' }, { type: 'eventCategory/restore', id: 'c1' });
    expect(d.eventCategories.find((c) => c.id === 'c1')?.deletedAt).toBeUndefined();
    for (const c of d.eventCategories) d = run(d, { type: 'eventCategory/delete', id: c.id });
    expect(d.eventCategories.filter((c) => !c.deletedAt)).toHaveLength(1);
  });
  it('external events are separate and unique by (source_provider, external_event_id)', () => {
    const ext = { id: 'x', source_provider: 'google' as const, external_event_id: 'abc', title: 'From Google', allDay: false, start: '2026-12-15T09:00', end: '2026-12-15T10:00', timeZone: HCM };
    let d = run(createEmptyData(), { type: 'externalEvent/upsert', event: ext });
    d = run(d, { type: 'externalEvent/upsert', event: { ...ext, id: 'y', title: 'Renamed' } });
    expect(d.externalEvents).toEqual([{ ...ext, title: 'Renamed' }]);
    d = run(d, { type: 'externalEvent/upsert', event: { ...ext, id: 'z', source_provider: 'outlook' } });
    expect(d.externalEvents).toHaveLength(2);
    expect(d.events).toHaveLength(0);
    // v1.7: shown in the calendar as synced items, never as internal events
    expect(calendarItems(d, '2026-12-15', '2026-12-15', HCM).map((i) => i.source)).toEqual(['external', 'external']);
    d = run(d, { type: 'externalEvent/remove', source_provider: 'google', external_event_id: 'abc' });
    expect(d.externalEvents.map((x) => x.source_provider)).toEqual(['outlook']);
  });
});

describe('reminders', () => {
  it('fires N minutes before each occurrence, in the event zone, and not for cancelled events', () => {
    const e = ev({ reminders: [{ id: 'r1', minutesBefore: 15 }, { id: 'r2', minutesBefore: 0 }], recurrence: { freq: 'daily', interval: 1, count: 2 } });
    const from = Date.parse('2026-12-15T00:00:00Z');
    const due = remindersBetween([e], from, from + 2 * 86_400_000);
    expect(due.map((r) => [iso(r.fireAt), r.minutesBefore])).toEqual([
      ['2026-12-15T01:45:00.000Z', 15], ['2026-12-15T02:00:00.000Z', 0], ['2026-12-16T01:45:00.000Z', 15], ['2026-12-16T02:00:00.000Z', 0],
    ]);
    expect(remindersBetween([{ ...e, status: 'cancelled' }], from, from + 2 * 86_400_000)).toHaveLength(0);
  });
  it('all-day reminders are relative to 09:00 on the day', () => {
    const e = ev({ allDay: true, start: '2026-12-20', end: '2026-12-20', reminders: [{ id: 'r', minutesBefore: 1440 }] });
    const due = remindersBetween([e], Date.parse('2026-12-18T00:00:00Z'), Date.parse('2026-12-21T00:00:00Z'));
    expect(due.map((r) => iso(r.fireAt))).toEqual(['2026-12-19T02:00:00.000Z']); // 09:00 HCM on the 19th
  });
  it('keeps 09:00 local across DST for a New York event', () => {
    const e = ev({ timeZone: NY, start: '2026-03-07T09:00', end: '2026-03-07T09:30', reminders: [{ id: 'r', minutesBefore: 10 }], recurrence: { freq: 'daily', interval: 1, count: 2 } });
    const due = remindersBetween([e], Date.parse('2026-03-07T00:00:00Z'), Date.parse('2026-03-09T00:00:00Z'));
    expect(due.map((r) => iso(r.fireAt))).toEqual(['2026-03-07T13:50:00.000Z', '2026-03-08T12:50:00.000Z']);
  });
});

describe('v2 → v3 migration', () => {
  it('adds the calendar without touching anything else, and v1 data goes all the way', () => {
    const v2 = migrateAndValidate(JSON.parse(JSON.stringify(fixture)), at).data;
    const { eventCategories: _a, events: _b, externalEvents: _c, ...asV2 } = { ...v2, schemaVersion: 2 };
    void _a; void _b; void _c;
    const r = migrateAndValidate(JSON.parse(JSON.stringify(asV2)), at);
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(3);
    expect(r).toMatchObject({ migrated: true, repaired: false, fromVersion: 2, dropped: [] });
    expect(r.data.eventCategories.map((c) => c.id)).toEqual(DEFAULT_EVENT_CATEGORIES.map((c) => c.id));
    expect(r.data.events).toEqual([]);
    expect(r.data.externalEvents).toEqual([]);
    for (const k of ['goals', 'tasks', 'habits', 'notes', 'categories', 'goalCategories'] as const) expect(r.data[k]).toEqual(v2[k]);
    expect(r.data.migrationLog?.at(-1)).toMatchObject({ from: 2, to: SCHEMA_VERSION });
    const fromV1 = migrateAndValidate(JSON.parse(JSON.stringify(fixture)), at);
    expect(fromV1.data.schemaVersion).toBe(SCHEMA_VERSION);
    expect(fromV1.data.migrationLog?.at(-1)).toMatchObject({ from: 1, to: SCHEMA_VERSION });
  });
  it('day key helpers', () => {
    expect(addDaysKey('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDaysKey('2028-03-01', -1)).toBe('2028-02-29');
  });
});
