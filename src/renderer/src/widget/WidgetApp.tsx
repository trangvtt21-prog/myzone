import { CheckSquare, ChevronsDownUp, ChevronsUpDown, ExternalLink, Flame, Pin, Plus, Repeat2, StickyNote, Target, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { FALLBACK_CATEGORY_ID } from '@shared/defaults';
import { activeGoals, countdown } from '@shared/logic/goals';
import { habitEligibleOn, habitStreaks } from '@shared/logic/growth';
import { nextOrder, todaySummary } from '@shared/logic/tasks';
import type { Goal, Habit, Settings } from '@shared/types';
import { api } from '../api';
import { Countdown } from '../components/Countdown';
import { CheckButton, IconButton, ProgressBar, cx } from '../components/ui';
import { newNote, newTask } from '../factories';
import { useGrowthCtx, useNow } from '../hooks/useNow';
import { useAppStore, useData, useDispatch, useSettings } from '../store/useAppStore';
import { sortNotes } from '../pages/NotesPage';
import { noteSnippet, noteText } from '@shared/logic/notes';
import { logoUrl } from '../illustrations/cosmos';

const dueHabits = (habits: Habit[], ctx: { today: string; tz: string }) => habits.filter((h) => !h.archived && habitEligibleOn(h, ctx.today, ctx));

type Tab = Settings['widget']['tab'];

export function WidgetApp() {
  const settings = useSettings();
  const setSetting = useAppStore((s) => s.setSetting);
  const tab = settings.widget.tab;
  const mini = settings.widget.mini;
  const setWidget = (patch: Partial<Settings['widget']>) => setSetting('widget', { ...settings.widget, ...patch });
  useEffect(() => { document.title = 'Myzone widget'; }, []);

  const pinned = settings.alwaysOnTopWidget;
  const controls = (
    <>
      <IconButton small label={pinned ? 'Unpin from top' : 'Keep on top'} active={pinned} onClick={() => setSetting('alwaysOnTopWidget', !pinned)}><Pin size={14} /></IconButton>
      <IconButton small label={mini ? 'Expand' : 'Shrink to mini'} onClick={() => setWidget({ mini: !mini })}>{mini ? <ChevronsUpDown size={14} /> : <ChevronsDownUp size={14} />}</IconButton>
      <IconButton small label="Open dashboard" onClick={() => api.dashboard.open()}><ExternalLink size={14} /></IconButton>
      <IconButton small label="Hide widget" onClick={() => api.widget.hide()}><X size={14} /></IconButton>
    </>
  );

  if (mini) return <MiniWidget controls={controls} />;

  return (
    <div className="widget-shell">
      <div className="widget-header">
        <div className="brand"><img src={logoUrl} alt="" width={16} height={16} style={{ borderRadius: 5 }} /> Myzone</div>
        {controls}
      </div>
      <div className="widget-tabs" role="tablist" aria-label="Widget sections">
        {([
          ['today', 'Today', CheckSquare], ['goals', 'Goals', Target], ['habits', 'Habits', Repeat2], ['notes', 'Notes', StickyNote],
        ] as [Tab, string, typeof Target][]).map(([id, label, Icon]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={cx(tab === id && 'active')} onClick={() => setWidget({ tab: id })}>
            <Icon size={13} /> {label}
          </button>
        ))}
      </div>
      <div className="widget-body">
        {tab === 'today' && <TodayTab />}
        {tab === 'goals' && <GoalsTab />}
        {tab === 'habits' && <HabitsTab />}
        {tab === 'notes' && <NotesTab />}
      </div>
    </div>
  );
}

function MiniWidget({ controls }: { controls: React.ReactNode }) {
  const { goals, tasks, habits } = useData();
  const goal = activeGoals(goals).find((g) => g.pinnedToWidget) ?? activeGoals(goals)[0];
  const ctx = useGrowthCtx();
  const t = todaySummary(tasks, ctx);
  const due = dueHabits(habits, ctx);
  const h = { due: due.length, done: due.filter((x) => x.checkIns.includes(ctx.today)).length };
  return (
    <div className="widget-shell">
      <div className="widget-header" style={{ paddingBottom: 0 }}>
        <div className="brand"><img src={logoUrl} alt="" width={16} height={16} style={{ borderRadius: 5 }} /> {goal ? `${goal.emoji ?? '🎯'} ${goal.title}` : 'Myzone'}</div>
        {controls}
      </div>
      <div className="widget-mini">
        {goal ? <Countdown goal={goal} size="compact" /> : <span className="muted">No active goals</span>}
        <div className="grow" />
        <span className="chip tint-cream"><CheckSquare size={12} aria-label="Tasks" /> {t.done}/{t.total}</span>
        <span className="chip tint-mint"><Repeat2 size={12} aria-label="Habits" /> {h.done}/{h.due}</span>
      </div>
    </div>
  );
}

function GoalMini({ goal }: { goal: Goal }) {
  const now = useNow();
  const { tasks } = useData();
  const cd = countdown(goal, now, tasks);
  return (
    <div className="w-card w-goal">
      <div className="row-between"><button type="button" className="link-button item-title truncate" title="Open goal" onClick={() => api.dashboard.open(`/goals/${goal.id}`)}>{goal.emoji ?? '🎯'} {goal.title}</button><span className="muted" style={{ fontSize: 12, fontWeight: 700 }}>{cd.progress}%</span></div>
      <Countdown goal={goal} size="compact" />
      <ProgressBar value={cd.progress} color={goal.color} small />
    </div>
  );
}

function TodayTab() {
  const { goals, tasks, habits, categories } = useData();
  const dispatch = useDispatch();
  const [title, setTitle] = useState('');
  const ctx = useGrowthCtx();
  const pinnedGoals = activeGoals(goals).filter((g) => g.pinnedToWidget).slice(0, 2);
  const summary = todaySummary(tasks, ctx);
  const { list } = summary;
  const habitsDue = dueHabits(habits, ctx);

  const add = () => {
    const t = title.trim();
    if (!t) return;
    dispatch({ type: 'task/add', task: newTask({ title: t, categoryId: categories[0]?.id ?? FALLBACK_CATEGORY_ID, dueDate: ctx.today, order: nextOrder(tasks) }) });
    setTitle('');
  };

  return (
    <>
      {pinnedGoals.map((g) => <GoalMini key={g.id} goal={g} />)}
      <div className="w-card">
        <div className="w-section-title"><span>Today’s tasks</span><span>{summary.done}/{summary.total}</span></div>
        {list.length === 0 && <p className="muted" style={{ fontSize: 13, padding: '6px 2px' }}>Nothing due today</p>}
        {list.map((t) => (
          <div key={t.id} className={cx('w-item', t.completed && 'done')}>
            <CheckButton checked={t.completed} label={`Toggle ${t.title}`} onChange={() => dispatch({ type: 'task/toggle', id: t.id })} />
            <span className="item-title grow truncate" title={t.title}>{t.title}</span>
            <span className={cx('priority', t.priority)} title={`${t.priority} priority`} />
          </div>
        ))}
        <form className="w-quick" style={{ marginTop: 6 }} onSubmit={(e) => { e.preventDefault(); add(); }}>
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="+ Quick add task" aria-label="Quick add task" maxLength={300} />
          <IconButton small label="Add task" type="submit" disabled={!title.trim()}><Plus size={15} /></IconButton>
        </form>
      </div>
      {habitsDue.length > 0 && (
        <div className="w-card">
          <div className="w-section-title"><span>Habits</span></div>
          {habitsDue.map((h) => (
            <div key={h.id} className="w-item">
              <CheckButton round checked={h.checkIns.includes(ctx.today)} color={h.color} label={`Check in ${h.name}`} onChange={() => dispatch({ type: 'habit/toggleCheckIn', id: h.id, date: ctx.today })} />
              <span className="item-title grow truncate">{h.emoji} {h.name}</span>
              <span className="streak" style={{ fontSize: 12 }}><Flame size={12} /> {habitStreaks(h, ctx).current}</span>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function GoalsTab() {
  const { goals } = useData();
  const list = activeGoals(goals);
  if (!list.length) return <Empty text="No active goals yet." route="/goals" label="Create a goal" />;
  return <>{list.map((g) => <GoalMini key={g.id} goal={g} />)}</>;
}

function HabitsTab() {
  const { habits } = useData();
  const dispatch = useDispatch();
  const ctx = useGrowthCtx();
  const list = habits.filter((h) => !h.archived);
  if (!list.length) return <Empty text="No habits yet." route="/habits" label="Create a habit" />;
  const due = dueHabits(habits, ctx);
  const s = { due: due.length, done: due.filter((h) => h.checkIns.includes(ctx.today)).length };
  return (
    <div className="w-card">
      <div className="w-section-title"><span>Today</span><span>{s.done}/{s.due}</span></div>
      {list.map((h) => {
        const scheduled = habitEligibleOn(h, ctx.today, ctx);
        return (
          <div key={h.id} className="w-item" style={{ opacity: scheduled ? 1 : 0.55 }}>
            <CheckButton round checked={h.checkIns.includes(ctx.today)} color={h.color} label={`Check in ${h.name}`} onChange={() => dispatch({ type: 'habit/toggleCheckIn', id: h.id, date: ctx.today })} />
            <span className="item-title grow truncate">{h.emoji} {h.name}</span>
            {!scheduled && <span className="muted" style={{ fontSize: 11 }}>not today</span>}
            <span className="streak" style={{ fontSize: 12 }}><Flame size={12} /> {habitStreaks(h, ctx).current}</span>
          </div>
        );
      })}
    </div>
  );
}

function NotesTab() {
  const { notes } = useData();
  const dispatch = useDispatch();
  const [text, setText] = useState('');
  const add = () => {
    const t = text.trim();
    if (!t) return;
    const [first, ...rest] = t.split('\n');
    dispatch({ type: 'note/add', note: newNote({ title: first.slice(0, 200), content: rest.join('\n').trim() }) });
    setText('');
  };
  return (
    <>
      <form className="w-card stack" style={{ gap: 6 }} onSubmit={(e) => { e.preventDefault(); add(); }}>
        <textarea className="textarea" style={{ minHeight: 60, fontSize: 13, padding: '8px 10px' }} value={text} onChange={(e) => setText(e.target.value)}
          placeholder="Jot a quick note… (first line = title)" aria-label="Quick note"
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); add(); } }} />
        <button type="submit" className="btn btn-soft btn-sm" disabled={!text.trim()}><Plus size={14} /> Save note</button>
      </form>
      {sortNotes(notes).slice(0, 8).map((n) => (
        <div key={n.id} className={cx('w-card', `tint-${n.color}`)} style={{ background: 'var(--tint-soft)', cursor: 'pointer' }} onClick={() => api.dashboard.open('/notes')} title="Open in dashboard">
          <div className="item-title truncate">{n.pinned && <Pin size={11} aria-label="Pinned" />} {n.title || 'Untitled'}</div>
          {noteText(n).trim() && <div className="soft" style={{ fontSize: 12.5, whiteSpace: 'pre-wrap', maxHeight: 54, overflow: 'hidden' }}>{noteSnippet(n, 200)}</div>}
        </div>
      ))}
    </>
  );
}

function Empty({ text, route, label }: { text: string; route: string; label: string }) {
  return (
    <div className="w-card" style={{ textAlign: 'center', padding: 18 }}>
      <p className="muted" style={{ marginBottom: 8 }}>{text}</p>
      <button type="button" className="btn btn-soft btn-sm" onClick={() => api.dashboard.open(route)}>{label}</button>
    </div>
  );
}
