import { ArrowDown, ArrowRight, ArrowUp, CalendarDays, ChartColumn, CheckSquare, Flag, Flame, Gauge, ListTodo, Plus, Repeat2, SlidersHorizontal, Target } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { FALLBACK_CATEGORY_ID } from '@shared/defaults';
import { calendarItems, type CalItem } from '@shared/logic/calendar';
import { goalStanding, habitEligibleOn, habitStreaks } from '@shared/logic/growth';
import { MOON_NAMES, moonPhase } from '@shared/logic/moon';
import { combine, statistics, statRange } from '@shared/logic/statistics';
import { nextOrder, todaySummary } from '@shared/logic/tasks';
import { addDaysKey, instantToWall, todayKeyIn } from '@shared/logic/tz';
import { DASHBOARD_SECTIONS } from '@shared/schema';
import type { AppData, DashboardSection, Goal, Task } from '@shared/types';
import { HabitDots, WeekBars } from '../components/charts';
import { TimeLeft } from '../components/Countdown';
import { Emo } from '../components/Emo';
import { StatusBadge } from '../components/goals/GoalBits';
import { TaskForm } from '../components/tasks/TaskForm';
import { dueLabel, TaskRow } from '../components/tasks/TaskRow';
import { Button, Card, CheckButton, EmptyState, IconButton, Modal, ProgressBar, ProgressRing, Switch, cx, tint } from '../components/ui';
import { newTask } from '../factories';
import { useGrowthCtx, useNow } from '../hooks/useNow';
import { Constellation, GoalsArt, HabitsArt, MoonPhase, SkyLine, SpaceBody, Star, TasksArt } from '../illustrations/cosmos';
import { dayName, percent } from '../lib/fmt';
import { useAppStore, useData, useDispatch, useSettings } from '../store/useAppStore';
import { QUOTES } from './home/quotes';

export const SECTION_LABEL: Record<DashboardSection, string> = { stats: 'Quick stats', 'next-goal': 'Next goal', deadlines: 'Upcoming deadlines', tasks: 'Today’s tasks', habits: 'Habits today', week: 'This week' };

/** Saved order plus any section it does not name yet. */
const sectionOrder = (saved: DashboardSection[]) => [...new Set([...saved, ...DASHBOARD_SECTIONS])];

export function HomePage() {
  const { dashboard } = useSettings();
  const [customizing, setCustomizing] = useState(false);
  const shown = sectionOrder(dashboard.order).filter((s) => !dashboard.hidden.includes(s));
  return (
    <div className="page page-home">
      <Welcome onCustomize={() => setCustomizing(true)} />
      <div className="universe">{shown.map((s) => <Section key={s} name={s} />)}</div>
      {shown.length === 0 && <Card><EmptyState art={<GoalsArt />} title="Every section is hidden" action={<Button variant="soft" onClick={() => setCustomizing(true)}>Choose sections</Button>} /></Card>}
      {customizing && <Customize onClose={() => setCustomizing(false)} />}
    </div>
  );
}

function Section({ name }: { name: DashboardSection }) {
  switch (name) {
    case 'stats': return <QuickStats />;
    case 'next-goal': return <NextGoal />;
    case 'deadlines': return <Deadlines />;
    case 'tasks': return <TodayTasks />;
    case 'habits': return <TodayHabits />;
    case 'week': return <ThisWeek />;
  }
}

