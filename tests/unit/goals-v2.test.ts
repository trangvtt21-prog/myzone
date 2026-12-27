import { describe, expect, it } from 'vitest';
import fixture from './fixtures/v1-data.json';
import { applyAction } from '@shared/actions';
import { createEmptyData, DEFAULT_GOAL_CATEGORIES, FALLBACK_GOAL_CATEGORY_ID } from '@shared/defaults';
import { guessGoalCategory, migrateAndValidate } from '@shared/migrations';
import { actionSchema, SCHEMA_VERSION } from '@shared/schema';
import { countdown, filterGoals, goalProgress, progressBreakdown, sortGoals } from '@shared/logic/goals';
import { weeklyStats } from '@shared/logic/stats';
import type { Action, ActionInput, AppData, Goal, GoalCategory, Milestone, Task } from '@shared/types';

const at = '2026-12-14T10:00:00.000Z';
const now = Date.parse(at);
const goal = (over: Partial<Goal> = {}): Goal => ({
  id: 'g1', title: 'G', color: 'pink', startDate: '2026-12-01T00:00:00.000Z', deadline: '2027-01-01T00:00:00.000Z',
  progressMode: 'milestones', manualProgress: 0, milestones: [], status: 'active', pinnedToWidget: true, createdAt: at, updatedAt: at,
  categoryId: 'gcat-learning', priority: 'medium', order: 0, ...over,
});
const ms = (id: string, over: Partial<Milestone> = {}): Milestone => ({ id, title: id, done: false, ...over });
const task = (id: string, over: Partial<Task> = {}): Task => ({
  id, title: id, categoryId: 'cat-other', priority: 'medium', completed: false, order: 0, createdAt: at, updatedAt: at, ...over,
});
const run = (d: AppData, ...actions: ActionInput[]) =>
  actions.reduce((acc, a) => {
    const full = { ...a, at } as Action;
    expect(actionSchema.safeParse(full).success, `action ${a.type} should validate`).toBe(true);
    return applyAction(acc, full);
  }, d);

describe('default data', () => {
  it('has the six default goal categories in order', () => {
    const d = createEmptyData();
    expect(d.schemaVersion).toBe(SCHEMA_VERSION);
    expect(d.goalCategories.map((c) => c.name)).toEqual(['Learning', 'Career & Work', 'Personal Growth', 'Health & Lifestyle', 'Faith & Community', 'Finance']);
  });
});

describe('goal category CRUD', () => {
  const cat: GoalCategory = { id: 'c-travel', name: 'Travel', color: 'blue', order: 6, createdAt: at };
  it('creates, edits, reorders, soft-deletes, restores and purges', () => {
    let d = run(createEmptyData(), { type: 'goalCategory/add', category: cat });
    expect(d.goalCategories).toHaveLength(7);
    d = run(d, { type: 'goalCategory/update', id: 'c-travel', patch: { name: 'Trips', icon: '✈️' } });
    expect(d.goalCategories.at(-1)).toMatchObject({ name: 'Trips', icon: '✈️' });
    d = run(d, { type: 'goalCategory/reorder', ids: ['c-travel', ...DEFAULT_GOAL_CATEGORIES.map((c) => c.id)] });
    expect([...d.goalCategories].sort((a, b) => a.order - b.order)[0].id).toBe('c-travel');

    d = run(d, { type: 'goal/add', goal: goal({ id: 'gx', categoryId: 'c-travel' }) });
    d = run(d, { type: 'goalCategory/delete', id: 'c-travel' });
    expect(d.goalCategories.find((c) => c.id === 'c-travel')?.deletedAt).toBe(at);
    expect(d.goals[0].categoryId).toBe('c-travel'); // untouched, so undo is lossless
    d = run(d, { type: 'goalCategory/restore', id: 'c-travel' });
    expect(d.goalCategories.find((c) => c.id === 'c-travel')?.deletedAt).toBeUndefined();

    d = run(d, { type: 'goalCategory/purge', id: 'c-travel' });
    expect(d.goalCategories.some((c) => c.id === 'c-travel')).toBe(true); // purge only works from the bin
    d = run(d, { type: 'goalCategory/delete', id: 'c-travel' }, { type: 'goalCategory/purge', id: 'c-travel' });
    expect(d.goalCategories.some((c) => c.id === 'c-travel')).toBe(false);
    expect(d.goals[0].categoryId).toBe(FALLBACK_GOAL_CATEGORY_ID);
  });
  it('never deletes the last live category', () => {
    let d = createEmptyData();
    for (const c of DEFAULT_GOAL_CATEGORIES) d = run(d, { type: 'goalCategory/delete', id: c.id });
    expect(d.goalCategories.filter((c) => !c.deletedAt)).toHaveLength(1);
  });
});

