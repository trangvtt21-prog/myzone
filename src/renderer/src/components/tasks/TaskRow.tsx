import { Bell, CalendarDays, GripVertical, ListTree, Pencil, Repeat2, Target, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { describeRepeat } from '@shared/logic/repeat';
import { taskStatus } from '@shared/logic/tasks';
import { daysBetweenKeys } from '@shared/logic/tz';
import type { Category, Goal, Task } from '@shared/types';
import { dayName } from '../../lib/fmt';
import { useDispatch } from '../../store/useAppStore';
import { toast } from '../Toast';
import { CheckButton, IconButton, cx, tint } from '../ui';
import { TASK_STATUS_LABEL } from './TaskForm';

/** "Today", "Tomorrow", "In 3 days", "2 days late" or a date. */
export function dueLabel(key: string, today: string): string {
  const d = daysBetweenKeys(today, key);
  if (d === 0) return 'Today';
  if (d === 1) return 'Tomorrow';
  if (d === -1) return 'Yesterday';
  if (d < 0) return `${-d} days late`;
  return d < 7 ? `In ${d} days` : dayName(key, { month: 'short', day: 'numeric', ...(key.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }) });
}

export function useTaskActions() {
  const dispatch = useDispatch();
  return {
    toggle: (t: Task) => {
      dispatch({ type: 'task/toggle', id: t.id });
      if (!t.completed) toast(t.repeat ? 'Done. The next one is on your list.' : 'Done', { actionLabel: 'Undo', onAction: () => dispatch({ type: 'task/toggle', id: t.id }) });
    },
    remove: (t: Task) => {
      dispatch({ type: 'task/delete', id: t.id });
      toast('Task deleted', { actionLabel: 'Undo', onAction: () => dispatch({ type: 'task/add', task: t }), duration: 7000 });
    },
  };
}

export const PriorityBadge = ({ priority }: { priority: Task['priority'] }) => <span className={cx('prio-badge', `prio-${priority}`)}>{priority[0].toUpperCase() + priority.slice(1)}</span>;

export function TaskRow({ task: t, today, category, goal, compact, handle, onEdit }: { task: Task; today: string; category?: Category; goal?: Goal; compact?: boolean; handle?: boolean; onEdit: () => void }) {
  const dispatch = useDispatch();
  const { toggle, remove } = useTaskActions();
  const [open, setOpen] = useState(false);
  const late = !t.completed && !!t.dueDate && t.dueDate < today;
  const steps = t.subtasks ?? [];
  const status = taskStatus(t);
  return (
    <>
      {handle && !t.completed && <span className="drag-handle" aria-hidden="true"><GripVertical size={15} /></span>}
      <CheckButton checked={t.completed} onChange={() => toggle(t)} label={t.completed ? `Mark “${t.title}” as not done` : `Complete “${t.title}”`} />
      <div className="grow">
        <button type="button" className="link-button item-title" onClick={onEdit}>{t.title}</button>
        <div className="item-meta">
          {t.dueDate && <span className={cx(late && 'overdue')}><CalendarDays size={12} aria-hidden /> {dueLabel(t.dueDate, today)}{t.dueTime ? `, ${t.dueTime}` : ''}</span>}
          {!t.completed && status !== 'todo' && <span className={cx('task-status', status)}>{TASK_STATUS_LABEL[status]}</span>}
          {!compact && category && <span className={cx('chip', tint(category.color))}>{category.icon} {category.name}</span>}
          {steps.length > 0 && <button type="button" className="meta-btn" aria-expanded={open} onClick={() => setOpen((o) => !o)}><ListTree size={12} aria-hidden /> {steps.filter((s) => s.done).length}/{steps.length} subtasks</button>}
          {!compact && t.repeat && <span><Repeat2 size={12} aria-hidden /> {describeRepeat(t.repeat)}</span>}
          {!compact && t.reminderMinutes !== undefined && !t.completed && <span title="Has a reminder"><Bell size={12} aria-label="Has a reminder" /></span>}
          {!compact && goal && !goal.deletedAt && <Link to={`/goals/${goal.id}`} className="goal-link"><Target size={12} aria-hidden /> {goal.title}{t.milestoneId ? ` · ${goal.milestones.find((m) => m.id === t.milestoneId)?.title ?? ''}` : ''}</Link>}
          {!compact && t.tags?.map((x) => <span key={x} className="tag small">#{x}</span>)}
        </div>
        {!compact && t.notes && <p className="task-note clamp-2">{t.notes}</p>}
        {open && <ul className="subtask-list">{steps.map((s) => (
          <li key={s.id} className={cx(s.done && 'done')}><CheckButton checked={s.done} label={`${s.done ? 'Reopen' : 'Finish'} subtask ${s.title}`} onChange={() => dispatch({ type: 'task/update', id: t.id, patch: { subtasks: steps.map((x) => (x.id === s.id ? { ...x, done: !x.done } : x)) } })} /><span>{s.title}</span></li>
        ))}</ul>}
      </div>
      <PriorityBadge priority={t.priority} />
      {!compact && <div className="actions">
        <IconButton label="Edit task" onClick={onEdit}><Pencil size={15} /></IconButton>
        <IconButton label="Delete task" danger onClick={() => remove(t)}><Trash2 size={15} /></IconButton>
      </div>}
    </>
  );
}
