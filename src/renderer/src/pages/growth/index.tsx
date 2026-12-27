// Growth Analytics. All figures come from shared/logic/growth.ts; these pages only show them.
import { Archive, BookHeart, CalendarDays, ChartColumn, Trophy, ListChecks, NotebookPen, Sparkles, Sprout, Star, Target, TriangleAlert } from 'lucide-react';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Outlet, useNavigate, useSearchParams } from 'react-router-dom';
import {
  achievedIn, addMonths, compareMonths, goalUnit, highlights, isCountdownGoal, monthOf, monthRange, monthRows, periodReport, yearInReview, yearReport, type YearMonth,
} from '@shared/logic/growth';
import { MONTH_QUESTIONS, YEAR_QUESTIONS } from '@shared/review-questions';
import type { Goal } from '@shared/types';
import { Bars, CH, ChartCard, DataTable, HBars, Lines } from '../../components/charts';
import { Emo } from '../../components/Emo';
import { MonthPicker, StatusBadge, SubNav, YearPicker } from '../../components/goals/GoalBits';
import { MonthTable } from '../../components/goals/GoalProgressCard';
import { toast } from '../../components/Toast';
import { Button, Card, ConfirmDialog, EmptyState, IconButton, Modal } from '../../components/ui';
import { useGrowthCtx } from '../../hooks/useNow';
import { ChartArt } from '../../illustrations';
import { CarnationMark, ReflectionArt, WreathArt } from '../../illustrations/carnation';
import { SunflowerMark } from '../../illustrations/sunflower';
import { useActivePalette } from '../../hooks/useTheme';
import { dayName, monthName, NO_DATA, num, percent, plural, shortMonth, withUnit } from '../../lib/fmt';
import { useData, useDispatch } from '../../store/useAppStore';
import { Kpi } from '../AnnualGoalsPage';
import { achievements, AnnualGoalsTable, Delta, GoalCharts, GoalList, HabitSection, isEmptyReport, None, TaskBreakdown, TaskSection, Timeline } from './parts';
import { ExportButtons, goalSections, habitSections, PeriodPicker, ReportHeader, taskSections, usePeriod } from './shared';

/** The theme's own flower, or a line icon in the theme without one. */
function Mark({ stem }: { stem?: boolean }) {
  const palette = useActivePalette();
  if (palette === 'classic') return <CarnationMark stem={stem} />;
  return palette === 'sunflower-daylight' ? <SunflowerMark stem={stem} /> : <Star aria-hidden color="var(--primary-ink)" />;
}

export function GrowthLayout() {
  const [params] = useSearchParams();
  // Moving between tabs keeps the month and year that were chosen.
  const q = new URLSearchParams([...params].filter(([k]) => ['m', 'y', 'p', 'from', 'to'].includes(k))).toString();
  const to = (p: string) => (q ? `${p}?${q}` : p);
  return (
    <div className="page growth">
      <div className="page-header"><div><h1>Growth Analytics <Emo e="🌻" /></h1><p>See how far you’ve grown.</p></div></div>
      <SubNav label="Growth Analytics sections" items={[
        { to: to('/stats'), label: 'Monthly Overview', end: true }, { to: to('/stats/yearly'), label: 'Yearly Overview' }, { to: to('/stats/goals'), label: 'Goals' }, { to: to('/stats/habits'), label: 'Habits' },
        { to: to('/stats/tasks'), label: 'Tasks' }, { to: '/stats/weekly', label: 'Weekly' }, { to: to('/stats/reflection'), label: 'Monthly Reflection' }, { to: to('/stats/review'), label: 'My Year in Review' },
      ]} />
      <Suspense fallback={<div style={{ minHeight: 300 }} />}><Outlet /></Suspense>
    </div>
  );
}