function Welcome({ onCustomize }: { onCustomize: () => void }) {
  const { displayName } = useSettings();
  const { today, tz } = useGrowthCtx();
  const hour = instantToWall(Math.floor(useNow() / 60_000) * 60_000, tz).hour;
  const hello = hour < 5 ? 'Good night' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const noon = Date.parse(`${today}T12:00:00Z`);
  const phase = moonPhase(noon);
  return (
    <section className="hero" aria-label="Welcome">
      <div className="hero-sky" aria-hidden="true">
        <SkyLine art="chart" /><SkyLine art="compass" /><Constellation figure="plough" />
        <SpaceBody body="saturn" /><SpaceBody body="planet" /><SpaceBody body="orb" /><SpaceBody body="jupiter" /><SpaceBody body="crescent" />
        <SkyLine art="hill" />
      </div>
      <div className="hero-text">
        <p className="hero-date">{dayName(today, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</p>
        <h1>{hello}{displayName ? `, ${displayName}` : ''}</h1>
        <p className="quote">{QUOTES[Math.floor(noon / 86_400_000) % QUOTES.length]}</p>
        <p className="hero-moon"><MoonPhase phase={phase} size={20} /> {MOON_NAMES[phase]}</p>
      </div>
      <button type="button" className="hero-edit" onClick={onCustomize}><SlidersHorizontal size={14} aria-hidden /> Customize</button>
    </section>
  );
}

const Panel = ({ name, title, icon, link, linkText = 'Open', children }: { name: DashboardSection; title: string; icon: ReactNode; link: string; linkText?: string; children: ReactNode }) => (
  <Card className={cx('panel', `panel-${name}`)}>
    <div className="card-title"><h2>{icon} {title}</h2><Link to={link} className="more-link">{linkText} <ArrowRight size={14} aria-hidden /></Link></div>
    {children}
  </Card>
);

const activeHabits = (data: AppData, ctx: { today: string; tz: string }) => data.habits.filter((h) => !h.archived && habitEligibleOn(h, ctx.today, ctx));

function useWeek() {
  const data = useData();
  const ctx = useGrowthCtx();
  const { weekStartsOn } = useSettings();
  return useMemo(() => statistics(data, statRange('week', ctx.today, weekStartsOn), ctx), [data, ctx, weekStartsOn]);
}

function QuickStats() {
  const data = useData();
  const ctx = useGrowthCtx();
  const week = useWeek();
  const t = todaySummary(data.tasks, ctx);
  const due = activeHabits(data, ctx);
  const done = due.filter((h) => h.checkIns.includes(ctx.today)).length;
  const habitRate = due.length ? Math.round((done / due.length) * 100) : null;
  const goals = data.goals.filter((g) => !g.deletedAt && g.status === 'active').length;
  const tiles: { label: string; value: string; sub: string; ring?: number | null; color: 'cream' | 'mint' | 'pink' | 'lavender' | 'blue'; icon: typeof Gauge; to: string }[] = [
    { label: 'Productivity today', value: percent(combine(t.rate, habitRate), 'No plans'), sub: 'Tasks and habits together', ring: combine(t.rate, habitRate), color: 'lavender', icon: Gauge, to: '/statistics?p=day' },
    { label: 'Tasks today', value: `${t.done}/${t.total}`, sub: t.overdue ? `${t.overdue} overdue` : t.left ? `${t.left} left` : t.total ? 'All done' : 'Nothing due', ring: t.rate, color: 'cream', icon: CheckSquare, to: '/tasks' },
    { label: 'Habits today', value: `${done}/${due.length}`, sub: due.length ? (done === due.length ? 'All checked in' : `${due.length - done} to go`) : 'None scheduled', ring: habitRate, color: 'mint', icon: Repeat2, to: '/habits' },
    { label: 'Active goals', value: String(goals), sub: goals ? 'In progress' : 'Set your first one', color: 'pink', icon: Target, to: '/goals' },
    { label: 'Habit consistency', value: percent(week.habits.rate, 'No data'), sub: 'This week so far', ring: week.habits.rate, color: 'blue', icon: Flame, to: '/statistics' },
  ];
  return (
    <div className="quick-stats panel-stats">
      {tiles.map(({ label, value, sub, ring, color, icon: Icon, to }) => (
        <Link key={label} to={to} className={cx('card quick-stat', tint(color))}>
          {ring === undefined ? <span className="stat-icon"><Icon size={19} strokeWidth={1.8} /></span> : <ProgressRing value={ring ?? 0} size={46} stroke={4}><Icon size={17} strokeWidth={1.8} aria-hidden /></ProgressRing>}
          <span><span className="stat-label">{label}</span><strong className="stat-value">{value}</strong><small>{sub}</small></span>
        </Link>
      ))}
    </div>
  );
}

function NextGoal() {
  const data = useData();
  const ctx = useGrowthCtx();
  const minute = Math.floor(useNow() / 60_000) * 60_000;
  const goal = data.goals.filter((g) => !g.deletedAt && g.status === 'active' && Date.parse(g.deadline) > minute).sort((a, b) => a.deadline.localeCompare(b.deadline))[0];
  const standing = goal && goalStanding(goal, data, ctx);
  return (
    <Panel name="next-goal" title="Next goal" icon={<Emo icon={Target} tone="purple" />} link="/goals" linkText="All goals">
      {!goal || !standing ? (
        <EmptyState compact art={<GoalsArt />} title="No goal on the horizon" text="Pick something worth moving toward." action={<Link to="/goals?new=1" className="btn btn-soft btn-sm"><Plus size={14} /> Add a goal</Link>} />
      ) : (
        <>
          <div className="next-goal">
            <div className="grow">
              <h3><Link to={`/goals/${goal.id}`} className="goal-link">{goal.emoji ?? '🎯'} {goal.title}</Link></h3>
              <div className="item-meta"><StatusBadge standing={standing} /><span><CalendarDays size={12} aria-hidden /> {new Date(goal.deadline).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: ctx.tz })}</span></div>
              <TimeLeft target={goal.deadline} color="lavender" />
              <div className="next-bar" aria-hidden="true"><ProgressBar value={standing.percent ?? 0} star /></div>
            </div>
            <ProgressRing value={standing.percent ?? 0} size={104} stroke={7} orbit><span className="ring-big">{percent(standing.percent)}</span></ProgressRing>
          </div>
          <NextSteps goal={goal} data={data} ctx={ctx} />
          <Link to={`/goals/${goal.id}`} className="btn btn-soft btn-sm next-open">Goal details <ArrowRight size={14} aria-hidden /></Link>
        </>
      )}
    </Panel>
  );
}

