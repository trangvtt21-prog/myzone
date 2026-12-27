import { Emo } from '../components/Emo';
import { Archive, ArchiveRestore, ArrowDown, ArrowUp, CheckCircle2, Flag, FolderCog, GitBranch, Pencil, Plus, RotateCcw, Search, Trash2, Undo2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { formatDay } from '@shared/logic/dates';
import { addDaysKey, fromWallInput, toWallInput, weekdayOfKey } from '@shared/logic/tz';
import { countdown, filterGoals, sortGoals, type GoalFilter, type GoalSort } from '@shared/logic/goals';
import { goalStanding, isNumberGoal, monthsBetween } from '@shared/logic/growth';
import { GOAL_PERIODS, PRIORITIES } from '@shared/schema';
import type { Goal, GoalCategory, GoalPeriod, Milestone, PastelColor, Priority } from '@shared/types';
import { Countdown } from '../components/Countdown';
import { toast } from '../components/Toast';
import {
  Button, Card, CheckButton, ColorPicker, ConfirmDialog, EmojiPicker, EmptyState, Field, IconButton, Modal,
  ProgressBar, ProgressRing, Segmented, Switch, cx, tint,
} from '../components/ui';
import { GoalsNav, QuickProgress, StatusBadge } from '../components/goals/GoalBits';
import { HabitLinks, parseNum, PlanEditor, planDraft, readPlan, type LinkDraft } from '../components/goals/GoalPlanFields';
import { useParentChoices } from '../components/goals/GoalFamily';
import { newGoal, newGoalCategory, newMilestone } from '../factories';
import { useGrowthCtx, useNow } from '../hooks/useNow';
import { useOpenParam } from '../hooks/useOpenParam';
import { withUnit } from '../lib/fmt';
import { GoalsArt } from '../illustrations/cosmos';
import { useData, useDispatch } from '../store/useAppStore';

type StatusFilter = Goal['status'] | 'all';

/** Live goal categories in their display order, plus a lookup that also knows deleted ones. */
export function useGoalCategories() {
  const { goalCategories } = useData();
  return useMemo(() => {
    const live = goalCategories.filter((c) => !c.deletedAt).sort((a, b) => a.order - b.order);
    return { live, liveIds: new Set(live.map((c) => c.id)), byId: new Map(goalCategories.map((c) => [c.id, c])) };
  }, [goalCategories]);
}

export function CategoryChip({ category }: { category?: GoalCategory }) {
  if (!category || category.deletedAt) return <span className="chip">Uncategorized</span>;
  return <span className={cx('chip', tint(category.color))}>{category.icon} {category.name}</span>;
}

/** Undo-able goal delete used by the list and the detail page. */
export function useDeleteGoal() {
  const dispatch = useDispatch();
  return (g: Goal) => {
    dispatch({ type: 'goal/delete', id: g.id });
    toast(`“${g.title}” moved to Recently deleted`, { actionLabel: 'Undo', onAction: () => dispatch({ type: 'goal/restore', id: g.id }), duration: 7000 });
  };
}

export function GoalsPage() {
  const { goals, tasks } = useData();
  const dispatch = useDispatch();
  const cats = useGoalCategories();
  const now = useNow();
  const deleteGoal = useDeleteGoal();
  const [status, setStatus] = useState<StatusFilter>('active');
  const [categoryId, setCategoryId] = useState<string>('all');
  const [priority, setPriority] = useState<Priority | 'all'>('all');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<GoalSort>('deadline');
  const [editing, setEditing] = useState<Goal | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Goal | null>(null);
  const [managing, setManaging] = useState(false);
  const [showBin, setShowBin] = useState(false);
  const [period, setPeriod] = useState<GoalPeriod | 'all'>('all');
  useOpenParam('new', () => setEditing('new'));

  const filter: GoalFilter = { status, categoryId, priority, search };
  const progressOf = (g: Goal) => countdown(g, now, tasks).progress;
  const list = sortGoals(filterGoals(goals, filter, cats.liveIds).filter((g) => period === 'all' || g.period === period), sort, progressOf);
  const uncategorized = filterGoals(goals, { ...filter, categoryId: 'uncategorized' }, cats.liveIds);
  const countIn = (id: string) => filterGoals(goals, { status, categoryId: id }, cats.liveIds).length;

  // Group by category when showing everything, in category order.
  const groups: { key: string; category?: GoalCategory; goals: Goal[] }[] = categoryId === 'all'
    ? [
      ...cats.live.map((c) => ({ key: c.id, category: c, goals: list.filter((g) => g.categoryId === c.id) })),
      { key: 'uncategorized', goals: list.filter((g) => !cats.liveIds.has(g.categoryId)) },
    ].filter((gr) => gr.goals.length > 0)
    : [{ key: categoryId, category: cats.byId.get(categoryId), goals: list }];

  // Manual order: swap with the neighbour shown in the same group, then renumber all goals.
  const move = (g: Goal, group: Goal[], dir: -1 | 1) => {
    const i = group.findIndex((x) => x.id === g.id);
    const other = group[i + dir];
    if (!other) return;
    const all = sortGoals(goals, 'manual', progressOf).map((x) => x.id);
    const a = all.indexOf(g.id);
    const b = all.indexOf(other.id);
    [all[a], all[b]] = [all[b], all[a]];
    dispatch({ type: 'goal/reorder', ids: all });
  };

  const binCount = goals.filter((g) => g.deletedAt).length + cats.byId.size - cats.live.length;

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1>Goals <Emo /></h1>
          <p>Big ones, small ones, and the steps between them.</p>
        </div>
        <div className="row wrap">
          <Button variant="ghost" onClick={() => setManaging(true)}><FolderCog size={16} /> Categories</Button>
          <Button onClick={() => setEditing('new')}><Plus size={16} /> New goal</Button>
        </div>
      </div>

      <GoalsNav />

      <div className="category-tabs" role="tablist" aria-label="Goal category">
        <button type="button" role="tab" aria-selected={categoryId === 'all'} className={cx('cat-tab', categoryId === 'all' && 'active')} onClick={() => setCategoryId('all')}>
          All <span className="count">{filterGoals(goals, { status }, cats.liveIds).length}</span>
        </button>
        {cats.live.map((c) => (
          <button key={c.id} type="button" role="tab" aria-selected={categoryId === c.id} className={cx('cat-tab', tint(c.color), categoryId === c.id && 'active')} onClick={() => setCategoryId(c.id)}>
            {c.icon} {c.name} <span className="count">{countIn(c.id)}</span>
          </button>
        ))}
        {(uncategorized.length > 0 || categoryId === 'uncategorized') && (
          <button type="button" role="tab" aria-selected={categoryId === 'uncategorized'} className={cx('cat-tab', categoryId === 'uncategorized' && 'active')} onClick={() => setCategoryId('uncategorized')}>
            Uncategorized <span className="count">{filterGoals(goals, { status, categoryId: 'uncategorized' }, cats.liveIds).length}</span>
          </button>
        )}
      </div>

      <Card className="goal-toolbar">
        <div className="search-box">
          <Search size={15} />
          <input className="input" type="search" aria-label="Search goals" placeholder="Search goals and milestones…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Segmented label="Goal status" value={status} onChange={setStatus} options={[
          { value: 'active', label: 'Active' }, { value: 'completed', label: 'Completed' }, { value: 'archived', label: 'Archived' }, { value: 'all', label: 'All' },
        ]} />
        <select className="select" aria-label="Priority filter" value={priority} onChange={(e) => setPriority(e.target.value as Priority | 'all')}>
          <option value="all">Any priority</option>
          {PRIORITIES.map((p) => <option key={p} value={p}>{cap(p)} priority</option>)}
        </select>
        <select className="select" aria-label="Period filter" value={period} onChange={(e) => setPeriod(e.target.value as GoalPeriod | 'all')}>
          <option value="all">Any period</option>
          {GOAL_PERIODS.map((p) => <option key={p} value={p}>{PERIOD_LABEL[p]}</option>)}
        </select>
        <select className="select" aria-label="Sort goals" value={sort} onChange={(e) => setSort(e.target.value as GoalSort)}>
          <option value="deadline">Sort: deadline</option>
          <option value="progress">Sort: progress</option>
          <option value="priority">Sort: priority</option>
          <option value="title">Sort: name</option>
          <option value="created">Sort: newest</option>
          <option value="manual">Sort: my order</option>
        </select>
      </Card>

      {list.length === 0 ? (
        <Card>
          <EmptyState art={<GoalsArt />} title={search || priority !== 'all' || period !== 'all' ? 'No goals match' : status === 'active' ? 'No goals here yet' : `No ${status} goals`}
            text={search || priority !== 'all' || period !== 'all' ? 'Try another search or filter.' : status === 'active' ? 'Set a goal and start the countdown.' : undefined}
            action={status === 'active' && !search ? <Button onClick={() => setEditing('new')}><Plus size={16} /> Create a goal</Button> : undefined} />
        </Card>
      ) : (
        groups.map((gr) => (
          <section key={gr.key} className="goal-group" aria-label={gr.category?.name ?? 'Uncategorized'}>
            {categoryId === 'all' && <h2 className="group-title"><CategoryChip category={gr.category} /> <span className="muted">{gr.goals.length}</span></h2>}
            <div className="grid grid-auto">
              {gr.goals.map((g, i) => (
                <GoalCard key={g.id} goal={g} category={cats.byId.get(g.categoryId)}
                  onEdit={() => setEditing(g)} onDelete={() => setDeleting(g)}
                  reorder={sort === 'manual' ? { up: i > 0 ? () => move(g, gr.goals, -1) : undefined, down: i < gr.goals.length - 1 ? () => move(g, gr.goals, 1) : undefined } : undefined} />
              ))}
            </div>
          </section>
        ))
      )}

      <div className="row" style={{ justifyContent: 'center' }}>
        <Button variant="ghost" size="sm" onClick={() => setShowBin(true)}><Trash2 size={14} /> Recently deleted ({binCount})</Button>
      </div>

      <GoalFormModal goal={editing === 'new' ? null : editing} open={editing !== null} onClose={() => setEditing(null)}
        defaultCategoryId={categoryId !== 'all' && categoryId !== 'uncategorized' ? categoryId : undefined} />
      <ConfirmDialog open={!!deleting} title="Delete goal?" confirmLabel="Move to Recently deleted"
        message={<>“{deleting?.title}” goes to Recently deleted with its milestones. Linked tasks stay in your to-do list. You can restore it any time.</>}
        onCancel={() => setDeleting(null)}
        onConfirm={() => { if (deleting) deleteGoal(deleting); setDeleting(null); }} />
      <CategoryManager open={managing} onClose={() => setManaging(false)} />
      <RecentlyDeleted open={showBin} onClose={() => setShowBin(false)} />
    </div>
  );
}

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