// ---------- Monthly overview ----------
export function MonthlyReport() {
  const data = useData();
  const { period, set, ctx } = usePeriod(['month', 'custom']);
  const isMonth = period.kind === 'month';
  const r = useMemo(() => periodReport(data, period.range, ctx), [data, period, ctx]);
  // A month that is still running is compared with the same days of the month before, not with all of it.
  const inMonth = period.range.from <= ctx.today && period.range.to > ctx.today;
  const cmp = useMemo(() => {
    if (!isMonth) return null;
    const prev = monthRange(addMonths(period.month, -1));
    const sameDay = `${prev.from.slice(0, 8)}${ctx.today.slice(8)}`;
    const cur = inMonth ? periodReport(data, { from: period.range.from, to: ctx.today }, ctx) : r;
    return compareMonths(cur, periodReport(data, inMonth && sameDay < prev.to ? { from: prev.from, to: sameDay } : prev, ctx), data, ctx);
  }, [r, data, period, ctx, isMonth, inMonth]);
  const what = inMonth ? 'the same days last month' : 'the month before';
  const review = data.reviews.find((x) => x.period === 'month' && x.key === period.month);
  const lines = cmp ? highlights(r, cmp) : [];
  const running = period.range.from <= ctx.today && period.range.to >= ctx.today;
  const future = period.range.from > ctx.today;
  const { tasks: t, habits: h, goals: g } = r;

  return (
    <>
      <ReportHeader title={isMonth ? period.label : 'Custom dates'} sub={future ? 'This period has not started yet.' : running ? `Still running: figures up to ${dayName(ctx.today)}.` : isMonth ? 'Your month at a glance.' : period.label}>
        <PeriodPicker period={period} set={set} kinds={['month', 'custom']} today={ctx.today} />
        <ExportButtons name={`Monthly report ${period.name}`} sections={() => [...goalSections(r, ctx), ...habitSections(h), ...taskSections(t, ctx)]} />
      </ReportHeader>
      {isEmptyReport(r) ? <Card><EmptyState art={<ChartArt />} title={future ? 'Nothing here yet' : 'Nothing recorded in this period'} text="Goals, habits and tasks you add or complete will show up here. Earlier periods are never filled in with guesses." /></Card> : <>
        <div className="grid grid-4 kpi-grid">
          <Kpi icon={<Trophy size={22} />} color="cream" value={g.completed.length} label="Goals completed" sub={cmp && <Delta value={cmp.goals} what={what} />} />
          <Kpi icon={<Target size={22} />} color="cream" value={g.inProgress.length} label="Goals in progress" sub={g.overdue.length ? <span className="late">{g.overdue.length} overdue</span> : 'None overdue'} />
          <Kpi icon={<Sparkles size={22} />} color="peach" value={g.milestones.length} label="Milestones reached" sub={cmp && <Delta value={cmp.milestones} what={what} />} />
          <Kpi icon={<CalendarDays size={22} />} color="blue" value={r.events} label="Calendar events" sub="Cancelled ones left out" />
          <Kpi icon={<ListChecks size={22} />} color="mint" value={t.completed} label="Tasks completed" sub={cmp && <Delta value={cmp.tasks} unit="%" what={what} />} />
          <Kpi icon={<ChartColumn size={22} />} color="mint" value={percent(t.rate, '–')} label="Task completion" sub={t.rate === null ? 'No tasks were due' : <>{t.done} of {t.eligible}, {t.remaining} remaining{cmp?.taskRate ? <><br /><Delta value={cmp.taskRate} unit=" points" what={what} /></> : null}</>} />
          <Kpi icon={<Sprout size={22} />} color="mint" value={percent(h.rate, '–')} label="Habit completion" sub={h.rate === null ? 'No habit was scheduled' : <>{h.done} of {h.due} scheduled days{cmp?.habits ? <><br /><Delta value={cmp.habits} unit=" points" what={what} /></> : null}</>} />
          <Kpi icon={<TriangleAlert size={22} />} color="pink" value={t.overdue} label="Overdue tasks" sub={running ? 'As of today' : 'At the end of the period'} />
        </div>
        {isMonth && (
          <Card className="highlights">
            <div className="card-title"><h2><Emo e="✨" icon={Sparkles} tone="gold" />{' '}Highlights</h2></div>
            {lines.length ? <ul>{lines.map((l) => <li key={l}><Mark /> {l}</li>)}</ul> : <None>Not enough recorded this month for highlights yet.</None>}
          </Card>
        )}
        <AnnualGoalsTable rows={r.annual} month={isMonth} title={isMonth ? 'Annual goals this month' : 'Annual goals at the end of this period'} />
        <div className="grid grid-2 report-grid">
          <HabitSection habits={h} oneMonth={isMonth} />
          <TaskSection tasks={t} />
          <GoalCharts goals={g} />
          <TaskBreakdown tasks={t} />
        </div>
        <Timeline items={achievements(g)} />
      </>}
      {isMonth && !future && (
        <Card>
          <div className="card-title"><h2><Emo e="📖" icon={NotebookPen} tone="peach" />{' '}Reflection</h2><Link className="btn btn-soft btn-sm no-print" to={`/stats/reflection?m=${period.month}`}>{review ? 'Open' : 'Write one'}</Link></div>
          {review ? <dl className="answers">{MONTH_QUESTIONS.filter((q) => review.answers[q.key]?.trim()).map((q) => <div key={q.key}><dt>{q.q}</dt><dd>{review.answers[q.key]}</dd></div>)}</dl>
            : <p className="muted">A quiet moment to look back, whenever you feel like it. It is always optional.</p>}
        </Card>
      )}
    </>
  );
}