describe('goal CRUD with soft delete', () => {
  it('supports unlimited goals per category, edit, reorder, delete/undo and purge', () => {
    let d = createEmptyData();
    for (let i = 0; i < 250; i++) d = applyAction(d, { type: 'goal/add', goal: goal({ id: `g${i}`, order: i }), at });
    expect(d.goals.filter((g) => g.categoryId === 'gcat-learning')).toHaveLength(250);

    d = run(d, { type: 'goal/update', id: 'g0', patch: { title: 'New', priority: 'high', status: 'archived', color: 'mint', description: 'x' } });
    expect(d.goals[0]).toMatchObject({ title: 'New', priority: 'high', status: 'archived', color: 'mint', description: 'x', updatedAt: at });
    d = run(d, { type: 'goal/reorder', ids: ['g2', 'g1', 'g0'] });
    expect(d.goals.slice(0, 3).map((g) => g.order)).toEqual([2, 1, 0]);

    d = run(d, { type: 'task/add', task: task('t', { goalId: 'g1' }) });
    d = run(d, { type: 'goal/delete', id: 'g1' });
    expect(d.goals[1].deletedAt).toBe(at);
    expect(d.tasks[0].goalId).toBe('g1');
    d = run(d, { type: 'goal/restore', id: 'g1' });
    expect(d.goals[1].deletedAt).toBeUndefined();
    d = run(d, { type: 'goal/delete', id: 'g1' }, { type: 'goal/purge', id: 'g1' });
    expect(d.goals.some((g) => g.id === 'g1')).toBe(false);
    expect(d.tasks[0].goalId).toBeUndefined();
  });
  it('rejects a goal without a category or with a bad priority', () => {
    const { categoryId: _c, ...noCat } = goal();
    void _c;
    expect(actionSchema.safeParse({ type: 'goal/add', goal: noCat, at }).success).toBe(false);
    expect(actionSchema.safeParse({ type: 'goal/add', goal: { ...goal(), priority: 'urgent' }, at }).success).toBe(false);
    expect(actionSchema.safeParse({ type: 'goal/update', id: 'g1', patch: { deletedAt: at }, at }).success).toBe(true); // key is ignored
    const parsed = actionSchema.parse({ type: 'goal/update', id: 'g1', patch: { deletedAt: at }, at });
    expect('deletedAt' in (parsed as { patch: object }).patch).toBe(false);
  });
});

