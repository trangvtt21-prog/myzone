import { Emo } from '../components/Emo';
import { Heart as IcHeart, Flag as IcFlag } from 'lucide-react';
import { CalendarDays as IcCalendarDays, ListChecks as IcListChecks, Sprout as IcSprout, ChartColumn as IcChartColumn, CircleCheck as IcCircleCheck, Pin as IcPin, TrendingUp as IcTrendingUp } from 'lucide-react';
import { ArrowRight, Flame, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { nextOrder, todayTaskSummary, todayTasks, upcomingTasks } from '@shared/logic/tasks';
import { activeGoals, countdown } from '@shared/logic/goals';
import { currentStreak, isDoneOn, isDueOn, todayHabitSummary } from '@shared/logic/habits';
import { addDays, dateKey, parseKey, relativeDayLabel, startOfWeek } from '@shared/logic/dates';
import { weeklyStats } from '@shared/logic/stats';
import { FALLBACK_CATEGORY_ID } from '@shared/defaults';
import { Countdown } from '../components/Countdown';
import { toast } from '../components/Toast';
import { Button, Card, CheckButton, EmptyState, ProgressBar, ProgressRing, cx, tint } from '../components/ui';
import { newTask } from '../factories';
import { useNow, useToday } from '../hooks/useNow';
import { ClipboardArt, CloudStarArt, PlantArt } from '../illustrations';
import { CarnationBanner, CarnationDeco, CarnationMark } from '../illustrations/carnation';
import { GoldStar, Sprig, WelcomeSky } from '../illustrations/celestial';
import { SunDeco, SunflowerBanner, SunflowerMark } from '../illustrations/sunflower';
import { useActivePalette } from '../hooks/useTheme';
import { useData, useDispatch, useSettings } from '../store/useAppStore';

const QUOTES = [
  'Little by little, a little becomes a lot.',
  'Progress, not perfection.',
  'Be gentle with yourself — you’re doing great.',
  'Small steps every day add up to big things.',
  'Bloom at your own pace. 🌷',
  'Today is a good day to try.',
  'Your future self will thank you.',
];

export function HomePage() {
  const data = useData();
  const dispatch = useDispatch();
  const { weekStartsOn } = useSettings();
  const now = useNow();
  const palette = useActivePalette();
  const celestial = palette === 'celestial';
  const sunflower = palette === 'sunflower-daylight';
  const carnation = palette === 'classic';
  const themed = celestial || sunflower; // these two share some extra Home details
  useToday();
  const date = new Date(now);
  const hour = date.getHours();
  const greeting = hour < 5 ? 'Good night' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const quote = QUOTES[Math.floor(now / 86_400_000) % QUOTES.length];

  const goals = activeGoals(data.goals);
  const nearest = goals[0];
  const tasksToday = todayTasks(data.tasks).slice(0, 6);
  const tSummary = todayTaskSummary(data.tasks);
  const hSummary = todayHabitSummary(data.habits);
  const habitsToday = data.habits.filter((h) => !h.archived && isDueOn(h, date));
  const week = weeklyStats(data, startOfWeek(date, weekStartsOn), date);
  const pendingAll = data.tasks.filter((t) => !t.completed).length;
  const doneAll = data.tasks.filter((t) => t.completed).length;
  const catById = new Map(data.categories.map((c) => [c.id, c]));

  // Upcoming deadlines: tasks + goals in the next 14 days.
  const deadlines = [
    ...upcomingTasks(data.tasks, 14).map((t) => ({ id: t.id, title: t.title, key: t.dueDate!, time: 'All day', kind: 'task' as const, color: catById.get(t.categoryId)?.color ?? 'lavender', priority: t.priority as string | undefined })),
    ...goals.filter((g) => Date.parse(g.deadline) <= addDays(date, 14).getTime()).map((g) => ({ id: g.id, title: `${g.emoji ?? '🎯'} ${g.title}`, key: dateKey(g.deadline), time: new Date(g.deadline).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }), kind: 'goal' as const, color: g.color, priority: undefined as string | undefined })),
  ].sort((a, b) => a.key.localeCompare(b.key)).slice(0, sunflower ? 4 : 6); // Sunflower Daylight links to the full list instead

  const productivity = Math.round(
    [tSummary.total ? tSummary.rate : null, hSummary.due ? hSummary.rate : null, week.goals.length ? week.averageGoalProgress : null]
      .filter((x): x is number => x !== null)
      .reduce((s, x, _i, arr) => s + x / arr.length, 0),
  );

  return (
    <div className="page page-home">
      <section className="hero" style={{ marginBottom: 18 }}>
        <div>
          <p className="muted hero-date" style={{ fontWeight: 700 }}>{themed && <IcCalendarDays size={18} aria-hidden="true" />}{date.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</p>
          <h1>{greeting}! {celestial ? <IcHeart className="hero-heart" size={26} fill="currentColor" aria-hidden="true" /> : sunflower ? <SunflowerMark stem className="hero-flower" /> : <CarnationMark stem />}</h1>
          <p className="quote">“{!celestial ? quote.replace(' 🌷', '') : quote}”{celestial && <GoldStar />}</p>
          <div className="row wrap" style={{ marginTop: 14 }}>
            <span className="chip tint-mint"><Emo e="✅" icon={IcCircleCheck} tone="mint" />{' '}{tSummary.done}/{tSummary.total} tasks today</span>
            <span className="chip tint-pink"><Emo e="🌱" icon={IcHeart} tone="peach" />{' '}{hSummary.done}/{hSummary.due} habits</span>
            <span className="chip tint-lavender"><Emo e="🎯" icon={IcFlag} />{' '}{goals.length} active {goals.length === 1 ? "goal" : "goals"}</span>
          </div>
        </div>
        {celestial ? <div className="welcome-art"><WelcomeSky /></div> : sunflower ? <SunflowerBanner /> : <CarnationBanner />}
      </section>

      <div className="grid grid-4" style={{ marginBottom: 18 }}>
        <Card color="lavender" className="stat-tile"><ProgressRing value={productivity} color="lavender" size={56} stroke={7} /><div><div className="stat-label">Productivity today</div><div className="stat-value">{productivity}%</div></div>{celestial && <GoldStar />}{sunflower && <SunflowerMark className="stat-mark" />}</Card>
        <Card color="mint" className="stat-tile"><div className="stat-icon"><Emo e="✅" icon={IcCircleCheck} tone="mint" /></div><div><div className="stat-value">{doneAll}</div><div className="stat-label">Tasks completed</div></div>{celestial && <Sprig />}{sunflower && <SunDeco kind="sprig" />}{carnation && <CarnationDeco kind="sprig" />}</Card>
        <Card color="pink" className="stat-tile"><div className="stat-icon"><Emo e="📌" icon={IcPin} tone="peach" /></div><div><div className="stat-value">{pendingAll}</div><div className="stat-label">Tasks pending</div></div>{celestial && <GoldStar />}{sunflower && <SunDeco kind="sprig" />}</Card>
        <Card color="blue" className="stat-tile"><div className="stat-icon"><Emo e="📈" icon={IcTrendingUp} tone="blue" /></div><div><div className="stat-value">{week.habitConsistency}%</div><div className="stat-label">Habit consistency this week</div></div>{celestial && <GoldStar />}{sunflower && <SunDeco kind="sprig-pair" />}</Card>
      </div>

      <div className="grid grid-3">
        <Card className="span-2 stack next-goal-card" color={nearest?.color}>
          {sunflower && <SunDeco kind="edge-flower" />}
          {carnation && <CarnationDeco kind="corner" />}
          <div className="card-title"><h2><Emo e="⏳" icon={IcFlag} tone="lavender" />{' '}Next goal</h2><Link to="/goals" className="btn btn-ghost btn-sm">All goals <ArrowRight size={14} /></Link></div>
          {nearest ? (
            <div className="row-between wrap" style={{ gap: 20 }}>
              <div className="stack" style={{ gap: 10, flex: 1, minWidth: 260 }}>
                <div className="row"><span style={{ fontSize: 30 }}>{nearest.emoji ?? '🎯'}</span><h3 style={{ fontSize: 19 }}>{nearest.title}</h3></div>
                <Countdown goal={nearest} showSeconds />
                <ProgressBar value={countdown(nearest, now, data.tasks).progress} color={nearest.color} />
                {themed && (
                  <div className="next-goal-due">
                    <IcCalendarDays size={14} aria-hidden />
                    <span>Due {new Date(nearest.deadline).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}</span>
                    {celestial && <GoldStar className="due-star" />}
                  </div>
                )}
              </div>
              <ProgressRing value={countdown(nearest, now, data.tasks).progress} color={nearest.color} size={96} stroke={10} />
            </div>
          ) : (
            <EmptyState compact art={<CloudStarArt />} title="No active goals" action={<Link to="/goals" className="btn btn-soft btn-sm"><Plus size={14} /> Add a goal</Link>} />
          )}
        </Card>

        <Card className="stack deadlines-card">
          <div className="card-title"><h2><Emo e="📅" icon={IcCalendarDays} tone={sunflower ? 'peach' : 'blue'} />{' '}{themed ? 'Upcoming deadlines' : 'Upcoming'}</h2>{sunflower && <Link to="/calendar" className="btn btn-ghost btn-sm">View all <ArrowRight size={14} /></Link>}</div>
          {deadlines.length === 0 ? <p className="muted">No deadlines in the next 2 weeks. Breathe easy{themed ? '.' : ' 🌿'}</p> : (
            <div>
              {deadlines.map((d) => {
                const pd = parseKey(d.key);
                const overdue = d.key < dateKey(date);
                return (
                  themed ? (
                    <div className="deadline-row" key={`${d.kind}-${d.id}`}>
                      <span className={cx('deadline-dot', sunflower ? `dot-${d.priority ?? 'goal'}` : tint(d.color))} aria-hidden="true" />
                      <div className="grow"><div className="item-title truncate">{d.title}</div><div className={cx('item-meta', overdue && 'overdue')}>{sunflower ? deadlineMeta(d.key, d.time) : <>{relativeDayLabel(d.key)} · {pd.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</>}</div></div>
                      {d.kind === 'goal' ? <span className="prio-badge prio-goal">Goal</span> : d.priority && <span className={cx('prio-badge', `prio-${d.priority}`)}>{d.priority[0].toUpperCase() + d.priority.slice(1)}</span>}
                    </div>
                  ) :
                  <div className="deadline-item" key={`${d.kind}-${d.id}`}>
                    <div className={cx('deadline-badge', tint(d.color))}><small>{pd.toLocaleDateString(undefined, { month: 'short' })}</small>{pd.getDate()}</div>
                    <div className="grow"><div className="item-title truncate">{d.title}</div><div className={cx('item-meta', overdue && 'overdue')}>{d.kind === 'goal' ? 'Goal deadline' : 'Task'} · {relativeDayLabel(d.key)}</div></div>
                  </div>
                );
              })}
            </div>
          )}
          {sunflower && <SunDeco kind="corner-leaves" />}
        </Card>

        <Card className="stack tasks-card">
          <div className="card-title"><h2><Emo e="✅" icon={IcListChecks} tone="mint" />{' '}Today’s tasks</h2><Link to="/tasks" className="btn btn-ghost btn-sm">Open <ArrowRight size={14} /></Link></div>
          <QuickTask onAdd={(title) => { dispatch({ type: 'task/add', task: newTask({ title, categoryId: data.categories[0]?.id ?? FALLBACK_CATEGORY_ID, dueDate: dateKey(), order: nextOrder(data.tasks) }) }); }} />
          {tasksToday.length === 0 ? <EmptyState compact art={<ClipboardArt />} title="Nothing due today" /> : (
            <div className="list home-list">
              {tasksToday.map((t) => (
                <div key={t.id} className={cx('list-item', t.completed && 'done')} style={{ padding: '9px 12px' }}>
                  <CheckButton checked={t.completed} label={`Toggle ${t.title}`} onChange={() => { dispatch({ type: 'task/toggle', id: t.id }); if (!t.completed) toast('Nice work! ✓'); }} />
                  <div className="grow item-title truncate">{t.title}</div>
                  <span className={cx('priority', t.priority)} />
                </div>
              ))}
            </div>
          )}
          <ProgressBar value={tSummary.rate} color="mint" small />
          {sunflower && <SunDeco kind="corner-flower" />}
        </Card>

        <Card className="stack habits-card">
          <div className="card-title"><h2><Emo e="🌱" icon={IcSprout} tone="mint" />{' '}Habits today</h2><Link to="/habits" className="btn btn-ghost btn-sm">Open <ArrowRight size={14} /></Link></div>
          {habitsToday.length === 0 ? <EmptyState compact art={<PlantArt />} title="No habits due today" /> : (
            <div className="list home-list home-habits">
              {habitsToday.map((h) => {
                const done = isDoneOn(h, date);
                return (
                  <div key={h.id} className={cx('list-item')} style={{ padding: '9px 12px' }}>
                    <CheckButton round checked={done} color={h.color} label={`Check in ${h.name}`} onChange={() => dispatch({ type: 'habit/toggleCheckIn', id: h.id, date: dateKey(date) })} />
                    <span>{h.emoji}</span>
                    <div className="grow item-title truncate">{h.name}</div>
                    <span className="streak"><Flame size={14} /> {currentStreak(h, date)}</span>
                  </div>
                );
              })}
            </div>
          )}
          {sunflower && <SunDeco kind="corner-leaves" />}
        </Card>

        <Card className="stack week-card">
          {sunflower && <SunDeco kind="edge-bloom" />}
          <div className="card-title"><h2><Emo e="📊" icon={IcChartColumn} tone="blue" />{' '}This week</h2><Link to="/stats/weekly" className="btn btn-ghost btn-sm">Stats <ArrowRight size={14} /></Link></div>
          {sunflower ? <SunflowerWeek days={week.days} todayKey={dateKey(date)} /> : <MiniWeek days={week.days} todayKey={dateKey(date)} celestial={celestial} />}
          {themed && (() => {
            const due = week.days.reduce((n, d) => n + d.tasksDue, 0);
            return (
              <div className="week-done">
                <span className="muted">Tasks done</span>
                <ProgressBar value={due ? Math.min(100, (week.tasksCompleted / due) * 100) : 0} color="lavender" small />
                <strong>{week.tasksCompleted} / {due}</strong>
              </div>
            );
          })()}
          {!sunflower && <div className="row-between" style={{ fontSize: 13 }}><span className="muted">Tasks done</span><strong>{week.tasksCompleted}</strong></div>}
          <div className="row-between" style={{ fontSize: 13 }}><span className="muted">Habit check-ins</span><strong>{week.habitsDone}/{week.habitsDue}</strong></div>
          <div className="row-between" style={{ fontSize: 13 }}><span className="muted">Avg. goal progress</span><strong>{week.averageGoalProgress}%</strong></div>
        </Card>

      </div>
    </div>
  );
}

/** "Tomorrow · 10:00 AM", or "In 4 days · Dec 26 · All day" further out. */
function deadlineMeta(key: string, time: string) {
  const label = relativeDayLabel(key);
  const day = parseKey(key).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return [label, !['Today', 'Tomorrow', day].includes(label) && day, time].filter(Boolean).join(' · ');
}

/** Sunflower Daylight's weekly chart: sage bars with their values, today in sunflower yellow. */
function SunflowerWeek({ days, todayKey }: { days: { key: string; label: string; tasksCompleted: number; habitsDone: number; isFuture: boolean }[]; todayKey: string }) {
  const max = Math.max(1, ...days.map((d) => d.tasksCompleted + d.habitsDone));
  return (
    <div className="sun-week" role="group" aria-label="Activity this week">
      {days.map((d) => {
        const v = d.tasksCompleted + d.habitsDone;
        return (
          <div key={d.key} className={cx('sun-day', d.key === todayKey && 'today', d.isFuture && 'future')} title={`${d.label}: ${v}`}>
            <div className="sun-plot">
              <span className="sun-value">{d.isFuture ? '' : v}</span>
              <span className="sun-bar" style={{ height: `${Math.max(6, (v / max) * 72)}%` }} />
            </div>
            <span className="sun-label">{d.label.slice(0, 2)}</span>
          </div>
        );
      })}
    </div>
  );
}

function MiniWeek({ days, todayKey, celestial }: { days: { key: string; label: string; tasksCompleted: number; habitsDone: number; isFuture: boolean }[]; todayKey?: string; celestial?: boolean }) {
  const max = Math.max(1, ...days.map((d) => d.tasksCompleted + d.habitsDone));
  return (
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8, height: 90 }} aria-label="Activity this week">
      {days.map((d) => {
        const v = d.tasksCompleted + d.habitsDone;
        return (
          <div key={d.key} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }} title={`${d.label}: ${v}`}>
            <div style={{ width: '100%', height: 64, display: 'flex', alignItems: 'flex-end' }}>
              <div style={{ width: '100%', height: `${Math.max(6, (v / max) * 100)}%`, borderRadius: 8, background: d.isFuture ? 'var(--surface-3)' : celestial ? (d.key === todayKey ? 'linear-gradient(180deg, #F3DC9F, #E8C987)' : 'linear-gradient(180deg, #DCD3F4, #C9BEEB)') : d.key === todayKey ? 'var(--cg-carnation)' : 'var(--cg-botanical)', transition: 'height 0.6s ease' }} />
            </div>
            <span style={{ fontSize: 11, color: d.key === todayKey ? 'var(--heading)' : 'var(--muted)', fontWeight: d.key === todayKey ? 800 : 700 }}>{d.label.slice(0, 2)}</span>
          </div>
        );
      })}
    </div>
  );
}

function QuickTask({ onAdd }: { onAdd: (title: string) => void }) {
  const [v, setV] = useState('');
  return (
    <form className="row" onSubmit={(e) => { e.preventDefault(); if (v.trim()) { onAdd(v.trim()); setV(''); } }}>
      <input className="input" value={v} onChange={(e) => setV(e.target.value)} placeholder="Quick add for today…" aria-label="Quick add task" maxLength={300} />
      <Button type="submit" variant="soft" disabled={!v.trim()} aria-label="Add task"><Plus size={15} /></Button>
    </form>
  );
}
