import { Emo } from '../components/Emo';
import { Flower2 as IcFlower2 } from 'lucide-react';
import { Archive, ArchiveRestore, Check, Flame, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { addDays, dateKey, startOfWeek, WEEKDAY_SHORT } from '@shared/logic/dates';
import {
  bestStreak, currentStreak, describeSchedule, habitHistory, isDoneOn, isDueOn, isScheduledOn, monthProgress, todayHabitSummary, weekProgress,
} from '@shared/logic/habits';
import type { Habit, PastelColor } from '@shared/types';
import { toast } from '../components/Toast';
import {
  Button, Card, CheckButton, ColorPicker, ConfirmDialog, EmojiPicker, EmptyState, Field, IconButton, Modal, ProgressBar, ProgressRing, Segmented, cx, tint,
} from '../components/ui';
import { newHabit } from '../factories';
import { useToday } from '../hooks/useNow';
import { PlantArt } from '../illustrations';
import { useData, useDispatch, useSettings } from '../store/useAppStore';

export function HabitsPage() {
  const { habits } = useData();
  const dispatch = useDispatch();
  const [showArchived, setShowArchived] = useState(false);
  const [editing, setEditing] = useState<Habit | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Habit | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  useToday(); // re-render at midnight

  const list = habits.filter((h) => h.archived === showArchived);
  const summary = todayHabitSummary(habits);
  const bestNow = habits.filter((h) => !h.archived).reduce((m, h) => Math.max(m, currentStreak(h)), 0);

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1>Habits <Emo e="🌱" /></h1>
          <p>Tiny habits, big blooms.</p>
        </div>
        <div className="row wrap">
          <Segmented label="Habit filter" value={showArchived ? 'archived' : 'active'} onChange={(v) => setShowArchived(v === 'archived')}
            options={[{ value: 'active', label: 'Active' }, { value: 'archived', label: 'Archived' }]} />
          <Button onClick={() => setEditing('new')}><Plus size={16} /> New habit</Button>
        </div>
      </div>

      <div className="grid grid-3" style={{ marginBottom: 18 }}>
        <Card color="mint" className="stat-tile"><ProgressRing value={summary.rate} color="mint" size={54} stroke={7} /><div><div className="stat-value">{summary.done}/{summary.due}</div><div className="stat-label">Checked in today</div></div></Card>
        <Card color="peach" className="stat-tile"><div className="stat-icon"><Flame size={22} /></div><div><div className="stat-value">{bestNow} days</div><div className="stat-label">Longest current streak</div></div></Card>
        <Card color="lavender" className="stat-tile"><div className="stat-icon"><Emo e="🌼" icon={IcFlower2} tone="gold" /></div><div><div className="stat-value">{habits.filter((h) => !h.archived).length}</div><div className="stat-label">Active habits</div></div></Card>
      </div>

      {list.length === 0 ? (
        <Card><EmptyState art={<PlantArt />} title={showArchived ? 'No archived habits' : 'Plant your first habit'} text={showArchived ? undefined : 'Drink water, stretch, read… start small.'}
          action={!showArchived ? <Button onClick={() => setEditing('new')}><Plus size={16} /> New habit</Button> : undefined} /></Card>
      ) : (
        <div className="stack">
          {list.map((h) => (
            <HabitCard key={h.id} habit={h} expanded={expanded === h.id} onToggleExpand={() => setExpanded(expanded === h.id ? null : h.id)}
              onEdit={() => setEditing(h)} onDelete={() => setDeleting(h)} />
          ))}
        </div>
      )}

      {editing && <HabitForm habit={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog open={!!deleting} title="Delete habit?" message={<>“{deleting?.name}” and all of its history will be removed. Archiving keeps the history instead.</>}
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
  const { weekStartsOn } = useSettings();
  const now = new Date();
  const todayKey = dateKey(now);
  const doneToday = isDoneOn(habit, todayKey);
  const dueToday = isDueOn(habit, now);
  const streak = currentStreak(habit, now);
  const week = weekProgress(habit, now, weekStartsOn);
  const month = monthProgress(habit, now);
  const weekStart = startOfWeek(now, weekStartsOn);

  const toggle = (key: string) => {
    const wasDone = habit.checkIns.includes(key);
    dispatch({ type: 'habit/toggleCheckIn', id: habit.id, date: key });
    if (!wasDone && key === todayKey) toast(`${habit.emoji ?? '🌱'} ${habit.name} done! Streak: ${streak + 1}`);
  };

  return (
    <Card color={habit.color} className="stack" style={{ gap: 14 }}>
      <div className="habit-row">
        <CheckButton large checked={doneToday} color={habit.color} onChange={() => toggle(todayKey)} label={doneToday ? `Undo today’s check-in for ${habit.name}` : `Check in ${habit.name} for today`} />
        <div style={{ minWidth: 0 }}>
          <div className="row" style={{ gap: 8 }}>
            <span style={{ fontSize: 20 }}>{habit.emoji ?? '🌱'}</span>
            <h3 className="truncate">{habit.name}</h3>
            <span className="streak" title="Current streak"><Flame size={15} /> {streak}</span>
          </div>
          <div className="item-meta">
            <span>{describeSchedule(habit)}</span>
            <span>· Best {bestStreak(habit)}</span>
            <span>· This week {week.done}/{week.due}</span>
            <span>· This month {month.rate}%</span>
            {!dueToday && <span className="chip tint-blue">Rest day</span>}
          </div>
        </div>
        <div className="row" style={{ gap: 14 }}>
          <div className={cx('week-dots', tint(habit.color))} aria-label="This week">
            {Array.from({ length: 7 }, (_, i) => {
              const d = addDays(weekStart, i);
              const key = dateKey(d);
              const future = key > todayKey;
              const done = habit.checkIns.includes(key);
              const scheduled = isScheduledOn(habit, d);
              return (
                <div key={key} className={cx('week-dot', key === todayKey && 'today')}>
                  <span>{WEEKDAY_SHORT[d.getDay()].slice(0, 2)}</span>
                  <button type="button" disabled={future} onClick={() => toggle(key)}
                    className={cx(done && 'done', !done && !future && scheduled && key < todayKey && 'missed', !scheduled && 'off')}
                    aria-label={`${done ? 'Undo' : 'Check in'} ${WEEKDAY_SHORT[d.getDay()]}`} title={key}>
                    {done && <Check size={13} strokeWidth={3} />}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="row-between wrap">
        <div style={{ flex: 1, minWidth: 180 }}>
          <div className="row-between" style={{ fontSize: 12.5, marginBottom: 4 }}><span className="muted">Weekly progress</span><strong>{week.rate}%</strong></div>
          <ProgressBar value={week.rate} color={habit.color} small />
        </div>
        <div className="row" style={{ gap: 2 }}>
          <Button variant="ghost" size="sm" onClick={onToggleExpand}>{expanded ? 'Hide history' : 'History'}</Button>
          <IconButton label={habit.archived ? 'Restore habit' : 'Archive habit'} onClick={() => dispatch({ type: 'habit/update', id: habit.id, patch: { archived: !habit.archived } })}>
            {habit.archived ? <ArchiveRestore size={16} /> : <Archive size={16} />}
          </IconButton>
          <IconButton label="Edit habit" onClick={onEdit}><Pencil size={16} /></IconButton>
          <IconButton label="Delete habit" danger onClick={onDelete}><Trash2 size={16} /></IconButton>
        </div>
      </div>

      {expanded && <HabitHistory habit={habit} />}
    </Card>
  );
}

function HabitHistory({ habit }: { habit: Habit }) {
  const { weekStartsOn } = useSettings();
  const cols = habitHistory(habit, 16, new Date(), weekStartsOn);
  const total = habit.checkIns.length;
  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="row-between"><span className="field-label">Last 16 weeks</span><span className="muted" style={{ fontSize: 12.5 }}>{total} check-ins in total</span></div>
      <div className={cx('heatmap', tint(habit.color))}>
        {cols.map((col, i) => (
          <div className="heatmap-col" key={i}>
            {col.map((c) => <div key={c.key} className={cx('heat', c.status)} title={`${c.key}: ${c.status}`} />)}
          </div>
        ))}
      </div>
    </div>
  );
}

function HabitForm({ habit, onClose }: { habit: Habit | null; onClose: () => void }) {
  const dispatch = useDispatch();
  const [name, setName] = useState(habit?.name ?? '');
  const [emoji, setEmoji] = useState(habit?.emoji ?? '💧');
  const [color, setColor] = useState<PastelColor>(habit?.color ?? 'mint');
  const [days, setDays] = useState<number[]>(habit?.schedule.type === 'weekdays' ? habit.schedule.days : [0, 1, 2, 3, 4, 5, 6]);
  const [error, setError] = useState('');
  const order = [1, 2, 3, 4, 5, 6, 0];

  const save = () => {
    if (!name.trim()) return setError('Please name your habit.');
    if (!days.length) return setError('Pick at least one day.');
    const schedule = days.length === 7 ? { type: 'daily' as const } : { type: 'weekdays' as const, days: [...days].sort() };
    if (habit) {
      dispatch({ type: 'habit/update', id: habit.id, patch: { name: name.trim(), emoji, color, schedule } });
      toast('Habit updated');
    } else {
      dispatch({ type: 'habit/add', habit: newHabit({ name: name.trim(), emoji, color, schedule }) });
      toast('Habit planted 🌱');
    }
    onClose();
  };

  return (
    <Modal open onClose={onClose} title={habit ? 'Edit habit' : 'New habit'} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={save}>{habit ? 'Save' : 'Create habit'}</Button></>}>
      <form className="stack" style={{ gap: 16 }} onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Field label="Habit" htmlFor="habit-name"><input id="habit-name" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Drink 8 glasses of water" maxLength={120} /></Field>
        <div className="field">
          <span className="field-label">Repeat on</span>
          <div className="row wrap">
            <div className="weekday-picker">
              {order.map((d) => (
                <button type="button" key={d} className={cx(days.includes(d) && 'active')} aria-pressed={days.includes(d)}
                  onClick={() => setDays((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d]))}>{WEEKDAY_SHORT[d]}</button>
              ))}
            </div>
            <Button variant="ghost" size="sm" onClick={() => setDays([0, 1, 2, 3, 4, 5, 6])}>Every day</Button>
            <Button variant="ghost" size="sm" onClick={() => setDays([1, 2, 3, 4, 5])}>Weekdays</Button>
          </div>
        </div>
        <div className="field"><span className="field-label">Emoji</span><EmojiPicker value={emoji} onChange={setEmoji} /></div>
        <div className="field"><span className="field-label">Color</span><ColorPicker value={color} onChange={setColor} /></div>
        {error && <p className="error-text" role="alert">{error}</p>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
