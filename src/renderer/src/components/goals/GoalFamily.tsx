// How a goal connects to the rest: the larger goal it belongs to, smaller goals, habits and documents.
import { FileText, Flame, GitBranch, Plus, Repeat2, X } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { folderDescendants } from '@shared/actions';
import { goalStanding, habitEligibleOn, habitStreaks } from '@shared/logic/growth';
import { habitProgress } from '@shared/logic/statistics';
import type { Goal } from '@shared/types';
import { useGrowthCtx } from '../../hooks/useNow';
import { percent } from '../../lib/fmt';
import { useData, useDispatch } from '../../store/useAppStore';
import { GoalFormModal } from '../../pages/GoalsPage';
import { Emo } from '../Emo';
import { Button, Card, CheckButton, IconButton, ProgressBar } from '../ui';
import { StatusBadge } from './GoalBits';

/** Goals that may hold `goal`: every live one except itself and the goals inside it. */
export function useParentChoices(goal: Goal | null): Goal[] {
  const { goals } = useData();
  const inside = goal ? folderDescendants(goals, goal.id) : new Set<string>();
  return goals.filter((g) => !g.deletedAt && g.id !== goal?.id && !inside.has(g.id));
}

export function SubGoals({ goal }: { goal: Goal }) {
  const data = useData();
  const ctx = useGrowthCtx();
  const [adding, setAdding] = useState(false);
  const rows = data.goals.filter((g) => g.parentId === goal.id && !g.deletedAt).map((g) => ({ g, st: goalStanding(g, data, ctx) }));
  const counted = rows.filter((r) => r.st.percent !== null && r.st.status !== 'cancelled');
  const average = counted.length ? counted.reduce((s, r) => s + Math.min(100, r.st.percent!), 0) / counted.length : null;
  return (
    <Card>
      <div className="card-title"><h2><Emo icon={GitBranch} tone="purple" /> Smaller goals</h2><Button size="sm" variant="soft" onClick={() => setAdding(true)}><Plus size={14} /> Add a smaller goal</Button></div>
      {rows.length === 0 ? <p className="muted">Split this into quarterly, monthly or weekly goals and follow each one here.</p> : (
        <>
          <ul className="goal-lines">{rows.map(({ g, st }) => <li key={g.id}><Link to={`/goals/${g.id}`} className="goal-link truncate">{g.emoji} {g.title}</Link><ProgressBar value={st.percent ?? 0} color={g.color} small /><StatusBadge standing={st} /><strong>{percent(st.percent)}</strong></li>)}</ul>
          <p className="chart-note">Smaller goals together: {percent(average)}, the plain average. It is shown for overview and does not change this goal’s own progress.</p>
        </>
      )}
      <GoalFormModal goal={null} open={adding} onClose={() => setAdding(false)} defaultCategoryId={goal.categoryId} defaults={{ parentId: goal.id }} />
    </Card>
  );
}

export function RelatedHabits({ goal }: { goal: Goal }) {
  const data = useData();
  const dispatch = useDispatch();
  const ctx = useGrowthCtx();
  const counted = new Set((goal.habitLinks ?? []).map((l) => l.habitId));
  const linked = new Set([...counted, ...(goal.habitIds ?? [])]);
  const rows = data.habits.filter((h) => linked.has(h.id));
  const free = data.habits.filter((h) => !linked.has(h.id) && !h.archived);
  const range = { from: `${ctx.today.slice(0, 8)}01`, to: ctx.today };
  const set = (ids: string[]) => dispatch({ type: 'goal/update', id: goal.id, patch: { habitIds: ids.length ? ids : null } });
  return (
    <Card>
      <div className="card-title"><h2><Emo icon={Repeat2} tone="mint" /> Related habits</h2>
        {free.length > 0 && <select className="select select-sm" aria-label="Link a habit" value="" onChange={(e) => e.target.value && set([...(goal.habitIds ?? []), e.target.value])}><option value="">Link a habit</option>{free.map((h) => <option key={h.id} value={h.id}>{h.emoji} {h.name}</option>)}</select>}</div>
      {rows.length === 0 ? <p className="muted">{data.habits.length ? 'Link the habits that move this goal forward.' : <>You have no habits yet. <Link to="/habits?new=1">Add one</Link> to link it here.</>}</p> : (
        <ul className="goal-lines">{rows.map((h) => {
          const p = habitProgress(h, range, ctx);
          return (
            <li key={h.id}>
              {habitEligibleOn(h, ctx.today, ctx) && !h.archived ? <CheckButton round color={h.color} checked={h.checkIns.includes(ctx.today)} label={`Check in ${h.name}`} onChange={() => dispatch({ type: 'habit/toggleCheckIn', id: h.id, date: ctx.today })} /> : <span className="check-gap" />}
              <Link to={`/habits?open=${h.id}`} className="goal-link truncate">{h.emoji} {h.name}</Link><ProgressBar value={p.rate ?? 0} color={h.color} small />
              <span className="muted">{p.rate === null ? 'no days yet' : `${p.rate}% this month`}</span><span className="streak"><Flame size={13} aria-label="Streak" /> {habitStreaks(h, ctx).current}</span>
              {counted.has(h.id) ? <span className="chip" title="Every check-in adds to this goal’s number">Adds to progress</span> : <IconButton small label={`Unlink ${h.name}`} onClick={() => set((goal.habitIds ?? []).filter((x) => x !== h.id))}><X size={14} /></IconButton>}
            </li>
          );
        })}</ul>
      )}
    </Card>
  );
}

export function LinkedDocuments({ goal }: { goal: Goal }) {
  const { documents } = useData();
  const dispatch = useDispatch();
  const live = documents.filter((d) => !d.deletedAt);
  const linked = live.filter((d) => d.goalIds?.includes(goal.id));
  const free = live.filter((d) => !d.goalIds?.includes(goal.id));
  const set = (id: string, ids: string[]) => dispatch({ type: 'document/setGoals', id, goalIds: ids });
  return (
    <div className="linked-notes">
      <div className="row-between"><h2 className="card-head">Documents</h2>
        {free.length > 0 && <select className="select select-sm" aria-label="Link a document" value="" onChange={(e) => { const d = free.find((x) => x.id === e.target.value); if (d) set(d.id, [...(d.goalIds ?? []), goal.id]); }}><option value="">Link a document</option>{free.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>}</div>
      {linked.length === 0 ? <p className="muted">No documents linked. <Link to="/library">Open the library</Link></p> : (
        <ul className="goal-lines">{linked.map((d) => <li key={d.id}><FileText size={15} aria-hidden /><Link to={`/library?doc=${d.id}`} className="goal-link truncate">{d.name}</Link><IconButton small label={`Unlink ${d.name}`} onClick={() => set(d.id, (d.goalIds ?? []).filter((x) => x !== goal.id))}><X size={14} /></IconButton></li>)}</ul>
      )}
    </div>
  );
}