export function GoalCard({ goal, category, onEdit, onDelete, reorder }: {
  goal: Goal; category?: GoalCategory; onEdit: () => void; onDelete: () => void;
  reorder?: { up?: () => void; down?: () => void };
}) {
  const dispatch = useDispatch();
  const data = useData();
  const { tasks } = data;
  const ctx = useGrowthCtx();
  const now = useNow();
  const navigate = useNavigate();
  const cd = countdown(goal, now, tasks);
  const live = goal.milestones.filter((m) => !m.deletedAt);
  const parent = goal.parentId ? data.goals.find((g) => g.id === goal.parentId) : undefined;
  const children = data.goals.filter((g) => g.parentId === goal.id && !g.deletedAt).length;
  const setStatus = (status: Goal['status']) => {
    dispatch({ type: 'goal/setStatus', id: goal.id, status });
    if (status === 'completed') toast(`“${goal.title}” completed`);
  };

  return (
    <Card color={goal.color} hoverable className="goal-card stack" data-goal-id={goal.id}>
      <div className="row" style={{ alignItems: 'flex-start' }}>
        <div className="goal-emoji">{goal.emoji ?? '🎯'}</div>
        <div className="grow" style={{ minWidth: 0 }}>
          <h3 className="clamp-2" title={goal.title}><Link to={`/goals/${goal.id}`} className="goal-link">{goal.title}</Link></h3>
          <div className="goal-dates">{formatDay(goal.startDate, { ...DAY, timeZone: ctx.tz })} to {formatDay(goal.deadline, { ...DAY, timeZone: ctx.tz })}</div>
        </div>
      </div>
      <div className="item-meta">
        <StatusBadge standing={goalStanding(goal, data, ctx)} />
        {goal.period && <span className="chip">{PERIOD_LABEL[goal.period]}</span>}
        <CategoryChip category={category} />
        {parent && !parent.deletedAt && <Link to={`/goals/${parent.id}`} className="goal-link"><GitBranch size={12} aria-hidden /> {parent.title}</Link>}
        {children > 0 && <span><GitBranch size={12} aria-hidden /> {children} smaller {children === 1 ? 'goal' : 'goals'}</span>}
        {goal.priority !== 'medium' && <span className={cx('priority', goal.priority)}>{goal.priority} priority</span>}
        {live.length > 0 && <span><Flag size={12} aria-hidden /> {live.filter((m) => m.done).length}/{live.length} milestones</span>}
      </div>
      {goal.description && <p className="soft clamp-2" style={{ fontSize: 13.5 }}>{goal.description}</p>}

      <div className="row-between">
        <Countdown goal={goal} />
        <ProgressRing value={cd.progress} color={goal.color} size={62} />
      </div>

      <div>
        <div className="row-between" style={{ fontSize: 12.5, marginBottom: 6 }}>
          <span className="muted">{progressLabel(goal)}</span>
          <strong>{cd.progress}%</strong>
        </div>
        <ProgressBar value={cd.progress} color={goal.color} />
      </div>

      <QuickProgress goal={goal} compact />
      {goal.progressMode === 'manual' && !isNumberGoal(goal) && goal.status === 'active' && (
        <input type="range" min={0} max={100} step={5} value={goal.manualProgress} aria-label="Progress"
          onChange={(e) => dispatch({ type: 'goal/update', id: goal.id, patch: { manualProgress: Number(e.target.value) } })} />
      )}

      {live.length > 0 && (
        <div>
          {live.slice(0, 4).map((m) => (
            <div key={m.id} className={cx('milestone', m.done && 'done')}>
              <CheckButton checked={m.done} label={m.title} color={goal.color} onChange={() => dispatch({ type: 'goal/toggleMilestone', id: goal.id, milestoneId: m.id })} />
              <span>{m.title}</span>
            </div>
          ))}
          {live.length > 4 && <Link to={`/goals/${goal.id}`} className="muted" style={{ fontSize: 12.5 }}>+ {live.length - 4} more</Link>}
        </div>
      )}

      <div className="row" style={{ justifyContent: 'flex-end', gap: 2 }}>
        {reorder && <>
          <IconButton label="Move up" disabled={!reorder.up} onClick={reorder.up}><ArrowUp size={16} /></IconButton>
          <IconButton label="Move down" disabled={!reorder.down} onClick={reorder.down}><ArrowDown size={16} /></IconButton>
        </>}
        <Button variant="ghost" size="sm" onClick={() => navigate(`/goals/${goal.id}`)}>Open</Button>
        {goal.status === 'active' && !isNumberGoal(goal) && <Button variant="soft" size="sm" onClick={() => setStatus('completed')}><CheckCircle2 size={14} /> Complete</Button>}
        {goal.status === 'completed' && !isNumberGoal(goal) && <IconButton label="Mark active again" onClick={() => setStatus('active')}><RotateCcw size={16} /></IconButton>}
        {goal.status !== 'archived'
          ? <IconButton label="Archive" onClick={() => setStatus('archived')}><Archive size={16} /></IconButton>
          : <IconButton label="Restore" onClick={() => setStatus('active')}><ArchiveRestore size={16} /></IconButton>}
        <IconButton label="Edit goal" onClick={onEdit}><Pencil size={16} /></IconButton>
        <IconButton label="Delete goal" danger onClick={onDelete}><Trash2 size={16} /></IconButton>
      </div>
    </Card>
  );
}

