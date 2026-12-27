import { Emo } from '../components/Emo';
import { ListChecks as IcListChecks, Sprout as IcSprout, Target as IcTarget, Tag as IcTag } from 'lucide-react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { addDays, formatDay, startOfWeek } from '@shared/logic/dates';
import { weeklyStats } from '@shared/logic/stats';
import { Button, Card, EmptyState, IconButton, ProgressBar, cx, tint } from '../components/ui';
import { useActivePalette, useApplyTheme } from '../hooks/useTheme';
import { ChartArt } from '../illustrations';
import { useData, useSettings } from '../store/useAppStore';

const readPalette = () => {
  const s = getComputedStyle(document.documentElement);
  const v = (n: string, fallback = '#ccc') => s.getPropertyValue(n).trim() || fallback;
  return {
    pink: v('--c-pink'), lavender: v('--c-lavender'), blue: v('--c-blue'), mint: v('--c-mint'), cream: v('--c-cream'), peach: v('--c-peach'),
    // a theme may give this chart its own pair of colours
    done: v('--chart-done', v('--c-pink')), due: v('--chart-due', v('--c-blue')),
    border: v('--border'), muted: v('--muted'), surface: v('--surface'), text: v('--text'),
  };
};

/**
 * Recharts needs real color values, so read our CSS variables for the active
 * theme. Read again after the theme/palette attributes are applied (they are
 * set in an effect higher up the tree, which runs after this component's).
 */
function usePalette() {
  const theme = useApplyTheme();
  const palette = useActivePalette();
  const [pal, setPal] = useState(readPalette);
  useEffect(() => {
    const id = requestAnimationFrame(() => setPal(readPalette()));
    return () => cancelAnimationFrame(id);
  }, [theme, palette]);
  return pal;
}

function ChartTooltip({ active, payload, label, suffix = '' }: { active?: boolean; payload?: { name: string; value: number; color: string }[]; label?: string; suffix?: string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="chart-tooltip">
      <strong>{label}</strong>
      {payload.map((p) => <div key={p.name} style={{ color: p.color }}>{p.name}: {p.value}{suffix}</div>)}
    </div>
  );
}

