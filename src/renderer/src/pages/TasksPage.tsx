import { Emo } from '../components/Emo';
import { Hourglass as IcHourglass, TriangleAlert as IcTriangleAlert, Trophy as IcTrophy } from 'lucide-react';
import { CalendarDays, GripVertical, Pencil, Plus, Settings2, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useMemo, useState } from 'react';
import { FALLBACK_CATEGORY_ID } from '@shared/defaults';
import { dateKey, relativeDayLabel } from '@shared/logic/dates';
import { filterTasks, isOverdue, nextOrder, sortTasks, todayTaskSummary, type TaskFilter } from '@shared/logic/tasks';
import type { Category, PastelColor, Priority, Task } from '@shared/types';
import { toast } from '../components/Toast';
import {
  Button, Card, CheckButton, ColorPicker, ConfirmDialog, EmptyState, Field, IconButton, Modal, ProgressRing, Segmented, cx, tint,
} from '../components/ui';
import { newCategory, newTask } from '../factories';
import { useToday } from '../hooks/useNow';
import { ClipboardArt } from '../illustrations';
import { useData, useDispatch } from '../store/useAppStore';
import { FromEmailButton } from '../email/EmailImport';

export function TasksPage() {
  const { tasks, categories, goals } = useData();
  const dispatch = useDispatch();
  const today = useToday();
  const [filter, setFilter] = useState<TaskFilter>('all');
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [editing, setEditing] = useState<Task | null>(null);
  const [managing, setManaging] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);

  const list = useMemo(() => sortTasks(filterTasks(tasks, filter, categoryId)), [tasks, filter, categoryId, today]); // eslint-disable-line react-hooks/exhaustive-deps
  const summary = todayTaskSummary(tasks);
  const catById = new Map(categories.map((c) => [c.id, c]));
  const completedCount = tasks.filter((t) => t.completed).length;

  const toggle = (t: Task) => {
    dispatch({ type: 'task/toggle', id: t.id });
    if (!t.completed) toast('Nice work! ✓');
  };
  const remove = (t: Task) => {
    dispatch({ type: 'task/delete', id: t.id });
    toast('Task deleted', { actionLabel: 'Undo', onAction: () => dispatch({ type: 'task/add', task: t }) });
  };

  const onDrop = (targetId: string) => {
    if (!dragId || dragId === targetId) return;
    const open = sortTasks(tasks).filter((t) => !t.completed).map((t) => t.id);
    const from = open.indexOf(dragId);
    const to = open.indexOf(targetId);
    if (from < 0 || to < 0) return;
    open.splice(to, 0, open.splice(from, 1)[0]);
    dispatch({ type: 'task/reorder', ids: open });
  };

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1>To-do <Emo e="✅" /></h1>
          <p>Small steps, every day.</p>
        </div>
        <div className="row wrap"><FromEmailButton target="task" /></div>
      </div>

      <div className="grid grid-4" style={{ marginBottom: 18 }}>
        <Card color="mint" className="stat-tile"><ProgressRing value={summary.rate} color="mint" size={54} stroke={7} /><div><div className="stat-value">{summary.done}/{summary.total}</div><div className="stat-label">Done today</div></div></Card>
        <Card color="pink" className="stat-tile"><div className="stat-icon"><Emo e="⏳" icon={IcHourglass} tone="blue" /></div><div><div className="stat-value">{summary.pending}</div><div className="stat-label">Left for today</div></div></Card>
        <Card color="peach" className="stat-tile"><div className="stat-icon"><Emo e="⚠️" icon={IcTriangleAlert} tone="peach" /></div><div><div className="stat-value">{summary.overdue}</div><div className="stat-label">Overdue</div></div></Card>
        <Card color="lavender" className="stat-tile"><div className="stat-icon"><Emo e="🏆" icon={IcTrophy} tone="gold" /></div><div><div className="stat-value">{completedCount}</div><div className="stat-label">Completed all time</div></div></Card>
      </div>

      <Card className="stack" style={{ gap: 16 }}>
        <QuickAdd categories={categories} defaultCategory={categoryId} onAdd={(t) => dispatch({ type: 'task/add', task: { ...t, order: nextOrder(tasks) } })} />

        <div className="row-between wrap">
          <Segmented label="Task filter" value={filter} onChange={setFilter} options={[
            { value: 'all', label: 'All' }, { value: 'today', label: 'Today' }, { value: 'upcoming', label: 'Upcoming' },
            { value: 'overdue', label: 'Overdue' }, { value: 'completed', label: 'Completed' },
          ]} />
          <div className="row wrap" style={{ gap: 6 }}>
            <button type="button" className={cx('chip', categoryId === null && 'active')} onClick={() => setCategoryId(null)}>All categories</button>
            {categories.map((c) => (
              <button type="button" key={c.id} className={cx('chip', tint(c.color), categoryId === c.id && 'active')} onClick={() => setCategoryId(categoryId === c.id ? null : c.id)}>
                {c.icon} {c.name}
              </button>
            ))}
            <IconButton label="Manage categories" small onClick={() => setManaging(true)}><Settings2 size={15} /></IconButton>
          </div>
        </div>

        {list.length === 0 ? (
          <EmptyState art={<ClipboardArt />} title={filter === 'all' ? 'Your list is empty' : 'Nothing here'} text={filter === 'all' ? 'Add your first task above. You’ve got this!' : 'Try another filter.'} />
        ) : (
          <div className="list" role="list">
            {list.map((t) => {
              const cat = catById.get(t.categoryId);
              const goal = t.goalId ? goals.find((g) => g.id === t.goalId) : undefined;
              const overdue = isOverdue(t);
              return (
                <div key={t.id} role="listitem"
                  className={cx('list-item', t.completed && 'done', dragId === t.id && 'dragging', overId === t.id && dragId !== t.id && 'drag-over')}
                  draggable={!t.completed}
                  onDragStart={(e) => { setDragId(t.id); e.dataTransfer.effectAllowed = 'move'; }}
                  onDragOver={(e) => { if (dragId && !t.completed) { e.preventDefault(); setOverId(t.id); } }}
                  onDragLeave={() => setOverId(null)}
                  onDrop={(e) => { e.preventDefault(); onDrop(t.id); setDragId(null); setOverId(null); }}
                  onDragEnd={() => { setDragId(null); setOverId(null); }}>
                  {!t.completed && <span className="drag-handle" aria-hidden="true"><GripVertical size={15} /></span>}
                  <CheckButton checked={t.completed} onChange={() => toggle(t)} label={t.completed ? `Mark “${t.title}” as not done` : `Complete “${t.title}”`} />
                  <div className="grow">
                    <div className="item-title">{t.title}</div>
                    <div className="item-meta">
                      {cat && <span className={cx('chip', tint(cat.color))}>{cat.icon} {cat.name}</span>}
                      <span className={cx('priority', t.priority)}>{t.priority}</span>
                      {t.dueDate && <span className={cx(overdue && 'overdue')}><CalendarDays size={12} style={{ verticalAlign: -1 }} /> {relativeDayLabel(t.dueDate)}</span>}
                      {goal && !goal.deletedAt && <Link to={`/goals/${goal.id}`} className="goal-link">🎯 {goal.title}{t.milestoneId ? ` · ${goal.milestones.find((m) => m.id === t.milestoneId)?.title ?? ''}` : ''}</Link>}
                      {t.notes && <span className="truncate" style={{ maxWidth: 260 }}>· {t.notes}</span>}
                    </div>
                  </div>
                  <div className="actions">
                    <IconButton label="Edit task" onClick={() => setEditing(t)}><Pencil size={15} /></IconButton>
                    <IconButton label="Delete task" danger onClick={() => remove(t)}><Trash2 size={15} /></IconButton>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {completedCount > 0 && (
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <Button variant="ghost" size="sm" onClick={() => setConfirmClear(true)}>Clear {completedCount} completed</Button>
          </div>
        )}
      </Card>

      {editing && <TaskEditModal task={editing} onClose={() => setEditing(null)} />}
      {managing && <CategoryManager onClose={() => setManaging(false)} />}
      <ConfirmDialog open={confirmClear} title="Clear completed tasks?" message={`${completedCount} completed task(s) will be deleted. Your statistics for past weeks will lose these tasks.`} confirmLabel="Clear"
        onCancel={() => setConfirmClear(false)} onConfirm={() => { dispatch({ type: 'task/clearCompleted' }); setConfirmClear(false); toast('Completed tasks cleared'); }} />
    </div>
  );
}

function QuickAdd({ categories, defaultCategory, onAdd }: { categories: Category[]; defaultCategory: string | null; onAdd: (t: Task) => void }) {
  const [title, setTitle] = useState('');
  const [categoryId, setCategoryId] = useState(defaultCategory ?? categories[0]?.id ?? FALLBACK_CATEGORY_ID);
  const [priority, setPriority] = useState<Priority>('medium');
  const [due, setDue] = useState(dateKey());

  const submit = () => {
    const t = title.trim();
    if (!t) return;
    onAdd(newTask({ title: t, categoryId, priority, dueDate: due || undefined, order: 0 }));
    setTitle('');
  };

  return (
    <form className="row wrap" onSubmit={(e) => { e.preventDefault(); submit(); }} style={{ gap: 8 }}>
      <input className="input grow" style={{ minWidth: 220, flex: 3 }} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="What do you want to get done? ✨" aria-label="New task" maxLength={300} />
      <select className="select" style={{ width: 150 }} value={categoryId} onChange={(e) => setCategoryId(e.target.value)} aria-label="Category">
        {categories.map((c) => <option key={c.id} value={c.id}>{c.icon} {c.name}</option>)}
      </select>
      <select className="select" style={{ width: 130 }} value={priority} onChange={(e) => setPriority(e.target.value as Priority)} aria-label="Priority">
        <option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>
      </select>
      <input type="date" className="input" style={{ width: 160 }} value={due} onChange={(e) => setDue(e.target.value)} aria-label="Due date" />
      <Button type="submit" disabled={!title.trim()}><Plus size={16} /> Add</Button>
    </form>
  );
}

export function TaskEditModal({ task, onClose }: { task: Task; onClose: () => void }) {
  const { categories, goals } = useData();
  const dispatch = useDispatch();
  const [title, setTitle] = useState(task.title);
  const [notes, setNotes] = useState(task.notes ?? '');
  const [categoryId, setCategoryId] = useState(task.categoryId);
  const [priority, setPriority] = useState<Priority>(task.priority);
  const [due, setDue] = useState(task.dueDate ?? '');
  const [goalId, setGoalId] = useState(task.goalId ?? '');
  const [milestoneId, setMilestoneId] = useState(task.milestoneId ?? '');
  const linkedGoal = goals.find((g) => g.id === goalId);
  const milestoneOptions = linkedGoal ? linkedGoal.milestones.filter((m) => !m.deletedAt || m.id === task.milestoneId) : [];
  const [error, setError] = useState('');

  const save = () => {
    if (!title.trim()) return setError('The task needs a name.');
    dispatch({
      type: 'task/update', id: task.id,
      patch: { title: title.trim(), notes: notes.trim() || null, categoryId, priority, dueDate: due || null, goalId: goalId || null, milestoneId: (goalId && milestoneId) || null },
    });
    toast('Task updated');
    onClose();
  };

  return (
    <Modal open onClose={onClose} title="Edit task" footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={save}>Save</Button></>}>
      <form className="form-grid" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Field label="Task" className="full" htmlFor="task-title"><input id="task-title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} /></Field>
        <Field label="Category" htmlFor="task-cat">
          <select id="task-cat" className="select" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.icon} {c.name}</option>)}
          </select>
        </Field>
        <Field label="Priority" htmlFor="task-pri">
          <select id="task-pri" className="select" value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
            <option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>
          </select>
        </Field>
        <Field label="Due date" htmlFor="task-due"><input id="task-due" type="date" className="input" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
        <Field label="Linked goal" htmlFor="task-goal">
          <select id="task-goal" className="select" value={goalId} onChange={(e) => { setGoalId(e.target.value); setMilestoneId(''); }}>
            <option value="">None</option>
            {goals.filter((g) => (g.status !== 'archived' && !g.deletedAt) || g.id === task.goalId).map((g) => <option key={g.id} value={g.id}>{g.emoji} {g.title}</option>)}
          </select>
        </Field>
        {linkedGoal && (
          <Field label="Milestone" htmlFor="task-milestone">
            <select id="task-milestone" className="select" value={milestoneId} onChange={(e) => setMilestoneId(e.target.value)}>
              <option value="">None (general task)</option>
              {milestoneOptions.map((m) => <option key={m.id} value={m.id}>{m.title}{m.deletedAt ? ' (deleted)' : ''}</option>)}
            </select>
          </Field>
        )}
        <Field label="Notes" className="full" htmlFor="task-notes"><textarea id="task-notes" className="textarea" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={4000} /></Field>
        {error && <p className="error-text full" role="alert">{error}</p>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

function CategoryManager({ onClose }: { onClose: () => void }) {
  const { categories, tasks } = useData();
  const dispatch = useDispatch();
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('🏷️');
  const [color, setColor] = useState<PastelColor>('lavender');

  const add = () => {
    const n = name.trim();
    if (!n) return;
    dispatch({ type: 'category/add', category: newCategory({ name: n, icon: icon || undefined, color }) });
    setName('');
  };

  return (
    <Modal open onClose={onClose} title="Categories" footer={<Button onClick={onClose}>Done</Button>}>
      <div className="list" style={{ marginBottom: 16 }}>
        {categories.map((c) => (
          <div key={c.id} className="list-item">
            <input className="input" style={{ width: 56, textAlign: 'center' }} value={c.icon ?? ''} aria-label="Icon" maxLength={4}
              onChange={(e) => dispatch({ type: 'category/update', id: c.id, patch: { icon: e.target.value || null } })} />
            <input className="input grow" value={c.name} aria-label="Category name" maxLength={40}
              onChange={(e) => e.target.value.trim() && dispatch({ type: 'category/update', id: c.id, patch: { name: e.target.value } })} />
            <ColorPicker value={c.color} onChange={(col) => dispatch({ type: 'category/update', id: c.id, patch: { color: col } })} />
            {c.id !== FALLBACK_CATEGORY_ID ? (
              <IconButton label={`Delete ${c.name}`} danger onClick={() => {
                const n = tasks.filter((t) => t.categoryId === c.id).length;
                dispatch({ type: 'category/delete', id: c.id });
                toast(n ? `Deleted. ${n} task(s) moved to Other.` : 'Category deleted');
              }}><Trash2 size={15} /></IconButton>
            ) : <span style={{ width: 34 }} />}
          </div>
        ))}
      </div>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <span className="field-label">Add a category</span>
        <div className="row">
          <input className="input" style={{ width: 56, textAlign: 'center' }} value={icon} onChange={(e) => setIcon(e.target.value)} aria-label="New category icon" maxLength={4} />
          <input className="input grow" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Health" aria-label="New category name" maxLength={40} />
          <Button type="submit" variant="soft" disabled={!name.trim()}><Plus size={15} /> Add</Button>
        </div>
        <ColorPicker value={color} onChange={setColor} />
      </form>
    </Modal>
  );
}