export const PERIOD_LABEL: Record<GoalPeriod, string> = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly', quarterly: 'Quarterly', annual: 'Annual', custom: 'Custom', 'short-term': 'Short term', 'long-term': 'Long term' };

const DAY = { month: 'short', day: 'numeric', year: 'numeric' } as const;

export const progressLabel = (g: Goal) =>
  isNumberGoal(g) ? `Recorded progress towards ${withUnit(g.target.value, g.target.unit)}` : g.progressMode === 'time' ? 'Time elapsed' : g.progressMode === 'manual' ? 'Your progress' : 'Milestones + tasks';

/** Start and end (as typed into the form) of the period that contains the day `from`. */
export function periodDates(period: GoalPeriod, from: string): { start: string; end: string } | null {
  if (period === 'custom') return null;
  const [y, m] = from.split('-').map(Number);
  const key = (year: number, month: number, day: number) => new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);
  const quarter = Math.floor((m - 1) / 3) * 3;
  const monday = addDaysKey(from, -((weekdayOfKey(from) + 6) % 7));
  const [start, end] = {
    daily: () => [from, from], weekly: () => [monday, addDaysKey(monday, 6)], monthly: () => [key(y, m - 1, 1), key(y, m, 0)],
    quarterly: () => [key(y, quarter, 1), key(y, quarter + 3, 0)], annual: () => [`${y}-01-01`, `${y}-12-31`],
    'short-term': () => [from, addDaysKey(from, 90)], 'long-term': () => [from, addDaysKey(from, 3 * 365)],
  }[period]();
  return { start: `${start}T00:00`, end: `${end}T23:59` };
}

