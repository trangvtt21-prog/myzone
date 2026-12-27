// The one chart kit of the Growth pages. Colours come from the theme's --ch-* tokens
// (goals, habits, tasks, planned, remaining, overdue); text always uses the text colours.
import { Table2 } from 'lucide-react';
import { useState, type CSSProperties, type ReactNode } from 'react';
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, LabelList, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { weekdayOfKey } from '@shared/logic/tz';
import { dayName, num, percent } from '../lib/fmt';
import { Card, cx } from './ui';

export const CH = { goal: 'var(--ch-goal)', habit: 'var(--ch-habit)', task: 'var(--ch-task)', plan: 'var(--ch-plan)', rest: 'var(--ch-rest)', late: 'var(--ch-late)' };

interface TipProps { active?: boolean; payload?: { name: string; value: number | null; color?: string; payload?: Record<string, unknown> }[]; label?: string; unit?: string; note?: (row: Record<string, unknown>) => ReactNode }
function Tip({ active, payload, label, unit = '', note }: TipProps) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload ?? {};
  return (
    <div className="chart-tooltip">
      <strong>{String(row.full ?? label ?? payload[0].name)}</strong>
      {payload.map((p) => <div key={p.name} className="tip-row"><i style={{ background: p.color }} />{p.name}: <b>{p.value === null ? 'No data' : `${num(Math.round(p.value * 10) / 10)}${unit}`}</b></div>)}
      {note?.(row)}
    </div>
  );
}

export interface Series { key: string; name: string; color: string; dashed?: boolean }
type Row = Record<string, unknown>;
const MARGIN = { top: 22, right: 8, left: -18, bottom: 0 };
const axis = { tickLine: false, axisLine: false } as const;

