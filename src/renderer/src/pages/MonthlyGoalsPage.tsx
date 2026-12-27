import { CalendarDays, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { goalEnd, goalStanding, goalStart, goalUnit, isCountdownGoal, monthOf, monthRange, monthRow } from '@shared/logic/growth';
import type { Goal } from '@shared/types';
import { Emo } from '../components/Emo';
import { GoalsNav, MonthPicker, QuickProgress, StatusBadge } from '../components/goals/GoalBits';
import { Button, Card, EmptyState, ProgressBar } from '../components/ui';
import { useGrowthCtx } from '../hooks/useNow';
import { CloudStarArt } from '../illustrations';
import { dayName, monthName, NO_DATA, percent, signed, withUnit } from '../lib/fmt';
import { useData } from '../store/useAppStore';
import { GoalFormModal, PERIOD_LABEL } from './GoalsPage';

/** One month at a time: what each bigger goal asks of it, and the goals that belong to the month itself. */
export function MonthlyGoalsPage() {
  const data = useData();
  const ctx = useGrowthCtx();
  const [params, setParams] = useSearchParams();
  const [form, setForm] = useState<{ goal: Goal | null } | null>(null);
  const month = params.get('m') ?? monthOf(ctx.today);
  const r = monthRange(month);
  const asOf = { ...ctx, today: r.to < ctx.today ? r.to : ctx.today };
  const running = data.goals.filter((g) => !g.deletedAt && g.status !== 'archived' && goalStart(g, ctx.tz) <= r.to && goalEnd(g, ctx.tz) >= r.from);
  const long = running.filter((g) => !isCountdownGoal(g) && (g.monthlyPlan?.length || g.period === 'annual'));
  const own = running.filter((g) => g.period && !long.includes(g) && ['daily', 'weekly', 'monthly'].includes(g.period));

  return (
    <div className="page">
      <div className="page-header">
        <div><h1>Monthly Goals <Emo e="🌿" /></h1><p>Small steps for this month, and how they add up.</p></div>
        <div className="row wrap"><MonthPicker value={month} onChange={(m) => setParams({ m })} /><Button onClick={() => setForm({ goal: null })}><Plus size={16} /> New monthly goal</Button></div>
      </div>
      <GoalsNav />
      <Card>
        <div className="card-title"><h2><Emo e="🌻" icon={CalendarDays} tone="gold" />{' '}{monthName(month, { month: 'long' })} in your bigger goals</h2></div>
        {long.length === 0 ? <p className="muted">No goal has a plan for this month. Open an annual goal and choose Edit to give each month its own target.</p> : (
          <div className="stack">
            {long.map((g) => {
              const m = monthRow(g, data, month, ctx);
              const unit = goalUnit(g);
              return (
                <div key={g.id} className="milestone-card" data-goal-id={g.id}>
                  <div className="row wrap"><span aria-hidden>{g.emoji ?? '🎯'}</span><Link to={`/goals/${g.id}`} className="goal-link grow"><strong>{g.title}</strong></Link><StatusBadge standing={goalStanding(g, data, asOf)} /><Button variant="ghost" size="sm" onClick={() => setForm({ goal: g })}>Edit plan</Button></div>
                  <div className="two-meters">
                    <div><div className="row-between"><span className="muted">This month</span><strong>{m.actual === null ? (m.state === 'future' ? 'Upcoming' : NO_DATA) : withUnit(m.actual, unit)}{m.planned !== null && <span className="soft"> of {withUnit(m.planned, unit)}</span>}</strong></div>
                      <ProgressBar value={m.achievement ?? 0} color={g.color} small /><span className="muted">{m.planned === null ? 'No target for this month' : m.achievement === null ? '–' : `${percent(m.achievement)} of this month’s target${m.difference !== null && m.state === 'past' ? `, ${signed(m.difference)}` : ''}`}</span></div>
                    <div><div className="row-between"><span className="muted">Whole goal so far</span><strong>{m.cumulativeActual === null ? '–' : withUnit(m.cumulativeActual, unit)}{m.cumulativePlanned !== null && <span className="soft"> of {withUnit(m.cumulativePlanned, unit)} planned</span>}</strong></div>
                      <ProgressBar value={m.cumulativePercent ?? 0} color={g.color} small /><span className="muted">{m.cumulativePercent === null ? '–' : `${percent(m.cumulativePercent)} of the goal`}{m.plannedPercent !== null && `, planned ${percent(m.plannedPercent)}`}</span></div>
                  </div>
                  <QuickProgress goal={g} compact />
                </div>
              );
            })}
          </div>
        )}
      </Card>
      <Card>
        <div className="card-title"><h2><Emo e="🌱" icon={CalendarDays} tone="mint" />{' '}Goals just for {monthName(month, { month: 'long' })}</h2></div>
        {own.length === 0 ? <EmptyState compact art={<CloudStarArt />} title="No monthly goals yet" text="A monthly, weekly or daily goal that runs in this month shows up here." /> : (
          <div className="stack">
            {own.map((g) => {
              const s = goalStanding(g, data, asOf);
              return (
                <div key={g.id} className="milestone-card" data-goal-id={g.id}>
                  <div className="row wrap"><span aria-hidden>{g.emoji ?? '🎯'}</span><Link to={`/goals/${g.id}`} className="goal-link grow"><strong>{g.title}</strong></Link><span className="chip">{PERIOD_LABEL[g.period!]}</span><StatusBadge standing={s} /></div>
                  <div className="row-between"><span className="soft">{s.achieved === null ? NO_DATA : `${withUnit(s.achieved, goalUnit(g))} of ${withUnit(s.target, goalUnit(g))}`}, until {dayName(goalEnd(g, ctx.tz), { month: 'short', day: 'numeric' })}</span><strong>{percent(s.percent)}</strong></div>
                  <ProgressBar value={s.percent ?? 0} color={g.color} small />
                  <QuickProgress goal={g} compact />
                </div>
              );
            })}
          </div>
        )}
      </Card>
      <GoalFormModal goal={form?.goal ?? null} defaults={{ period: 'monthly', month }} open={!!form} onClose={() => setForm(null)} />
    </div>
  );
}
