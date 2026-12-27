// What Myzone adds: repeating tasks, sub-goals, countdowns, statistics, search, notifications, reminders.
import { describe, expect, it } from 'vitest';
import { applyAction } from '@shared/actions';
import { createEmptyData, DEFAULT_SETTINGS } from '@shared/defaults';
import { appDataSchema, DASHBOARD_SECTIONS } from '@shared/schema';
import { attention } from '@shared/logic/attention';
import { calendarItems } from '@shared/logic/calendar';
import { countdownTarget, sortCountdowns, timeLeft, timePassed } from '@shared/logic/countdowns';
import { habitEligibleOn, habitStreaks } from '@shared/logic/growth';
import { moonPhase } from '@shared/logic/moon';
import { allReminders, itemReminders } from '@shared/logic/reminders';
import { nextRepeat } from '@shared/logic/repeat';
import { searchAll } from '@shared/logic/search';
import { combine, habitProgress, shiftPeriod, statistics, statRange, trend } from '@shared/logic/statistics';
import { queryTasks, todaySummary } from '@shared/logic/tasks';
import { matches } from '@shared/logic/text';
import { fromWallInput, toWallInput } from '@shared/logic/tz';
import type { ActionInput, AppData, Countdown, Goal, Habit, Task } from '@shared/types';

const TZ = 'Asia/Ho_Chi_Minh';
const ctx = { today: '2027-03-10', tz: TZ }; // a Wednesday
const at = (day: string, time = '12:00') => new Date(`${day}T${time}:00+07:00`).toISOString();
const task = (p: Partial<Task> = {}): Task => ({ id: 't', title: 'Task', categoryId: 'cat-work', priority: 'medium', completed: false, order: 0, createdAt: at('2027-03-01'), updatedAt: at('2027-03-01'), ...p });
const goal = (p: Partial<Goal> = {}): Goal => ({ id: 'g', title: 'Goal', color: 'pink', categoryId: 'gcat-learning', priority: 'medium', order: 0, startDate: at('2027-01-01'), deadline: at('2027-12-31'), progressMode: 'manual', manualProgress: 0, milestones: [], status: 'active', pinnedToWidget: true, createdAt: at('2027-01-01'), updatedAt: at('2027-01-01'), ...p });
const habit = (p: Partial<Habit> = {}): Habit => ({ id: 'h', name: 'Read', color: 'mint', schedule: { type: 'daily' }, checkIns: [], archived: false, createdAt: at('2027-03-01', '08:00'), ...p });
const countdown = (p: Partial<Countdown> = {}): Countdown => ({ id: 'c', title: 'Trip', color: 'mint', art: 'moon', start: at('2027-03-01'), target: at('2027-03-11'), pinned: false, createdAt: at('2027-03-01'), updatedAt: at('2027-03-01'), ...p });
const run = (d: AppData, day: string, ...actions: ActionInput[]) => actions.reduce((x, a) => applyAction(x, { ...a, at: at(day) } as never, TZ), d);

describe('repeating tasks', () => {
  it('keeps the 31st, chosen weekdays, long intervals and the end date', () => {
    expect(nextRepeat({ freq: 'monthly', interval: 1, anchor: '2027-01-31' }, '2027-01-31', '2027-01-31')).toBe('2027-02-28');
    expect(nextRepeat({ freq: 'monthly', interval: 1, anchor: '2027-01-31' }, '2027-02-28', '2027-02-28')).toBe('2027-03-31');
    expect(nextRepeat({ freq: 'weekly', interval: 2, byWeekday: [1, 4], anchor: '2027-03-01' }, '2027-03-04', '2027-03-04')).toBe('2027-03-15');
    expect(nextRepeat({ freq: 'daily', interval: 3, anchor: '2027-03-01' }, '2027-03-01', '2027-03-09')).toBe('2027-03-10');
    expect(nextRepeat({ freq: 'yearly', interval: 1, anchor: '2024-02-29' }, '2027-02-28', '2027-03-01')).toBe('2028-02-29');
    expect(nextRepeat({ freq: 'daily', interval: 1, until: '2027-03-10' }, '2027-03-10', '2027-03-10')).toBeNull();
  });
  it('completing one adds exactly one next task, and undoing takes it back', () => {
    let d = run(createEmptyData(), '2027-03-10', { type: 'task/add', task: task({ dueDate: '2027-03-10', repeat: { freq: 'weekly', interval: 1 }, subtasks: [{ id: 's', title: 'Step', done: true }] }) }, { type: 'task/toggle', id: 't' });
    expect(d.tasks.map((t) => [t.dueDate, t.completed])).toEqual([['2027-03-10', true], ['2027-03-17', false]]);
    expect(d.tasks[1].subtasks).toEqual([expect.objectContaining({ title: 'Step', done: false })]);
    d = run(d, '2027-03-10', { type: 'task/toggle', id: 't' });
    expect(d.tasks.map((t) => [t.dueDate, t.completed])).toEqual([['2027-03-10', false]]);
    d = run(d, '2027-03-10', { type: 'task/toggle', id: 't' });
    expect(d.tasks).toHaveLength(2);
    expect(appDataSchema.safeParse(d).success).toBe(true);
  });
});