/** The three closest open steps of a goal: milestones, tasks and smaller goals. */
function NextSteps({ goal, data, ctx: { today, tz } }: { goal: Goal; data: AppData; ctx: { today: string; tz: string } }) {
  const steps = [
    ...goal.milestones.filter((m) => !m.done && !m.deletedAt).map((m) => ({ id: m.id, title: m.title, day: m.dueDate, kind: 'Milestone' })),
    ...data.tasks.filter((t) => t.goalId === goal.id && !t.completed).map((t) => ({ id: t.id, title: t.title, day: t.dueDate, kind: 'Task' })),
    ...data.goals.filter((g) => g.parentId === goal.id && !g.deletedAt && g.status === 'active').map((g) => ({ id: g.id, title: g.title, day: todayKeyIn(tz, Date.parse(g.deadline)), kind: 'Smaller goal' })),
  ].sort((a, b) => (a.day ?? '9').localeCompare(b.day ?? '9')).slice(0, 3);
  if (!steps.length) return null;
  return (
    <div className="next-steps">
      <h4>Next steps</h4>
      <ul>{steps.map((s) => <li key={s.id}><Star size={9} /><span className="grow truncate">{s.title}</span><span className="muted">{s.kind}{s.day && `, ${dueLabel(s.day, today).toLowerCase()}`}</span></li>)}</ul>
    </div>
  );
}

const DEADLINE_KIND: Partial<Record<CalItem['source'], string>> = { task: 'Task', goal: 'Goal', milestone: 'Milestone', internal: 'Event', external: 'Event' };
const itemRoute = (it: CalItem) => (it.source === 'task' ? `/tasks?open=${encodeURIComponent(it.refId)}` : it.goalId && it.source !== 'internal' ? `/goals/${it.goalId}` : `/calendar?date=${it.startKey}`);

