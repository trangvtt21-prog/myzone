import { ArrowDownUp, Plus, Search, Settings2, SlidersHorizontal, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { FALLBACK_CATEGORY_ID } from '@shared/defaults';
import { inView, nextOrder, queryTasks, sortTasks, TASK_VIEWS, todaySummary, type TaskQuery, type TaskSort, type TaskView } from '@shared/logic/tasks';
import { TASK_STATUSES } from '@shared/schema';
import type { Category, PastelColor, Priority, Task, TaskStatus } from '@shared/types';
import { Emo } from '../components/Emo';
import { TASK_STATUS_LABEL, TaskForm } from '../components/tasks/TaskForm';
import { TaskRow } from '../components/tasks/TaskRow';
import { toast } from '../components/Toast';
import { Button, Card, ColorPicker, ConfirmDialog, EmptyState, IconButton, Modal, ProgressBar, cx } from '../components/ui';
import { FromEmailButton } from '../email/EmailImport';
import { newCategory, newTask } from '../factories';
import { useGrowthCtx } from '../hooks/useNow';
import { useOpenParam } from '../hooks/useOpenParam';
import { TasksArt } from '../illustrations/cosmos';
import { useData, useDispatch, useSettings } from '../store/useAppStore';
import { useUi } from '../store/useUi';

const VIEW_LABEL: Record<TaskView, string> = { today: 'Today', upcoming: 'Upcoming', week: 'This week', all: 'All', overdue: 'Overdue', completed: 'Completed' };
const EMPTY: Record<TaskView, [string, string]> = {
  today: ['Nothing due today', 'Add a task above, or look at what is coming up.'], upcoming: ['Nothing coming up', 'Tasks with a later due date appear here.'], week: ['A clear week', 'Tasks due this week appear here.'],
  all: ['Your list is empty', 'Add your first task above.'], overdue: ['Nothing is late', 'You are up to date.'], completed: ['Nothing completed yet', 'Finished tasks are kept here.'],
};

export function TasksPage() {
  const { tasks, categories, goals } = useData();
  const dispatch = useDispatch();
  const day = useGrowthCtx();
  const { weekStartsOn } = useSettings();
  const ctx = useMemo(() => ({ ...day, weekStartsOn }), [day, weekStartsOn]);
  const setUi = useUi((s) => s.set);
  const [q, setQ] = useState<TaskQuery>({ view: 'today', sort: 'manual' });
  const patch = (p: Partial<TaskQuery>) => setQ((cur) => ({ ...cur, ...p }));
  const [showFilters, setShowFilters] = useState(false);
  const [editing, setEditing] = useState<Task | null>(null);
  const [managing, setManaging] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  useOpenParam('open', (id) => { const t = tasks.find((x) => x.id === id); if (t) { patch({ view: inView(t, q.view, ctx) ? q.view : 'all' }); setEditing(t); } });

  const list = useMemo(() => queryTasks(tasks, q, ctx), [tasks, q, ctx]);
  const count = useMemo(() => Object.fromEntries(TASK_VIEWS.map((v) => [v, tasks.filter((t) => inView(t, v, ctx) && (v === 'completed' || v === 'all' || !t.completed)).length])) as Record<TaskView, number>, [tasks, ctx]);
  const day0 = todaySummary(tasks, ctx);
  const tags = useMemo(() => [...new Set(tasks.flatMap((t) => t.tags ?? []))].sort(), [tasks]);
  const catById = new Map(categories.map((c) => [c.id, c]));
  const goalById = new Map(goals.map((g) => [g.id, g]));
  const filters = [q.categoryId, q.priority, q.status, q.tag, q.goalId].filter(Boolean).length;
  const canDrag = q.sort === 'manual' && q.view !== 'completed';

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
        <div><h1>To-do <Emo /></h1><p>{day0.total ? `${day0.done} of ${day0.total} done today` : 'Nothing due today'}{day0.overdue ? `, ${day0.overdue} overdue` : ''}</p></div>
        <div className="row wrap"><FromEmailButton target="task" /><Button onClick={() => setUi({ quickTask: {} })}><Plus size={16} /> New task</Button></div>
      </div>
      {day0.total > 0 && <div className="day-progress"><ProgressBar value={day0.rate ?? 0} color="cream" small /></div>}

      <Card className="stack" style={{ gap: 16 }}>
        <QuickAdd categories={categories} defaultCategory={q.categoryId ?? null} onAdd={(t) => dispatch({ type: 'task/add', task: { ...t, order: nextOrder(tasks) } })} onDetails={(quickTask) => setUi({ quickTask })} />

        <div className="list-tools">
          <div className="view-tabs" data-scroll-x role="tablist" aria-label="Task filter">
            {TASK_VIEWS.map((v) => <button key={v} type="button" role="tab" aria-selected={q.view === v} className={cx(q.view === v && 'active', v === 'overdue' && count[v] > 0 && 'late')} onClick={() => patch({ view: v })}>{VIEW_LABEL[v]} <span>{count[v]}</span></button>)}
          </div>
          <div className="search-box"><Search size={15} aria-hidden /><input className="input" type="search" placeholder="Search tasks" aria-label="Search tasks" value={q.search ?? ''} onChange={(e) => patch({ search: e.target.value })} /></div>
          <label className="sort-select"><ArrowDownUp size={14} aria-hidden /><select className="select" aria-label="Sort tasks" value={q.sort} onChange={(e) => patch({ sort: e.target.value as TaskSort })}>
            <option value="manual">My order</option><option value="due">Due date</option><option value="priority">Priority</option><option value="newest">Newest</option><option value="title">Name</option>
          </select></label>
          <Button size="sm" variant={filters ? 'soft' : 'ghost'} aria-expanded={showFilters} onClick={() => setShowFilters((s) => !s)}><SlidersHorizontal size={14} /> Filters{filters ? ` (${filters})` : ''}</Button>
        </div>
        {showFilters && (
          <div className="filter-row">
            <select className="select" aria-label="Filter by category" value={q.categoryId ?? ''} onChange={(e) => patch({ categoryId: e.target.value || undefined })}><option value="">All categories</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.icon} {c.name}</option>)}</select>
            <select className="select" aria-label="Filter by priority" value={q.priority ?? ''} onChange={(e) => patch({ priority: (e.target.value || undefined) as Priority | undefined })}><option value="">Any priority</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select>
            <select className="select" aria-label="Filter by status" value={q.status ?? ''} onChange={(e) => patch({ status: (e.target.value || undefined) as TaskStatus | undefined })}><option value="">Any status</option>{TASK_STATUSES.map((s) => <option key={s} value={s}>{TASK_STATUS_LABEL[s]}</option>)}</select>
            <select className="select" aria-label="Filter by goal" value={q.goalId ?? ''} onChange={(e) => patch({ goalId: e.target.value || undefined })}><option value="">Any goal</option>{goals.filter((g) => !g.deletedAt).map((g) => <option key={g.id} value={g.id}>{g.title}</option>)}</select>
            {tags.length > 0 && <select className="select" aria-label="Filter by tag" value={q.tag ?? ''} onChange={(e) => patch({ tag: e.target.value || undefined })}><option value="">Any tag</option>{tags.map((t) => <option key={t} value={t}>#{t}</option>)}</select>}
            {filters > 0 && <Button size="sm" variant="ghost" onClick={() => patch({ categoryId: undefined, priority: undefined, status: undefined, tag: undefined, goalId: undefined })}>Clear filters</Button>}
            <Button size="sm" variant="ghost" onClick={() => setManaging(true)}><Settings2 size={14} /> Manage categories</Button>
          </div>
        )}

        {list.length === 0 ? (
          filters || q.search ? <EmptyState compact art={null} title="No matching tasks" text="Try another filter or search." /> : <EmptyState art={<TasksArt />} title={EMPTY[q.view][0]} text={EMPTY[q.view][1]} />
        ) : (
          <div className="list" role="list">
            {list.map((t) => (
              <div key={t.id} role="listitem"
                className={cx('list-item', t.completed && 'done', dragId === t.id && 'dragging', overId === t.id && dragId !== t.id && 'drag-over')}
                draggable={canDrag && !t.completed}
                onDragStart={(e) => { setDragId(t.id); e.dataTransfer.effectAllowed = 'move'; }}
                onDragOver={(e) => { if (dragId && !t.completed) { e.preventDefault(); setOverId(t.id); } }}
                onDragLeave={() => setOverId(null)}
                onDrop={(e) => { e.preventDefault(); onDrop(t.id); setDragId(null); setOverId(null); }}
                onDragEnd={() => { setDragId(null); setOverId(null); }}>
                <TaskRow task={t} today={ctx.today} handle={canDrag} category={catById.get(t.categoryId)} goal={t.goalId ? goalById.get(t.goalId) : undefined} onEdit={() => setEditing(t)} />
              </div>
            ))}
          </div>
        )}
        {q.view === 'completed' && count.completed > 0 && <div className="row" style={{ justifyContent: 'flex-end' }}><Button variant="ghost" size="sm" onClick={() => setConfirmClear(true)}>Clear {count.completed} completed</Button></div>}
      </Card>

      {editing && <TaskForm task={editing} onClose={() => setEditing(null)} />}
      {managing && <CategoryManager onClose={() => setManaging(false)} />}
      <ConfirmDialog open={confirmClear} title="Clear completed tasks?" message={`${count.completed} completed task(s) will be removed from the list. Statistics and Growth Analytics still count them.`} confirmLabel="Clear"
        onCancel={() => setConfirmClear(false)} onConfirm={() => { dispatch({ type: 'task/clearCompleted' }); setConfirmClear(false); toast('Completed tasks cleared'); }} />
    </div>
  );
}

