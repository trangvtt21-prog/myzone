// @vitest-environment node
// Goals against a plan, progress history, reports, and the v4 -> v5 upgrade.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyAction } from '../../src/shared/actions';
import { createEmptyData } from '../../src/shared/defaults';
import {
  achievedBy, addMonths, compareMonths, completedOn, goalStanding, habitReport, highlights, monthRange, monthRow, monthRows, periodReport, planTotal, splitEvenly,
  taskReport, withGoalProgress, yearInReview, yearReport, type Ctx,
} from '../../src/shared/logic/growth';
import { goalProgress } from '../../src/shared/logic/goals';
import { migrateAndValidate } from '../../src/shared/migrations';
import { appDataSchema } from '../../src/shared/schema';
import { FakeRemote } from './helpers/fake-remote';
import { richData } from './helpers/rich-data';
import type { ActionInput, AppData, Goal, Habit, Task } from '../../src/shared/types';

vi.mock('electron-store', () => {
  class FileStore {
    path: string;
    constructor(opts: { name: string; cwd: string; defaults: Record<string, unknown> }) {
      this.path = path.join(opts.cwd, `${opts.name}.json`);
      if (!fs.existsSync(this.path)) fs.writeFileSync(this.path, JSON.stringify(opts.defaults ?? {}));
    }
    get store() { return JSON.parse(fs.readFileSync(this.path, 'utf8')); }
    set store(v: Record<string, unknown>) { fs.writeFileSync(this.path, JSON.stringify(v, null, '\t')); }
  }
  return { default: FileStore };
});
const { DataService } = await import('../../src/main/data-service');
const { SqliteLocalPort } = await import('../../src/main/sync/sqlite-local');
const { SqliteStore } = await import('../../src/main/db/sqlite-store');
const { SyncEngine } = await import('../../src/shared/sync/engine');

const TZ = 'Asia/Ho_Chi_Minh';
/** noon in Ho Chi Minh City */
const on = (day: string, time = '12:00') => new Date(`${day}T${time}:00+07:00`).toISOString();
const ctx = (today: string): Ctx => ({ tz: TZ, today });

const goal = (p: Partial<Goal> = {}): Goal => ({
  id: 'books', title: 'Read 24 books', color: 'mint', categoryId: 'gcat-learning', priority: 'high', order: 0, startDate: on('2027-01-01', '00:00'), deadline: on('2027-12-31', '23:59'),
  progressMode: 'manual', manualProgress: 0, milestones: [], status: 'active', pinnedToWidget: false, createdAt: on('2027-01-01', '08:00'), updatedAt: on('2027-01-01', '08:00'),
  period: 'annual', measure: 'number', target: { value: 24, unit: 'books' },
  monthlyPlan: Array.from({ length: 12 }, (_, i) => ({ month: `2027-${String(i + 1).padStart(2, '0')}`, target: 2 })), ...p,
});
const run = (d: AppData, day: string, ...actions: ActionInput[]) => actions.reduce((x, a) => applyAction(x, { ...a, at: on(day) } as never, TZ), d);
let n = 0;
const add = (value: number, date: string, goalId = 'books', extra: object = {}): ActionInput => ({ type: 'progress/add', id: `p${++n}`, goalId, date, value, ...extra });
const withGoal = (g = goal()) => run(createEmptyData(), '2027-01-01', { type: 'goal/add', goal: g });
const task = (id: string, p: Partial<Task> = {}): Task => ({ id, title: id, categoryId: 'cat-work', priority: 'medium', completed: false, order: 0, createdAt: on('2027-01-02'), updatedAt: on('2027-01-02'), ...p });
const habit = (p: Partial<Habit> = {}): Habit => ({ id: 'h', name: 'Read', color: 'mint', schedule: { type: 'daily' }, checkIns: [], archived: false, createdAt: on('2027-01-01', '08:00'), ...p });