describe('milestones and milestone tasks', () => {
  it('adds, edits, toggles, reorders, soft-deletes, restores and purges milestones', () => {
    let d = run(createEmptyData(), { type: 'goal/add', goal: goal() });
    d = run(d,
      { type: 'milestone/add', goalId: 'g1', milestone: ms('a') },
      { type: 'milestone/add', goalId: 'g1', milestone: ms('b') },
      { type: 'milestone/add', goalId: 'g1', milestone: ms('c') },
      { type: 'milestone/update', goalId: 'g1', id: 'b', patch: { title: 'Bee', weight: 3, dueDate: '2026-12-20' } },
      { type: 'goal/toggleMilestone', id: 'g1', milestoneId: 'a' },
      { type: 'milestone/reorder', goalId: 'g1', ids: ['c', 'a', 'b'] },
    );
    const g = d.goals[0];
    expect(g.milestones.map((m) => m.id)).toEqual(['c', 'a', 'b']);
    expect(g.milestones[1]).toMatchObject({ done: true, completedAt: at });
    expect(g.milestones[2]).toMatchObject({ title: 'Bee', weight: 3, dueDate: '2026-12-20' });

    d = run(d, { type: 'task/add', task: task('t1', { goalId: 'g1', milestoneId: 'c' }) });
    d = run(d, { type: 'milestone/delete', goalId: 'g1', id: 'c' });
    expect(d.goals[0].milestones[0].deletedAt).toBe(at);
    d = run(d, { type: 'milestone/restore', goalId: 'g1', id: 'c' });
    expect(d.goals[0].milestones[0].deletedAt).toBeUndefined();
    d = run(d, { type: 'milestone/delete', goalId: 'g1', id: 'c' }, { type: 'milestone/purge', goalId: 'g1', id: 'c' });
    expect(d.goals[0].milestones.map((m) => m.id)).toEqual(['a', 'b']);
    expect(d.tasks[0]).toMatchObject({ goalId: 'g1' });
    expect(d.tasks[0].milestoneId).toBeUndefined(); // kept as a general task
  });
  it('rejects milestone weights outside 1–10', () => {
    expect(actionSchema.safeParse({ type: 'milestone/update', goalId: 'g', id: 'm', patch: { weight: 0 }, at }).success).toBe(false);
    expect(actionSchema.safeParse({ type: 'milestone/update', goalId: 'g', id: 'm', patch: { weight: 11 }, at }).success).toBe(false);
  });
  it('ignores milestone actions for unknown goals', () => {
    const d = createEmptyData();
    expect(applyAction(d, { type: 'milestone/add', goalId: 'nope', milestone: ms('a'), at })).toBe(d);
  });
});

describe('weighted progress model', () => {
  const g = goal({ milestones: [ms('a', { weight: 2 }), ms('b'), ms('c', { done: true })] });
  it('weights milestone progress (done, task ratio or 0)', () => {
    const tasks = [
      task('1', { goalId: 'g1', milestoneId: 'a', completed: true }), task('2', { goalId: 'g1', milestoneId: 'a' }),
      task('3', { goalId: 'g1', milestoneId: 'b' }),
    ];
    // a: 2 × 0.5, b: 1 × 0, c: 1 × 1  →  2 / 4 = 50%
    const b = progressBreakdown(g, tasks);
    expect(b.progress).toBeCloseTo(50);
    expect(b.parts.map((p) => [p.id, p.weight, p.progress])).toEqual([['a', 2, 0.5], ['b', 1, 0], ['c', 1, 1]]);
    expect(b.parts.reduce((s, p) => s + p.contribution, 0)).toBeCloseTo(50);
  });
  it('adds goal tasks without a milestone as one "General tasks" part of weight 1', () => {
    const tasks = [task('x', { goalId: 'g1', completed: true }), task('y', { goalId: 'g1' }), task('other', { goalId: 'g2', completed: true })];
    // a 0, b 0, c 1 (w4 total) + general 0.5 (w1) → 1.5 / 5 = 30%
    expect(progressBreakdown(g, tasks).progress).toBeCloseTo(30);
  });
  it('a ticked milestone counts as 100% even with open tasks; deleted milestones and their tasks are ignored', () => {
    const g2 = goal({ milestones: [ms('a', { done: true }), ms('d', { deletedAt: at })] });
    const tasks = [task('1', { goalId: 'g1', milestoneId: 'a' }), task('2', { goalId: 'g1', milestoneId: 'd' })];
    expect(progressBreakdown(g2, tasks).progress).toBe(100);
  });
  it('is 0 with nothing to measure, 100 when the goal is completed, and leaves time/manual modes unchanged', () => {
    expect(goalProgress(goal(), now, [])).toBe(0);
    expect(goalProgress(goal({ status: 'completed' }), now, [])).toBe(100);
    expect(goalProgress(goal({ progressMode: 'manual', manualProgress: 35 }), now, [task('t', { goalId: 'g1', completed: true })])).toBe(35);
    expect(goalProgress(goal({ progressMode: 'time', startDate: '2026-12-01T00:00:00.000Z', deadline: '2026-12-21T00:00:00.000Z' }), Date.parse('2026-12-11T00:00:00.000Z'))).toBeCloseTo(50);
  });
  it('matches v1 for milestone goals without tasks (backward compatible)', () => {
    const v1 = goal({ milestones: [ms('a', { done: true }), ms('b'), ms('c'), ms('d', { done: true })] });
    expect(goalProgress(v1, now)).toBe(50);
  });
  it('flows into the countdown and weekly stats', () => {
    const tasks = [task('1', { goalId: 'g1', milestoneId: 'a', completed: true })];
    expect(countdown(g, now, tasks).progress).toBe(75); // a 2×1 + c 1×1 of 4
    const data = { ...createEmptyData(), goals: [g, goal({ id: 'gone', deletedAt: at })], tasks };
    const s = weeklyStats(data, new Date('2026-12-14T00:00:00'), new Date(now));
    expect(s.goals.map((x) => [x.id, x.progress])).toEqual([['g1', 75]]);
  });
});