// ---------- Yearly overview ----------
const cap = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10);

export function YearlyReport() {
  const data = useData();
  const nav = useNavigate();
  const { period, set, ctx } = usePeriod(['year']);
  const y = useMemo(() => yearReport(data, period.year, ctx), [data, period.year, ctx]);
  const { tasks: t, habits: h, goals: g } = y.total;
  const open = (row: Record<string, unknown>) => nav(`/stats?m=${row.month}&y=${period.year}`);
  const rows = y.months.map((m) => ({
    label: shortMonth(m.month), full: monthName(m.month), month: m.month, tasks: m.hasData ? m.report.tasks.completed : null, habits: m.hasData ? cap(m.report.habits.rate) : null,
    ach: cap(m.goalAchievement), milestones: m.hasData ? m.report.goals.milestones.length : null, goals: m.hasData ? m.report.goals.completed.length : null,
  }));
  const partial = y.firstDay && y.firstDay > y.total.range.from && y.firstDay <= y.total.range.to;
  const best = (pick: (m: YearMonth) => number | null) => y.months.reduce<YearMonth | null>((b, m) => ((pick(m) ?? 0) > (b ? pick(b) ?? 0 : 0) ? m : b), null);
  const bestTasks = best((m) => m.report.tasks.completed);
  const bestHabits = best((m) => m.report.habits.rate);

  return (
    <>
      <ReportHeader title={<>My {period.year} Growth Journey</>} sub={partial ? `Records start on ${dayName(y.firstDay!)}, so earlier months are empty, not zero.` : 'Twelve months of little progress.'}>
        <PeriodPicker period={period} set={set} kinds={['year']} today={ctx.today} />
        <ExportButtons name={`Yearly report ${period.year}`} sections={() => [
          { title: `Year ${period.year}, month by month`, header: ['Month', 'Tasks completed', 'Task completion %', 'Habit completion %', 'Average monthly goal achievement %', 'Average annual goal progress %', 'Goals completed', 'Milestones'],
            rows: y.months.map((m) => [m.month, ...(m.hasData ? [m.report.tasks.completed, m.report.tasks.rate, m.report.habits.rate, m.goalAchievement, m.goalProgress, m.report.goals.completed.length, m.report.goals.milestones.length] : [])]) },
          ...goalSections(y.total, ctx), ...habitSections(h).slice(0, 1), ...taskSections(t, ctx).slice(0, 1)]} />
      </ReportHeader>
      {isEmptyReport(y.total) ? <Card><EmptyState art={<ChartArt />} title={`No records for ${period.year}`} text="Your journey for this year will grow here, month by month." /></Card> : <>
        <div className="grid grid-4 kpi-grid">
          <Kpi icon={<Target size={22} />} color="cream" value={y.eligibleAnnual} label="Annual goals" sub={y.eligibleAnnual ? `${y.completedAnnual} completed, ${y.inProgressAnnual} in progress` : 'None set'} />
          <Kpi icon={<Trophy size={22} />} color="cream" value={percent(y.completionRate)} label="Annual goals completed" sub={y.eligibleAnnual ? `${y.completedAnnual} of ${y.eligibleAnnual} goals` : undefined} />
          <Kpi icon={<ChartColumn size={22} />} color="cream" value={percent(y.overallProgress)} label="Overall annual progress" sub={y.measuredAnnual ? `Average of ${plural(y.measuredAnnual, 'goal')}, each up to 100%` : 'Nothing measured yet'} />
          <Kpi icon={<TriangleAlert size={22} />} color="pink" value={y.behindAnnual} label="Behind or at risk" sub={y.overdueAnnual ? <span className="late">{y.overdueAnnual} past the date</span> : 'None past the date'} />
          <Kpi icon={<ListChecks size={22} />} color="mint" value={num(t.completed)} label="Tasks completed" sub={t.rate === null ? undefined : `${percent(t.rate)} completion rate`} />
          <Kpi icon={<Sprout size={22} />} color="mint" value={percent(h.rate)} label="Habit completion" sub={h.due ? `${num(h.done)} of ${num(h.due)} scheduled days` : 'No habit was scheduled'} />
          <Kpi icon={<Sparkles size={22} />} color="peach" value={g.milestones.length} label="Milestones reached" />
          <Kpi icon={<CalendarDays size={22} />} color="blue" value={y.activeDays} label="Active days" sub="Days with something completed" />
        </div>

        <h3 className="section-title">Month by month <span className="muted no-print">Select a month to open its report</span></h3>
        <div className="grid grid-2 report-grid">
          <ChartCard title="Tasks completed" table={{ header: ['Month', 'Completed'], rows: rows.map((m) => [m.full, m.tasks ?? NO_DATA]) }} note={bestTasks ? `Most in ${monthName(bestTasks.month, { month: 'long' })}.` : undefined}>
            <Bars data={rows} series={[{ key: 'tasks', name: 'Tasks completed', color: CH.task }]} onPick={open} /></ChartCard>
          <ChartCard title="Habit completion" table={{ header: ['Month', 'Completion'], rows: rows.map((m) => [m.full, percent(m.habits, NO_DATA)]) }} note={`Completed ÷ scheduled days.${bestHabits ? ` Best in ${monthName(bestHabits.month, { month: 'long' })}.` : ''}`}>
            <Bars data={rows} series={[{ key: 'habits', name: 'Habit completion', color: CH.habit }]} unit="%" max={100} onPick={open} /></ChartCard>
          <ChartCard title="Monthly goal achievement" table={{ header: ['Month', 'Achievement'], rows: rows.map((m) => [m.full, percent(m.ach, NO_DATA)]) }} note="Average share of each month’s own targets that was reached, up to 100% per goal. Months without targets stay empty.">
            {rows.every((m) => m.ach === null) ? <None>No monthly targets yet. Give an annual goal a monthly plan to see this.</None> : <Bars data={rows} series={[{ key: 'ach', name: 'Achieved', color: CH.goal }]} unit="%" max={100} onPick={open} />}</ChartCard>
          <ChartCard title="Milestones and goals completed" table={{ header: ['Month', 'Milestones', 'Goals'], rows: rows.map((m) => [m.full, m.milestones ?? NO_DATA, m.goals ?? NO_DATA]) }}>
            <Bars data={rows} series={[{ key: 'milestones', name: 'Milestones', color: 'var(--c-peach)' }, { key: 'goals', name: 'Goals', color: CH.goal }]} onPick={open} /></ChartCard>
        </div>
        <div className="month-buttons no-print">{y.months.map((m) => <Link key={m.month} to={`/stats?m=${m.month}&y=${period.year}`} className={m.hasData ? 'has' : ''}>{shortMonth(m.month)}</Link>)}</div>

        <AnnualGoalsTable rows={y.annual} month={false} title={`Annual goals ${period.year}`} />
        <PlannedVsActual goals={y.annual.map((x) => x.goal)} />
        <Timeline items={achievements(g)} title="Achievement timeline" />
        <div className="grid grid-2 report-grid"><HabitSection habits={h} oneMonth={false} /><TaskSection tasks={t} /><GoalCharts goals={g} /><TaskBreakdown tasks={t} /></div>
      </>}
    </>
  );
}

