// Statistics: how a day, week or month is going. Long-term reviews live in Growth Analytics.
import { CheckSquare, ChevronLeft, ChevronRight, Flag, Gauge, Repeat2 } from 'lucide-react';
import { useMemo, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { goalStanding } from '@shared/logic/growth';
import { shiftPeriod, STAT_KINDS, statistics, statRange, trend, type StatKind } from '@shared/logic/statistics';
import { AreaTrend, Bars, CH, ChartCard, HBars, HabitDots, Lines, MonthHeat } from '../components/charts';
import { Emo } from '../components/Emo';
import { StatusBadge } from '../components/goals/GoalBits';
import { Button, Card, CheckButton, EmptyState, IconButton, Segmented, cx, tint } from '../components/ui';
import { useGrowthCtx } from '../hooks/useNow';
import { ChartArt } from '../illustrations/cosmos';
import { dayName, monthName, NO_DATA, num, percent, signed } from '../lib/fmt';
import { useData, useDispatch, useSettings } from '../store/useAppStore';

const NAME: Record<StatKind, string> = { day: 'day', week: 'week', month: 'month' };
const TREND: Record<StatKind, number> = { day: 14, week: 12, month: 12 };
const short = (d: string) => dayName(d, { month: 'short', day: 'numeric' });

export default function StatisticsPage() {
  const data = useData();
  const ctx = useGrowthCtx();
  const { weekStartsOn } = useSettings();
  const [params, setParams] = useSearchParams();
  const kind = (STAT_KINDS as readonly string[]).includes(params.get('p') ?? '') ? (params.get('p') as StatKind) : 'week';
  const wanted = params.get('d') ?? '';
  const day = /^\d{4}-\d{2}-\d{2}$/.test(wanted) && wanted <= ctx.today ? wanted : ctx.today;
  const go = (p: StatKind, d: string) => setParams({ p, ...(d < ctx.today ? { d } : {}) }, { replace: true });

  const s = useMemo(() => statistics(data, statRange(kind, day, weekStartsOn), ctx), [data, kind, day, ctx, weekStartsOn]);
  const prev = useMemo(() => statistics(data, statRange(kind, shiftPeriod(kind, day, -1), weekStartsOn), ctx), [data, kind, day, ctx, weekStartsOn]);
  const points = useMemo(() => trend(data, kind, day, TREND[kind], ctx, weekStartsOn), [data, kind, day, ctx, weekStartsOn]);
  const running = s.range.to >= ctx.today;
  const label = kind === 'day' ? dayName(day, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) : kind === 'week' ? `${short(s.range.from)} to ${dayName(s.range.to)}` : monthName(day.slice(0, 7));
  const pointLabel = (from: string) => (kind === 'month' ? monthName(from.slice(0, 7), { month: 'short' }) : short(from));
  const trendRows = points.map((p) => ({ ...p, label: pointLabel(p.from), full: kind === 'day' ? dayName(p.from) : `${dayName(p.from)} to ${dayName(p.to)}` }));
  const empty = !data.tasks.length && !data.habits.length && !data.goals.length;

  return (
    <div className="page">
      <div className="page-header">
        <div><h1>Statistics <Emo /></h1><p>Your days, weeks and months in numbers. For yearly reviews and reflections, open <Link to="/growth">Growth Analytics</Link>.</p></div>
        <Segmented label="Period" value={kind} onChange={(k) => go(k, day)} options={[{ value: 'day', label: 'Daily' }, { value: 'week', label: 'Weekly' }, { value: 'month', label: 'Monthly' }]} />
      </div>
      <div className="period-bar">
        <IconButton label={`Previous ${NAME[kind]}`} onClick={() => go(kind, shiftPeriod(kind, day, -1))}><ChevronLeft size={18} /></IconButton>
        <h2>{label}</h2>
        <IconButton label={`Next ${NAME[kind]}`} disabled={running} onClick={() => { const n = shiftPeriod(kind, day, 1); go(kind, n > ctx.today ? ctx.today : n); }}><ChevronRight size={18} /></IconButton>
        {!running && <Button size="sm" variant="ghost" onClick={() => go(kind, ctx.today)}>Back to today</Button>}
      </div>

      {empty ? <Card><EmptyState art={<ChartArt />} title="Nothing recorded yet" text="Complete a task or check in a habit and your numbers start here." /></Card> : (
        <>
          <div className="grid grid-4 stat-row">
            <Figure icon={<Gauge size={19} />} color="lavender" label="Overall productivity" value={percent(s.productivity, NO_DATA)} change={diff(s.productivity, prev.productivity)} kind={kind} unit=" pts" />
            <Figure icon={<CheckSquare size={19} />} color="cream" label="Tasks completed" value={num(s.tasks.completed)} sub={s.tasks.rate === null ? 'Nothing was due' : `${s.tasks.done} of ${s.tasks.eligible} due tasks (${percent(s.tasks.rate)})`} change={prev.days.some((d) => d.tasks !== null) ? s.tasks.completed - prev.tasks.completed : null} kind={kind} />
            <Figure icon={<Repeat2 size={19} />} color="mint" label="Habit consistency" value={percent(s.habits.rate, NO_DATA)} sub={s.habits.due ? `${s.habits.done} of ${s.habits.due} check-ins` : undefined} change={diff(s.habits.rate, prev.habits.rate)} kind={kind} unit=" pts" />
            <Figure icon={<Flag size={19} />} color="pink" label="Milestones reached" value={num(s.goals.milestones.length)} sub={s.goals.completed.length ? `${s.goals.completed.length} goal(s) completed` : 'No goal completed'} change={null} kind={kind} />
          </div>
          <p className="chart-note" style={{ margin: '-6px 0 18px' }}>Overall productivity is the average of task completion and habit consistency.{running ? ` This ${NAME[kind]} is still going, so its numbers will change.` : ''}</p>
          {kind === 'day' ? <DayDetail day={day} s={s} /> : (
            <div className="grid grid-2 chart-grid">
              <ChartCard title="Tasks completed per day" table={{ header: ['Day', 'Tasks'], rows: s.days.map((d) => [dayName(d.day), d.tasks ?? '–']) }}>
                <Bars data={s.days.map((d) => ({ label: kind === 'week' ? dayName(d.day, { weekday: 'short' }) : Number(d.day.slice(8)), full: dayName(d.day), tasks: d.tasks }))} series={[{ key: 'tasks', name: 'Tasks', color: CH.task }]} />
              </ChartCard>
              <ChartCard title="Habit consistency per day" note={kind === 'week' ? undefined : 'Darker means a larger share of that day’s habits were done.'} table={{ header: ['Day', 'Done', 'Scheduled'], rows: s.days.map((d) => [dayName(d.day), d.habitDone, d.habitDue]) }}>
                {kind === 'week' ? <div className="dots-large"><HabitDots days={s.days} today={ctx.today} /></div> : <MonthHeat days={s.habits.daily} weekStartsOn={weekStartsOn} />}
              </ChartCard>
            </div>
          )}
          <h2 className="section-title">Trends <span className="muted">last {TREND[kind]} {NAME[kind]}s</span></h2>
          <div className="grid grid-2 chart-grid">
            <ChartCard title="Completion rates" table={{ header: ['Period', 'Tasks', 'Habits'], rows: trendRows.map((p) => [p.full, percent(p.taskRate), percent(p.habitRate)]) }}>
              <Lines data={trendRows} unit="%" max={100} series={[{ key: 'taskRate', name: 'Tasks', color: CH.task }, { key: 'habitRate', name: 'Habits', color: CH.habit }]} />
            </ChartCard>
            <ChartCard title="Tasks completed" table={{ header: ['Period', 'Tasks'], rows: trendRows.map((p) => [p.full, p.tasks ?? '–']) }}>
              <AreaTrend data={trendRows} dataKey="tasks" name="Tasks" color={CH.task} height={230} />
            </ChartCard>
          </div>
          <div className="grid grid-3 chart-grid">
            <Card><h2 className="card-head">Tasks by category</h2>{s.tasks.byCategory.length ? <HBars color={CH.task} rows={s.tasks.byCategory.map((c) => ({ key: c.id, label: c.name, value: c.completed, max: s.tasks.byCategory[0].completed, text: num(c.completed) }))} /> : <p className="muted">No completed tasks in this {NAME[kind]}.</p>}</Card>
            <Card><h2 className="card-head">Habits</h2>{s.habits.habits.length ? <HBars color={CH.habit} rows={s.habits.habits.slice(0, 8).map((h) => ({ key: h.id, label: `${h.emoji ?? ''} ${h.name}`, value: h.rate ?? 0, max: 100, text: `${h.done}/${h.due}` }))} /> : <p className="muted">No scheduled habit days in this {NAME[kind]}.</p>}</Card>
            <Card><div className="card-title"><h2>Goal progress</h2><Link to="/goals" className="more-link">Goals</Link></div><GoalList /></Card>
          </div>
        </>
      )}
    </div>
  );
}

const diff = (a: number | null, b: number | null) => (a === null || b === null ? null : Math.round(a - b));

function Figure({ icon, color, label, value, sub, change, kind, unit = '' }: { icon: ReactNode; color: string; label: string; value: string; sub?: string; change: number | null; kind: StatKind; unit?: string }) {
  return (
    <div className={cx('card stat-tile', tint(color))}><div className="stat-icon" aria-hidden="true">{icon}</div>
      <div><div className="stat-label">{label}</div><div className="stat-value">{value}</div>{sub && <div className="kpi-sub">{sub}</div>}
        {change !== null && <div className={cx('delta', change > 0 && 'up', change < 0 && 'down')}>{change === 0 ? `Same as the ${NAME[kind]} before` : `${signed(change)}${unit} vs the ${NAME[kind]} before`}</div>}</div></div>
  );
}

function DayDetail({ day, s }: { day: string; s: ReturnType<typeof statistics> }) {
  const data = useData();
  const dispatch = useDispatch();
  const habits = data.habits.filter((h) => s.habits.habits.some((x) => x.id === h.id));
  return (
    <div className="grid grid-2 chart-grid">
      <Card><h2 className="card-head">Tasks</h2>
        {s.tasks.completedTasks.length + s.tasks.remainingTasks.length === 0 ? <p className="muted">No tasks were due or completed.</p> : <ul className="review-list">
          {s.tasks.completedTasks.map((t) => <li key={t.id}>{t.title} <span className="gs gs-on-track">Completed</span></li>)}
          {s.tasks.remainingTasks.map((t) => <li key={t.id}>{t.title} <span className="gs">Not done</span></li>)}</ul>}
      </Card>
      <Card><h2 className="card-head">Habits</h2>
        {habits.length === 0 ? <p className="muted">No habit was recorded for this day.</p> : <ul className="check-lines">{habits.map((h) => <li key={h.id}><CheckButton round color={h.color} checked={h.checkIns.includes(day)} label={`Check in ${h.name}`} onChange={() => dispatch({ type: 'habit/toggleCheckIn', id: h.id, date: day })} /> {h.emoji} {h.name}</li>)}</ul>}
      </Card>
    </div>
  );
}

function GoalList() {
  const data = useData();
  const ctx = useGrowthCtx();
  const goals = data.goals.filter((g) => !g.deletedAt && g.status === 'active').sort((a, b) => a.deadline.localeCompare(b.deadline)).slice(0, 6);
  if (!goals.length) return <p className="muted">No active goals.</p>;
  return <ul className="goal-lines">{goals.map((g) => { const st = goalStanding(g, data, ctx); return <li key={g.id}><Link to={`/goals/${g.id}`} className="goal-link truncate">{g.emoji} {g.title}</Link><StatusBadge standing={st} /><strong>{percent(st.percent)}</strong></li>; })}</ul>;
}