function Deadlines() {
  const data = useData();
  const ctx = useGrowthCtx();
  const list = useMemo(() => {
    const late = calendarItems(data, addDaysKey(ctx.today, -60), addDaysKey(ctx.today, -1), ctx.tz).filter((i) => ['task', 'goal', 'milestone'].includes(i.source) && i.status === 'open');
    const next = calendarItems(data, ctx.today, addDaysKey(ctx.today, 14), ctx.tz).filter((i) => i.source !== 'habit' && i.status !== 'done' && i.status !== 'cancelled');
    return [...late, ...next].sort((a, b) => a.startKey.localeCompare(b.startKey) || (a.startMs ?? 0) - (b.startMs ?? 0));
  }, [data, ctx]);
  return (
    <Panel name="deadlines" title="Upcoming deadlines" icon={<Emo icon={Flag} tone="blue" />} link="/calendar" linkText="Calendar">
      {list.length === 0 ? <p className="muted panel-empty">Nothing due in the next two weeks.</p> : (
        <ul className="deadline-list">
          {list.slice(0, 5).map((it) => (
            <li key={it.key}><Link to={itemRoute(it)}>
              <span className={cx('deadline-date', it.startKey < ctx.today && 'late')}><small>{dayName(it.startKey, { month: 'short' })}</small>{Number(it.startKey.slice(8))}</span>
              <span className="grow"><strong className="truncate">{it.title}</strong><small className={cx(it.startKey < ctx.today && 'overdue')}>{dueLabel(it.startKey, ctx.today)}{it.startMs !== undefined ? `, ${new Date(it.startMs).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', timeZone: ctx.tz })}` : ''}</small></span>
              <span className={`kind-badge kind-${it.source}`}>{DEADLINE_KIND[it.source]}</span>
            </Link></li>
          ))}
        </ul>
      )}
      {list.length > 5 && <p className="muted panel-more">and {list.length - 5} more in the calendar</p>}
    </Panel>
  );
}

function TodayTasks() {
  const data = useData();
  const ctx = useGrowthCtx();
  const dispatch = useDispatch();
  const [title, setTitle] = useState('');
  const [editing, setEditing] = useState<Task | null>(null);
  const t = todaySummary(data.tasks, ctx);
  const add = () => {
    if (!title.trim()) return;
    dispatch({ type: 'task/add', task: newTask({ title: title.trim(), categoryId: data.categories[0]?.id ?? FALLBACK_CATEGORY_ID, dueDate: ctx.today, order: nextOrder(data.tasks) }) });
    setTitle('');
  };
  return (
    <Panel name="tasks" title="Today’s tasks" icon={<Emo icon={ListTodo} tone="gold" />} link="/tasks" linkText="Full list">
      <form className="row quick-line" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Add a task for today" aria-label="Quick add task" maxLength={300} />
        <Button type="submit" variant="soft" disabled={!title.trim()} aria-label="Add task"><Plus size={16} /></Button>
      </form>
      {t.total === 0 ? <EmptyState compact art={<TasksArt />} title="Nothing due today" /> : (
        <>
          <div className="list" role="list">{t.list.slice(0, 6).map((x) => <div key={x.id} role="listitem" className={cx('list-item compact', x.completed && 'done')}><TaskRow compact task={x} today={ctx.today} onEdit={() => setEditing(x)} /></div>)}</div>
          <div className="panel-foot"><ProgressBar value={t.rate ?? 0} color="cream" small /><span className="muted">{t.done} of {t.total} done</span></div>
        </>
      )}
      {editing && <TaskForm task={editing} onClose={() => setEditing(null)} />}
    </Panel>
  );
}

