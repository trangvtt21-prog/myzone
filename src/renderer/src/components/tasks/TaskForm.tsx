import { Plus, X } from 'lucide-react';
import { nanoid } from 'nanoid';
import { useMemo, useState } from 'react';
import { FALLBACK_CATEGORY_ID } from '@shared/defaults';
import { describeRepeat } from '@shared/logic/repeat';
import { nextOrder } from '@shared/logic/tasks';
import { weekdayOfKey } from '@shared/logic/tz';
import type { Priority, Subtask, Task, TaskRepeat, TaskStatus } from '@shared/types';
import { newTask } from '../../factories';
import { useGrowthCtx } from '../../hooks/useNow';
import { useData, useDispatch } from '../../store/useAppStore';
import { TagInput } from '../Knowledge';
import { toast } from '../Toast';
import { Button, CheckButton, Field, IconButton, Modal, Segmented, cx } from '../ui';

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = { todo: 'To do', 'in-progress': 'In progress', waiting: 'Waiting' };
const WEEK = [['Mon', 1], ['Tue', 2], ['Wed', 3], ['Thu', 4], ['Fri', 5], ['Sat', 6], ['Sun', 0]] as const;
export const REMINDER_CHOICES = [[0, 'At the time'], [10, '10 minutes before'], [30, '30 minutes before'], [60, '1 hour before'], [180, '3 hours before'], [1440, '1 day before'], [10080, '1 week before']] as const;