describe('filters, search and sorting', () => {
  const goals = [
    goal({ id: 'a', title: 'Run a marathon', categoryId: 'gcat-health', priority: 'high', deadline: '2027-05-01T00:00:00.000Z', order: 2 }),
    goal({ id: 'b', title: 'Save money', categoryId: 'gcat-finance', priority: 'low', deadline: '2027-01-01T00:00:00.000Z', order: 0, milestones: [ms('m', { title: 'Open savings account' })] }),
    goal({ id: 'c', title: 'Read 12 books', categoryId: 'gone-cat', status: 'completed', deadline: '2027-03-01T00:00:00.000Z', order: 1 }),
    goal({ id: 'd', title: 'Deleted', deletedAt: at }),
  ];
  const live = new Set(DEFAULT_GOAL_CATEGORIES.map((c) => c.id));
  const ids = (l: Goal[]) => l.map((g) => g.id);
  it('filters by category, status, priority and search (including milestone titles), hiding deleted goals', () => {
    expect(ids(filterGoals(goals, {}, live))).toEqual(['a', 'b', 'c']);
    expect(ids(filterGoals(goals, { categoryId: 'gcat-health' }, live))).toEqual(['a']);
    expect(ids(filterGoals(goals, { categoryId: 'uncategorized' }, live))).toEqual(['c']);
    expect(ids(filterGoals(goals, { status: 'completed' }, live))).toEqual(['c']);
    expect(ids(filterGoals(goals, { priority: 'low' }, live))).toEqual(['b']);
    expect(ids(filterGoals(goals, { search: 'SAVINGS' }, live))).toEqual(['b']);
  });
  it('sorts by deadline, priority, title, manual order and progress', () => {
    const l = goals.slice(0, 3);
    expect(ids(sortGoals(l, 'deadline', () => 0))).toEqual(['b', 'c', 'a']);
    expect(ids(sortGoals(l, 'priority', () => 0))).toEqual(['a', 'c', 'b']);
    expect(ids(sortGoals(l, 'title', () => 0))).toEqual(['c', 'a', 'b']);
    expect(ids(sortGoals(l, 'manual', () => 0))).toEqual(['b', 'c', 'a']);
    expect(ids(sortGoals(l, 'progress', (g) => ({ a: 10, b: 90, c: 50 })[g.id as 'a']))).toEqual(['b', 'c', 'a']);
  });
});