describe('annual number goals', () => {
  // The example from the brief: 24 books, 6 planned by the end of March, 5 read.
  const five = () => run(withGoal(), '2027-04-10', add(2, '2027-01-20'), add(1, '2027-02-11'), add(2, '2027-03-30'));

  it('24 books: monthly achievement and cumulative progress stay apart', () => {
    const d = five();
    const g = d.goals[0];
    const feb = monthRow(g, d, '2027-02', ctx('2027-04-10'));
    expect(feb).toMatchObject({ planned: 2, actual: 1, achievement: 50, difference: -1, cumulativePlanned: 4, cumulativeActual: 3, status: 'partly' });
    expect(feb.cumulativePercent).toBeCloseTo(12.5);
    const mar = monthRow(g, d, '2027-03', ctx('2027-04-10'));
    expect(mar).toMatchObject({ planned: 2, actual: 2, achievement: 100, difference: 0, cumulativePlanned: 6, cumulativeActual: 5, status: 'met' });
    expect(mar.cumulativePercent).toBeCloseTo(20.833, 2);
    expect(mar.plannedPercent).toBeCloseTo(25);
    // 5 of 6 planned = 83%: slightly behind, not failed.
    expect(goalStanding(g, d, ctx('2027-04-10'))).toMatchObject({ status: 'behind', auto: 'behind', manual: false, expected: 6, achieved: 5, overdue: false });
  });

  it('one missed month is not a failure once the total catches up', () => {
    const d = run(withGoal(), '2027-04-10', add(2, '2027-01-20'), add(4, '2027-03-15'));
    expect(monthRow(d.goals[0], d, '2027-02', ctx('2027-04-10')).status).toBe('missed');
    expect(goalStanding(d.goals[0], d, ctx('2027-04-10')).status).toBe('on-track');
  });

  it('uneven plans are followed as written, and an unfinished month is never judged', () => {
    const plan = [{ month: '2027-01', target: 0 }, { month: '2027-02', target: 1 }, { month: '2027-12', target: 23 }];
    const d = run(withGoal(goal({ monthlyPlan: plan })), '2027-03-05', add(1, '2027-02-20'));
    const g = d.goals[0];
    expect(planTotal(g)).toBe(24);
    expect(goalStanding(g, d, ctx('2027-02-10')).status).toBe('not-started'); // January planned nothing: not behind
    expect(goalStanding(g, d, ctx('2027-03-05'))).toMatchObject({ expected: 1, status: 'on-track' });
    expect(monthRow(g, d, '2027-01', ctx('2027-03-05'))).toMatchObject({ planned: 0, achievement: null, status: 'no-target' });
    expect(monthRow(g, d, '2027-05', ctx('2027-03-05'))).toMatchObject({ planned: null, actual: null, status: 'future' });
  });

  it('without a plan, compares with the time that has passed, leaving out pauses', () => {
    const base = run(withGoal(goal({ monthlyPlan: undefined })), '2027-07-02', add(6, '2027-03-01'));
    expect(goalStanding(base.goals[0], base, ctx('2027-07-02')).status).toBe('at-risk'); // 6 of ~11.9
    const paused = { ...base, goals: [{ ...base.goals[0], pauses: [{ from: '2027-04-01', to: '2027-06-30' }] }] };
    expect(goalStanding(paused.goals[0], paused, ctx('2027-07-02')).expected).toBeCloseTo((24 * 90) / (365 - 91), 3);
    expect(goalStanding(paused.goals[0], paused, ctx('2027-07-02')).status).toBe('behind');
  });

  it('a goal that starts mid-year only has its own months', () => {
    const g = goal({ startDate: on('2027-06-15', '00:00'), createdAt: on('2027-06-15'), monthlyPlan: undefined });
    const d = run(createEmptyData(), '2027-06-15', { type: 'goal/add', goal: g });
    expect(monthRows(g, d, ctx('2027-08-01')).map((m) => m.month)).toEqual(['2027-06', '2027-07', '2027-08', '2027-09', '2027-10', '2027-11', '2027-12']);
    expect(goalStanding(g, d, ctx('2027-06-01')).status).toBe('not-started');
  });

  it('completes itself on the day the total reaches the target, and only then', () => {
    let d = run(withGoal(), '2027-05-10', add(20, '2027-05-01'));
    d = run(d, '2027-05-11', { type: 'goal/setStatus', id: 'books', status: 'completed' });
    expect(d.goals[0].status).toBe('active'); // 20 of 24: criteria not met
    d = run(d, '2027-06-20', add(4, '2027-06-18'));
    expect(d.goals[0].status).toBe('completed');
    expect(completedOn(d.goals[0], d, TZ)).toBe('2027-06-18');
    expect(goalStanding(d.goals[0], d, ctx('2027-06-20')).percent).toBe(100);
    // Looking back at May, it was not completed yet.
    expect(goalStanding(d.goals[0], d, ctx('2027-05-31')).status).toBe('on-track');
    // A correction that takes the total below the target opens it again.
    const last = d.goalProgress.filter((p) => p.kind === 'entry').at(-1)!;
    d = run(d, '2027-06-21', { type: 'progress/void', id: 'v1', entryId: last.id });
    expect(d.goals[0]).toMatchObject({ status: 'active' });
    expect(d.goals[0].completedAt).toBeUndefined();
  });

  it('corrections keep the original entry and count once', () => {
    let d = five();
    const first = d.goalProgress.find((p) => p.kind === 'entry')!;
    d = run(d, '2027-04-11', add(3, first.date, 'books', { replaces: first.id }));
    expect(d.goalProgress.filter((p) => p.kind === 'entry')).toHaveLength(4);
    expect(d.goalProgress.find((p) => p.id === first.id)).toEqual(first);
    expect(achievedBy(d.goals[0], d, '2027-04-11', ctx('2027-04-11'))).toBe(6);
  });

  it('refuses entries for future days and for goals that are not number goals', () => {
    const d = withGoal();
    expect(run(d, '2027-01-05', add(1, '2027-01-20'))).toBe(d);
    const q = withGoal(goal({ measure: undefined, target: undefined, progressMode: 'milestones' }));
    expect(run(q, '2027-01-05', add(1, '2027-01-05'))).toBe(q);
  });

  it('manual status is kept apart from the calculated one', () => {
    let d = run(five(), '2027-04-10', { type: 'goal/setManualStatus', id: 'books', status: 'on-track' });
    expect(goalStanding(d.goals[0], d, ctx('2027-04-10'))).toMatchObject({ status: 'on-track', auto: 'behind', manual: true });
    d = run(d, '2027-04-10', { type: 'goal/setManualStatus', id: 'books', status: null });
    expect(goalStanding(d.goals[0], d, ctx('2027-04-10'))).toMatchObject({ status: 'behind', manual: false });
  });

  it('pause and cancel: shown as such, reversible, and readable by older versions', () => {
    let d = run(five(), '2027-04-10', { type: 'goal/setPaused', id: 'books', paused: true });
    expect(goalStanding(d.goals[0], d, ctx('2027-04-20')).status).toBe('paused');
    d = run(d, '2027-04-25', { type: 'goal/setPaused', id: 'books', paused: false });
    expect(d.goals[0].pauses).toEqual([{ from: '2027-04-10', to: '2027-04-24' }]);
    d = run(d, '2027-05-01', { type: 'goal/cancel', id: 'books' });
    expect(d.goals[0].status).toBe('archived');
    expect(goalStanding(d.goals[0], d, ctx('2027-05-02')).status).toBe('cancelled');
    d = run(d, '2027-05-03', { type: 'goal/setStatus', id: 'books', status: 'active' });
    expect(d.goals[0].cancelledAt).toBeUndefined();
  });

  it('habits add to a goal only through an explicit link, once per check-in', () => {
    let d = run(withGoal(goal({ id: 'km', target: { value: 100, unit: 'km' }, monthlyPlan: undefined })), '2027-01-01', { type: 'habit/add', habit: habit() });
    d = run(d, '2027-01-05', { type: 'habit/toggleCheckIn', id: 'h', date: '2027-01-05' });
    expect(achievedBy(d.goals[0], d, '2027-01-05', ctx('2027-01-05'))).toBe(0);
    d = run(d, '2027-01-06', { type: 'goal/update', id: 'km', patch: { habitLinks: [{ habitId: 'h', perCheckIn: 5 }] } }, { type: 'habit/toggleCheckIn', id: 'h', date: '2027-01-06' });
    expect(achievedBy(d.goals[0], d, '2027-01-06', ctx('2027-01-06'))).toBe(10);
    d = run(d, '2027-01-07', { type: 'habit/delete', id: 'h' });
    expect(achievedBy(d.goals[0], d, '2027-01-07', ctx('2027-01-07'))).toBe(10);
  });

  it('every screen gets the same percentage from the shared view, and stored data is untouched', () => {
    const d = five();
    const v = withGoalProgress(d, TZ);
    expect(goalProgress(v.goals[0], Date.now())).toBeCloseTo(20.833, 2);
    expect(d.goals[0].manualProgress).toBe(0);
    expect(withGoalProgress(d, TZ)).toBe(v);
  });

  it('split evenly always adds up', () => {
    const months = Array.from({ length: 12 }, (_, i) => `2027-${String(i + 1).padStart(2, '0')}`);
    for (const t of [24, 5, 100, 7.5, 1000000]) expect(splitEvenly(t, months).reduce((s, x) => s + x.target, 0)).toBeCloseTo(t, 6);
  });
});