/** One small chart per goal: each has its own unit, so they never share an axis. */
function PlannedVsActual({ goals }: { goals: Goal[] }) {
  const data = useData();
  const ctx = useGrowthCtx();
  const list = goals.filter((g) => !isCountdownGoal(g)).map((g) => ({ g, rows: monthRows(g, data, ctx) })).filter((x) => x.rows.length > 1 && x.rows.some((r) => r.cumulativeActual !== null || r.cumulativePlanned !== null));
  if (!list.length) return null;
  return (
    <>
      <h3 className="section-title">Planned and actual</h3>
      <div className="grid grid-2 report-grid">
        {list.map(({ g, rows }) => (
          <ChartCard key={g.id} title={<Link to={`/goals/${g.id}`} className="goal-link">{g.title}</Link>} note={`Running total in ${goalUnit(g) || 'your unit'}.`}
            table={{ header: ['Month', 'Planned so far', 'Actual so far'], rows: rows.map((r) => [monthName(r.month), r.cumulativePlanned ?? '–', r.cumulativeActual ?? '–']) }}>
            <Lines height={200} data={rows.map((r) => ({ label: shortMonth(r.month), full: monthName(r.month), actual: r.cumulativeActual, planned: r.cumulativePlanned }))}
              series={[{ key: 'actual', name: 'Actual', color: CH.goal }, ...(g.monthlyPlan?.length ? [{ key: 'planned', name: 'Planned', color: CH.plan, dashed: true }] : [])]} />
          </ChartCard>
        ))}
      </div>
    </>
  );
}