/** Full task form, for a new task (`task` is null, `preset` fills it in) or an existing one. */
export function TaskForm({ task, preset = {}, onClose }: { task: Task | null; preset?: Partial<Task>; onClose: () => void }) {
  const { categories, goals, tasks } = useData();
  const dispatch = useDispatch();
  const { today } = useGrowthCtx();
  const from: Partial<Task> = task ?? { dueDate: today, ...preset };
  const [title, setTitle] = useState(from.title ?? '');
  const [notes, setNotes] = useState(from.notes ?? '');
  const [categoryId, setCategoryId] = useState(from.categoryId ?? categories[0]?.id ?? FALLBACK_CATEGORY_ID);
  const [priority, setPriority] = useState<Priority>(from.priority ?? 'medium');
  const [status, setStatus] = useState<TaskStatus>(from.status ?? 'todo');
  const [due, setDue] = useState(from.dueDate ?? '');
  const [time, setTime] = useState(from.dueTime ?? '');
  const [reminder, setReminder] = useState(from.reminderMinutes === undefined ? '' : String(from.reminderMinutes));
  const [goalId, setGoalId] = useState(from.goalId ?? '');
  const [milestoneId, setMilestoneId] = useState(from.milestoneId ?? '');
  const [tags, setTags] = useState(from.tags ?? []);
  const [subtasks, setSubtasks] = useState<Subtask[]>(from.subtasks ?? []);
  const [step, setStep] = useState('');
  const [freq, setFreq] = useState<'' | TaskRepeat['freq']>(from.repeat?.freq ?? '');
  const [interval, setInterval] = useState(String(from.repeat?.interval ?? 1));
  const [days, setDays] = useState<number[]>(from.repeat?.byWeekday ?? []);
  const [until, setUntil] = useState(from.repeat?.until ?? '');
  const [error, setError] = useState('');
  const knownTags = useMemo(() => [...new Set(tasks.flatMap((t) => t.tags ?? []))].sort(), [tasks]);
  const goal = goals.find((g) => g.id === goalId);
  const milestones = goal ? goal.milestones.filter((m) => !m.deletedAt || m.id === task?.milestoneId) : [];

  const weekdays = days.length || !due ? days : [weekdayOfKey(due)];
  const repeat: TaskRepeat | null = freq ? {
    freq, interval: Math.max(1, Math.min(99, Math.round(Number(interval)) || 1)),
    ...(freq === 'weekly' && weekdays.length ? { byWeekday: weekdays } : {}), ...(until ? { until } : {}),
    // The series keeps counting from its first day while the date is unchanged.
    anchor: task?.repeat?.anchor && task.dueDate === due ? task.repeat.anchor : due || undefined,
  } : null;

  const addStep = () => {
    if (!step.trim()) return;
    setSubtasks((s) => [...s, { id: nanoid(), title: step.trim(), done: false }]);
    setStep('');
  };
  const save = () => {
    if (!title.trim()) return setError('The task needs a name.');
    if (time && !due) return setError('Choose a due date for that time.');
    if (repeat && !due) return setError('A repeating task needs a first due date.');
    if (repeat && until && until < due) return setError('The repeat ends before it starts.');
    const steps = step.trim() ? [...subtasks, { id: nanoid(), title: step.trim(), done: false }] : subtasks;
    const fields = {
      title: title.trim(), notes: notes.trim() || null, categoryId, priority, status: status === 'todo' ? null : status, dueDate: due || null, dueTime: time || null,
      reminderMinutes: reminder !== '' && due ? Number(reminder) : null, goalId: goalId || null, milestoneId: (goalId && milestoneId) || null,
      tags: tags.length ? tags : null, subtasks: steps.length ? steps : null, repeat,
    };
    if (task) {
      dispatch({ type: 'task/update', id: task.id, patch: fields });
      toast('Task updated');
    } else {
      const set = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== null)) as Partial<Task> & { title: string; categoryId: string };
      const t = newTask({ ...set, order: nextOrder(tasks), ...(preset.sourceEmail ? { sourceEmail: preset.sourceEmail } : {}) });
      dispatch({ type: 'task/add', task: t });
      toast('Task added', { actionLabel: 'Undo', onAction: () => dispatch({ type: 'task/delete', id: t.id }) });
    }
    onClose();
  };

  return (
    <Modal open onClose={onClose} title={task ? 'Edit task' : 'New task'} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={save}>{task ? 'Save' : 'Add task'}</Button></>}>
      <form className="form-grid" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Field label="Task" className="full" htmlFor="task-title"><input id="task-title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} placeholder="What needs doing?" /></Field>
        <Field label="Due date" htmlFor="task-due"><input id="task-due" type="date" className="input" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
        <Field label="Time (optional)" htmlFor="task-time"><input id="task-time" type="time" className="input" value={time} onChange={(e) => setTime(e.target.value)} /></Field>
        <Field label="Priority" htmlFor="task-pri">
          <select id="task-pri" className="select" value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
            <option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>
          </select>
        </Field>
        <Field label="Category" htmlFor="task-cat">
          <select id="task-cat" className="select" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>{categories.map((c) => <option key={c.id} value={c.id}>{c.icon} {c.name}</option>)}</select>
        </Field>
        <div className="field full"><span className="field-label">Status</span>
          <Segmented label="Task status" value={status} onChange={setStatus} options={(Object.keys(TASK_STATUS_LABEL) as TaskStatus[]).map((value) => ({ value, label: TASK_STATUS_LABEL[value] }))} /></div>

        <div className="field full"><span className="field-label">Subtasks</span>
          {subtasks.length > 0 && <ul className="subtask-list">{subtasks.map((s) => (
            <li key={s.id}>
              <CheckButton checked={s.done} label={`Subtask ${s.title} done`} onChange={() => setSubtasks((l) => l.map((x) => (x.id === s.id ? { ...x, done: !x.done } : x)))} />
              <input className="input input-sm grow" value={s.title} aria-label="Subtask name" maxLength={300} onChange={(e) => setSubtasks((l) => l.map((x) => (x.id === s.id ? { ...x, title: e.target.value || x.title } : x)))} />
              <IconButton small label={`Remove subtask ${s.title}`} onClick={() => setSubtasks((l) => l.filter((x) => x.id !== s.id))}><X size={14} /></IconButton>
            </li>
          ))}</ul>}
          <div className="row"><input className="input input-sm grow" value={step} aria-label="New subtask" placeholder="Add a subtask" maxLength={300} onChange={(e) => setStep(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addStep(); } }} />
            <Button size="sm" variant="soft" onClick={addStep} disabled={!step.trim()}><Plus size={14} /> Add</Button></div>
        </div>

        <Field label="Repeat" htmlFor="task-repeat">
          <select id="task-repeat" className="select" value={freq} onChange={(e) => setFreq(e.target.value as typeof freq)}>
            <option value="">Does not repeat</option><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option><option value="yearly">Yearly</option>
          </select>
        </Field>
        <Field label="Reminder" htmlFor="task-reminder">
          <select id="task-reminder" className="select" value={reminder} disabled={!due} onChange={(e) => setReminder(e.target.value)}>
            <option value="">None</option>{REMINDER_CHOICES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Field>
        {freq && (
          <div className="repeat-box full">
            <Field label="Every" htmlFor="task-every"><input id="task-every" className="input" type="number" min={1} max={99} value={interval} onChange={(e) => setInterval(e.target.value)} /></Field>
            <Field label="Ends (optional)" htmlFor="task-until"><input id="task-until" type="date" className="input" min={due} value={until} onChange={(e) => setUntil(e.target.value)} /></Field>
            {freq === 'weekly' && <div className="weekday-picker" role="group" aria-label="Repeat on">{WEEK.map(([l, d]) => (
              <button type="button" key={d} className={cx(weekdays.includes(d) && 'active')} aria-pressed={weekdays.includes(d)} onClick={() => setDays(weekdays.includes(d) ? weekdays.filter((x) => x !== d) : [...weekdays, d])}>{l}</button>
            ))}</div>}
            {repeat && <p className="muted">{describeRepeat(repeat)}. Finishing this task creates the next one.</p>}
          </div>
        )}
        {reminder !== '' && due && !time && <p className="muted full small">Without a time, the reminder counts back from 09:00.</p>}

        <Field label="Linked goal" htmlFor="task-goal">
          <select id="task-goal" className="select" value={goalId} onChange={(e) => { setGoalId(e.target.value); setMilestoneId(''); }}>
            <option value="">None</option>
            {goals.filter((g) => (g.status !== 'archived' && !g.deletedAt) || g.id === task?.goalId).map((g) => <option key={g.id} value={g.id}>{g.emoji} {g.title}</option>)}
          </select>
        </Field>
        {goal && (
          <Field label="Milestone" htmlFor="task-milestone">
            <select id="task-milestone" className="select" value={milestoneId} onChange={(e) => setMilestoneId(e.target.value)}>
              <option value="">None (general task)</option>
              {milestones.map((m) => <option key={m.id} value={m.id}>{m.title}{m.deletedAt ? ' (deleted)' : ''}</option>)}
            </select>
          </Field>
        )}
        <div className="field full"><span className="field-label">Tags</span><TagInput tags={tags} onChange={setTags} suggestions={knownTags} /></div>
        <Field label="Description and notes" className="full" htmlFor="task-notes"><textarea id="task-notes" className="textarea" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={4000} /></Field>
        {error && <p className="error-text full" role="alert">{error}</p>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