describe('to-do views', () => {
  const tasks = [
    task({ id: 'late', dueDate: '2027-03-08', order: 1 }), task({ id: 'now', dueDate: '2027-03-10', dueTime: '15:00', priority: 'high', order: 2, tags: ['home'] }),
    task({ id: 'sun', title: 'Học tiếng Anh', dueDate: '2027-03-14', order: 3 }), task({ id: 'later', dueDate: '2027-04-01', order: 4, status: 'waiting' }),
    task({ id: 'done', dueDate: '2027-03-10', completed: true, completedAt: at('2027-03-10', '00:30'), order: 5 }), task({ id: 'old', completed: true, completedAt: at('2027-03-09'), order: 6 }),
  ];
  const ids = (q: Parameters<typeof queryTasks>[1]) => queryTasks(tasks, q, ctx).map((t) => t.id);
  it('sorts each task into the right views, in the chosen time zone', () => {
    expect(ids({ view: 'today' })).toEqual(['late', 'now', 'done']);
    expect(ids({ view: 'upcoming' })).toEqual(['sun', 'later']);
    expect(ids({ view: 'week' })).toEqual(['late', 'now', 'sun', 'done']);
    expect(ids({ view: 'overdue' })).toEqual(['late']);
    expect(ids({ view: 'completed' }).sort()).toEqual(['done', 'old']);
    expect(ids({ view: 'all', search: 'hoc tieng' })).toEqual(['sun']);
    expect(ids({ view: 'all', tag: 'home' })).toEqual(['now']);
    expect(ids({ view: 'all', status: 'waiting' })).toEqual(['later']);
    expect(ids({ view: 'upcoming', sort: 'due' })).toEqual(['sun', 'later']);
    expect(ids({ view: 'today', sort: 'priority' })[0]).toBe('now');
    expect(todaySummary(tasks, ctx)).toMatchObject({ total: 3, done: 1, left: 2, rate: 33, overdue: 1 });
  });
  it('a task with a time sits at that time in the calendar', () => {
    const items = calendarItems({ ...createEmptyData(), tasks }, '2027-03-10', '2027-03-10', TZ).filter((i) => i.source === 'task');
    expect(items.find((i) => i.refId === 'now')).toMatchObject({ allDay: false, startMs: Date.parse('2027-03-10T15:00:00+07:00') });
    expect(items.find((i) => i.refId === 'done')?.allDay).toBe(true);
  });
});

describe('goals inside goals', () => {
  it('never lets a goal contain itself, and frees the smaller goals of a purged one', () => {
    let d = run(createEmptyData(), '2027-03-10', { type: 'goal/add', goal: goal({ id: 'year' }) }, { type: 'goal/add', goal: goal({ id: 'quarter', parentId: 'year' }) }, { type: 'goal/add', goal: goal({ id: 'month', parentId: 'quarter' }) });
    d = run(d, '2027-03-10', { type: 'goal/update', id: 'year', patch: { parentId: 'month' } });
    expect(d.goals.find((g) => g.id === 'year')!.parentId).toBeUndefined();
    d = run(d, '2027-03-10', { type: 'goal/delete', id: 'quarter' }, { type: 'goal/purge', id: 'quarter' });
    expect(d.goals.find((g) => g.id === 'month')!.parentId).toBeUndefined();
  });
});

