import { describe, expect, it } from 'vitest';
import { applyAction } from '@shared/actions';
import { createEmptyData, FALLBACK_CATEGORY_ID } from '@shared/defaults';
import { actionSchema } from '@shared/schema';
import { migrateAndValidate } from '@shared/migrations';
import { addDays, dateKey, startOfWeek } from '@shared/logic/dates';
import { countdown } from '@shared/logic/goals';
import { bestStreak, currentStreak, weekProgress } from '@shared/logic/habits';
import { filterTasks, sortTasks, todayTaskSummary } from '@shared/logic/tasks';
import { weeklyStats } from '@shared/logic/stats';
import type { Goal, Habit, Task } from '@shared/types';

const at = '2026-12-11T10:00:00.000Z';
const goal = (over: Partial<Goal> = {}): Goal => ({
  id: 'g1', title: 'G', color: 'pink', startDate: '2026-12-01T00:00:00.000Z', deadline: '2026-12-11T00:00:00.000Z',
  progressMode: 'time', manualProgress: 0, milestones: [], status: 'active', pinnedToWidget: true, createdAt: at, updatedAt: at,
  categoryId: 'gcat-growth', priority: 'medium', order: 0, ...over,
});
const task = (over: Partial<Task> = {}): Task => ({
  id: Math.random().toString(36).slice(2), title: 'T', categoryId: 'cat-work', priority: 'medium', completed: false, order: 0, createdAt: at, updatedAt: at, ...over,
});
const habit = (over: Partial<Habit> = {}): Habit => ({
  id: 'h1', name: 'H', color: 'mint', schedule: { type: 'daily' }, checkIns: [], archived: false, createdAt: new Date(2026, 10, 1).toISOString(), ...over,
});

describe('countdown', () => {
  it('splits remaining time and computes time progress', () => {
    const g = goal();
    const now = Date.parse('2026-12-06T00:00:00.000Z') - (2 * 3600 + 3 * 60) * 1000; // 5d 2h 3m before deadline
    const cd = countdown(g, now);
    expect([cd.days, cd.hours, cd.minutes]).toEqual([5, 2, 3]);
    expect(cd.state).toBe('active');
  });
  it('is never negative and flags overdue', () => {
    const cd = countdown(goal(), Date.parse('2027-01-01T00:00:00.000Z'));
    expect(cd.remainingMs).toBe(0);
    expect(cd.state).toBe('overdue');
    expect(cd.progress).toBe(100);
  });
  it('supports manual and milestone progress', () => {
    expect(countdown(goal({ progressMode: 'manual', manualProgress: 40 }), 0).progress).toBe(40);
    const m = goal({ progressMode: 'milestones', milestones: [{ id: 'a', title: 'a', done: true }, { id: 'b', title: 'b', done: false }] });
    expect(countdown(m, 0).progress).toBe(50);
    expect(countdown(goal({ status: 'completed' }), 0).progress).toBe(100);
  });
});

describe('habit streaks', () => {
  const today = new Date(2026, 11, 11, 15); // Friday
  const keys = (n: number, from = today) => Array.from({ length: n }, (_, i) => dateKey(addDays(from, -i)));
  it('counts consecutive days including today', () => {
    expect(currentStreak(habit({ checkIns: keys(5).sort() }), today)).toBe(5);
  });
  it('does not break when today is not yet checked', () => {
    expect(currentStreak(habit({ checkIns: keys(3, addDays(today, -1)).sort() }), today)).toBe(3);
  });
  it('breaks on a missed scheduled day', () => {
    const c = [dateKey(today), dateKey(addDays(today, -2))];
    expect(currentStreak(habit({ checkIns: c.sort() }), today)).toBe(1);
  });
  it('skips unscheduled days for weekday habits', () => {
    // Mon–Fri habit; Fri 11 Dec, Thu, Wed, Tue, Mon, then previous Fri. Weekend not scheduled.
    const fri = today;
    const days = [0, 1, 2, 3, 4, 7].map((d) => dateKey(addDays(fri, -d)));
    const h = habit({ schedule: { type: 'weekdays', days: [1, 2, 3, 4, 5] }, checkIns: days.sort() });
    expect(currentStreak(h, today)).toBe(6);
    expect(bestStreak(h)).toBe(6);
  });
  it('computes weekly progress up to today', () => {
    const ws = startOfWeek(today, 1); // Monday 7 Dec
    const h = habit({ checkIns: [dateKey(ws), dateKey(addDays(ws, 1)), dateKey(today)].sort() });
    expect(weekProgress(h, today, 1)).toEqual({ due: 5, done: 3, rate: 60 });
  });
});

