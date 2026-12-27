import { Emo } from '../components/Emo';
import { Ruler as IcRuler, Flag as IcFlag, ClipboardList as IcClipboardList } from 'lucide-react';
import { ArrowDown, ArrowLeft, ArrowUp, CalendarDays, CheckCircle2, Pencil, Plus, RotateCcw, Trash2, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { LinkedNotes } from './NotesPage';
import { formatDay } from '@shared/logic/dates';
import { countdown, liveMilestones, progressBreakdown } from '@shared/logic/goals';
import { goalStanding, isNumberGoal } from '@shared/logic/growth';
import type { Goal, Milestone, Task } from '@shared/types';
import { Countdown } from '../components/Countdown';
import { toast } from '../components/Toast';
import { Button, Card, CheckButton, EmptyState, Field, IconButton, Modal, ProgressBar, ProgressRing, cx } from '../components/ui';
import { StatusBadge } from '../components/goals/GoalBits';
import { LinkedDocuments, RelatedHabits, SubGoals } from '../components/goals/GoalFamily';
import { GoalProgressCard } from '../components/goals/GoalProgressCard';
import { newMilestone, newTask } from '../factories';
import { dueLabel } from '../components/tasks/TaskRow';
import { useGrowthCtx, useNow } from '../hooks/useNow';
import { GoalsArt } from '../illustrations/cosmos';
import { useData, useDispatch } from '../store/useAppStore';
import { CategoryChip, GoalFormModal, PERIOD_LABEL, progressLabel, useDeleteGoal, useGoalCategories } from './GoalsPage';

/** Task category used for tasks created inside a goal, based on the goal's category. */
const TASK_CATEGORY_FOR: Record<string, string> = {
  'gcat-learning': 'cat-study',
  'gcat-career': 'cat-work',
};

export function GoalDetailPage() {
  const { goalId } = useParams();
  const data = useData();
  const { goals, tasks } = data;
  const ctx = useGrowthCtx();
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const cats = useGoalCategories();
  const now = useNow();
  const deleteGoal = useDeleteGoal();
  const [editing, setEditing] = useState(false);
  const [editingMs, setEditingMs] = useState<Milestone | null>(null);
  const [msTitle, setMsTitle] = useState('');
  const goal = goals.find((g) => g.id === goalId);

  if (!goal) {
    return (
      <div className="page">
        <Card><EmptyState art={<GoalsArt />} title="Goal not found" text="It may have been deleted for good."
          action={<Link to="/goals" className="btn btn-soft"><ArrowLeft size={15} /> Back to goals</Link>} /></Card>
      </div>
    );
  }

  const parent = goal.parentId ? goals.find((g) => g.id === goal.parentId && !g.deletedAt) : undefined;
  const cd = countdown(goal, now, tasks);
  const breakdown = progressBreakdown(goal, tasks);
  const milestones = liveMilestones(goal);
  const own = tasks.filter((t) => t.goalId === goal.id);
  const liveIds = new Set(milestones.map((m) => m.id));
  const deletedIds = new Set(goal.milestones.filter((m) => m.deletedAt).map((m) => m.id));
  const general = own.filter((t) => !t.milestoneId || (!liveIds.has(t.milestoneId) && !deletedIds.has(t.milestoneId)));
  const nextOrder = () => Math.max(-1, ...tasks.map((t) => t.order)) + 1;

  const addMilestone = () => {
    const t = msTitle.trim();
    if (!t) return;
    dispatch({ type: 'milestone/add', goalId: goal.id, milestone: newMilestone({ title: t }) });
    setMsTitle('');
  };
  const moveMs = (i: number, dir: -1 | 1) => {
    const ids = milestones.map((m) => m.id);
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    dispatch({ type: 'milestone/reorder', goalId: goal.id, ids });
  };
  const deleteMs = (m: Milestone) => {
    dispatch({ type: 'milestone/delete', goalId: goal.id, id: m.id });
    toast(`Milestone “${m.title}” deleted`, { actionLabel: 'Undo', onAction: () => dispatch({ type: 'milestone/restore', goalId: goal.id, id: m.id }), duration: 7000 });
  };
  const addTask = (title: string, milestoneId?: string) => {
    dispatch({ type: 'task/add', task: newTask({ title, categoryId: TASK_CATEGORY_FOR[goal.categoryId] ?? 'cat-personal', order: nextOrder(), goalId: goal.id, milestoneId }) });
  };
  const setStatus = (status: Goal['status']) => {
    dispatch({ type: 'goal/setStatus', id: goal.id, status });
    if (status === 'completed') toast(`“${goal.title}” completed`);
  };

  return (
    <div className="page">
      <div className="row" style={{ marginBottom: 6 }}>
        <Link to="/goals" className="btn btn-ghost btn-sm"><ArrowLeft size={15} /> All goals</Link>
        {parent && <Link to={`/goals/${parent.id}`} className="btn btn-ghost btn-sm">Part of {parent.emoji} {parent.title}</Link>}
      </div>

      {goal.deletedAt && (
        <div className="banner" role="status">
          This goal is in Recently deleted.
          <Button size="sm" variant="soft" onClick={() => dispatch({ type: 'goal/restore', id: goal.id })}><Undo2 size={14} /> Restore</Button>
        </div>
      )}

      <Card color={goal.color} tinted className="goal-hero">
        <div className="row" style={{ alignItems: 'flex-start', gap: 16 }}>
          <div className="goal-emoji big">{goal.emoji ?? '🎯'}</div>
          <div className="grow" style={{ minWidth: 0 }}>
            <h1>{goal.title}</h1>
            <div className="item-meta" style={{ marginTop: 6 }}>
              <CategoryChip category={cats.byId.get(goal.categoryId)} />
              <span className={cx('priority', goal.priority)}>{goal.priority} priority</span>
              {goal.period && <span className="chip">{PERIOD_LABEL[goal.period]}</span>}
              <StatusBadge standing={goalStanding(goal, data, ctx)} />
              <span><CalendarDays size={12} style={{ verticalAlign: -1 }} /> {formatDay(goal.startDate, { month: 'short', day: 'numeric', year: 'numeric', timeZone: ctx.tz })} to {formatDay(goal.deadline, { timeZone: ctx.tz, month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
            </div>
            {goal.description && <p className="soft" style={{ marginTop: 10 }}>{goal.description}</p>}
          </div>
          <div className="row" style={{ gap: 2 }}>
            {goal.status === 'active' && !isNumberGoal(goal) && <Button variant="soft" size="sm" onClick={() => setStatus('completed')}><CheckCircle2 size={14} /> Complete</Button>}
            {(goal.status === 'archived' || (goal.status === 'completed' && !isNumberGoal(goal))) && <Button variant="soft" size="sm" onClick={() => setStatus('active')}><RotateCcw size={14} /> Make active</Button>}
            <IconButton label="Edit goal" onClick={() => setEditing(true)}><Pencil size={16} /></IconButton>
            {!goal.deletedAt && <IconButton label="Delete goal" danger onClick={() => { deleteGoal(goal); navigate('/goals'); }}><Trash2 size={16} /></IconButton>}
          </div>
        </div>
        <div className="goal-hero-stats">
          <Countdown goal={goal} size="lg" showSeconds />
          <ProgressRing value={cd.progress} color={goal.color} size={96} stroke={10}><strong style={{ fontSize: 20 }}>{cd.progress}%</strong></ProgressRing>
        </div>
        <div className="muted" style={{ fontSize: 12.5 }}>Progress: {progressLabel(goal)}</div>
      </Card>

      <GoalProgressCard goal={goal} />
      <SubGoals goal={goal} />

      {goal.progressMode === 'milestones' && !isNumberGoal(goal) && breakdown.parts.length > 0 && (
        <Card>
          <div className="card-title"><h2><Emo icon={IcRuler} tone="blue" />{' '}How progress is calculated</h2></div>
          <table className="breakdown" aria-label="Progress breakdown">
            <thead><tr><th>Part</th><th>Weight</th><th>Done</th><th>Adds</th></tr></thead>
            <tbody>
              {breakdown.parts.map((p) => (
                <tr key={p.id}>
                  <td>{p.label}</td>
                  <td>×{p.weight}</td>
                  <td>{p.done && p.id !== 'general' ? 'ticked' : p.totalTasks ? `${p.doneTasks}/${p.totalTasks} tasks` : '0%'} ({Math.round(p.progress * 100)}%)</td>
                  <td><strong>{p.contribution.toFixed(1)}%</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>Goal progress = Σ(weight × done) ÷ Σ weight. A ticked milestone counts as 100%; otherwise it counts the share of its tasks that are done.</p>
          {goal.status === 'completed' && <p className="muted" style={{ fontSize: 12.5 }}>This goal is marked completed, so it shows 100%.</p>}
        </Card>
      )}

      <Card>
        <div className="card-title"><h2><Emo icon={IcFlag} tone="gold" />{' '}Milestones</h2><span className="muted">{milestones.filter((m) => m.done).length}/{milestones.length} done</span></div>
        {milestones.length === 0 && <p className="muted">No milestones yet. Break your goal into a few steps below.</p>}
        <div className="stack">
          {milestones.map((m, i) => {
            const part = breakdown.parts.find((p) => p.id === m.id);
            const mTasks = own.filter((t) => t.milestoneId === m.id);
            return (
              <div key={m.id} className={cx('milestone-card', m.done && 'done')} data-milestone-id={m.id}>
                <div className="row">
                  <CheckButton checked={m.done} color={goal.color} label={m.done ? `Mark milestone ${m.title} as not done` : `Complete milestone ${m.title}`}
                    onChange={() => dispatch({ type: 'goal/toggleMilestone', id: goal.id, milestoneId: m.id })} />
                  <div className="grow" style={{ minWidth: 0 }}>
                    <div className="item-title">{m.title}</div>
                    <div className="item-meta">
                      <span>weight ×{m.weight ?? 1}</span>
                      {m.dueDate && <span><CalendarDays size={12} style={{ verticalAlign: -1 }} /> {dueLabel(m.dueDate, ctx.today)}</span>}
                      {m.done && m.completedAt && <span>done {formatDay(m.completedAt, { month: 'short', day: 'numeric', year: 'numeric', timeZone: ctx.tz })}</span>}
                      {mTasks.length > 0 && <span>{mTasks.filter((t) => t.completed).length}/{mTasks.length} tasks</span>}
                      {m.description && <span className="truncate" style={{ maxWidth: 280 }}>· {m.description}</span>}
                    </div>
                  </div>
                  <span style={{ fontSize: 13, fontWeight: 700 }}>{Math.round((part?.progress ?? 0) * 100)}%</span>
                  <IconButton label={`Move ${m.title} up`} disabled={i === 0} onClick={() => moveMs(i, -1)}><ArrowUp size={15} /></IconButton>
                  <IconButton label={`Move ${m.title} down`} disabled={i === milestones.length - 1} onClick={() => moveMs(i, 1)}><ArrowDown size={15} /></IconButton>
                  <IconButton label={`Edit milestone ${m.title}`} onClick={() => setEditingMs(m)}><Pencil size={15} /></IconButton>
                  <IconButton label={`Delete milestone ${m.title}`} danger onClick={() => deleteMs(m)}><Trash2 size={15} /></IconButton>
                </div>
                <ProgressBar value={(part?.progress ?? 0) * 100} color={goal.color} small />
                <TaskList tasks={mTasks} onAdd={(t) => addTask(t, m.id)} addLabel={`Add task to ${m.title}`} />
              </div>
            );
          })}
        </div>
        <form className="row" style={{ marginTop: 12 }} onSubmit={(e) => { e.preventDefault(); addMilestone(); }}>
          <input className="input" aria-label="New milestone" placeholder="Add a milestone…" maxLength={200} value={msTitle} onChange={(e) => setMsTitle(e.target.value)} />
          <Button type="submit" variant="soft"><Plus size={15} /> Add milestone</Button>
        </form>
      </Card>

      <Card>
        <div className="card-title"><h2><Emo icon={IcClipboardList} tone="mint" />{' '}General tasks</h2><span className="muted">Linked to this goal, not to a milestone</span></div>
        <TaskList tasks={general} onAdd={(t) => addTask(t)} addLabel="Add general task" />
      </Card>

      <RelatedHabits goal={goal} />

      <Card>
        <LinkedNotes type="goal" id={goal.id} title="Notes about this goal" />
        <div className="card-split"><LinkedDocuments goal={goal} /></div>
      </Card>

      <GoalFormModal goal={goal} open={editing} onClose={() => setEditing(false)} />
      {editingMs && <MilestoneModal goal={goal} milestone={editingMs} onClose={() => setEditingMs(null)} />}
    </div>
  );
}

function TaskList({ tasks, onAdd, addLabel }: { tasks: Task[]; onAdd: (title: string) => void; addLabel: string }) {
  const dispatch = useDispatch();
  const ctx = useGrowthCtx();
  const [title, setTitle] = useState('');
  const sorted = [...tasks].sort((a, b) => Number(a.completed) - Number(b.completed) || a.order - b.order);
  const remove = (t: Task) => {
    dispatch({ type: 'task/delete', id: t.id });
    toast('Task deleted', { actionLabel: 'Undo', onAction: () => dispatch({ type: 'task/add', task: t }) });
  };
  return (
    <div className="stack" style={{ gap: 6 }}>
      {sorted.length > 0 && (
        <div className="list" role="list" aria-label={addLabel.replace('Add', 'Tasks in').replace(' task to', '')}>
          {sorted.map((t) => (
            <div key={t.id} role="listitem" className={cx('list-item compact', t.completed && 'done')}>
              <CheckButton checked={t.completed} onChange={() => dispatch({ type: 'task/toggle', id: t.id })} label={t.completed ? `Mark “${t.title}” as not done` : `Complete “${t.title}”`} />
              <div className="grow"><div className="item-title">{t.title}</div>{t.dueDate && <div className="item-meta">{dueLabel(t.dueDate, ctx.today)}</div>}</div>
              <div className="actions"><IconButton label={`Delete task ${t.title}`} danger small onClick={() => remove(t)}><Trash2 size={14} /></IconButton></div>
            </div>
          ))}
        </div>
      )}
      <form className="row" onSubmit={(e) => { e.preventDefault(); const v = title.trim(); if (v) { onAdd(v); setTitle(''); } }}>
        <input className="input input-sm" aria-label={addLabel} placeholder="Add a task…" maxLength={300} value={title} onChange={(e) => setTitle(e.target.value)} />
        <Button type="submit" variant="ghost" size="sm"><Plus size={14} /> Add</Button>
      </form>
    </div>
  );
}

function MilestoneModal({ goal, milestone, onClose }: { goal: Goal; milestone: Milestone; onClose: () => void }) {
  const dispatch = useDispatch();
  const [title, setTitle] = useState(milestone.title);
  const [description, setDescription] = useState(milestone.description ?? '');
  const [dueDate, setDueDate] = useState(milestone.dueDate ?? '');
  const [weight, setWeight] = useState(milestone.weight ?? 1);
  const save = () => {
    if (!title.trim()) return;
    dispatch({ type: 'milestone/update', goalId: goal.id, id: milestone.id, patch: { title: title.trim(), description: description.trim() || null, dueDate: dueDate || null, weight } });
    onClose();
  };
  return (
    <Modal open small onClose={onClose} title="Edit milestone" footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={save}>Save</Button></>}>
      <form className="form-grid" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Field label="Milestone" className="full" htmlFor="ms-title"><input id="ms-title" className="input" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></Field>
        <Field label="Notes (optional)" className="full" htmlFor="ms-desc"><textarea id="ms-desc" className="textarea" style={{ minHeight: 50 }} value={description} maxLength={2000} onChange={(e) => setDescription(e.target.value)} /></Field>
        <Field label="Due date (optional)" htmlFor="ms-due"><input id="ms-due" type="date" className="input" value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></Field>
        <Field label="Weight in goal progress" htmlFor="ms-weight">
          <select id="ms-weight" className="select" value={weight} onChange={(e) => setWeight(Number(e.target.value))}>
            {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>×{n}{n === 1 ? ' (normal)' : ''}</option>)}
          </select>
        </Field>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