describe('habits every few days', () => {
  it('days in between are not scheduled, not missed, and do not break a streak', () => {
    const h = habit({ schedule: { type: 'interval', every: 3, from: '2027-03-01' }, checkIns: ['2027-03-01', '2027-03-04', '2027-03-07'] });
    expect(habitEligibleOn(h, '2027-03-02', ctx)).toBe(false);
    expect(habitEligibleOn(h, '2027-03-10', ctx)).toBe(true);
    expect(habitStreaks(h, ctx).current).toBe(3);
    expect(habitProgress(h, { from: '2027-03-01', to: '2027-03-31' }, ctx)).toEqual({ due: 3, done: 3, rate: 100 });
  });
});

describe('countdowns', () => {
  it('counts whole days, hours, minutes and seconds and stops at zero', () => {
    expect(timeLeft(at('2027-03-12', '13:01'), Date.parse(at('2027-03-10', '12:00')) - 5000)).toEqual({ days: 2, hours: 1, minutes: 1, seconds: 5, done: false });
    expect(timeLeft(at('2027-03-01'), Date.parse(at('2027-03-10')))).toMatchObject({ days: 0, seconds: 0, done: true });
    expect(timePassed(countdown(), Date.parse(at('2027-03-06')))).toBe(50);
  });
  it('pinned first, reached ones last', () => {
    const list = [countdown({ id: 'past', target: at('2027-03-02'), pinned: true }), countdown({ id: 'far', target: at('2027-09-01'), pinned: true }), countdown({ id: 'near' }), countdown({ id: 'gone', deletedAt: at('2027-03-02') })];
    expect(sortCountdowns(list, Date.parse(at('2027-03-10'))).map((c) => c.id)).toEqual(['far', 'near', 'past']);
  });
  it('follows its calendar event when the event moves', () => {
    const base = { categoryId: 'ecat-personal', allDay: false, timeZone: TZ, reminders: [], documents: [], source: 'internal' as const, status: 'confirmed' as const, createdAt: at('2027-03-01'), updatedAt: at('2027-03-01') };
    const d = { ...createEmptyData(), events: [{ ...base, id: 'e', title: 'Show', start: '2027-05-02T19:00', end: '2027-05-02T21:00' }] };
    expect(countdownTarget(countdown({ eventId: 'e' }), d, TZ, ctx.today)).toBe(at('2027-05-02', '19:00'));
    expect(countdownTarget(countdown({ eventId: 'missing' }), d, TZ, ctx.today)).toBe(at('2027-03-11'));
  });
  it('is stored, edited, restored and removed through the shared reducer', () => {
    let d = run(createEmptyData(), '2027-03-10', { type: 'countdown/add', countdown: countdown() }, { type: 'countdown/update', id: 'c', patch: { title: 'Trip to Huế' } }, { type: 'countdown/delete', id: 'c' });
    expect(d.countdowns[0]).toMatchObject({ title: 'Trip to Huế', deletedAt: expect.any(String) });
    d = run(d, '2027-03-10', { type: 'countdown/restore', id: 'c' });
    expect(d.countdowns[0].deletedAt).toBeUndefined();
    expect(appDataSchema.safeParse(d).success).toBe(true);
  });
});

describe('statistics', () => {
  it('uses recorded days only: nothing before the first record, nothing for days to come', () => {
    let d = run(createEmptyData(), '2027-03-08', { type: 'habit/add', habit: habit({ createdAt: at('2027-03-08', '08:00') }) }, { type: 'task/add', task: task({ dueDate: '2027-03-09', createdAt: at('2027-03-08') }) });
    d = run(d, '2027-03-09', { type: 'task/toggle', id: 't' }, { type: 'habit/toggleCheckIn', id: 'h', date: '2027-03-09' });
    const s = statistics(d, statRange('week', ctx.today, 1), ctx);
    expect(s.range).toEqual({ from: '2027-03-08', to: '2027-03-14' });
    expect(s.days.map((x) => x.tasks)).toEqual([0, 1, 0, null, null, null, null]);
    expect(s.tasks).toMatchObject({ completed: 1, rate: 100 });
    expect(s.habits.rate).toBe(50);
    expect(s.productivity).toBe(75);
    expect(trend(d, 'week', ctx.today, 3, ctx, 1).map((p) => p.tasks)).toEqual([null, null, 1]);
  });
  it('an empty app has no made-up numbers', () => {
    const s = statistics(createEmptyData(), statRange('month', ctx.today, 1), ctx);
    expect(s.productivity).toBeNull();
    expect(s.days.every((d) => d.tasks === null)).toBe(true);
  });
  it('moves by whole periods', () => {
    expect(shiftPeriod('month', '2027-01-31', 1)).toBe('2027-02-01');
    expect(statRange('month', '2028-02-10', 1)).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(combine(50, null)).toBe(50);
    expect(combine(null, null)).toBeNull();
  });
});