describe('qualitative goals', () => {
  const q = () => goal({ id: 'q', title: 'Become calmer', measure: undefined, target: undefined, monthlyPlan: undefined, progressMode: 'milestones',
    milestones: [{ id: 'm1', title: 'One', done: false, weight: 1 }, { id: 'm2', title: 'Two', done: false, weight: 1 }] });

  it('records its level once a day, and earlier days never change', () => {
    let d = withGoal(q());
    d = run(d, '2027-02-10', { type: 'goal/toggleMilestone', id: 'q', milestoneId: 'm1' });
    d = run(d, '2027-03-10', { type: 'goal/toggleMilestone', id: 'q', milestoneId: 'm2' }, { type: 'goal/toggleMilestone', id: 'q', milestoneId: 'm2' }, { type: 'goal/toggleMilestone', id: 'q', milestoneId: 'm2' });
    expect(d.goalProgress.filter((p) => p.kind === 'level').map((p) => [p.date, p.value])).toEqual([['2027-01-01', 0], ['2027-02-10', 50], ['2027-03-10', 100]]);
    expect(monthRow(d.goals[0], d, '2027-02', ctx('2027-03-20'))).toMatchObject({ actual: 50, cumulativeActual: 50 });
  });

  it('goals from before the upgrade show no data for the past instead of a guess', () => {
    const old = { ...createEmptyData(), goals: [{ ...q(), createdAt: on('2026-06-01'), startDate: on('2026-06-01') }] };
    const d = run(old, '2027-02-10', { type: 'history/tick' });
    expect(monthRow(d.goals[0], d, '2027-01', ctx('2027-02-10'))).toMatchObject({ actual: null, cumulativeActual: null, status: 'no-data' });
    expect(goalStanding(d.goals[0], d, ctx('2027-01-31')).percent).toBeNull();
    expect(run(d, '2027-02-10', { type: 'history/tick' })).toBe(d);
  });
});