// ---------- Goal / habit / task analytics ----------
const ALL = ['month', 'year', 'custom'] as const;

export function GoalAnalytics() {
  const data = useData();
  const { period, set, ctx } = usePeriod([...ALL]);
  const r = useMemo(() => periodReport(data, period.range, ctx), [data, period, ctx]);
  const [params, setParams] = useSearchParams();
  const pickable = data.goals.filter((g) => !g.deletedAt && !isCountdownGoal(g));
  const goal = pickable.find((g) => g.id === params.get('goal')) ?? null;
  const moved = pickable.map((g) => ({ g, v: achievedIn(g, data, period.range, ctx) })).filter((x) => x.v);
  return (
    <>
      <ReportHeader title="Goal analytics" sub={period.label}><PeriodPicker period={period} set={set} kinds={[...ALL]} today={ctx.today} /><ExportButtons name={`Annual goal report ${period.name}`} sections={() => [...goalSections(r, ctx), ...pickable.filter((g) => g.monthlyPlan?.length || g.period === 'annual').map((g) => ({
        title: g.title, header: ['Month', 'Planned', 'Actual', 'Achievement %', 'Difference', 'Cumulative planned', 'Cumulative actual', 'Cumulative %'], rows: monthRows(g, data, ctx).map((m) => [m.month, m.planned, m.actual, m.achievement, m.difference, m.cumulativePlanned, m.cumulativeActual, m.cumulativePercent]) }))]} /></ReportHeader>
      <div className="grid grid-4 kpi-grid">
        <Kpi icon={<Trophy size={22} />} color="cream" value={r.goals.completed.length} label="Completed" />
        <Kpi icon={<Sprout size={22} />} color="mint" value={r.goals.inProgress.length} label="In progress" />
        <Kpi icon={<TriangleAlert size={22} />} color="pink" value={r.goals.behind.length} label="Behind or at risk" sub={r.goals.overdue.length ? <span className="late">{r.goals.overdue.length} overdue</span> : undefined} />
        <Kpi icon={<Target size={22} />} color="blue" value={r.goals.created.length} label="New goals" />
      </div>
      <AnnualGoalsTable rows={r.annual} month={period.kind === 'month'} title="Annual goals" />
      <Card>
        <div className="card-title"><h2>Monthly history of one goal</h2>
          <select className="select input-sm no-print" style={{ width: 'auto', maxWidth: 260 }} aria-label="Goal" value={goal?.id ?? ''} onChange={(e) => setParams((p) => { const n = new URLSearchParams(p); n.set('goal', e.target.value); return n; })}><option value="">Choose a goal…</option>{pickable.map((g) => <option key={g.id} value={g.id}>{g.title}</option>)}</select></div>
        {goal ? <MonthTable goal={goal} rows={monthRows(goal, data, ctx)} highlight={period.kind === 'month' ? period.month : undefined} /> : <p className="muted">Choose a goal to see each month next to the running total.</p>}
      </Card>
      <div className="grid grid-2 report-grid">
        <GoalCharts goals={r.goals} />
        <GoalList title="Open goals" rows={r.goals.inProgress} ctx={ctx} empty="No open goals in this period." />
        <Card><div className="card-title"><h2>Moved forward</h2></div>{moved.length === 0 ? <None>No progress was recorded in this period.</None> : <ul className="history-list">{moved.map(({ g, v }) => <li key={g.id}><Link to={`/goals/${g.id}`} className="goal-link grow truncate"><strong>{g.title}</strong></Link><span>{v! > 0 ? '+' : ''}{withUnit(v!, goalUnit(g))}</span></li>)}</ul>}</Card>
      </div>
      <Timeline items={achievements(r.goals)} />
    </>
  );
}

export function HabitAnalytics() {
  const data = useData();
  const { period, set, ctx } = usePeriod([...ALL]);
  const h = useMemo(() => periodReport(data, period.range, ctx).habits, [data, period, ctx]);
  return (
    <>
      <ReportHeader title="Habit analytics" sub={period.label}><PeriodPicker period={period} set={set} kinds={[...ALL]} today={ctx.today} /><ExportButtons name={`Habit report ${period.name}`} sections={() => habitSections(h)} /></ReportHeader>
      <div className="grid grid-2 report-grid"><HabitSection habits={h} oneMonth={period.kind === 'month'} detail /></div>
      {h.due > 0 && <ChartCard title="Completion by habit"><HBars color={CH.habit} rows={h.habits.map((x) => ({ key: x.id, label: `${x.emoji ?? ''} ${x.name}`, value: x.rate ?? 0, max: 100, text: `${percent(x.rate)} (${x.done} of ${x.due})` }))} /></ChartCard>}
      <RemovedItems kind="habit" />
    </>
  );
}