export default function StatsPage() {
  const data = useData();
  const { weekStartsOn } = useSettings();
  const pal = usePalette();
  const [offset, setOffset] = useState(0);
  const now = new Date();
  const weekStart = addDays(startOfWeek(now, weekStartsOn), offset * 7);
  const stats = useMemo(() => weeklyStats(data, weekStart, now), [data, weekStart.getTime()]); // eslint-disable-line react-hooks/exhaustive-deps
  const prev = useMemo(() => weeklyStats(data, addDays(weekStart, -7), now), [data, weekStart.getTime()]); // eslint-disable-line react-hooks/exhaustive-deps

  const delta = (a: number, b: number) => {
    const d = a - b;
    if (d === 0) return <span className="muted">same as last week</span>;
    return <span style={{ color: d > 0 ? 'var(--success)' : 'var(--danger)', fontWeight: 700 }}>{d > 0 ? '▲' : '▼'} {Math.abs(d)} vs last week</span>;
  };

  const isEmpty = data.tasks.length === 0 && data.habits.length === 0 && data.goals.length === 0;
  const colorOf = (c: string) => (pal as Record<string, string>)[c] ?? pal.lavender;

  return (
    <div>
      <div className="page-header sub">
        <h2>Weekly Statistics</h2>
        <div className="row">
          <IconButton label="Previous week" onClick={() => setOffset((o) => o - 1)}><ChevronLeft size={18} /></IconButton>
          <strong style={{ minWidth: 190, textAlign: 'center' }}>{formatDay(weekStart, { month: 'short', day: 'numeric' })} – {formatDay(addDays(weekStart, 6), { month: 'short', day: 'numeric', year: 'numeric' })}</strong>
          <IconButton label="Next week" onClick={() => setOffset((o) => Math.min(0, o + 1))} disabled={offset >= 0}><ChevronRight size={18} /></IconButton>
          {offset !== 0 && <Button variant="ghost" size="sm" onClick={() => setOffset(0)}>This week</Button>}
        </div>
      </div>

      {isEmpty ? (
        <Card><EmptyState art={<ChartArt />} title="No data yet" text="Add some tasks, habits and goals, and your weekly charts will bloom here." /></Card>
      ) : (
        <>
          <div className="grid grid-4" style={{ marginBottom: 18 }}>
            <Card color="mint" className="stack" style={{ gap: 4 }}><div className="stat-label">Tasks completed</div><div className="stat-value">{stats.tasksCompleted}</div><div style={{ fontSize: 12.5 }}>{delta(stats.tasksCompleted, prev.tasksCompleted)}</div></Card>
            <Card color="pink" className="stack" style={{ gap: 4 }}><div className="stat-label">Task completion rate</div><div className="stat-value">{stats.taskCompletionRate}%</div><div style={{ fontSize: 12.5 }}>{delta(stats.taskCompletionRate, prev.taskCompletionRate)}</div></Card>
            <Card color="lavender" className="stack" style={{ gap: 4 }}><div className="stat-label">Habit consistency</div><div className="stat-value">{stats.habitConsistency}%</div><div style={{ fontSize: 12.5 }}>{delta(stats.habitConsistency, prev.habitConsistency)}</div></Card>
            <Card color="blue" className="stack" style={{ gap: 4 }}><div className="stat-label">Avg. goal progress{offset < 0 && ' today'}</div><div className="stat-value">{stats.averageGoalProgress}%</div><div style={{ fontSize: 12.5 }} className="muted">{stats.bestDay ? `Best day: ${stats.bestDay} 🌟` : 'Keep going!'}</div></Card>
          </div>

          <div className="grid grid-2">
            <Card>
              <div className="card-title"><h2><Emo e="✅" icon={IcListChecks} tone="mint" />{' '}Tasks completed per day</h2></div>
              <div className="chart-box">
                <ResponsiveContainer>
                  <BarChart data={stats.days} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                    <CartesianGrid vertical={false} strokeDasharray="4 4" stroke={pal.border} />
                    <XAxis dataKey="label" tickLine={false} axisLine={false} />
                    <YAxis allowDecimals={false} tickLine={false} axisLine={false} />
                    <Tooltip content={<ChartTooltip />} cursor={{ fill: pal.border, opacity: 0.4 }} />
                    <Bar dataKey="tasksCompleted" name="Completed" fill={pal.done} radius={[10, 10, 4, 4]} maxBarSize={38} />
                    <Bar dataKey="tasksDue" name="Due" fill={pal.due} radius={[10, 10, 4, 4]} maxBarSize={38} />
                    <Legend iconType="circle" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>

            <Card>
              <div className="card-title"><h2><Emo e="🌱" icon={IcSprout} tone="mint" />{' '}Habit consistency</h2><span className="muted" style={{ fontSize: 13 }}>{stats.habitsDone}/{stats.habitsDue} check-ins</span></div>
              <div className="chart-box">
                <ResponsiveContainer>
                  <AreaChart data={stats.days.map((d) => ({ ...d, habitRate: d.isFuture ? null : d.habitRate }))} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                    <defs>
                      <linearGradient id="habitFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={pal.mint} stopOpacity={0.6} />
                        <stop offset="100%" stopColor={pal.mint} stopOpacity={0.05} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid vertical={false} strokeDasharray="4 4" stroke={pal.border} />
                    <XAxis dataKey="label" tickLine={false} axisLine={false} />
                    <YAxis domain={[0, 100]} tickLine={false} axisLine={false} unit="%" />
                    <Tooltip content={<ChartTooltip suffix="%" />} />
                    <Area type="monotone" dataKey="habitRate" name="Done" stroke={pal.mint} strokeWidth={3} fill="url(#habitFill)" dot={{ r: 4, fill: pal.mint }} connectNulls={false} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </Card>

            <Card>
              <div className="card-title"><h2><Emo e="🎯" icon={IcTarget} tone="lavender" />{' '}Goal progress{offset < 0 && ' today'}</h2></div>
              {stats.goals.length === 0 ? <p className="muted">No goals yet.</p> : (
                <div className="stack">
                  {stats.goals.map((g) => (
                    <div key={g.id}>
                      <div className="row-between" style={{ marginBottom: 6 }}>
                        <span className="item-title truncate">{g.emoji ?? '🎯'} {g.title}</span><strong>{g.progress}%</strong>
                      </div>
                      <ProgressBar value={g.progress} color={g.color as never} />
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card>
              <div className="card-title"><h2><Emo e="🏷️" icon={IcTag} tone="peach" />{' '}Completed by category</h2></div>
              {stats.categories.length === 0 ? <p className="muted">Complete some tasks this week to see the breakdown.</p> : (
                <div className="row wrap" style={{ gap: 20 }}>
                  <div style={{ width: 200, height: 200 }}>
                    <ResponsiveContainer>
                      <PieChart>
                        <Pie data={stats.categories} dataKey="count" nameKey="name" innerRadius={52} outerRadius={88} paddingAngle={4} stroke="none">
                          {stats.categories.map((c) => <Cell key={c.id} fill={colorOf(c.color)} />)}
                        </Pie>
                        <Tooltip content={<ChartTooltip />} />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="stack" style={{ gap: 8 }}>
                    {stats.categories.map((c) => <span key={c.id} className={cx('chip', tint(c.color))}><span className="chip-dot" /> {c.name}: {c.count}</span>)}
                  </div>
                </div>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