describe('month records', () => {
  it('are saved when a month ends; a later correction adds a version and keeps the first', () => {
    let d = run(withGoal(), '2027-01-20', add(2, '2027-01-20'));
    d = run(d, '2027-02-01', { type: 'history/tick' });
    const jan = d.goalProgress.filter((p) => p.kind === 'month');
    expect(jan).toHaveLength(1);
    expect(jan[0]).toMatchObject({ month: '2027-01', planned: 2, value: 2, cumulativePlanned: 2, cumulativeActual: 2, percent: 8.3, version: 1 });
    d = run(d, '2027-02-03', add(1, '2027-01-31'), { type: 'history/tick' });
    const now = d.goalProgress.filter((p) => p.kind === 'month');
    expect(now[0]).toEqual(jan[0]);
    expect(now[1]).toMatchObject({ value: 3, version: 2 });
    expect(run(d, '2027-02-03', { type: 'history/tick' })).toBe(d);
  });

  it('do not invent months before the goal was created', () => {
    const d = run(run(createEmptyData(), '2027-06-15', { type: 'goal/add', goal: goal({ createdAt: on('2027-06-15') }) }), '2027-07-01', { type: 'history/tick' });
    expect(d.goalProgress.filter((p) => p.kind === 'month').map((p) => p.month)).toEqual(['2027-06']);
  });
});