export function TaskAnalytics() {
  const data = useData();
  const { period, set, ctx } = usePeriod([...ALL]);
  const t = useMemo(() => periodReport(data, period.range, ctx).tasks, [data, period, ctx]);
  const list = (rows: typeof t.completedTasks) => rows.slice(0, 50).map((x) => [x.title, x.dueDate ? dayName(x.dueDate) : '–']);
  return (
    <>
      <ReportHeader title="Task analytics" sub={period.label}><PeriodPicker period={period} set={set} kinds={[...ALL]} today={ctx.today} /><ExportButtons name={`Task report ${period.name}`} sections={() => taskSections(t, ctx)} /></ReportHeader>
      <div className="grid grid-2 report-grid">
        <TaskSection tasks={t} /><TaskBreakdown tasks={t} />
        {t.overdueTasks.length > 0 && <Card><div className="card-title"><h2>Overdue</h2><span className="muted">{t.overdue}</span></div><DataTable header={['Task', 'Due']} rows={list(t.overdueTasks)} /></Card>}
        {t.remainingTasks.length > 0 && <Card><div className="card-title"><h2>Remaining</h2><span className="muted">{t.remaining}</span></div><DataTable header={['Task', 'Due']} rows={list(t.remainingTasks)} /></Card>}
      </div>
      <RemovedItems kind="task" />
    </>
  );
}

/** Deleted items stay in past reports; the user can see that list and remove anything from it. */
function RemovedItems({ kind }: { kind: 'habit' | 'task' }) {
  const { activityLog } = useData();
  const dispatch = useDispatch();
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const list = activityLog.filter((a) => a.kind === kind).sort((a, b) => b.removedAt.localeCompare(a.removedAt));
  if (!list.length) return null;
  const name = (a: (typeof list)[number]) => String(a.item.title ?? a.item.name ?? 'Untitled');
  return (
    <p className="muted no-print" style={{ marginTop: 14, fontSize: 13 }}>
      {plural(list.length, `deleted ${kind}`)} still {list.length === 1 ? 'counts' : 'count'} in past reports. <button type="button" className="link-button" style={{ textDecoration: 'underline' }} onClick={() => setOpen(true)}>Review</button>
      <Modal open={open && !removing} small onClose={() => setOpen(false)} title={`Deleted ${kind}s in your history`} footer={<Button onClick={() => setOpen(false)}>Done</Button>}>
        <p className="soft" style={{ marginBottom: 10 }}>Kept so that earlier months do not change. Notes are not kept.</p>
        <ul className="history-list">{list.slice(0, 100).map((a) => <li key={a.id}><span className="grow truncate">{name(a)}</span><IconButton small danger label={`Remove ${name(a)} from history`} onClick={() => setRemoving(a.id)}><Archive size={14} /></IconButton></li>)}</ul>
      </Modal>
      <ConfirmDialog open={!!removing} title="Remove from history?" confirmLabel="Remove" message="Past reports will no longer count this item. This cannot be undone." onCancel={() => setRemoving(null)}
        onConfirm={() => { if (removing) dispatch({ type: 'activity/remove', id: removing }); setRemoving(null); }} />
    </p>
  );
}

// ---------- Reflections ----------
function Journal({ kind, id, questions }: { kind: 'month' | 'year'; id: string; questions: readonly { key: string; q: string }[] }) {
  const { reviews } = useData();
  const dispatch = useDispatch();
  const saved = reviews.find((r) => r.period === kind && r.key === id);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const dirty = Object.entries(draft).some(([k, v]) => v !== (saved?.answers[k] ?? ''));
  const save = () => { void dispatch({ type: 'review/save', period: kind, key: id, answers: draft }); setDraft({}); toast('Reflection saved'); };
  // Leaving the page (or picking another month) keeps what was written.
  const latest = useRef<() => void>(() => {});
  latest.current = () => { if (dirty) void dispatch({ type: 'review/save', period: kind, key: id, answers: draft }); };
  useEffect(() => () => latest.current(), []);
  return (
    <Card className="journal">
      {questions.map(({ key, q }) => (
        <label key={key} className="journal-q"><span>{q}</span><textarea className="textarea" maxLength={5000} rows={2} value={draft[key] ?? saved?.answers[key] ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))} /></label>
      ))}
      <div className="row-between wrap no-print"><span className="muted" style={{ fontSize: 13 }}>{dirty ? 'Not saved yet' : saved ? `Saved ${new Date(saved.updatedAt).toLocaleString()}` : 'Answer as many or as few as you like.'}</span><Button onClick={save} disabled={!dirty}>Save reflection</Button></div>
    </Card>
  );
}

