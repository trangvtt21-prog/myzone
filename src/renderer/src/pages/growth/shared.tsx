import { FileDown, FileText } from 'lucide-react';
import { useMemo, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { goalEnd, goalUnit, monthOf, monthRange, STATUS_LABEL, yearRange, type Ctx, type HabitReport, type PeriodReport, type Range, type TaskReport } from '@shared/logic/growth';
import type { MonthKey } from '@shared/types';
import { MonthPicker, YearPicker } from '../../components/goals/GoalBits';
import { Button, Segmented } from '../../components/ui';
import { useGrowthCtx } from '../../hooks/useNow';
import { dayName, monthName } from '../../lib/fmt';
import { exportCsv, exportPdf, type CsvSection } from '../../lib/report-export';

export interface Period { kind: 'month' | 'year' | 'custom'; range: Range; month: MonthKey; year: number; label: string; name: string }
const isDay = (s: string | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

/** The chosen period lives in the address, so it survives moving between tabs and going back. */
export function usePeriod(kinds: Period['kind'][] = ['month', 'custom']): { period: Period; set: (p: Record<string, string>) => void; ctx: Ctx } {
  const ctx = useGrowthCtx();
  const [params, setParams] = useSearchParams();
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(params.get('m') ?? '') ? params.get('m')! : monthOf(ctx.today);
  const year = /^\d{4}$/.test(params.get('y') ?? '') ? Number(params.get('y')) : Number(month.slice(0, 4));
  const wanted = (params.get('p') ?? kinds[0]) as Period['kind'];
  const kind = kinds.includes(wanted) ? wanted : kinds[0];
  const from = params.get('from');
  const to = params.get('to');
  const period = useMemo((): Period => {
    if (kind === 'year') return { kind, month, year, range: yearRange(year), label: String(year), name: String(year) };
    const r = monthRange(month);
    if (kind === 'custom') {
      let a = isDay(from) ? from : r.from;
      let b = isDay(to) ? to : r.to < ctx.today ? r.to : ctx.today;
      if (a > b) [a, b] = [b, a];
      return { kind, month, year, range: { from: a, to: b }, label: `${dayName(a)} to ${dayName(b)}`, name: `${a} to ${b}` };
    }
    return { kind, month, year, range: r, label: monthName(month), name: month };
  }, [kind, month, year, from, to, ctx.today]);
  const set = (p: Record<string, string>) => setParams((cur) => { const n = new URLSearchParams(cur); for (const [k, v] of Object.entries(p)) n.set(k, v); return n; });
  return { period, set, ctx };
}

const LABEL = { month: 'Month', year: 'Year', custom: 'Custom dates' };
export function PeriodPicker({ period, set, kinds, today }: { period: Period; set: (p: Record<string, string>) => void; kinds: Period['kind'][]; today: string }) {
  return (
    <div className="row wrap no-print">
      {kinds.length > 1 && <Segmented label="Period" value={period.kind} onChange={(p) => set({ p })} options={kinds.map((value) => ({ value, label: LABEL[value] }))} />}
      {period.kind === 'month' && <MonthPicker value={period.month} onChange={(m) => set({ m, y: m.slice(0, 4) })} />}
      {period.kind === 'year' && <YearPicker value={period.year} onChange={(y) => set({ y: String(y) })} />}
      {period.kind === 'custom' && (
        <div className="row"><input type="date" className="input input-sm" aria-label="From" value={period.range.from} max={today} onChange={(e) => e.target.value && set({ from: e.target.value, to: period.range.to })} />
          <span className="muted">to</span><input type="date" className="input input-sm" aria-label="To" value={period.range.to} onChange={(e) => e.target.value && set({ from: period.range.from, to: e.target.value })} /></div>
      )}
    </div>
  );
}

export function ExportButtons({ name, sections }: { name: string; sections: () => CsvSection[] }) {
  return (
    <div className="row no-print" style={{ gap: 4 }}>
      <Button variant="ghost" size="sm" onClick={() => void exportCsv(name, sections())}><FileText size={14} /> CSV</Button>
      <Button variant="ghost" size="sm" onClick={() => void exportPdf(name)}><FileDown size={14} /> PDF</Button>
    </div>
  );
}

export function ReportHeader({ title, sub, children }: { title: ReactNode; sub?: ReactNode; children?: ReactNode }) {
  return <div className="page-header sub"><div><h2>{title}</h2>{sub && <p>{sub}</p>}</div><div className="row wrap">{children}</div></div>;
}

// ---------- CSV sections (used by the reports) ----------
export const taskSections = (t: TaskReport, ctx: Ctx): CsvSection[] => {
  const row = (x: TaskReport['completedTasks'][number]) => [x.title, x.dueDate, x.completed && x.completedAt ? new Date(x.completedAt).toLocaleString(undefined, { timeZone: ctx.tz }) : ''];
  return [
    { title: 'Tasks', header: ['Created', 'Completed', 'Counted for the rate', 'Of those done', 'Remaining', 'Overdue', 'Completion rate %'], rows: [[t.created, t.completed, t.eligible, t.done, t.remaining, t.overdue, t.rate]] },
    { title: 'Completed tasks', header: ['Task', 'Due', 'Completed at'], rows: t.completedTasks.map(row) },
    { title: 'Remaining tasks', header: ['Task', 'Due', 'Completed at'], rows: t.remainingTasks.map(row) },
    { title: 'Completed by category', header: ['Category', 'Completed'], rows: t.byCategory.map((c) => [c.name, c.completed]) },
  ];
};
export const habitSections = (h: HabitReport): CsvSection[] => [
  { title: 'Habits', header: ['Habit', 'Scheduled days', 'Completed', 'Completion %', 'Current streak', 'Longest streak in period'], rows: h.habits.map((x) => [x.name, x.due, x.done, x.rate, x.currentStreak, x.longestStreak]) },
  { title: 'Habits per day', header: ['Day', 'Scheduled', 'Completed', 'Completion %'], rows: h.daily.map((d) => [d.day, d.due, d.done, d.rate]) },
];
export const goalSections = (r: PeriodReport, ctx: Ctx): CsvSection[] => [
  { title: 'Annual goals', header: ['Goal', 'Unit', 'Annual target', 'Month target', 'Month actual', 'Monthly achievement %', 'Cumulative planned', 'Cumulative actual', 'Cumulative %', 'Status'],
    rows: r.annual.map(({ goal: g, standing: s, month: m }) => [g.title, goalUnit(g), s.target, m?.planned, m?.actual, m?.achievement, m?.cumulativePlanned ?? s.expected, m ? m.cumulativeActual : s.achieved, m ? m.cumulativePercent : s.percent, STATUS_LABEL[s.status]]) },
  { title: 'Goals completed', header: ['Goal', 'Completed on'], rows: r.goals.completed.map((x) => [x.goal.title, x.day]) },
  { title: 'Goals open at the end of the period', header: ['Goal', 'Target date', 'Progress %', 'Status'], rows: r.goals.inProgress.map((x) => [x.goal.title, goalEnd(x.goal, ctx.tz), x.standing.percent, STATUS_LABEL[x.standing.status]]) },
  { title: 'Milestones reached', header: ['Milestone', 'Goal', 'Date'], rows: r.goals.milestones.map((m) => [m.title, m.goalTitle, m.day]) },
];

export const rateText = (r: number | null, done: number, of: number, what: string) => (r === null ? `No ${what} in this period` : `${done} of ${of} ${what}`);