describe('monthly report', () => {
  it('tasks: due or completed in the month, with deleted ones still counted', () => {
    let d = { ...createEmptyData(), tasks: [
      task('done-in', { dueDate: '2027-03-10', completed: true, completedAt: on('2027-03-09') }),
      task('done-late', { dueDate: '2027-03-20', completed: true, completedAt: on('2027-04-02') }),
      task('open', { dueDate: '2027-03-25' }),
      task('no-due', { completed: true, completedAt: on('2027-03-31', '23:30') }), // 16:30 UTC, still 31 March in Vietnam
      task('next-day', { completed: true, completedAt: on('2027-04-01', '00:30') }), // 31 March in UTC, April in Vietnam
      task('unknown-time', { completed: true }),
      task('other', { dueDate: '2027-05-01' }),
    ] };
    const r = () => taskReport(d, monthRange('2027-03'), ctx('2027-04-15'));
    expect(r()).toMatchObject({ completed: 2, eligible: 4, done: 2, remaining: 2, rate: 50, overdue: 2 });
    d = run(d, '2027-04-15', { type: 'task/clearCompleted' });
    expect(d.tasks).toHaveLength(2);
    expect(r()).toMatchObject({ completed: 2, eligible: 4, done: 2, rate: 50 });
    // Undo removes the history copy again.
    const back = d.activityLog.find((a) => a.refId === 'done-in')!;
    d = run(d, '2027-04-15', { type: 'task/add', task: back.item as never });
    expect(d.activityLog.some((a) => a.refId === 'done-in')).toBe(false);
    expect(r()).toMatchObject({ completed: 2, eligible: 4 });
  });

  it('does not keep notes or email links of deleted tasks', () => {
    const d = run({ ...createEmptyData(), tasks: [task('t', { notes: 'private' })] }, '2027-03-01', { type: 'task/delete', id: 't' });
    expect(JSON.stringify(d.activityLog)).not.toContain('private');
  });

  it('habits: schedule changes, pauses, archiving, today and future are respected', () => {
    let d = run(createEmptyData(), '2027-03-01', { type: 'habit/add', habit: habit({ createdAt: on('2027-03-01', '07:00') }) });
    const rate = (today: string) => habitReport(d, monthRange('2027-03'), ctx(today));
    for (let i = 1; i <= 5; i++) d = run(d, `2027-03-0${i}`, { type: 'habit/toggleCheckIn', id: 'h', date: `2027-03-0${i}` });
    expect(rate('2027-03-06')).toMatchObject({ due: 5, done: 5, rate: 100 }); // today not checked yet: not counted
    expect(rate('2027-03-11')).toMatchObject({ due: 10, done: 5, rate: 50 });
    // From the 11th only Mondays (15, 22, 29); the first ten days keep the daily schedule.
    d = run(d, '2027-03-11', { type: 'habit/update', id: 'h', patch: { schedule: { type: 'weekdays', days: [1] } } });
    expect(rate('2027-04-01')).toMatchObject({ due: 13, done: 5 });
    d = run(d, '2027-03-20', { type: 'habit/update', id: 'h', patch: { archived: true } });
    expect(rate('2027-04-01')).toMatchObject({ due: 11, done: 5 }); // only the 15th left
    d = run(d, '2027-04-02', { type: 'habit/delete', id: 'h' });
    expect(rate('2027-04-03')).toMatchObject({ due: 11, done: 5 });
    expect(rate('2027-04-03').habits[0]).toMatchObject({ removed: true, longestStreak: 5 });
  });

  it('compares only when both months have data, and highlights use real numbers', () => {
    const d = { ...createEmptyData(), tasks: [
      task('a', { createdAt: on('2027-02-02'), completed: true, completedAt: on('2027-02-10'), dueDate: '2027-02-10' }), task('b', { createdAt: on('2027-02-02'), dueDate: '2027-02-12' }),
      task('c', { completed: true, completedAt: on('2027-03-10') }), task('d', { completed: true, completedAt: on('2027-03-11') }),
    ].map((t) => ({ ...t, createdAt: on('2027-02-02') })) };
    const c = ctx('2027-04-01');
    const [jan, feb, mar] = ['2027-01', '2027-02', '2027-03'].map((m) => periodReport(d, monthRange(m), c));
    expect(compareMonths(feb, jan, d, c)).toEqual({ tasks: null, taskRate: null, habits: null, milestones: null, goals: null });
    const cmp = compareMonths(mar, feb, d, c);
    expect(cmp).toMatchObject({ tasks: 100, taskRate: 50, habits: null });
    expect(highlights(mar, cmp)).toEqual(['Your task completion rate went up by 50 points.', 'Your most productive category was Work, with 2 completed tasks.']);
    expect(highlights(jan, compareMonths(jan, periodReport(d, monthRange('2026-12'), c), d, c))).toEqual([]);
  });
});