export function MonthlyReflection() {
  const data = useData();
  const { period, set, ctx } = usePeriod(['month']);
  const r = useMemo(() => periodReport(data, period.range, ctx), [data, period, ctx]);
  const carnation = useActivePalette() === 'classic';
  const past = data.reviews.filter((x) => x.period === 'month').sort((a, b) => b.key.localeCompare(a.key));
  const moved = r.annual.filter((x) => (x.month?.actual ?? 0) > 0);
  return (
    <>
      <ReportHeader title={`Reflection on ${period.label}`} sub="Optional, private, and yours to revisit."><MonthPicker value={period.month} onChange={(m) => set({ m, y: m.slice(0, 4) })} /></ReportHeader>
      <div className="grid reflect-grid">
        <Journal key={period.month} kind="month" id={period.month} questions={MONTH_QUESTIONS} />
        <div className="stack" style={{ gap: 18 }}>
          {carnation && <ReflectionArt />}
          <Card>
            <div className="card-title"><h2><Emo e="🌿" icon={ChartColumn} tone="mint" />{' '}To help you remember</h2></div>
            <ul className="history-list">
              <li><span className="grow">Tasks completed</span><strong>{r.tasks.completed}</strong></li>
              <li><span className="grow">Habit completion</span><strong>{percent(r.habits.rate, NO_DATA)}</strong></li>
              <li><span className="grow">Milestones reached</span><strong>{r.goals.milestones.length}</strong></li>
              {moved.map((x) => <li key={x.goal.id}><Link className="grow truncate goal-link" to={`/goals/${x.goal.id}`}>{x.goal.title}</Link><strong>+{withUnit(x.month!.actual!, goalUnit(x.goal))}</strong></li>)}
              {r.goals.behind.map((x) => <li key={`b${x.goal.id}`}><Link className="grow truncate goal-link" to={`/goals/${x.goal.id}`}>{x.goal.title}</Link><StatusBadge standing={x.standing} /></li>)}
            </ul>
            <Link to={`/stats?m=${period.month}`} className="btn btn-soft btn-sm" style={{ marginTop: 12 }}>Open the monthly report</Link>
          </Card>
          {past.length > 0 && <Card><div className="card-title"><h2><Emo e="📚" icon={BookHeart} tone="peach" />{' '}Earlier reflections</h2></div><div className="month-buttons">{past.map((x) => <button type="button" key={x.id} className={x.key === period.month ? 'has on' : 'has'} onClick={() => set({ m: x.key, y: x.key.slice(0, 4) })}>{monthName(x.key, { month: 'short', year: 'numeric' })}</button>)}</div></Card>}
        </div>
      </div>
    </>
  );
}