function TodayHabits() {
  const data = useData();
  const ctx = useGrowthCtx();
  const dispatch = useDispatch();
  const list = activeHabits(data, ctx);
  const done = list.filter((h) => h.checkIns.includes(ctx.today)).length;
  return (
    <Panel name="habits" title="Habits today" icon={<Emo icon={Repeat2} tone="mint" />} link="/habits" linkText="All habits">
      {list.length === 0 ? <EmptyState compact art={<HabitsArt />} title={data.habits.length ? 'No habits scheduled today' : 'No habits yet'} action={data.habits.length ? undefined : <Link to="/habits?new=1" className="btn btn-soft btn-sm"><Plus size={14} /> Add a habit</Link>} /> : (
        <>
          <div className="list" role="list">{list.slice(0, 7).map((h) => (
            <div key={h.id} role="listitem" className="list-item compact">
              <CheckButton round checked={h.checkIns.includes(ctx.today)} color={h.color} label={`Check in ${h.name}`} onChange={() => dispatch({ type: 'habit/toggleCheckIn', id: h.id, date: ctx.today })} />
              <span className="grow item-title truncate">{h.emoji} {h.name}</span>
              <span className="streak" title="Current streak"><Flame size={13} aria-hidden /> {habitStreaks(h, ctx).current}</span>
            </div>
          ))}</div>
          <div className="panel-foot"><ProgressBar value={(done / list.length) * 100} color="mint" small /><span className="muted">{done} of {list.length} done</span></div>
        </>
      )}
    </Panel>
  );
}

function ThisWeek() {
  const ctx = useGrowthCtx();
  const w = useWeek();
  const goals = w.goals.inProgress.length;
  return (
    <Panel name="week" title="This week" icon={<Emo icon={ChartColumn} tone="blue" />} link="/statistics" linkText="Statistics">
      <div className="week-grid">
        <div><h3 className="mini-title"><i className="key-bar" /> Tasks completed</h3><WeekBars days={w.days} today={ctx.today} /></div>
        <div><h3 className="mini-title"><i className="key-ring" /> Habit consistency</h3><HabitDots days={w.days} today={ctx.today} /></div>
        <dl className="week-facts">
          <div><dt>Tasks done</dt><dd>{w.tasks.completed}</dd></div>
          <div><dt>Check-ins</dt><dd>{w.habits.done}<small> of {w.habits.due}</small></dd></div>
          <div><dt>Milestones reached</dt><dd>{w.goals.milestones.length}</dd></div>
          <div><dt>Goals in motion</dt><dd>{goals}</dd></div>
        </dl>
      </div>
    </Panel>
  );
}

function Customize({ onClose }: { onClose: () => void }) {
  const { dashboard } = useSettings();
  const setSetting = useAppStore((s) => s.setSetting);
  const order = sectionOrder(dashboard.order);
  const move = (i: number, by: -1 | 1) => {
    const next = [...order];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    void setSetting('dashboard', { ...dashboard, order: next });
  };
  return (
    <Modal open small onClose={onClose} title="Customize My Universe" footer={<><Button variant="ghost" onClick={() => setSetting('dashboard', { order: [...DASHBOARD_SECTIONS], hidden: [] })}>Reset</Button><Button onClick={onClose}>Done</Button></>}>
      <ul className="customize-list">
        {order.map((s, i) => (
          <li key={s}>
            <Star size={10} /><span className="grow">{SECTION_LABEL[s]}</span>
            <IconButton small label={`Move ${SECTION_LABEL[s]} up`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={15} /></IconButton>
            <IconButton small label={`Move ${SECTION_LABEL[s]} down`} disabled={i === order.length - 1} onClick={() => move(i, 1)}><ArrowDown size={15} /></IconButton>
            <Switch label={`Show ${SECTION_LABEL[s]}`} checked={!dashboard.hidden.includes(s)} onChange={(on) => setSetting('dashboard', { ...dashboard, hidden: on ? dashboard.hidden.filter((x) => x !== s) : [...dashboard.hidden, s] })} />
          </li>
        ))}
      </ul>
    </Modal>
  );
}
