import { CalendarClock, CalendarRange, CircleCheck, Clock3, Trophy, Plus, Sprout, Target, TriangleAlert } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  achievedBy, goalEnd, goalStanding, goalTarget, goalUnit, inYear, isCountdownGoal, isNumberGoal, monthOf, monthRow, nextMilestone, STATUS_LABEL, type GoalStanding,
} from '@shared/logic/growth';
import { daysBetweenKeys } from '@shared/logic/tz';
import { GOAL_PERIODS, PRIORITIES } from '@shared/schema';
import type { Goal, GoalPeriod, PastelColor } from '@shared/types';
import { Emo } from '../components/Emo';
import { GoalsNav, QuickProgress, StatusBadge, YearPicker } from '../components/goals/GoalBits';
import { Button, Card, EmptyState, ProgressBar, ProgressRing } from '../components/ui';
import { useGrowthCtx } from '../hooks/useNow';
import { CloudStarArt } from '../illustrations';
import { dayName, monthName, num, percent, plural, withUnit } from '../lib/fmt';
import { useData } from '../store/useAppStore';
import { CategoryChip, GoalFormModal, PERIOD_LABEL, useGoalCategories, type GoalDefaults } from './GoalsPage';

type Row = { goal: Goal; s: GoalStanding };
const OPEN = ['not-started', 'on-track', 'behind', 'at-risk', 'countdown'];

export function Kpi({ icon, value, label, color = 'mint', sub }: { icon: ReactNode; value: ReactNode; label: string; color?: PastelColor; sub?: ReactNode }) {
  return <Card color={color} className="stat-tile kpi"><div className="stat-icon">{icon}</div><div style={{ minWidth: 0 }}><div className="stat-value">{value}</div><div className="stat-label">{label}</div>{sub && <div className="kpi-sub">{sub}</div>}</div></Card>;
}

