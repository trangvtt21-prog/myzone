// Report sections used by both the overviews and the detailed tabs.
import { CalendarCheck2, CalendarRange, Flag, Flame, ListChecks, Repeat, Sprout, Tag, Target } from 'lucide-react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  goalEnd, goalUnit, isCountdownGoal, type Ctx, type GoalReport, type GoalReportRow, type HabitReport, type MilestoneDone, type PeriodReport, type TaskReport,
} from '@shared/logic/growth';
import { AreaTrend, Bars, CH, ChartCard, DataTable, Donut, HBars, MonthHeat } from '../../components/charts';
import { Emo } from '../../components/Emo';
import { StatusBadge } from '../../components/goals/GoalBits';
import { Card, cx } from '../../components/ui';
import { dayName, NO_DATA, num, percent, plural, withUnit } from '../../lib/fmt';
import { useData, useSettings } from '../../store/useAppStore';

export const None = ({ children = NO_DATA }: { children?: ReactNode }) => <p className="muted no-data">{children}</p>;

export function Delta({ value, unit = '', what = 'last month' }: { value: number | null; unit?: string; what?: string }) {
  if (value === null) return <span className="muted">Not enough history to compare</span>;
  const r = Math.round(value);
  if (r === 0) return <span className="muted">No change from {what}</span>;
  return <span className={cx('delta', r > 0 ? 'up' : 'down')}>{r > 0 ? '▲' : '▼'} {num(Math.abs(r))}{unit} vs {what}</span>;
}