describe('yearly report', () => {
  it('adds up the year, keeps old goals out of other years, and caps the average at 100%', () => {
    let d = withGoal();
    d = run(d, '2027-01-02', { type: 'goal/add', goal: goal({ id: 'g2', target: { value: 10, unit: 'x' }, monthlyPlan: undefined }) }, { type: 'goal/add', goal: goal({ id: 'g3', progressMode: 'time', measure: undefined, target: undefined }) });
    d = run(d, '2027-12-30', add(12, '2027-06-01'), add(20, '2027-07-01', 'g2'));
    const y = yearReport(d, 2027, ctx('2027-12-30'));
    expect(y).toMatchObject({ eligibleAnnual: 3, completedAnnual: 1, measuredAnnual: 2, overallProgress: 75 });
    expect(y.completionRate).toBeCloseTo(33.33, 1);
    expect(yearReport(d, 2028, ctx('2028-01-05')).annual).toEqual([]);
    const review = yearInReview(yearReport(d, 2027, ctx('2028-01-05')), d);
    expect(review.completed.map((x) => x.goal.id)).toEqual(['g2']);
    expect(review.partly.map((x) => x.goal.id)).toEqual(['books']);
  });

  it('handles month arithmetic over year ends', () => {
    expect([addMonths('2027-12', 1), addMonths('2027-01', -1), addMonths('2028-02', 12)]).toEqual(['2028-01', '2026-12', '2029-02']);
    expect(monthRange('2028-02').to).toBe('2028-02-29');
  });
});

describe('reviews', () => {
  it('are saved per month, updated in place, and empty ones are not stored', () => {
    let d = createEmptyData();
    expect(run(d, '2027-04-01', { type: 'review/save', period: 'month', key: '2027-03', answers: { well: ' ' } })).toBe(d);
    d = run(d, '2027-04-01', { type: 'review/save', period: 'month', key: '2027-03', answers: { well: 'Reading' } }, { type: 'review/save', period: 'month', key: '2027-03', answers: { learned: 'Rest' } });
    expect(d.reviews).toHaveLength(1);
    expect(d.reviews[0]).toMatchObject({ key: '2027-03', answers: { well: 'Reading', learned: 'Rest' } });
    expect(appDataSchema.safeParse(d).success).toBe(true);
  });
});

