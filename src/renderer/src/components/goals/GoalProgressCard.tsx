// The goal page's progress section: where the goal stands and why, the monthly plan
// against what happened, and the full history with corrections.
import { Ban, ChartSpline, History, NotebookPen, Pause, Pencil, Play, Trash2 } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import {
  activeEntries, goalStanding, goalUnit, isCountdownGoal, isNumberGoal, monthOf, monthRows, progressOf, STATUS_LABEL, type GoalStanding, type MonthRow,
} from '@shared/logic/growth';
import { addDaysKey } from '@shared/logic/tz';
import { MANUAL_STATUSES } from '@shared/schema';
import type { Goal, GoalProgress, ManualStatus } from '@shared/types';
import { newId } from '../../factories';
import { useGrowthCtx } from '../../hooks/useNow';
import { dayName, monthName, NO_DATA, num, percent, signed, withUnit } from '../../lib/fmt';
import { useData, useDispatch } from '../../store/useAppStore';
import { Emo } from '../Emo';
import { toast } from '../Toast';
import { Button, Card, ConfirmDialog, IconButton, ProgressBar, cx } from '../ui';
import { ProgressModal, QuickProgress } from './GoalBits';

// Charts are heavy: loaded only when a goal has something to draw.
const GoalPlanChart = lazy(() => import('./GoalPlanChart'));

/** One sentence that says why the status is what it is. */
export function standingReason(g: Goal, s: GoalStanding, today: string): string {
  const unit = goalUnit(g);
  if (s.auto === 'completed') return `Completed on ${dayName(s.completedOn!)}.`;
  if (s.auto === 'cancelled') return 'You cancelled this goal. Its history is kept.';
  if (s.auto === 'paused') return 'Paused. Paused days do not count against you.';
  if (s.auto === 'countdown') return 'This goal counts time, so there is no achievement to compare.';
  if (s.overdue) return `The target date has passed at ${percent(s.percent)}. You can still finish it, or move the date.`;
  if (s.achieved === null) return 'Nothing recorded yet. Your first update starts the history.';
  if (s.expected === null) return 'The first period is still running, so there is nothing to compare yet.';
  const by = `by ${dayName(addDaysKey(`${monthOf(today)}-01`, -1))}`;
  const basis = g.monthlyPlan?.length ? 'planned' : 'expected from the time passed';
  if (s.expected === 0) return `Nothing was planned ${by}.`;
  return `${withUnit(s.achieved, unit)} so far, compared with ${withUnit(Math.round(s.expected * 100) / 100, unit)} ${basis} (${percent((s.achieved / s.expected) * 100)}). On track from 90%, behind from 60%.`;
}

const ROW_LABEL: Record<MonthRow['status'], string> = { future: 'Upcoming', 'in-progress': 'In progress', met: 'Reached', partly: 'Partly', missed: 'Not reached', 'no-target': 'No target', 'no-data': NO_DATA };