export function AnnualGoalsPage() {
  const data = useData();
  const ctx = useGrowthCtx();
  const cats = useGoalCategories();
  const [params, setParams] = useSearchParams();
  const thisYear = Number(ctx.today.slice(0, 4));
  const year = Number(params.get('y')) || thisYear;
  const [period, setPeriod] = useState<GoalPeriod | 'all'>('annual');
  const [category, setCategory] = useState('all');
  const [status, setStatus] = useState('all');
  const [priority, setPriority] = useState('all');
  const [form, setForm] = useState<{ goal: Goal | null; defaults?: GoalDefaults } | null>(null);

  const inThisYear = data.goals.filter((g) => !g.deletedAt && inYear(g, year, ctx.tz));
  // Past years are shown as they stood on December 31.
  const asOf = { ...ctx, today: year < thisYear ? `${year}-12-31` : ctx.today };
  const toRow = (goal: Goal): Row => ({ goal, s: goalStanding(goal, data, asOf) });
  const annual = inThisYear.filter((g) => g.period === 'annual').map(toRow);
  const counted = annual.filter((r) => !['cancelled', 'archived'].includes(r.s.auto));
  const n = (...st: string[]) => counted.filter((r) => st.includes(r.s.status)).length;
  const measured = counted.filter((r) => r.s.percent !== null && !isCountdownGoal(r.goal));
  const overall = measured.length ? measured.reduce((a, r) => a + Math.min(100, Math.max(0, r.s.percent!)), 0) / measured.length : null;
  const completed = n('completed');

  const list = (period === 'annual' ? annual : inThisYear.filter((g) => period === 'all' || g.period === period).map(toRow))
    .filter((r) => (category === 'all' || r.goal.categoryId === category) && (priority === 'all' || r.goal.priority === priority) && (status === 'all' || r.s.status === status))
    .sort((a, b) => a.goal.deadline.localeCompare(b.goal.deadline) || a.goal.order - b.goal.order);
  const byCat = [...new Set(counted.map((r) => r.goal.categoryId))].map((id) => {
    const l = counted.filter((r) => r.goal.categoryId === id);
    return { id, category: cats.byId.get(id), total: l.length, done: l.filter((r) => r.s.status === 'completed').length };
  }).sort((a, b) => b.total - a.total);
  const upcoming = counted.filter((r) => OPEN.includes(r.s.status)).flatMap((r) => {
    const m = nextMilestone(r.goal);
    return [
      { key: r.goal.id, id: r.goal.id, title: r.goal.title, day: goalEnd(r.goal, ctx.tz), kind: 'Goal' },
      ...(m?.dueDate ? [{ key: m.id, id: r.goal.id, title: m.title, day: m.dueDate, kind: 'Milestone' }] : []),
    ];
  }).filter((d) => d.day >= ctx.today).sort((a, b) => a.day.localeCompare(b.day)).slice(0, 5);
  const noPeriod = inThisYear.filter((g) => !g.period && g.status !== 'archived');

  return (
    <div className="page">
      <div className="page-header">
        <div><h1>My {year} Goals <Emo e="🌻" /></h1><p>A year of little progress.</p></div>
        <div className="row wrap">
          <YearPicker value={year} onChange={(y) => setParams({ y: String(y) })} />
          <Button onClick={() => setForm({ goal: null, defaults: { period: 'annual', year } })}><Plus size={16} /> New annual goal</Button>
        </div>
      </div>
      <GoalsNav />

      {annual.length > 0 && <>
        <div className="grid annual-kpis">
          <Card className="stat-tile kpi" color="cream"><ProgressRing value={overall ?? 0} color="cream" size={72} stroke={8}>{percent(overall === null ? null : Math.round(overall))}</ProgressRing>
            <div><div className="stat-label">Overall annual progress</div><div className="kpi-sub">{overall === null ? 'Nothing recorded yet' : `Average of ${plural(measured.length, 'goal')}, each up to 100%`}</div></div></Card>
          <Kpi icon={<Target size={22} />} value={counted.length} label="Annual goals" color="blue" />
          <Kpi icon={<Trophy size={22} />} value={completed} label="Completed" color="cream" />
          <Kpi icon={<Sprout size={22} />} value={n(...OPEN)} label="In progress" color="mint" />
          <Kpi icon={<Clock3 size={22} />} value={n('behind')} label="Behind schedule" color="peach" />
          <Kpi icon={<TriangleAlert size={22} />} value={n('at-risk')} label="At risk" color="pink" />
        </div>
        <div className="grid grid-2" style={{ marginBottom: 18 }}>
          <Card>
            <div className="card-title"><h2><Emo e="🌼" icon={CircleCheck} tone="gold" />{' '}Completion by category</h2></div>
            <ul className="cat-progress">
              {byCat.map((c) => <li key={c.id}><CategoryChip category={c.category} /><div className="grow"><ProgressBar value={(c.done / c.total) * 100} color={c.category?.color} small /></div><strong>{c.done} of {c.total}</strong></li>)}
            </ul>
          </Card>
          <Card>
            <div className="card-title"><h2><Emo e="📅" icon={CalendarClock} tone="peach" />{' '}Upcoming deadlines</h2></div>
            {upcoming.length === 0 ? <p className="muted">No open deadlines left in {year}.</p> : (
              <ul className="history-list">{upcoming.map((d) => <li key={d.key}><span className="hist-day">{dayName(d.day, { month: 'short', day: 'numeric' })}</span><Link to={`/goals/${d.id}`} className="grow truncate goal-link"><strong>{d.title}</strong></Link><span className="muted">{d.kind} · {plural(daysBetweenKeys(ctx.today, d.day), 'day')}</span></li>)}</ul>
            )}
          </Card>
        </div>
      </>}

      {(inThisYear.length > 0) && (
        <Card className="goal-toolbar">
          <select className="select" aria-label="Period filter" value={period} onChange={(e) => setPeriod(e.target.value as GoalPeriod | 'all')}><option value="all">All goals in {year}</option>{GOAL_PERIODS.map((p) => <option key={p} value={p}>{PERIOD_LABEL[p]} goals</option>)}</select>
          <select className="select" aria-label="Category filter" value={category} onChange={(e) => setCategory(e.target.value)}><option value="all">Any category</option>{cats.live.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          <select className="select" aria-label="Status filter" value={status} onChange={(e) => setStatus(e.target.value)}><option value="all">Any status</option>{Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          <select className="select" aria-label="Priority filter" value={priority} onChange={(e) => setPriority(e.target.value)}><option value="all">Any priority</option>{PRIORITIES.map((p) => <option key={p} value={p}>{p[0].toUpperCase() + p.slice(1)} priority</option>)}</select>
        </Card>
      )}

      {annual.length === 0 && period === 'annual' ? (
        <Card><EmptyState art={<CloudStarArt />} title={`Plant your first goal for ${year}`} text="Choose something you would love to look back on at the end of the year. You can give each month its own small target."
          action={<Button onClick={() => setForm({ goal: null, defaults: { period: 'annual', year } })}><Plus size={16} /> New annual goal</Button>} /></Card>
      ) : list.length === 0 ? <Card><EmptyState compact art={<CloudStarArt />} title="No goals match" text="Try another filter." /></Card> : (
        <div className="grid grid-auto annual-grid">{list.map((r) => <AnnualCard key={r.goal.id} row={r} asOf={asOf.today} />)}</div>
      )}
      {noPeriod.length > 0 && period === 'annual' && (
        <p className="muted" style={{ marginTop: 16, fontSize: 13 }}>{plural(noPeriod.length, 'goal')} in {year} without a period: {noPeriod.slice(0, 3).map((g, i) => <span key={g.id}>{i > 0 && ', '}<button type="button" className="link-button" style={{ textDecoration: 'underline' }} onClick={() => setForm({ goal: g })}>{g.title}</button></span>)}. To show one here, edit it and choose Period: Annual.</p>
      )}
      <GoalFormModal goal={form?.goal ?? null} defaults={form?.defaults} open={!!form} onClose={() => setForm(null)} />
    </div>
  );
}

function AnnualCard({ row: { goal, s }, asOf }: { row: Row; asOf: string }) {
  const data = useData();
  const ctx = useGrowthCtx();
  const cats = useGoalCategories();
  const m = nextMilestone(goal);
  const unit = goalUnit(goal);
  const month = monthRow(goal, data, monthOf(asOf), ctx);
  return (
    <Card color={goal.color} hoverable className="stack annual-card" data-goal-id={goal.id}>
      <div className="row" style={{ alignItems: 'flex-start' }}>
        <div className="goal-emoji">{goal.emoji ?? '🎯'}</div>
        <div className="grow"><h3><Link to={`/goals/${goal.id}`} className="goal-link">{goal.title}</Link></h3><div className="goal-dates"><CalendarRange size={12} style={{ verticalAlign: -1 }} aria-hidden /> by {dayName(goalEnd(goal, ctx.tz))}</div></div>
      </div>
      <div className="row wrap" style={{ gap: 6 }}><StatusBadge standing={s} /><CategoryChip category={cats.byId.get(goal.categoryId)} /></div>
      {isCountdownGoal(goal) ? <p className="muted" style={{ fontSize: 13 }}>Countdown only: no achievement is measured.</p> : <>
        <div className="row-between"><span>{isNumberGoal(goal) ? <><strong className="big-number sm">{num(achievedBy(goal, data, asOf, ctx) ?? 0)}</strong> <span className="soft">of {withUnit(goalTarget(goal), unit)}</span></> : <span className="soft">{goal.progressMode === 'manual' ? 'Your own estimate' : 'Milestones and tasks'}</span>}</span><strong>{percent(s.percent, 'No data yet')}</strong></div>
        <ProgressBar value={s.percent ?? 0} color={goal.color} />
        {month.planned !== null && <p className="muted" style={{ fontSize: 12.5 }}>{monthName(month.month, { month: 'long' })}: {num(month.actual ?? 0)} of {withUnit(month.planned, unit)}{month.achievement !== null && ` (${percent(month.achievement)})`}</p>}
      </>}
      {m && <p className="next-ms"><Sprout size={14} aria-hidden /> Next: {m.title}{m.dueDate && `, ${dayName(m.dueDate, { month: 'short', day: 'numeric' })}`}</p>}
      <QuickProgress goal={goal} compact />
    </Card>
  );
}