// ---------- Year in review ----------
export function YearInReview() {
  const data = useData();
  const { period, set, ctx } = usePeriod(['year']);
  const carnation = useActivePalette() === 'classic';
  const y = useMemo(() => yearReport(data, period.year, ctx), [data, period.year, ctx]);
  const v = useMemo(() => yearInReview(y, data), [y, data]);
  const running = String(period.year) === ctx.today.slice(0, 4);
  const years = [...new Set([...data.reviews.filter((r) => r.period === 'year').map((r) => Number(r.key)), ...(y.firstDay ? Array.from({ length: Number(monthOf(ctx.today).slice(0, 4)) - Number(y.firstDay.slice(0, 4)) + 1 }, (_, i) => Number(y.firstDay!.slice(0, 4)) + i) : [])])].sort((a, b) => b - a);
  const list = (rows: typeof v.completed, empty: string) => (rows.length ? <ul className="review-list">{rows.map((x) => <li key={x.goal.id}><Link to={`/goals/${x.goal.id}`} className="goal-link">{x.goal.title}</Link>{!isCountdownGoal(x.goal) && <span className="muted"> {percent(x.standing.percent, NO_DATA)}</span>}</li>)}</ul> : <None>{empty}</None>);
  return (
    <div className="review">
      <ReportHeader title="My Year in Review" sub={running ? 'The year is still growing: this page fills in as you go.' : undefined}><YearPicker value={period.year} onChange={(n) => set({ y: String(n) })} /><ExportButtons name={`Year in review ${period.year}`} sections={() => [
        { title: `Year in review ${period.year}`, header: ['Goal', 'Result', 'Progress %'], rows: [...v.completed.map((x) => [x.goal.title, 'Completed', x.standing.percent]), ...v.partly.map((x) => [x.goal.title, 'Partly', x.standing.percent]), ...v.notCompleted.map((x) => [x.goal.title, 'Not completed', x.standing.percent])] },
        { title: 'Reflection', header: ['Question', 'Answer'], rows: YEAR_QUESTIONS.map((q) => [q.q, data.reviews.find((r) => r.period === 'year' && r.key === String(period.year))?.answers[q.key]]) }]} /></ReportHeader>
      {years.length > 1 && <div className="month-buttons no-print" aria-label="Years">{years.map((n) => <button type="button" key={n} className={n === period.year ? 'has on' : 'has'} onClick={() => set({ y: String(n) })}>{n}</button>)}</div>}

      <Card className="review-cover">
        {carnation ? <WreathArt /> : <Mark stem />}<div><p className="muted">A look back at</p><h2>{period.year}</h2>
          <p className="soft">{y.overallProgress === null ? 'No annual goal was measured this year, and that is fine.' : `Your annual goals reached ${percent(y.overallProgress)} on average.`} {y.activeDays > 0 && `You made some progress on ${plural(y.activeDays, 'day')}.`}</p></div>
      </Card>
      <div className="grid grid-3 report-grid">
        <Card><div className="card-title"><h2><Emo e="🌻" icon={Trophy} tone="gold" />{' '}Goals completed</h2></div>{list(v.completed, 'No annual goal was completed.')}</Card>
        <Card><div className="card-title"><h2><Emo e="🌱" icon={Sprout} tone="mint" />{' '}{running ? 'Still growing' : 'Partly achieved'}</h2></div>{list(v.partly, 'None.')}</Card>
        <Card><div className="card-title"><h2><Emo e="🍃" icon={Target} tone="blue" />{' '}{running ? 'Not started yet' : 'Not completed'}</h2></div>{list(v.notCompleted, 'None.')}</Card>
        <Card><div className="card-title"><h2><Emo e="🚩" icon={Sparkles} tone="peach" />{' '}Biggest milestones</h2></div>{v.biggestMilestones.length ? <ul className="review-list">{v.biggestMilestones.map((m, i) => <li key={i}>{m.title}<span className="muted"> {m.goalTitle}, {dayName(m.day, { month: 'short', day: 'numeric' })}</span></li>)}</ul> : <None>No milestone was reached.</None>}<p className="chart-note">Ordered by the weight you gave them.</p></Card>
        <Card><div className="card-title"><h2><Emo e="💧" icon={Sprout} tone="mint" />{' '}Most consistent habits</h2></div>{v.consistentHabits.length ? <ul className="review-list">{v.consistentHabits.map((h) => <li key={h.id}>{h.emoji} {h.name}<span className="muted"> {h.done} of {h.due} days ({percent(h.rate)})</span></li>)}</ul> : <None>Not enough habit days recorded.</None>}</Card>
        <Card><div className="card-title"><h2><Emo e="☀️" icon={CalendarDays} tone="gold" />{' '}Shining moments</h2></div>
          <dl className="answers"><div><dt>Most productive month</dt><dd>{v.productiveMonth ? `${monthName(v.productiveMonth.month, { month: 'long' })}, with ${plural(v.productiveMonth.tasks, 'completed task')}` : NO_DATA}</dd></div>
            <div><dt>Most improved category</dt><dd>{v.improvedCategory ? `${v.improvedCategory.name}: from ${v.improvedCategory.before} to ${v.improvedCategory.after} completed tasks` : 'Not enough history to compare'}</dd></div></dl>
          {v.improvedCategory && <p className="chart-note">Compares {v.improvedCategory.beforeLabel} with {v.improvedCategory.afterLabel}.</p>}</Card>
      </div>
      <Timeline items={achievements(y.total.goals)} title="Your achievements" />
      <h3 className="section-title">In your own words</h3>
      <Journal key={period.year} kind="year" id={String(period.year)} questions={YEAR_QUESTIONS} />
    </div>
  );
}