describe('search, notifications, reminders', () => {
  const data = run(createEmptyData(), '2027-03-01',
    { type: 'goal/add', goal: goal({ title: 'Đà Lạt trip fund' }) }, { type: 'task/add', task: task({ title: 'Book hotel', notes: 'near Da Lat station', dueDate: '2027-03-09' }) },
    { type: 'task/add', task: task({ id: 't2', title: 'Pay rent', dueDate: '2027-03-10', dueTime: '09:00', reminderMinutes: 60 }) }, { type: 'habit/add', habit: habit({ reminderTime: '21:00' }) }, { type: 'countdown/add', countdown: countdown({ title: 'Đà Lạt' }) });
  it('finds accented words without accents, names before notes', () => {
    expect(matches('Học tiếng Đức', 'duc hoc')).toBe(true);
    expect(searchAll(data, 'da lat').map((h) => h.kind)).toEqual(['countdown', 'goal', 'task']);
    expect(searchAll(data, '  ')).toEqual([]);
  });
  it('the bell lists late things first', () => {
    const list = attention(data, ctx, Date.parse(at('2027-03-10', '08:00')));
    expect(list[0]).toMatchObject({ tone: 'late', title: 'Book hotel' });
    expect(list.map((x) => x.id)).toEqual(expect.arrayContaining(['task-t2', 'habits']));
  });
  it('task and habit reminders fire once, in the configured time zone', () => {
    const day = [Date.parse(at('2027-03-10', '00:00')), Date.parse(at('2027-03-11', '00:00'))] as const;
    expect(itemReminders(data, ...day, TZ).map((r) => [r.title, r.fireAt])).toEqual([['Pay rent', Date.parse(at('2027-03-10', '08:00'))], ['Read', Date.parse(at('2027-03-10', '21:00'))]]);
    const done = run(data, '2027-03-10', { type: 'habit/toggleCheckIn', id: 'h', date: '2027-03-10' });
    expect(allReminders(done, ...day, TZ).map((r) => r.title)).toEqual(['Pay rent']);
  });
});

it('documents can belong to goals', () => {
  const doc = { id: 'd', name: 'Plan.pdf', relPath: 'Plan.pdf', ext: 'pdf' as const, size: 1, sha256: 'a'.repeat(64), tags: [], storageStatus: 'LOCAL_ONLY' as const, originalName: 'Plan.pdf', createdAt: at('2027-03-01'), updatedAt: at('2027-03-01') };
  let d = run(createEmptyData(), '2027-03-10', { type: 'document/upsert', document: doc as never }, { type: 'document/setGoals', id: 'd', goalIds: ['g', 'g'] });
  expect(d.documents[0]).toMatchObject({ goalIds: ['g'], storageStatus: 'LOCAL_ONLY' });
  d = run(d, '2027-03-10', { type: 'document/setGoals', id: 'd', goalIds: [] });
  expect(d.documents[0].goalIds).toBeUndefined();
});

it('form times are read in the configured time zone', () => {
  expect(toWallInput('2027-03-10T17:30:00.000Z', TZ)).toBe('2027-03-11T00:30');
  expect(fromWallInput('2027-03-11T00:30', TZ)).toBe('2027-03-10T17:30:00.000Z');
});

it('knows a full moon and a new moon', () => {
  expect(moonPhase(Date.UTC(2026, 11, 24, 1, 28))).toBe(4);
  expect(moonPhase(Date.UTC(2027, 0, 7, 20, 24))).toBe(0);
});

it('Home shows every section by default', () => expect(DEFAULT_SETTINGS.dashboard).toEqual({ order: [...DASHBOARD_SECTIONS], hidden: [] }));