/** Columns. One series needs no legend: the card's title names it. */
export function Bars({ data, series, unit, max, onPick, height = 220, note }: { data: Row[]; series: Series[]; unit?: string; max?: number; onPick?: (row: Row) => void; height?: number; note?: TipProps['note'] }) {
  const labels = data.length * series.length <= 14;
  return (
    <div className={cx('chart-box', onPick && 'clickable')} style={{ height }}>
      <ResponsiveContainer>
        <BarChart data={data} margin={MARGIN} barGap={2} onClick={onPick ? (e) => { const i = Number(e?.activeTooltipIndex); if (data[i]) onPick(data[i]); } : undefined}>
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis dataKey="label" {...axis} interval="preserveStartEnd" />
          <YAxis allowDecimals={false} domain={max ? [0, max] : undefined} unit={unit} {...axis} />
          <Tooltip content={<Tip unit={unit} note={note} />} cursor={{ fill: 'var(--border)', opacity: 0.35 }} />
          {series.length > 1 && <Legend iconType="circle" formatter={(v) => <span className="legend-text">{v}</span>} />}
          {series.map((s) => (
            <Bar key={s.key} dataKey={s.key} name={s.name} fill={s.color} stroke="var(--ch-edge)" strokeWidth={1} radius={[4, 4, 0, 0]} maxBarSize={26} isAnimationActive={false}>
              {labels && <LabelList dataKey={s.key} position="top" className="bar-label" formatter={(v) => (typeof v === 'number' && v > 0 ? `${num(Math.round(v))}` : '')} />}
            </Bar>
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Lines over time; a missing value leaves a gap instead of a zero. */
export function Lines({ data, series, unit, max, height = 230, note, onPick }: { data: Row[]; series: Series[]; unit?: string; max?: number; height?: number; note?: TipProps['note']; onPick?: (row: Row) => void }) {
  return (
    <div className={cx('chart-box', onPick && 'clickable')} style={{ height }}>
      <ResponsiveContainer>
        <LineChart data={data} margin={MARGIN} onClick={onPick ? (e) => { const i = Number(e?.activeTooltipIndex); if (data[i]) onPick(data[i]); } : undefined}>
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis dataKey="label" {...axis} interval="preserveStartEnd" />
          <YAxis domain={max ? [0, max] : undefined} unit={unit} {...axis} />
          <Tooltip content={<Tip unit={unit} note={note} />} cursor={{ stroke: 'var(--border-strong, var(--border))' }} />
          {series.length > 1 && <Legend iconType="plainline" formatter={(v) => <span className="legend-text">{v}</span>} />}
          {series.map((s) => (
            <Line key={s.key} type="linear" dataKey={s.key} name={s.name} stroke={s.color} strokeWidth={2} strokeDasharray={s.dashed ? '5 5' : undefined}
              dot={s.dashed ? false : { r: 4, fill: s.color, stroke: 'var(--surface)', strokeWidth: 2 }} activeDot={{ r: 6 }} connectNulls={false} isAnimationActive={false} />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function AreaTrend({ data, dataKey, name, color, unit, max, height = 210, note }: { data: Row[]; dataKey: string; name: string; color: string; unit?: string; max?: number; height?: number; note?: TipProps['note'] }) {
  return (
    <div className="chart-box" style={{ height }}>
      <ResponsiveContainer>
        <AreaChart data={data} margin={MARGIN}>
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis dataKey="label" {...axis} interval="preserveStartEnd" minTickGap={14} />
          <YAxis domain={max ? [0, max] : undefined} allowDecimals={false} unit={unit} {...axis} />
          <Tooltip content={<Tip unit={unit} note={note} />} />
          <Area type="linear" dataKey={dataKey} name={name} stroke={color} strokeWidth={2} fill={color} fillOpacity={0.14} dot={data.length <= 31 ? { r: 3, fill: color, fillOpacity: 1, stroke: 'var(--surface)' } : false} connectNulls={false} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export interface Part { name: string; value: number; color: string }
/** Two or three parts of a whole, with the figure in the middle and every part named beside it. */
export function Donut({ parts, center, caption, size = 168 }: { parts: Part[]; center: string; caption: string; size?: number }) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  return (
    <div className="donut">
      <div style={{ width: size, height: size, position: 'relative', flexShrink: 0 }}>
        <ResponsiveContainer>
          <PieChart>
            <Pie data={total ? parts.filter((p) => p.value > 0) : [{ name: 'None', value: 1, color: CH.rest }]} dataKey="value" nameKey="name" innerRadius="68%" outerRadius="100%" startAngle={90} endAngle={-270} stroke="var(--surface)" strokeWidth={2} isAnimationActive={false}>
              {(total ? parts.filter((p) => p.value > 0) : [{ name: 'None', color: CH.rest }]).map((p) => <Cell key={p.name} fill={p.color} />)}
            </Pie>
            {total > 0 && <Tooltip content={<Tip />} wrapperStyle={{ zIndex: 5 }} />}
          </PieChart>
        </ResponsiveContainer>
        <div className="donut-center"><strong>{center}</strong><span>{caption}</span></div>
      </div>
      <ul className="donut-key">
        {parts.map((p) => <li key={p.name}><i style={{ background: p.color }} /> {p.name} <strong>{num(p.value)}</strong></li>)}
      </ul>
    </div>
  );
}

export interface HRow { key: string; label: ReactNode; value: number; max: number; text: string; color?: string; onClick?: () => void }
/** Horizontal bars with the value written out. */
export function HBars({ rows, color = CH.goal }: { rows: HRow[]; color?: string }) {
  return (
    <ul className="hbars">
      {rows.map((r) => {
        const inner = (
          <>
            <span className="hbar-top"><span className="truncate">{r.label}</span><strong>{r.text}</strong></span>
            <span className="hbar-track"><span style={{ width: `${r.max > 0 ? Math.max(0, Math.min(100, (r.value / r.max) * 100)) : 0}%`, background: r.color ?? color }} /></span>
          </>
        );
        return <li key={r.key}>{r.onClick ? <button type="button" className="hbar-btn" onClick={r.onClick}>{inner}</button> : inner}</li>;
      })}
    </ul>
  );
}

/** Calendar of one month, darker = a larger share of that day's habits done. */
export function MonthHeat({ days, weekStartsOn }: { days: { day: string; due: number; done: number; rate: number | null }[]; weekStartsOn: 0 | 1 }) {
  if (!days.length) return null;
  const lead = (weekdayOfKey(days[0].day) - weekStartsOn + 7) % 7;
  const names = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  return (
    <div>
      <div className="month-heat" role="img" aria-label="Habit completion per day">
        {Array.from({ length: 7 }, (_, i) => <b key={`h${i}`}>{names[(i + weekStartsOn) % 7]}</b>)}
        {Array.from({ length: lead }, (_, i) => <span key={`l${i}`} />)}
        {days.map((d) => (
          <span key={d.day} className={cx('mh', d.rate === null ? 'none' : `l${d.rate === 0 ? 0 : Math.ceil(d.rate / 25)}`)}
            title={`${dayName(d.day)}: ${d.rate === null ? 'nothing scheduled or recorded' : `${d.done} of ${d.due} (${percent(d.rate)})`}`}>{Number(d.day.slice(8))}</span>
        ))}
      </div>
      <div className="mh-key"><span>0%</span>{[0, 1, 2, 3, 4].map((l) => <i key={l} className={`mh l${l}`} />)}<span>100%</span></div>
    </div>
  );
}

/** A chart in a card: title, how it is calculated, and the same numbers as a table. */
export function ChartCard({ title, note, children, table, className, action }: { title: ReactNode; note?: ReactNode; children: ReactNode; table?: { header: string[]; rows: ReactNode[][] }; className?: string; action?: ReactNode }) {
  const [asTable, setAsTable] = useState(false);
  return (
    <Card className={cx('chart-card', className)}>
      <div className="card-title">
        <h2>{title}</h2>
        <div className="row no-print" style={{ gap: 2 }}>
          {action}
          {table && <button type="button" className={cx('icon-btn sm', asTable && 'active')} aria-pressed={asTable} aria-label="Show as table" title={asTable ? 'Show chart' : 'Show as table'} onClick={() => setAsTable((v) => !v)}><Table2 size={15} /></button>}
        </div>
      </div>
      {asTable && table ? <DataTable {...table} /> : children}
      {note && <p className="chart-note">{note}</p>}
    </Card>
  );
}

export function DataTable({ header, rows, label }: { header: string[]; rows: ReactNode[][]; label?: string }) {
  return (
    <div className="table-scroll" data-scroll-x>
      <table className="breakdown" aria-label={label}>
        <thead><tr>{header.map((h) => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

// ---------- Small charts of the Home page ----------
interface MiniDay { day: string; tasks: number | null; habitDue: number; habitDone: number; habitRate: number | null }
const weekday = (day: string) => dayName(day, { weekday: 'short' });

/** Seven columns of completed tasks with the number on top; days to come stay empty. */
export function WeekBars({ days, today }: { days: MiniDay[]; today: string }) {
  const max = Math.max(1, ...days.map((d) => d.tasks ?? 0));
  return (
    <ul className="week-bars" aria-label="Tasks completed per day">
      {days.map((d) => (
        <li key={d.day} className={cx(d.day === today && 'today')} title={`${dayName(d.day)}: ${d.tasks === null ? 'no data' : `${d.tasks} completed`}`}>
          <span className="wb-num">{d.tasks || ''}</span><span className="wb-plot"><i style={{ height: `${((d.tasks ?? 0) / max) * 100}%` }} /></span><span className="wb-day">{weekday(d.day)}</span>
        </li>
      ))}
    </ul>
  );
}

/** One ring per day, filled by the share of that day's habits checked in. */
export function HabitDots({ days, today }: { days: MiniDay[]; today: string }) {
  return (
    <ul className="habit-dots" aria-label="Habits done per day">
      {days.map((d) => (
        <li key={d.day} className={cx(d.day === today && 'today')} title={`${dayName(d.day)}: ${d.habitRate === null ? 'nothing scheduled or recorded' : `${d.habitDone} of ${d.habitDue} habits`}`}>
          <span className={cx('hd', d.habitRate === null && 'none')} style={{ '--v': `${d.habitRate ?? 0}%` } as CSSProperties}><b>{d.habitRate === null ? '' : `${d.habitDone}/${d.habitDue}`}</b></span><span className="wb-day">{weekday(d.day)}</span>
        </li>
      ))}
    </ul>
  );
}