/** Annual goals: this month alone next to the running total, never mixed. */
export function AnnualGoalsTable({ rows, month, title = 'Annual goals this month' }: { rows: GoalReportRow[]; month: boolean; title?: string }) {
  const nav = useNavigate();
  return (
    <Card>
      <div className="card-title"><h2><Emo e="🌻" icon={Target} tone="gold" />{' '}{title}</h2></div>
      {rows.length === 0 ? <None>No annual goals ran in this period.</None> : (
        <div className="table-scroll" data-scroll-x>
          <table className="breakdown month-table goal-table">
            <thead>
              <tr><th rowSpan={2}>Goal</th><th rowSpan={2}>Annual target</th>{month && <th colSpan={3} className="grp">This month alone</th>}<th colSpan={3} className="grp">So far in total</th><th rowSpan={2}>Status</th></tr>
              <tr>{month && <><th>Planned</th><th>Actual</th><th>Achieved</th></>}<th>Planned</th><th>Actual</th><th>Of target</th></tr>
            </thead>
            <tbody>
              {rows.map(({ goal: g, standing: s, month: m }) => {
                const u = goalUnit(g);
                const v = (n: number | null | undefined) => (n === null || n === undefined ? '–' : withUnit(Math.round(n * 100) / 100, u === '%' ? '%' : ''));
                const cd = isCountdownGoal(g);
                return (
                  <tr key={g.id} className="clickable-row" tabIndex={0} onClick={() => nav(`/goals/${g.id}`)} onKeyDown={(e) => { if (e.key === 'Enter') nav(`/goals/${g.id}`); }} title="Open the full monthly history">
                    <td><strong>{g.title}</strong></td><td>{cd ? 'Countdown' : withUnit(s.target, u)}</td>
                    {month && <><td>{v(m?.planned)}</td><td>{v(m?.actual)}</td><td><strong>{percent(m?.achievement ?? null)}</strong></td></>}
                    <td>{m?.cumulativePlanned != null ? v(m.cumulativePlanned) : g.monthlyPlan?.length || s.expected === null ? v(s.expected) : `≈ ${v(Math.round(s.expected * 10) / 10)}`}</td><td>{v(m ? m.cumulativeActual : s.achieved)}</td><td><strong>{percent(m ? m.cumulativePercent : s.percent)}</strong></td>
                    <td><StatusBadge standing={s} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {rows.length > 0 && <p className="chart-note">{month && 'Achieved = this month’s actual ÷ this month’s target. '}Of target = everything so far ÷ the annual target. A dash means nothing was planned or recorded; ≈ is what the time passed would suggest for a goal without a monthly plan. Select a goal to see all of its months.</p>}
    </Card>
  );
}

export function GoalList({ title, rows, ctx, empty }: { title: string; rows: GoalReportRow[]; ctx: Ctx; empty: string }) {
  const nav = useNavigate();
  return (
    <Card>
      <div className="card-title"><h2>{title}</h2><span className="muted">{rows.length}</span></div>
      {rows.length === 0 ? <None>{empty}</None> : (
        <HBars rows={rows.slice(0, 12).map(({ goal: g, standing: s }) => ({ key: g.id, label: <>{g.title} <small className="muted">by {dayName(goalEnd(g, ctx.tz), { month: 'short', day: 'numeric' })}</small></>, value: s.percent ?? 0, max: 100, text: isCountdownGoal(g) ? 'Countdown' : percent(s.percent, NO_DATA), color: s.overdue ? CH.late : CH.goal, onClick: () => nav(`/goals/${g.id}`) }))} />
      )}
    </Card>
  );
}

export function GoalCharts({ goals }: { goals: GoalReport }) {
  return (
    <>
      <ChartCard title={<><Emo e="🏷️" icon={Tag} tone="peach" /> Goals by category</>} note="Completed goals of all goals that ran in this period (cancelled goals left out).">
        {goals.byCategory.length === 0 ? <None>No goals in this period.</None> : <HBars rows={goals.byCategory.map((c) => ({ key: c.id, label: c.name, value: c.completed, max: c.total, text: `${c.completed} of ${c.total}` }))} />}
      </ChartCard>
      <ChartCard title={<><Emo e="🎯" icon={Target} tone="gold" /> Goal achievement spread</>} note="How many goals had reached each share of their target by the end of the period. Countdowns and goals without records are left out."
        table={goals.distribution.length ? { header: ['Achieved', 'Goals'], rows: goals.distribution.map((d) => [d.label, d.count]) } : undefined}>
        {goals.distribution.length === 0 ? <None /> : <Bars data={goals.distribution.map((d) => ({ label: d.label, count: d.count }))} series={[{ key: 'count', name: 'Goals', color: CH.goal }]} />}
      </ChartCard>
    </>
  );
}

export function Timeline({ items, title = 'Achievements' }: { items: { day: string; title: string; sub?: string; kind: 'goal' | 'milestone' }[]; title?: string }) {
  return (
    <Card>
      <div className="card-title"><h2><Emo e="🌼" icon={Flag} tone="gold" />{' '}{title}</h2><span className="muted">{items.length}</span></div>
      {items.length === 0 ? <None>No goals or milestones were completed in this period.</None> : (
        <ol className="timeline">{items.map((i, n) => <li key={n} className={i.kind}><time>{dayName(i.day, { month: 'short', day: 'numeric' })}</time><div><strong>{i.title}</strong><span className="muted">{i.kind === 'goal' ? 'Goal completed' : `Milestone${i.sub ? ` of ${i.sub}` : ''}`}</span></div></li>)}</ol>
      )}
    </Card>
  );
}
export const achievements = (g: GoalReport) => [
  ...g.completed.map((x) => ({ day: x.day, title: x.goal.title, kind: 'goal' as const })),
  ...g.milestones.map((m: MilestoneDone) => ({ day: m.day, title: m.title, sub: m.goalTitle, kind: 'milestone' as const })),
].sort((a, b) => a.day.localeCompare(b.day));

/** Long periods are shown per week: a year of single days is only noise. */
function trend(daily: HabitReport['daily']) {
  if (daily.length <= 62) return daily.map((d) => ({ label: dayName(d.day, { month: 'short', day: 'numeric' }), rate: d.rate }));
  const out: { label: string; full: string; rate: number | null }[] = [];
  for (let i = 0; i < daily.length; i += 7) {
    const w = daily.slice(i, i + 7);
    const due = w.reduce((s, d) => s + d.due, 0);
    out.push({ label: dayName(w[0].day, { month: 'short', day: 'numeric' }), full: `Week from ${dayName(w[0].day)}`, rate: due ? (w.reduce((s, d) => s + d.done, 0) / due) * 100 : null });
  }
  return out;
}

export function HabitSection({ habits, oneMonth, detail }: { habits: HabitReport; oneMonth: boolean; detail?: boolean }) {
  const { weekStartsOn } = useSettings();
  const h = habits;
  if (!h.due) return <Card><div className="card-title"><h2><Emo e="🌱" icon={Sprout} tone="mint" />{' '}Habits</h2></div><None>No habit was scheduled in this period.</None></Card>;
  const best = h.habits[0];
  const least = h.habits.length > 1 ? h.habits[h.habits.length - 1] : null;
  const rateNote = 'Completion = completed scheduled days ÷ scheduled days. Rest days, paused or archived time, days before the habit existed and future days are left out; today counts once it is checked.';
  return (
    <>
      <ChartCard title={<><Emo e="🌱" icon={Sprout} tone="mint" /> Habit consistency</>} note={rateNote} table={{ header: ['Habit', 'Scheduled', 'Completed', 'Completion', 'Current streak', 'Longest streak'], rows: h.habits.map((x) => [x.name, x.due, x.done, percent(x.rate), x.currentStreak, x.longestStreak]) }}>
        <Donut parts={[{ name: 'Completed', value: h.done, color: CH.habit }, { name: 'Missed', value: h.due - h.done, color: CH.rest }]} center={percent(h.rate)} caption={`${h.done} of ${h.due}`} />
        <div className="facts">
          <div><Sprout size={15} aria-hidden /> Most consistent: <strong>{best.name}</strong> ({percent(best.rate)})</div>
          {least && least.rate !== best.rate && <div><Repeat size={15} aria-hidden /> Needs some care: <strong>{least.name}</strong> ({percent(least.rate)})</div>}
          <div><Flame size={15} aria-hidden /> Longest streak: <strong>{plural(Math.max(...h.habits.map((x) => x.longestStreak)), 'day')}</strong></div>
        </div>
      </ChartCard>
      <ChartCard title={<><Emo e="📅" icon={CalendarCheck2} tone="mint" /> {oneMonth ? 'Day by day' : h.daily.length > 62 ? 'Weekly trend' : 'Daily trend'}</>} note={oneMonth ? 'Darker = a larger share of that day’s habits. Empty = nothing scheduled.' : 'Share of the scheduled habits that was completed.'}
        table={{ header: ['Day', 'Completed', 'Scheduled', 'Completion'], rows: h.daily.filter((d) => d.due).map((d) => [dayName(d.day), d.done, d.due, percent(d.rate)]) }}>
        {oneMonth ? <MonthHeat days={h.daily} weekStartsOn={weekStartsOn} />
          : <AreaTrend data={trend(h.daily)} dataKey="rate" name="Completed" color={CH.habit} unit="%" max={100} />}
      </ChartCard>
      {detail && (
        <Card className="span-all">
          <div className="card-title"><h2>Every habit</h2></div>
          <DataTable header={['Habit', 'Completed', 'Scheduled', 'Completion', 'Current streak', 'Longest in period']} rows={h.habits.map((x) => [<>{x.emoji} {x.name}{x.removed ? ' (deleted)' : x.archived ? ' (archived)' : ''}</>, x.done, x.due, <strong key="r">{percent(x.rate)}</strong>, x.currentStreak, x.longestStreak])} />
        </Card>
      )}
    </>
  );
}

export function TaskSection({ tasks: t }: { tasks: TaskReport }) {
  const nothing = !t.eligible && !t.created && !t.completed;
  if (nothing) return <Card><div className="card-title"><h2><Emo e="✅" icon={ListChecks} tone="mint" />{' '}Tasks</h2></div><None>No tasks in this period.</None></Card>;
  return (
    <>
      <ChartCard title={<><Emo e="✅" icon={ListChecks} tone="mint" /> Task completion</>} note="Rate = done ÷ tasks that were due in the period or completed in it. Tasks without a date count when you complete them.">
        <Donut parts={[{ name: 'Done', value: t.done, color: CH.task }, { name: 'Remaining', value: t.remaining, color: CH.rest }]} center={percent(t.rate)} caption={`${t.done} of ${t.eligible}`} />
        <div className="facts"><div>Created: <strong>{t.created}</strong></div><div>Completed: <strong>{t.completed}</strong></div><div className={cx(t.overdue > 0 && 'late')}>Overdue: <strong>{t.overdue}</strong></div></div>
      </ChartCard>
      {t.weekly.length > 0 && (
        <ChartCard title={<><Emo e="📈" icon={CalendarRange} tone="blue" /> Completed per week</>} note="Weeks counted from the first day of the period." table={{ header: ['Days', 'Completed'], rows: t.weekly.map((w) => [`${dayName(w.from)} to ${dayName(w.to)}`, w.completed]) }}>
          <Bars data={t.weekly.map((w) => ({ label: w.label, full: `${dayName(w.from)} to ${dayName(w.to)}`, completed: w.completed }))} series={[{ key: 'completed', name: 'Completed', color: CH.task }]} />
        </ChartCard>
      )}
    </>
  );
}

export function TaskBreakdown({ tasks: t }: { tasks: TaskReport }) {
  const nav = useNavigate();
  const { goals } = useData();
  const cMax = Math.max(1, ...t.byCategory.map((c) => c.completed));
  const gMax = Math.max(1, ...t.byGoal.map((c) => c.completed));
  return (
    <>
      <ChartCard title={<><Emo e="🏷️" icon={Tag} tone="peach" /> Completed by category</>}>
        {t.byCategory.length === 0 ? <None>No tasks were completed in this period.</None> : <HBars color={CH.task} rows={t.byCategory.map((c) => ({ key: c.id, label: c.name, value: c.completed, max: cMax, text: num(c.completed) }))} />}
      </ChartCard>
      <ChartCard title={<><Emo e="🎯" icon={Target} tone="gold" /> Completed by goal</>}>
        {t.byGoal.length === 0 ? <None>No completed task was linked to a goal.</None> : <HBars color={CH.task} rows={t.byGoal.map((g) => ({ key: g.id, label: g.title, value: g.completed, max: gMax, text: num(g.completed), onClick: goals.some((x) => x.id === g.id) ? () => nav(`/goals/${g.id}`) : undefined }))} />}
      </ChartCard>
    </>
  );
}

export const isEmptyReport = (r: PeriodReport) => !r.annual.length && !r.habits.due && !r.tasks.eligible && !r.tasks.created && !r.events && !r.goals.completed.length && !r.goals.inProgress.length && !r.goals.milestones.length;