export function MonthTable({ goal, rows, highlight }: { goal: Goal; rows: MonthRow[]; highlight?: string }) {
  const unit = goalUnit(goal);
  const v = (n: number | null) => (n === null ? '–' : withUnit(n, unit === '%' ? '%' : ''));
  const hasPlan = !!goal.monthlyPlan?.length;
  return (
    <div className="table-scroll" data-scroll-x>
      <table className="breakdown month-table" aria-label="Monthly plan and progress">
        <thead>
          <tr><th rowSpan={2}>Month</th><th colSpan={hasPlan ? 4 : 1} className="grp">This month alone</th><th colSpan={hasPlan ? 3 : 2} className="grp">So far, all months together</th><th rowSpan={2}>Month result</th></tr>
          <tr>{hasPlan && <th>Planned</th>}<th>Actual</th>{hasPlan && <><th>Achieved</th><th>Difference</th></>}{hasPlan && <th>Planned</th>}<th>Actual</th><th>Of the goal</th></tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.month} className={cx(r.state, highlight === r.month && 'hl')}>
              <td>{monthName(r.month, { month: 'short', year: 'numeric' })}</td>
              {hasPlan && <td>{v(r.planned)}</td>}
              <td><strong>{v(r.actual)}</strong></td>
              {hasPlan && <><td>{percent(r.achievement)}</td><td>{r.difference === null || r.state !== 'past' ? '–' : signed(r.difference)}</td></>}
              {hasPlan && <td>{v(r.cumulativePlanned)}</td>}
              <td>{v(r.cumulativeActual)}</td>
              <td>{percent(r.cumulativePercent)}</td>
              <td><span className={cx('mr', `mr-${r.status}`)}>{ROW_LABEL[r.status]}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function GoalProgressCard({ goal }: { goal: Goal }) {
  const data = useData();
  const dispatch = useDispatch();
  const ctx = useGrowthCtx();
  const [cancelling, setCancelling] = useState(false);
  const s = goalStanding(goal, data, ctx);
  const countdown = isCountdownGoal(goal);
  const rows = countdown ? [] : monthRows(goal, data, ctx);
  const unit = goalUnit(goal);
  const recorded = rows.some((r) => r.cumulativeActual);
  const canJudge = !['completed', 'cancelled', 'archived', 'paused', 'countdown'].includes(s.auto);
  const links = (goal.habitLinks ?? []).map((l) => ({ ...l, habit: data.habits.find((h) => h.id === l.habitId) }));

  return (
    <>
      <Card>
        <div className="card-title"><h2><Emo e="🌻" icon={ChartSpline} tone="gold" />{' '}Progress</h2></div>
        {!countdown && (
          <div className="progress-head">
            <div><strong className="big-number">{s.achieved === null && !s.completedOn ? '–' : isNumberGoal(goal) ? num(s.achieved ?? 0) : percent(s.percent)}</strong>{isNumberGoal(goal) && <span className="soft"> of {withUnit(s.target, unit)} · {percent(s.percent)}</span>}</div>
            <QuickProgress goal={goal} />
          </div>
        )}
        {!countdown && <ProgressBar value={s.percent ?? 0} color={goal.color} />}
        <p className="soft" style={{ marginTop: 10, fontSize: 13.5 }}>{standingReason(goal, s, ctx.today)}</p>
        {goal.progressMode === 'manual' && !isNumberGoal(goal) && goal.status === 'active' && (
          <input type="range" min={0} max={100} step={5} value={goal.manualProgress} aria-label="Progress" style={{ width: '100%', marginTop: 8 }}
            onChange={(e) => dispatch({ type: 'goal/update', id: goal.id, patch: { manualProgress: Number(e.target.value) } })} />
        )}
        {links.length > 0 && <p className="muted" style={{ fontSize: 13, marginTop: 6 }}>Linked habits: {links.map((l) => `${l.habit?.name ?? 'Deleted habit'} (+${num(l.perCheckIn)} ${unit} per check-in)`).join(', ')}</p>}

        {!goal.deletedAt && (
          <div className="row wrap no-print" style={{ marginTop: 12 }}>
            {canJudge && (
              <label className="row" style={{ gap: 8, fontSize: 13 }}><span className="muted">Status</span>
                <select className="select input-sm" style={{ width: 'auto' }} aria-label="Status shown" value={goal.manualStatus?.status ?? ''}
                  onChange={(e) => dispatch({ type: 'goal/setManualStatus', id: goal.id, status: (e.target.value || null) as ManualStatus | null })}>
                  <option value="">Automatic ({STATUS_LABEL[s.auto]})</option>
                  {MANUAL_STATUSES.map((m) => <option key={m} value={m}>Set by me: {STATUS_LABEL[m]}</option>)}
                </select></label>
            )}
            {goal.status === 'active' && (s.auto === 'paused'
              ? <Button variant="soft" size="sm" onClick={() => dispatch({ type: 'goal/setPaused', id: goal.id, paused: false })}><Play size={14} /> Resume</Button>
              : <Button variant="ghost" size="sm" onClick={() => dispatch({ type: 'goal/setPaused', id: goal.id, paused: true })}><Pause size={14} /> Pause</Button>)}
            {goal.status === 'active' && <Button variant="ghost" size="sm" onClick={() => setCancelling(true)}><Ban size={14} /> Cancel goal</Button>}
          </div>
        )}

        {recorded || goal.monthlyPlan?.length ? (
          <div style={{ marginTop: 18 }}>
            {rows.length > 1 && <Suspense fallback={<div className="chart-box" />}><GoalPlanChart rows={rows} unit={unit} target={s.target} /></Suspense>}
            <MonthTable goal={goal} rows={rows} highlight={monthOf(ctx.today)} />
            <p className="chart-note">Achieved = this month’s actual ÷ this month’s target. Of the goal = everything so far ÷ {withUnit(s.target, unit)}. A dash means nothing was recorded or planned.</p>
          </div>
        ) : !countdown && <p className="muted" style={{ marginTop: 14, fontSize: 13 }}>Month by month results appear here once progress is recorded.</p>}
      </Card>
      {!countdown && <HistoryCard goal={goal} />}
      <ReflectionCard goal={goal} />
      <ConfirmDialog open={cancelling} title="Cancel this goal?" confirmLabel="Cancel goal" message="It moves to the archive as cancelled, with all of its history. You can make it active again at any time."
        onCancel={() => setCancelling(false)} onConfirm={() => { dispatch({ type: 'goal/cancel', id: goal.id }); setCancelling(false); }} />
    </>
  );
}

function HistoryCard({ goal }: { goal: Goal }) {
  const data = useData();
  const dispatch = useDispatch();
  const ctx = useGrowthCtx();
  const [all, setAll] = useState(false);
  const [showOld, setShowOld] = useState(false);
  const [editing, setEditing] = useState<GoalProgress | null>(null);
  const number = isNumberGoal(goal);
  const records = progressOf(data, goal.id);
  const active = new Set(activeEntries(data, goal.id).map((e) => e.id));
  const entries = records.filter((p) => (number ? p.kind === 'entry' : p.kind === 'level')).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  const replaced = number ? entries.filter((e) => !active.has(e.id)) : [];
  const shown = entries.filter((e) => showOld || !number || active.has(e.id));
  const months = records.filter((p) => p.kind === 'month').sort((a, b) => b.month!.localeCompare(a.month!) || (b.version ?? 1) - (a.version ?? 1));
  const latest = new Map<string, number>();
  for (const m of months) latest.set(m.month!, Math.max(latest.get(m.month!) ?? 0, m.version ?? 1));
  const unit = goalUnit(goal);

  return (
    <Card>
      <div className="card-title"><h2><Emo e="🕰️" icon={History} tone="blue" />{' '}Progress history</h2>
        {replaced.length > 0 && <Button variant="ghost" size="sm" onClick={() => setShowOld((v) => !v)}>{showOld ? 'Hide' : 'Show'} corrected entries ({replaced.length})</Button>}</div>
      {shown.length === 0 ? <p className="muted">No progress recorded yet.</p> : (
        <ul className="history-list">
          {shown.slice(0, all ? undefined : 8).map((e) => {
            const old = number && !active.has(e.id);
            return (
              <li key={e.id} className={cx(old && 'old')}>
                <span className="hist-day">{dayName(e.date)}</span>
                <strong>{number ? `${signed(e.value)} ${unit}` : `${num(e.value)}%`}</strong>
                <span className="grow soft truncate">{old ? 'Corrected or removed' : e.note}</span>
                {number && !old && !goal.deletedAt && <>
                  <IconButton small label={`Correct entry of ${dayName(e.date)}`} onClick={() => setEditing(e)}><Pencil size={14} /></IconButton>
                  <IconButton small danger label={`Remove entry of ${dayName(e.date)}`} onClick={() => {
                    dispatch({ type: 'progress/void', id: newId(), entryId: e.id });
                    toast('Entry removed', { actionLabel: 'Undo', onAction: () => dispatch({ type: 'progress/add', id: newId(), goalId: goal.id, date: e.date, value: e.value, note: e.note, replaces: e.id }) });
                  }}><Trash2 size={14} /></IconButton>
                </>}
              </li>
            );
          })}
        </ul>
      )}
      {shown.length > 8 && <Button variant="ghost" size="sm" onClick={() => setAll((v) => !v)}>{all ? 'Show less' : `Show all ${shown.length}`}</Button>}
      {!number && <p className="chart-note">The percentage at the end of each day it changed. History starts on the day it was first recorded; earlier progress is not guessed.</p>}
      {months.length > 0 && (
        <details className="plan-details" style={{ marginTop: 12 }}>
          <summary>Saved month-end records ({months.length})</summary>
          <div className="table-scroll" data-scroll-x><table className="breakdown"><thead><tr><th>Month</th><th>Planned</th><th>Actual</th><th>Total so far</th><th>Saved on</th></tr></thead>
            <tbody>{months.map((m) => (
              <tr key={m.id} className={cx((m.version ?? 1) < (latest.get(m.month!) ?? 1) && 'old')}><td>{monthName(m.month!)}{(latest.get(m.month!) ?? 1) > 1 && ` (version ${m.version ?? 1})`}</td>
                <td>{m.planned === undefined ? '–' : num(m.planned)}</td><td>{num(m.value)}</td><td>{num(m.cumulativeActual ?? 0)}{m.percent !== undefined && ` (${percent(m.percent)})`}</td>
                <td>{new Date(m.createdAt).toLocaleDateString(undefined, { timeZone: ctx.tz, month: 'short', day: 'numeric', year: 'numeric' })}</td></tr>
            ))}</tbody></table></div>
          <p className="chart-note">Saved when a month ends and never overwritten. If you change a past month later, a new version is added.</p>
        </details>
      )}
      {editing && <ProgressModal goal={goal} entry={editing} onClose={() => setEditing(null)} />}
    </Card>
  );
}

function ReflectionCard({ goal }: { goal: Goal }) {
  const dispatch = useDispatch();
  const [text, setText] = useState(goal.reflection ?? '');
  const dirty = text.trim() !== (goal.reflection ?? '');
  return (
    <Card>
      <div className="card-title"><h2><Emo e="📖" icon={NotebookPen} tone="peach" />{' '}Reflection</h2>{dirty && <Button size="sm" onClick={() => { dispatch({ type: 'goal/update', id: goal.id, patch: { reflection: text.trim() || null } }); toast('Reflection saved'); }}>Save</Button>}</div>
      <textarea className="textarea" aria-label="Reflection on this goal" maxLength={5000} value={text} onChange={(e) => setText(e.target.value)} placeholder="What is this goal teaching you? (optional)" />
    </Card>
  );
}