export interface GoalDefaults { period?: GoalPeriod; year?: number; month?: string; parentId?: string }
type Measure = Goal['progressMode'] | 'number';

// ---------------- Goal form ----------------

export function GoalFormModal({ goal, open, onClose, defaultCategoryId, defaults }: { goal: Goal | null; open: boolean; onClose: () => void; defaultCategoryId?: string; defaults?: GoalDefaults }) {
  return open ? <GoalForm key={goal?.id ?? 'new'} goal={goal} onClose={onClose} defaultCategoryId={defaultCategoryId} defaults={defaults} /> : null;
}

function GoalForm({ goal, onClose, defaultCategoryId, defaults }: { goal: Goal | null; onClose: () => void; defaultCategoryId?: string; defaults?: GoalDefaults }) {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { goals } = useData();
  const cats = useGoalCategories();
  const { today, tz } = useGrowthCtx();
  const [title, setTitle] = useState(goal?.title ?? '');
  const [description, setDescription] = useState(goal?.description ?? '');
  const [emoji, setEmoji] = useState(goal?.emoji ?? '🎯');
  const [color, setColor] = useState<PastelColor>(goal?.color ?? 'pink');
  const [categoryId, setCategoryId] = useState(goal?.categoryId ?? defaultCategoryId ?? cats.live[0]?.id ?? '');
  const [priority, setPriority] = useState<Priority>(goal?.priority ?? 'medium');
  const [status, setStatus] = useState<Goal['status']>(goal?.status ?? 'active');
  const [period, setPeriod] = useState<GoalPeriod | ''>(goal ? goal.period ?? '' : defaults?.period ?? '');
  // A new goal for a chosen month or year starts with that period's dates.
  const [preset] = useState(() => (!goal && defaults?.period
    ? periodDates(defaults.period, defaults.month ? `${defaults.month}-15` : defaults.year ? `${defaults.year}-07-01` : today) : null));
  const [start, setStart] = useState(preset?.start ?? toWallInput(goal?.startDate ?? new Date().toISOString(), tz));
  const [deadline, setDeadline] = useState(() => {
    if (preset) return preset.end;
    return goal ? toWallInput(goal.deadline, tz) : `${addDaysKey(today, 30)}T18:00`;
  });
  const [mode, setMode] = useState<Measure>(goal ? (isNumberGoal(goal) ? 'number' : goal.progressMode) : defaults?.period === 'annual' || defaults?.period === 'monthly' ? 'number' : 'milestones');
  const [target, setTarget] = useState(goal?.target ? String(goal.target.value) : '');
  const [unit, setUnit] = useState(goal?.target?.unit ?? '');
  const [plan, setPlan] = useState(() => planDraft(goal));
  const parents = useParentChoices(goal);
  const [parentId, setParentId] = useState(goal?.parentId ?? defaults?.parentId ?? '');
  const [links, setLinks] = useState<LinkDraft>(() => (goal?.habitLinks ?? []).map((l) => ({ habitId: l.habitId, perCheckIn: String(l.perCheckIn) })));
  const months = start && deadline && deadline > start ? monthsBetween(start.slice(0, 7), deadline.slice(0, 7)) : [];
  const targetNumber = mode === 'number' ? parseNum(target) : 100;
  const choosePeriod = (p: GoalPeriod | '') => {
    setPeriod(p);
    // Suggest matching dates for a new goal; an existing goal keeps the dates it has.
    const d = !goal && p ? periodDates(p, start ? start.slice(0, 10) : today) : null;
    if (d) { setStart(d.start); setDeadline(d.end); }
  };
  const [milestones, setMilestones] = useState<Milestone[]>([]);
  const [newMs, setNewMs] = useState('');
  const [pinned, setPinned] = useState(goal?.pinnedToWidget ?? true);
  const [error, setError] = useState('');

  const addMilestone = () => {
    const t = newMs.trim();
    if (!t) return;
    setMilestones((m) => [...m, newMilestone({ title: t })]);
    setNewMs('');
  };

  const save = () => {
    if (!title.trim()) return setError('Please give your goal a name.');
    if (!categoryId) return setError('Please choose a category.');
    if (!start || !deadline) return setError('Please choose a start date and a deadline.');
    if (new Date(deadline) <= new Date(start)) return setError('The deadline must be after the start date.');
    const isNumber = mode === 'number';
    if (isNumber && (targetNumber === null || targetNumber <= 0)) return setError('Please enter a target number greater than 0.');
    const monthlyPlan = mode === 'time' ? [] : readPlan(plan, months);
    if (!monthlyPlan) return setError('Monthly targets must be numbers of 0 or more.');
    const habitLinks = isNumber ? links.map((l) => ({ habitId: l.habitId, perCheckIn: parseNum(l.perCheckIn) ?? 0 })) : [];
    if (habitLinks.some((l) => l.perCheckIn <= 0)) return setError('Each linked habit needs an amount greater than 0.');
    const fields = {
      title: title.trim(),
      description: description.trim() || undefined,
      emoji,
      color,
      categoryId,
      priority,
      startDate: fromWallInput(start, tz),
      deadline: fromWallInput(deadline, tz),
      progressMode: isNumber ? 'manual' as const : mode,
      pinnedToWidget: pinned,
    };
    const parent = parents.some((g) => g.id === parentId) ? parentId : '';
    if (goal) {
      dispatch({ type: 'goal/update', id: goal.id, patch: {
        ...fields, description: fields.description ?? null, period: period || null, parentId: parent || null, measure: isNumber ? 'number' : null,
        // The target and the recorded entries are kept if you switch to another way of measuring.
        ...(isNumber ? { target: { value: targetNumber!, unit: unit.trim() }, habitLinks: habitLinks.length ? habitLinks : null } : {}),
        ...(mode !== 'time' ? { monthlyPlan: monthlyPlan.length ? monthlyPlan : null } : {}),
      } });
      if (status !== goal.status) dispatch({ type: 'goal/setStatus', id: goal.id, status });
      toast('Goal updated');
      onClose();
    } else {
      const order = Math.max(-1, ...goals.map((g) => g.order)) + 1;
      const created = newGoal({
        ...fields, status, order, milestones, ...(period ? { period } : {}), ...(parent ? { parentId: parent } : {}), ...(monthlyPlan.length ? { monthlyPlan } : {}),
        ...(isNumber ? { measure: 'number' as const, target: { value: targetNumber!, unit: unit.trim() }, ...(habitLinks.length ? { habitLinks } : {}) } : {}),
      });
      dispatch({ type: 'goal/add', goal: created });
      toast('Goal created', { actionLabel: 'Open', onAction: () => navigate(`/goals/${created.id}`) });
      onClose();
    }
  };

  return (
    <Modal open onClose={onClose} title={goal ? 'Edit goal' : 'New goal'} footer={<>
      <Button variant="ghost" onClick={onClose}>Cancel</Button>
      <Button onClick={save}>{goal ? 'Save changes' : 'Create goal'}</Button>
    </>}>
      <form className="form-grid" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Field label="Goal name" className="full" htmlFor="goal-title">
          <input id="goal-title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Finish my portfolio" maxLength={200} />
        </Field>
        <Field label="Description (optional)" className="full" htmlFor="goal-desc">
          <textarea id="goal-desc" className="textarea" style={{ minHeight: 60 }} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} placeholder="Why does this matter to you?" />
        </Field>
        <Field label="Category" htmlFor="goal-category">
          <select id="goal-category" className="select" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            {cats.live.map((c) => <option key={c.id} value={c.id}>{c.icon} {c.name}</option>)}
            {goal && !cats.liveIds.has(goal.categoryId) && <option value={goal.categoryId}>Uncategorized (deleted category)</option>}
          </select>
        </Field>
        <Field label="Priority" htmlFor="goal-priority">
          <select id="goal-priority" className="select" value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
            {PRIORITIES.map((p) => <option key={p} value={p}>{cap(p)}</option>)}
          </select>
        </Field>
        <Field label="Period" htmlFor="goal-period">
          <select id="goal-period" className="select" value={period} onChange={(e) => choosePeriod(e.target.value as GoalPeriod | '')}>
            <option value="">No set period</option>
            {GOAL_PERIODS.map((p) => <option key={p} value={p}>{PERIOD_LABEL[p]}</option>)}
          </select>
        </Field>
        <Field label="Part of a larger goal" htmlFor="goal-parent">
          <select id="goal-parent" className="select" value={parentId} onChange={(e) => setParentId(e.target.value)}>
            <option value="">No, it stands alone</option>
            {parents.map((g) => <option key={g.id} value={g.id}>{g.emoji} {g.title}</option>)}
          </select>
        </Field>
        <Field label="Start" htmlFor="goal-start">
          <input id="goal-start" type="datetime-local" className="input" value={start} onChange={(e) => setStart(e.target.value)} />
        </Field>
        <Field label="Deadline" htmlFor="goal-deadline">
          <input id="goal-deadline" type="datetime-local" className="input" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
        </Field>
        <Field label="Status" htmlFor="goal-status">
          <select id="goal-status" className="select" value={status} onChange={(e) => setStatus(e.target.value as Goal['status'])}>
            <option value="active">Active</option>
            <option value="completed">Completed</option>
            <option value="archived">Archived</option>
          </select>
        </Field>
        <div className="field">
          <span className="field-label">Show in floating widget</span>
          <Switch checked={pinned} onChange={setPinned} label="Show in widget" />
        </div>
        <div className="field full">
          <span className="field-label">Progress is measured by</span>
          <Segmented label="Progress mode" value={mode} onChange={setMode} options={[
            { value: 'number', label: 'A number' },
            { value: 'milestones', label: 'Milestones + tasks' },
            { value: 'time', label: 'Time elapsed' },
            { value: 'manual', label: 'Manual %' },
          ]} />
          {mode === 'milestones' && <p className="muted" style={{ fontSize: 12.5, marginTop: 6 }}>Each milestone counts by its weight: ticked = 100%, otherwise the share of its tasks that are done.</p>}
          {mode === 'number' && <p className="muted" style={{ fontSize: 12.5, marginTop: 6 }}>For goals you can count, like books, kilometres or savings. It completes itself when the total reaches the target. Milestones are kept as steps and do not add to the number.</p>}
          {mode === 'time' && <p className="muted" style={{ fontSize: 12.5, marginTop: 6 }}>A countdown: it fills up as time passes, so reports show it apart from achievements.</p>}
        </div>
        {mode === 'number' && <>
          <Field label="Target" htmlFor="goal-target"><input id="goal-target" className="input" inputMode="decimal" autoComplete="off" value={target} onChange={(e) => setTarget(e.target.value)} placeholder="e.g. 24" /></Field>
          <Field label="Unit" htmlFor="goal-unit"><input id="goal-unit" className="input" value={unit} maxLength={40} onChange={(e) => setUnit(e.target.value)} placeholder="e.g. books, km, hours" /></Field>
        </>}
        {mode !== 'time' && months.length > 1 && (
          <details className="full plan-details" open={Object.keys(plan).length > 0 || period === 'annual'}>
            <summary>Monthly plan (optional){mode !== 'number' && ', in % of the goal'}</summary>
            <PlanEditor months={months} draft={plan} onChange={setPlan} target={targetNumber} unit={mode === 'number' ? unit.trim() : '%'} />
          </details>
        )}
        {mode === 'number' && (
          <details className="full plan-details" open={links.length > 0}>
            <summary>Habits that add to the number (optional)</summary>
            <HabitLinks value={links} onChange={setLinks} unit={unit.trim()} />
          </details>
        )}
        {!goal && (
          <div className="field full">
            <span className="field-label">First milestones (optional, you can add tasks to them on the goal page)</span>
            {milestones.map((m) => (
              <div className="row" key={m.id}>
                <input className="input" value={m.title} aria-label="Milestone" onChange={(e) => setMilestones((list) => list.map((x) => (x.id === m.id ? { ...x, title: e.target.value } : x)))} />
                <IconButton label="Remove milestone" danger onClick={() => setMilestones((list) => list.filter((x) => x.id !== m.id))}><Trash2 size={15} /></IconButton>
              </div>
            ))}
            <div className="row">
              <input className="input" value={newMs} placeholder="Add a milestone…" aria-label="New milestone" onChange={(e) => setNewMs(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addMilestone(); } }} />
              <Button variant="soft" onClick={addMilestone}><Plus size={15} /> Add</Button>
            </div>
          </div>
        )}
        <div className="field full">
          <span className="field-label">Emoji</span>
          <EmojiPicker value={emoji} onChange={setEmoji} />
        </div>
        <div className="field full">
          <span className="field-label">Color</span>
          <ColorPicker value={color} onChange={setColor} />
        </div>
        {error && <p className="error-text full" role="alert">{error}</p>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

// ---------------- Category manager ----------------

function CategoryManager({ open, onClose }: { open: boolean; onClose: () => void }) {
  const dispatch = useDispatch();
  const { goals } = useData();
  const cats = useGoalCategories();
  const [name, setName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  if (!open) return null;

  const add = () => {
    const n = name.trim();
    if (!n) return;
    const order = Math.max(-1, ...cats.live.map((c) => c.order)) + 1;
    dispatch({ type: 'goalCategory/add', category: newGoalCategory({ name: n, order, icon: '✨' }) });
    setName('');
  };
  const move = (i: number, dir: -1 | 1) => {
    const ids = cats.live.map((c) => c.id);
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    dispatch({ type: 'goalCategory/reorder', ids });
  };
  const remove = (c: GoalCategory) => {
    dispatch({ type: 'goalCategory/delete', id: c.id });
    toast(`Category “${c.name}” deleted`, { actionLabel: 'Undo', onAction: () => dispatch({ type: 'goalCategory/restore', id: c.id }), duration: 7000 });
  };

  return (
    <Modal open onClose={onClose} title="Goal categories" footer={<Button onClick={onClose}>Done</Button>}>
      <div className="stack">
        <p className="muted" style={{ fontSize: 13 }}>Deleting a category keeps its goals. They show as Uncategorized until you restore the category or move them.</p>
        <div className="list" role="list" aria-label="Categories">
          {cats.live.map((c, i) => {
            const count = goals.filter((g) => g.categoryId === c.id && !g.deletedAt).length;
            return (
              <div key={c.id} role="listitem" className="list-item">
                {editingId === c.id ? (
                  <CategoryEditor category={c} onDone={() => setEditingId(null)} />
                ) : (
                  <>
                    <span className={cx('chip', tint(c.color))} style={{ fontSize: 16 }}>{c.icon ?? '✨'}</span>
                    <div className="grow"><div className="item-title">{c.name}</div><div className="item-meta">{count} {count === 1 ? 'goal' : 'goals'}</div></div>
                    <IconButton label={`Move ${c.name} up`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={15} /></IconButton>
                    <IconButton label={`Move ${c.name} down`} disabled={i === cats.live.length - 1} onClick={() => move(i, 1)}><ArrowDown size={15} /></IconButton>
                    <IconButton label={`Edit ${c.name}`} onClick={() => setEditingId(c.id)}><Pencil size={15} /></IconButton>
                    <IconButton label={`Delete ${c.name}`} danger disabled={cats.live.length <= 1} onClick={() => remove(c)}><Trash2 size={15} /></IconButton>
                  </>
                )}
              </div>
            );
          })}
        </div>
        <form className="row" onSubmit={(e) => { e.preventDefault(); add(); }}>
          <input className="input" aria-label="New category name" placeholder="New category, e.g. Travel" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          <Button type="submit" variant="soft"><Plus size={15} /> Add</Button>
        </form>
      </div>
    </Modal>
  );
}

function CategoryEditor({ category, onDone }: { category: GoalCategory; onDone: () => void }) {
  const dispatch = useDispatch();
  const [name, setName] = useState(category.name);
  const [icon, setIcon] = useState(category.icon ?? '');
  const [color, setColor] = useState<PastelColor>(category.color);
  const save = () => {
    if (!name.trim()) return;
    dispatch({ type: 'goalCategory/update', id: category.id, patch: { name: name.trim(), icon: icon.trim() || null, color } });
    onDone();
  };
  return (
    <form className="stack grow" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <div className="row">
        <input className="input" style={{ width: 64 }} aria-label="Category icon" value={icon} maxLength={16} onChange={(e) => setIcon(e.target.value)} />
        <input className="input" aria-label="Category name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="row-between">
        <ColorPicker value={color} onChange={setColor} />
        <div className="row"><Button variant="ghost" size="sm" onClick={onDone}>Cancel</Button><Button size="sm" type="submit">Save</Button></div>
      </div>
    </form>
  );
}

// ---------------- Recently deleted ----------------

function RecentlyDeleted({ open, onClose }: { open: boolean; onClose: () => void }) {
  const dispatch = useDispatch();
  const { goals, goalCategories } = useData();
  const [purging, setPurging] = useState<{ kind: 'goal' | 'category'; id: string; name: string } | null>(null);
  if (!open) return null;
  const deletedGoals = goals.filter((g) => g.deletedAt).sort((a, b) => b.deletedAt!.localeCompare(a.deletedAt!));
  const deletedCats = goalCategories.filter((c) => c.deletedAt);
  const deletedMilestones = goals.filter((g) => !g.deletedAt).flatMap((g) => g.milestones.filter((m) => m.deletedAt).map((m) => ({ goal: g, m })));
  const empty = !deletedGoals.length && !deletedCats.length && !deletedMilestones.length;

  return (
    <Modal open onClose={onClose} title="Recently deleted" footer={<Button onClick={onClose}>Done</Button>}>
      {empty ? <p className="muted">Nothing here. Deleted goals, milestones and categories show up here so you can bring them back.</p> : (
        <div className="stack">
          {deletedGoals.length > 0 && <h3>Goals</h3>}
          {deletedGoals.map((g) => (
            <div key={g.id} className="list-item">
              <span>{g.emoji ?? '🎯'}</span>
              <div className="grow"><div className="item-title">{g.title}</div><div className="item-meta">Deleted {formatDay(g.deletedAt!)}</div></div>
              <Button variant="soft" size="sm" onClick={() => dispatch({ type: 'goal/restore', id: g.id })}><Undo2 size={14} /> Restore</Button>
              <IconButton label={`Delete ${g.title} forever`} danger onClick={() => setPurging({ kind: 'goal', id: g.id, name: g.title })}><Trash2 size={15} /></IconButton>
            </div>
          ))}
          {deletedMilestones.length > 0 && <h3>Milestones</h3>}
          {deletedMilestones.map(({ goal, m }) => (
            <div key={m.id} className="list-item">
              <Flag size={15} aria-hidden />
              <div className="grow"><div className="item-title">{m.title}</div><div className="item-meta">in {goal.title}</div></div>
              <Button variant="soft" size="sm" onClick={() => dispatch({ type: 'milestone/restore', goalId: goal.id, id: m.id })}><Undo2 size={14} /> Restore</Button>
              <IconButton label={`Delete ${m.title} forever`} danger onClick={() => dispatch({ type: 'milestone/purge', goalId: goal.id, id: m.id })}><Trash2 size={15} /></IconButton>
            </div>
          ))}
          {deletedCats.length > 0 && <h3>Categories</h3>}
          {deletedCats.map((c) => (
            <div key={c.id} className="list-item">
              <span>{c.icon ?? '✨'}</span>
              <div className="grow"><div className="item-title">{c.name}</div><div className="item-meta">{goals.filter((g) => g.categoryId === c.id).length} goals still point here</div></div>
              <Button variant="soft" size="sm" onClick={() => dispatch({ type: 'goalCategory/restore', id: c.id })}><Undo2 size={14} /> Restore</Button>
              <IconButton label={`Delete ${c.name} forever`} danger onClick={() => setPurging({ kind: 'category', id: c.id, name: c.name })}><Trash2 size={15} /></IconButton>
            </div>
          ))}
        </div>
      )}
      <ConfirmDialog open={!!purging} title="Delete forever?" confirmLabel="Delete forever"
        message={purging?.kind === 'goal'
          ? <>“{purging.name}” and its milestones will be removed for good. Its tasks stay in your to-do list.</>
          : <>“{purging?.name}” will be removed for good. Its goals move to Personal Growth (or your first category).</>}
        onCancel={() => setPurging(null)}
        onConfirm={() => {
          if (purging?.kind === 'goal') dispatch({ type: 'goal/purge', id: purging.id });
          if (purging?.kind === 'category') dispatch({ type: 'goalCategory/purge', id: purging.id });
          setPurging(null);
        }} />
    </Modal>
  );
}