describe('upgrade from data version 4', () => {
  let dirs: string[] = [];
  const services: InstanceType<typeof DataService>[] = [];
  afterEach(() => { services.splice(0).forEach((s) => { try { s.dispose(); } catch { /* closed */ } }); dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })); dirs = []; });
  const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'myzone-v5-')); dirs.push(d); return d; };
  const asV4 = (d: AppData) => { const { goalProgress: _a, activityLog: _b, reviews: _c, ...rest } = d; void _a; void _b; void _c; return { ...rest, schemaVersion: 4 }; };

  it('changes nothing that exists and makes up nothing', () => {
    const v4 = JSON.parse(JSON.stringify(asV4(richData())));
    const r = migrateAndValidate(v4);
    expect(r).toMatchObject({ migrated: true, repaired: false, dropped: [] });
    for (const k of Object.keys(v4)) if (k !== 'schemaVersion' && k !== 'migrationLog') expect((r.data as Record<string, unknown>)[k]).toEqual(v4[k]);
    expect([r.data.goalProgress, r.data.activityLog, r.data.reviews]).toEqual([[], [], []]);
  });

  it('upgrades the Windows database in place, so sync keeps its place', async () => {
    const dir = tmp();
    const file = path.join(dir, 'myzone-data.json');
    // A version 4 installation: JSON file and database that agree with it, already synced.
    const first = new DataService(dir);
    first.dispatch({ type: 'data/restore', data: richData(), at: on('2026-12-20') }, 'main');
    first.flush();
    const v4 = asV4(first.current);
    const { contentHash, MIRROR_KEY } = await import('../../src/main/db/database');
    first.dispose();
    fs.writeFileSync(file, JSON.stringify(v4, null, '\t'));
    const s = new SqliteStore(path.join(dir, 'myzone.db'));
    s.setMeta(MIRROR_KEY, contentHash(v4 as AppData));
    s.setMeta('sync_cursor', '1234');
    s.close();
    const ds = new DataService(dir);
    services.push(ds);
    const db = ds.snapshot().status!.database!;
    expect(db.active).toBe(true);
    expect(db.reimported).toBeFalsy();
    expect(ds.database!.getMeta('sync_cursor')).toBe('1234');
    expect(ds.current.goals).toEqual(v4.goals);
    const backups = fs.readdirSync(path.join(dir, 'backups'));
    expect(backups.some((f) => f.includes('pre-migration.v4'))).toBe(true);
    expect(backups.some((f) => f.includes('pre-upgrade'))).toBe(true);
  });

  it('two devices end with the same history, and a device that skipped the new tables catches up', async () => {
    const remote = new FakeRemote();
    const device = (initial?: AppData) => {
      const dir = tmp();
      if (initial) fs.writeFileSync(path.join(dir, 'myzone-data.json'), JSON.stringify(initial));
      const ds = new DataService(dir);
      services.push(ds);
      ds.database!.captureChanges = true;
      const port = new SqliteLocalPort(ds, ds.database!);
      port.queueAll();
      return { ds, port, sync: () => { ds.flush(); return new SyncEngine(remote, port).run(); } };
    };
    const a = device(withGoal());
    a.ds.dispatch({ type: 'progress/add', id: 'e1', goalId: 'books', date: '2027-01-20', value: 2, at: on('2027-01-20') } as never, 'main');
    await a.sync();
    const b = device();
    // B's older version pulled everything but ignored the unknown tables, and moved its cursor on.
    const all = await remote.pull(0, 9999);
    const port = b.port as unknown as { backfillTables(): unknown };
    expect(port.backfillTables()).toEqual(['goal_progress', 'activity_log', 'reviews']);
    await b.port.apply([], Math.max(...all.map((x) => x.server_version)));
    await b.sync();
    expect(b.ds.current.goalProgress.map((p) => p.id)).toContain('e1');
    expect(port.backfillTables()).toBeNull();
    // Both record progress while offline: both entries count.
    a.ds.dispatch({ type: 'progress/add', id: 'e2', goalId: 'books', date: '2027-02-01', value: 1, at: on('2027-02-01') } as never, 'main');
    await a.sync(); await b.sync();
    b.ds.dispatch({ type: 'review/save', period: 'month', key: '2027-01', answers: { well: 'x' }, at: on('2027-02-02') } as never, 'main');
    b.ds.dispatch({ type: 'history/tick', at: on('2027-02-02') } as never, 'main');
    a.ds.dispatch({ type: 'history/tick', at: on('2027-02-03') } as never, 'main');
    await b.sync();
    const r = await a.sync();
    await b.sync();
    expect(r.conflicts).toEqual([]);
    const sorted = (d: AppData) => [...d.goalProgress].sort((x, y) => x.id.localeCompare(y.id));
    expect(sorted(a.ds.current)).toEqual(sorted(b.ds.current));
    expect(a.ds.current.reviews).toEqual(b.ds.current.reviews);
  });
});
