import { Archive, ArchiveRestore, Bell, Check, ChartColumn, Flame, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { weekKeys } from '@shared/logic/calendar';
import { WEEKDAY_SHORT } from '@shared/logic/dates';
import { habitEligibleOn, habitStreaks } from '@shared/logic/growth';
import { describeSchedule, scheduledOnDay } from '@shared/logic/habits';
import { habitProgress, statRange } from '@shared/logic/statistics';
import { addDaysKey, weekdayOfKey } from '@shared/logic/tz';
import type { Habit, HabitSchedule, PastelColor } from '@shared/types';
import { AreaTrend, CH } from '../components/charts';
import { Emo } from '../components/Emo';
import { toast } from '../components/Toast';
import { Button, Card, CheckButton, ColorPicker, ConfirmDialog, EmojiPicker, EmptyState, Field, IconButton, Modal, ProgressBar, ProgressRing, Segmented, cx, tint } from '../components/ui';
import { newHabit } from '../factories';
import { useGrowthCtx } from '../hooks/useNow';
import { useOpenParam } from '../hooks/useOpenParam';
import { HabitsArt } from '../illustrations/cosmos';
import { dayName, percent, plural } from '../lib/fmt';
import { useData, useDispatch, useSettings } from '../store/useAppStore';
import { CategoryChip, useGoalCategories } from './GoalsPage';

export function HabitsPage() {
  const { habits } = useData();
  const dispatch = useDispatch();
  const ctx = useGrowthCtx();
  const cats = useGoalCategories();
  const [showArchived, setShowArchived] = useState(false);
  const [category, setCategory] = useState('');
  const [editing, setEditing] = useState<Habit | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Habit | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  useOpenParam('new', () => setEditing('new'));
  useOpenParam('open', (id) => { const h = habits.find((x) => x.id === id); if (h) { setShowArchived(h.archived); setCategory(''); setExpanded(id); } });

  const active = habits.filter((h) => !h.archived);
  const list = habits.filter((h) => h.archived === showArchived && (!category || h.categoryId === category));
  const due = active.filter((h) => habitEligibleOn(h, ctx.today, ctx));
  const done = due.filter((h) => h.checkIns.includes(ctx.today)).length;
  const longest = Math.max(0, ...active.map((h) => habitStreaks(h, ctx).current));
  const used = cats.live.filter((c) => habits.some((h) => h.categoryId === c.id));

  return (
    <div className="page">
      <div className="page-header">
        <div><h1>Habits <Emo /></h1><p>What you repeat, one day at a time.</p></div>
        <div className="row wrap">
          {used.length > 0 && <select className="select" style={{ width: 180 }} aria-label="Filter by category" value={category} onChange={(e) => setCategory(e.target.value)}><option value="">All categories</option>{used.map((c) => <option key={c.id} value={c.id}>{c.icon} {c.name}</option>)}</select>}
          <Segmented label="Habit filter" value={showArchived ? 'archived' : 'active'} onChange={(v) => setShowArchived(v === 'archived')} options={[{ value: 'active', label: 'Active' }, { value: 'archived', label: 'Archived' }]} />
          <Button onClick={() => setEditing('new')}><Plus size={16} /> New habit</Button>
        </div>
      </div>

      {active.length > 0 && !showArchived && (
        <div className="grid grid-3 stat-row">
          <Card color="mint" className="stat-tile"><ProgressRing value={due.length ? (done / due.length) * 100 : 0} color="mint" size={50} stroke={5}><Check size={18} aria-hidden /></ProgressRing><div><div className="stat-value">{done}/{due.length}</div><div className="stat-label">Checked in today</div></div></Card>
          <Card color="cream" className="stat-tile"><div className="stat-icon"><Flame size={20} aria-hidden /></div><div><div className="stat-value">{plural(longest, 'day')}</div><div className="stat-label">Longest current streak</div></div></Card>
          <Card color="lavender" className="stat-tile"><div className="stat-icon"><ChartColumn size={20} aria-hidden /></div><div><div className="stat-value">{active.length}</div><div className="stat-label">Active habits</div></div></Card>
        </div>
      )}

      {list.length === 0 ? (
        <Card><EmptyState art={<HabitsArt />} title={showArchived ? 'No archived habits' : category ? 'No habits in this category' : 'Start with one habit'} text={showArchived || category ? undefined : 'Pick something small enough to do on a bad day.'}
          action={!showArchived ? <Button onClick={() => setEditing('new')}><Plus size={16} /> New habit</Button> : undefined} /></Card>
      ) : (
        <div className="stack">{list.map((h) => <HabitCard key={h.id} habit={h} expanded={expanded === h.id} onToggleExpand={() => setExpanded(expanded === h.id ? null : h.id)} onEdit={() => setEditing(h)} onDelete={() => setDeleting(h)} />)}</div>
      )}

      {editing && <HabitForm habit={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog open={!!deleting} title="Delete habit?" message={<>“{deleting?.name}” will be removed. Past reports still count its check-ins. Archiving keeps the habit and its history in view.</>}
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          if (!deleting) return;
          const h = deleting;
          dispatch({ type: 'habit/delete', id: h.id });
          setDeleting(null);
          toast('Habit deleted', { actionLabel: 'Undo', onAction: () => dispatch({ type: 'habit/add', habit: h }) });
        }} />
    </div>
  );
}

function HabitCard({ habit, expanded, onToggleExpand, onEdit, onDelete }: { habit: Habit; expanded: boolean; onToggleExpand: () => void; onEdit: () => void; onDelete: () => void }) {
  const dispatch = useDispatch();
  const ctx = useGrowthCtx();
  const cats = useGoalCategories();
  const { weekStartsOn } = useSettings();
  const doneToday = habit.checkIns.includes(ctx.today);
  const dueToday = habitEligibleOn(habit, ctx.today, ctx);
  const streak = habitStreaks(habit, ctx);
  const week = habitProgress(habit, statRange('week', ctx.today, weekStartsOn), ctx);
  const month = habitProgress(habit, statRange('month', ctx.today, weekStartsOn), ctx);
  const toggle = (day: string) => dispatch({ type: 'habit/toggleCheckIn', id: habit.id, date: day });

  return (
    <Card color={habit.color} className="habit-card">
      <div className="habit-row">
        <CheckButton large round checked={doneToday} color={habit.color} onChange={() => toggle(ctx.today)} label={doneToday ? `Undo today’s check-in for ${habit.name}` : `Check in ${habit.name} for today`} />
        <div style={{ minWidth: 0 }}>
          <h2 className="truncate">{habit.emoji} {habit.name}</h2>
          <div className="item-meta">
            <span>{describeSchedule(habit)}</span>
            {habit.reminderTime && <span><Bell size={12} aria-hidden /> {habit.reminderTime}</span>}
            {habit.categoryId && <CategoryChip category={cats.byId.get(habit.categoryId)} />}
            {!habit.archived && !dueToday && <span className="chip">Not scheduled today</span>}
          </div>
        </div>
        <div className={cx('week-dots', tint(habit.color))} role="group" aria-label="This week">
          {weekKeys(ctx.today, weekStartsOn).map((day) => {
            const future = day > ctx.today;
            const done = habit.checkIns.includes(day);
            const wd = weekdayOfKey(day);
            const scheduled = scheduledOnDay(habit, day, wd);
            return (
              <div key={day} className={cx('week-dot', day === ctx.today && 'today')}>
                <span>{WEEKDAY_SHORT[wd].slice(0, 2)}</span>
                <button type="button" disabled={future} onClick={() => toggle(day)} className={cx(done && 'done', !done && scheduled && day < ctx.today && habitEligibleOn(habit, day, ctx) && 'missed', !done && !scheduled && 'off')}
                  aria-label={`${done ? 'Undo' : 'Check in'} ${WEEKDAY_SHORT[wd]}`} title={`${dayName(day)}${!scheduled ? ', not scheduled' : ''}`}>{done && <Check size={13} strokeWidth={3} />}</button>
              </div>
            );
          })}
        </div>
      </div>
      <div className="habit-foot">
        <dl className="habit-facts">
          <div><dt>Streak</dt><dd><Flame size={14} aria-hidden /> {streak.current}</dd></div>
          <div><dt>Best</dt><dd>{streak.longest}</dd></div>
          <div className="wide"><dt>This week</dt><dd><ProgressBar value={week.rate ?? 0} color={habit.color} small /> {week.rate === null ? 'No days yet' : `${week.done}/${week.due}`}</dd></div>
          <div className="wide"><dt>This month</dt><dd><ProgressBar value={month.rate ?? 0} color={habit.color} small /> {month.rate === null ? 'No days yet' : percent(month.rate)}</dd></div>
        </dl>
        <div className="row" style={{ gap: 2 }}>
          <Button variant="ghost" size="sm" aria-expanded={expanded} onClick={onToggleExpand}>{expanded ? 'Hide history' : 'History'}</Button>
          <IconButton label={habit.archived ? 'Restore habit' : 'Archive habit'} onClick={() => { dispatch({ type: 'habit/update', id: habit.id, patch: { archived: !habit.archived } }); toast(habit.archived ? 'Habit restored' : 'Habit archived', { actionLabel: 'Undo', onAction: () => dispatch({ type: 'habit/update', id: habit.id, patch: { archived: habit.archived } }) }); }}>{habit.archived ? <ArchiveRestore size={16} /> : <Archive size={16} />}</IconButton>
          <IconButton label="Edit habit" onClick={onEdit}><Pencil size={16} /></IconButton>
          <IconButton label="Delete habit" danger onClick={onDelete}><Trash2 size={16} /></IconButton>
        </div>
      </div>
      {expanded && <HabitHistory habit={habit} />}
    </Card>
  );
}

const WEEKS = 26;
function HabitHistory({ habit }: { habit: Habit }) {
  const ctx = useGrowthCtx();
  const { weekStartsOn } = useSettings();
  const first = addDaysKey(weekKeys(ctx.today, weekStartsOn)[0], -7 * (WEEKS - 1));
  const checks = new Set(habit.checkIns);
  const state = (day: string) => (checks.has(day) ? 'done' : day > ctx.today || day === ctx.today ? 'future' : habitEligibleOn(habit, day, ctx) ? 'missed' : 'off');
  const TEXT = { done: 'done', future: '', missed: 'missed', off: 'not scheduled' };
  const weeks = Array.from({ length: 12 }, (_, i) => {
    const from = addDaysKey(first, 7 * (WEEKS - 12 + i));
    const p = habitProgress(habit, { from, to: addDaysKey(from, 6) }, ctx);
    return { label: dayName(from, { month: 'short', day: 'numeric' }), full: `Week of ${dayName(from)}`, rate: p.rate, done: p.done, due: p.due };
  });
  return (
    <div className="habit-history">
      <div>
        <h3 className="mini-title">Last {WEEKS} weeks <span className="muted">{plural(habit.checkIns.length, 'check-in')} in total</span></h3>
        <div className={cx('heatmap', tint(habit.color))}>
          {Array.from({ length: WEEKS }, (_, w) => <div className="heatmap-col" key={w}>{Array.from({ length: 7 }, (_, d) => { const day = addDaysKey(first, w * 7 + d); const s = state(day); return <div key={day} className={cx('heat', s)} title={`${dayName(day)}${TEXT[s] && `: ${TEXT[s]}`}`} />; })}</div>)}
        </div>
      </div>
      <div><h3 className="mini-title">Weekly consistency</h3><AreaTrend data={weeks} dataKey="rate" name="Consistency" color={CH.habit} unit="%" max={100} height={150} note={(r) => <div className="muted">{String(r.done)} of {String(r.due)} days</div>} /></div>
    </div>
  );
}

const ORDER = [1, 2, 3, 4, 5, 6, 0];
function HabitForm({ habit, onClose }: { habit: Habit | null; onClose: () => void }) {
  const dispatch = useDispatch();
  const ctx = useGrowthCtx();
  const cats = useGoalCategories();
  const s = habit?.schedule;
  const [name, setName] = useState(habit?.name ?? '');
  const [emoji, setEmoji] = useState(habit?.emoji ?? '⭐');
  const [color, setColor] = useState<PastelColor>(habit?.color ?? 'mint');
  const [categoryId, setCategoryId] = useState(habit?.categoryId ?? '');
  const [mode, setMode] = useState<HabitSchedule['type']>(s?.type ?? 'daily');
  const [days, setDays] = useState<number[]>(s?.type === 'weekdays' ? s.days : [1, 2, 3, 4, 5]);
  const [every, setEvery] = useState(String(s?.type === 'interval' ? s.every : 2));
  const [from, setFrom] = useState(s?.type === 'interval' ? s.from : ctx.today);
  const [reminder, setReminder] = useState(habit?.reminderTime ?? '');
  const [error, setError] = useState('');

  const save = () => {
    if (!name.trim()) return setError('Please name your habit.');
    if (mode === 'weekdays' && !days.length) return setError('Pick at least one day.');
    const n = Math.round(Number(every));
    if (mode === 'interval' && !(n >= 2 && n <= 365)) return setError('Choose a number of days between 2 and 365.');
    const schedule: HabitSchedule = mode === 'interval' ? { type: 'interval', every: n, from: from || ctx.today } : mode === 'daily' || days.length === 7 ? { type: 'daily' } : { type: 'weekdays', days: [...days].sort() };
    if (habit) {
      dispatch({ type: 'habit/update', id: habit.id, patch: { name: name.trim(), emoji, color, schedule, categoryId: categoryId || null, reminderTime: reminder || null } });
      toast('Habit updated');
    } else {
      dispatch({ type: 'habit/add', habit: newHabit({ name: name.trim(), emoji, color, schedule, ...(categoryId ? { categoryId } : {}), ...(reminder ? { reminderTime: reminder } : {}) }) });
      toast('Habit added');
    }
    onClose();
  };

  return (
    <Modal open onClose={onClose} title={habit ? 'Edit habit' : 'New habit'} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={save}>{habit ? 'Save' : 'Create habit'}</Button></>}>
      <form className="form-grid" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Field label="Habit" className="full" htmlFor="habit-name"><input id="habit-name" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Read 10 pages" maxLength={120} /></Field>
        <div className="field full">
          <span className="field-label">Schedule</span>
          <Segmented label="Schedule" value={mode} onChange={setMode} options={[{ value: 'daily', label: 'Every day' }, { value: 'weekdays', label: 'Chosen days' }, { value: 'interval', label: 'Every few days' }]} />
          {mode === 'weekdays' && <div className="weekday-picker" role="group" aria-label="Days">{ORDER.map((d) => <button type="button" key={d} className={cx(days.includes(d) && 'active')} aria-pressed={days.includes(d)} onClick={() => setDays((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d]))}>{WEEKDAY_SHORT[d]}</button>)}</div>}
          {mode === 'interval' && <div className="row wrap"><span>Every</span><input className="input" style={{ width: 84 }} type="number" min={2} max={365} aria-label="Number of days" value={every} onChange={(e) => setEvery(e.target.value)} /><span>days, from</span><input className="input" style={{ width: 160 }} type="date" aria-label="Counting from" value={from} onChange={(e) => setFrom(e.target.value)} /></div>}
          <p className="muted small">Days that are not scheduled never count as missed.</p>
        </div>
        <Field label="Category (optional)" htmlFor="habit-cat"><select id="habit-cat" className="select" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}><option value="">None</option>{cats.live.map((c) => <option key={c.id} value={c.id}>{c.icon} {c.name}</option>)}</select></Field>
        <Field label="Reminder (optional)" htmlFor="habit-reminder"><input id="habit-reminder" type="time" className="input" value={reminder} onChange={(e) => setReminder(e.target.value)} /></Field>
        <div className="field full"><span className="field-label">Emoji</span><EmojiPicker value={emoji} onChange={setEmoji} /></div>
        <div className="field full"><span className="field-label">Color</span><ColorPicker value={color} onChange={setColor} /></div>
        {error && <p className="error-text full" role="alert">{error}</p>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