describe('tasks', () => {
  const now = new Date(2026, 11, 11, 12);
  it('filters by today / overdue / completed', () => {
    const list = [
      task({ id: 'a', dueDate: '2026-12-11' }),
      task({ id: 'b', dueDate: '2026-12-01' }),
      task({ id: 'c', dueDate: '2026-12-20' }),
      task({ id: 'd', completed: true, completedAt: new Date(2026, 11, 11, 9).toISOString() }),
    ];
    expect(filterTasks(list, 'today', null, now).map((t) => t.id).sort()).toEqual(['a', 'b', 'd']);
    expect(filterTasks(list, 'overdue', null, now).map((t) => t.id)).toEqual(['b']);
    expect(filterTasks(list, 'upcoming', null, now).map((t) => t.id)).toEqual(['c']);
    expect(todayTaskSummary(list, now)).toMatchObject({ total: 3, done: 1, overdue: 1 });
  });
  it('sorts open before completed', () => {
    const s = sortTasks([task({ id: 'x', completed: true }), task({ id: 'y' })]);
    expect(s[0].id).toBe('y');
  });
});

describe('reducer', () => {
  it('adds, toggles, edits and deletes tasks', () => {
    let d = createEmptyData();
    const t = task({ id: 't1' });
    d = applyAction(d, { type: 'task/add', task: t, at });
    d = applyAction(d, { type: 'task/toggle', id: 't1', at });
    expect(d.tasks[0]).toMatchObject({ completed: true, completedAt: at });
    d = applyAction(d, { type: 'task/update', id: 't1', patch: { title: 'New', dueDate: null }, at });
    expect(d.tasks[0].title).toBe('New');
    expect(d.tasks[0].dueDate).toBeUndefined();
    d = applyAction(d, { type: 'task/delete', id: 't1', at });
    expect(d.tasks).toHaveLength(0);
  });
  it('moves tasks to Other when a category is deleted, and keeps Other', () => {
    let d = createEmptyData();
    d = applyAction(d, { type: 'task/add', task: task({ id: 't', categoryId: 'cat-work' }), at });
    d = applyAction(d, { type: 'category/delete', id: 'cat-work', at });
    expect(d.tasks[0].categoryId).toBe(FALLBACK_CATEGORY_ID);
    const before = d;
    expect(applyAction(d, { type: 'category/delete', id: FALLBACK_CATEGORY_ID, at })).toBe(before);
  });
  it('toggles habit check-ins idempotently', () => {
    let d = applyAction(createEmptyData(), { type: 'habit/add', habit: habit(), at });
    d = applyAction(d, { type: 'habit/toggleCheckIn', id: 'h1', date: '2026-12-11', at });
    expect(d.habits[0].checkIns).toEqual(['2026-12-11']);
    d = applyAction(d, { type: 'habit/toggleCheckIn', id: 'h1', date: '2026-12-11', at });
    expect(d.habits[0].checkIns).toEqual([]);
  });
});

describe('validation & migration', () => {
  it('rejects malformed actions', () => {
    expect(actionSchema.safeParse({ type: 'task/add', task: { title: '' }, at }).success).toBe(false);
    expect(actionSchema.safeParse({ type: 'evil/exec', at }).success).toBe(false);
    expect(actionSchema.safeParse({ type: 'habit/toggleCheckIn', id: 'h', date: 'not-a-date', at }).success).toBe(false);
  });
  it('salvages valid items from a damaged file', () => {
    const r = migrateAndValidate({ schemaVersion: 1, goals: [goal(), { bad: true }], tasks: 'oops', categories: [], habits: [], notes: [] });
    expect(r.repaired).toBe(true);
    expect(r.data.goals).toHaveLength(1);
    expect(r.data.categories.length).toBeGreaterThan(0);
  });
  it('upgrades version-less data', () => {
    const r = migrateAndValidate({ tasks: [task()] });
    expect(r.migrated).toBe(true);
    expect(r.data.tasks).toHaveLength(1);
  });
});

describe('weekly stats', () => {
  it('aggregates tasks, habits and goals', () => {
    const now = new Date(2026, 11, 11, 18);
    const ws = startOfWeek(now, 1);
    const d = {
      ...createEmptyData(),
      tasks: [task({ completed: true, completedAt: new Date(2026, 11, 9, 10).toISOString(), dueDate: '2026-12-09' }), task({ dueDate: '2026-12-10' })],
      habits: [habit({ checkIns: ['2026-12-07', '2026-12-08'] })],
      goals: [goal({ progressMode: 'manual', manualProgress: 30 })],
    };
    const s = weeklyStats(d, ws, now);
    expect(s.tasksCompleted).toBe(1);
    expect(s.taskCompletionRate).toBe(50);
    expect(s.habitsDue).toBe(5);
    expect(s.habitConsistency).toBe(40);
    expect(s.averageGoalProgress).toBe(30);
    expect(s.days.find((x) => x.key === '2026-12-09')?.tasksCompleted).toBe(1);
  });
});