function QuickAdd({ categories, defaultCategory, onAdd, onDetails }: { categories: Category[]; defaultCategory: string | null; onAdd: (t: Task) => void; onDetails: (preset: Partial<Task>) => void }) {
  const { today } = useGrowthCtx();
  const [title, setTitle] = useState('');
  const [categoryId, setCategoryId] = useState(defaultCategory ?? categories[0]?.id ?? FALLBACK_CATEGORY_ID);
  const [priority, setPriority] = useState<Priority>('medium');
  const [due, setDue] = useState(today);

  const submit = () => {
    const t = title.trim();
    if (!t) return;
    onAdd(newTask({ title: t, categoryId, priority, dueDate: due || undefined, order: 0 }));
    setTitle('');
  };

  return (
    <form className="task-quick" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <input className="input quick-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Add a task and press Enter" aria-label="New task" maxLength={300} />
      <select className="select" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} aria-label="Category">
        {categories.map((c) => <option key={c.id} value={c.id}>{c.icon} {c.name}</option>)}
      </select>
      <select className="select" value={priority} onChange={(e) => setPriority(e.target.value as Priority)} aria-label="Priority">
        <option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>
      </select>
      <input type="date" className="input" value={due} onChange={(e) => setDue(e.target.value)} aria-label="Due date" />
      <Button type="submit" disabled={!title.trim()}><Plus size={16} /> Add</Button>
      <Button variant="ghost" onClick={() => { onDetails({ title: title.trim(), categoryId, priority, dueDate: due || undefined }); setTitle(''); }}>More options</Button>
    </form>
  );
}

function CategoryManager({ onClose }: { onClose: () => void }) {
  const { categories, tasks } = useData();
  const dispatch = useDispatch();
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('✨');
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