describe('v1 → v2 migration', () => {
  const v1 = JSON.parse(JSON.stringify(fixture));
  const r = migrateAndValidate(v1, at);
  it('upgrades to the current schema without dropping anything', () => {
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(2);
    expect(r).toMatchObject({ migrated: true, repaired: false, newerVersion: false, fromVersion: 1, dropped: [] });
    expect(r.data.schemaVersion).toBe(SCHEMA_VERSION);
    expect(r.data.goalCategories).toHaveLength(6);
    expect([r.data.goals.length, r.data.tasks.length, r.data.habits.length, r.data.notes.length, r.data.categories.length]).toEqual([3, 1, 1, 1, 4]);
  });
  it('keeps every v1 goal field exactly, including unknown ones', () => {
    for (const old of v1.goals) {
      const now2 = r.data.goals.find((g) => g.id === old.id)!;
      for (const [k, v] of Object.entries(old)) expect(now2[k], `${old.id}.${k}`).toEqual(v);
    }
    expect(r.data.goals[1].someFutureField).toEqual({ keep: 'me' });
    expect(r.data.tasks[0]).toEqual(v1.tasks[0]);
    expect(r.data.habits[0]).toEqual(v1.habits[0]);
    expect(r.data.notes[0]).toEqual(v1.notes[0]);
  });
  it('maps goals into categories, adds priority and order, and logs what it did', () => {
    const byId = Object.fromEntries(r.data.goals.map((g) => [g.id, g]));
    expect(byId['g-portfolio']).toMatchObject({ categoryId: 'gcat-career', priority: 'medium', order: 0 });
    expect(byId['g-ielts']).toMatchObject({ categoryId: 'gcat-learning', order: 1 });
    expect(byId['g-misc']).toMatchObject({ categoryId: FALLBACK_GOAL_CATEGORY_ID, order: 2 });
    expect(r.data.migrationLog?.at(-1)).toMatchObject({ from: 1, to: SCHEMA_VERSION, at });
    expect(r.data.migrationLog?.at(-1)?.notes.filter((n) => n.startsWith('Goal '))).toHaveLength(3);
  });
  it('keeps v1 progress for milestone goals, now also counting linked tasks', () => {
    const g = r.data.goals[0];
    expect(goalProgress(g, now, [])).toBe(50); // 1 of 2 milestones, same as v1
    expect(Math.round(goalProgress(g, now, r.data.tasks))).toBe(33); // + open general task
  });
  it('is idempotent and keeps unknown top-level keys', () => {
    const again = migrateAndValidate(JSON.parse(JSON.stringify({ ...r.data, futureCollection: [1, 2] })), at);
    expect(again.migrated).toBe(false);
    expect(again.data.goals).toEqual(r.data.goals);
    expect((again.data as Record<string, unknown>).futureCollection).toEqual([1, 2]);
  });
  it('quarantines invalid items instead of losing them silently', () => {
    const broken = JSON.parse(JSON.stringify(fixture));
    broken.notes.push({ id: 'bad', title: 1 });
    const res = migrateAndValidate(broken, at);
    expect(res.repaired).toBe(true);
    expect(res.data.notes).toHaveLength(1);
    expect(res.data.goals).toHaveLength(3);
    expect(res.dropped).toHaveLength(1);
    expect(res.dropped[0]).toMatchObject({ collection: 'notes', item: { id: 'bad', title: 1 } });
  });
  it('flags data from a newer version instead of downgrading it', () => {
    const res = migrateAndValidate({ ...r.data, schemaVersion: 99, journal: [{ id: 'j' }] }, at);
    expect(res.newerVersion).toBe(true);
    expect((res.data as Record<string, unknown>).journal).toEqual([{ id: 'j' }]);
  });
  it('upgrades version-less (v0) documents all the way', () => {
    const res = migrateAndValidate({ goals: [{ ...v1.goals[2] }] }, at);
    expect(res.data.schemaVersion).toBe(SCHEMA_VERSION);
    expect(res.data.goals[0].categoryId).toBe(FALLBACK_GOAL_CATEGORY_ID);
    expect(res.data.goalCategories).toHaveLength(6);
  });
});

describe('category guessing', () => {
  it.each([
    ['Get promoted at work', 'gcat-career'], ['Pass the IELTS exam', 'gcat-learning'], ['Lose 5kg and sleep better', 'gcat-health'],
    ['Volunteer at church', 'gcat-faith'], ['Pay off debt', 'gcat-finance'], ['Be more patient', 'gcat-growth'],
  ])('%s → %s', (title, id) => expect(guessGoalCategory({ title }).categoryId).toBe(id));
});
