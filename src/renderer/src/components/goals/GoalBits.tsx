// Pieces shared by the goal pages: status badge, quick progress entry, year / month pickers.
import {
  Archive, Ban, ChevronLeft, ChevronRight, Circle, CircleCheck, Clock3, Trophy, Hourglass, Pause, Pencil, Plus, TriangleAlert, type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { achievedBy, addMonths, goalStart, goalUnit, isNumberGoal, STATUS_LABEL, type GoalStanding, type GoalStatusValue } from '@shared/logic/growth';
import type { Goal, GoalProgress, MonthKey } from '@shared/types';
import { newId } from '../../factories';
import { useGrowthCtx } from '../../hooks/useNow';
import { dayName, monthName, num, withUnit } from '../../lib/fmt';
import { useData, useDispatch } from '../../store/useAppStore';
import { toast } from '../Toast';
import { Button, Field, IconButton, Modal, Segmented, cx } from '../ui';

const ICONS: Record<GoalStatusValue, LucideIcon> = {
  'not-started': Circle, 'on-track': CircleCheck, behind: Clock3, 'at-risk': TriangleAlert, completed: Trophy, paused: Pause, cancelled: Ban, archived: Archive, countdown: Hourglass,
};

export function StatusBadge({ standing }: { standing: Pick<GoalStanding, 'status' | 'manual' | 'auto'> }) {
  const Icon = ICONS[standing.status];
  return (
    <span className={cx('gs', `gs-${standing.status}`)} title={standing.manual ? `Set by you. Calculated: ${STATUS_LABEL[standing.auto]}` : 'Calculated from your progress'}>
      <Icon size={13} strokeWidth={2.4} aria-hidden /> {STATUS_LABEL[standing.status]}{standing.manual && <em> (yours)</em>}
    </span>
  );
}

export function SubNav({ items, label }: { items: { to: string; label: string; end?: boolean }[]; label: string }) {
  const nav = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  // On a phone the tabs scroll sideways: keep the open one in view.
  useEffect(() => {
    const el = nav.current;
    const on = el?.querySelector<HTMLElement>('.active');
    if (el && on) el.scrollLeft = on.offsetLeft - el.offsetLeft - (el.clientWidth - on.offsetWidth) / 2;
  }, [pathname]);
  return (
    <nav ref={nav} className="sub-nav no-print" data-scroll-x aria-label={label}>
      {items.map((i) => <NavLink key={i.to} to={i.to} end={i.end} className={({ isActive }) => cx('sub-tab', isActive && 'active')}>{i.label}</NavLink>)}
    </nav>
  );
}
export const GoalsNav = () => (
  <SubNav label="Goals sections" items={[
    { to: '/goals', label: 'All Goals', end: true }, { to: '/goals/annual', label: 'Annual Goals' }, { to: '/goals/monthly', label: 'Monthly Goals' }, { to: '/goals/milestones', label: 'Milestones' },
  ]} />
);

export function Stepper({ label, onPrev, onNext, children, nextDisabled }: { label: string; onPrev: () => void; onNext: () => void; children: ReactNode; nextDisabled?: boolean }) {
  return (
    <div className="stepper">
      <IconButton label={`Previous ${label}`} onClick={onPrev}><ChevronLeft size={18} /></IconButton>
      {children}
      <IconButton label={`Next ${label}`} onClick={onNext} disabled={nextDisabled}><ChevronRight size={18} /></IconButton>
    </div>
  );
}
export function MonthPicker({ value, onChange }: { value: MonthKey; onChange: (m: MonthKey) => void }) {
  return (
    <Stepper label="month" onPrev={() => onChange(addMonths(value, -1))} onNext={() => onChange(addMonths(value, 1))}>
      <label className="picker-face"><strong>{monthName(value)}</strong><input type="month" aria-label="Month" value={value} onChange={(e) => { if (/^\d{4}-\d{2}$/.test(e.target.value)) onChange(e.target.value); }} /></label>
    </Stepper>
  );
}
export function YearPicker({ value, onChange }: { value: number; onChange: (y: number) => void }) {
  return <Stepper label="year" onPrev={() => onChange(value - 1)} onNext={() => onChange(value + 1)}><strong className="picker-face">{value}</strong></Stepper>;
}

/** Quick progress for a number goal: one tap for +1, or an amount with a date. */
export function QuickProgress({ goal, compact }: { goal: Goal; compact?: boolean }) {
  const dispatch = useDispatch();
  const ctx = useGrowthCtx();
  const [open, setOpen] = useState(false);
  if (!isNumberGoal(goal) || goal.status === 'archived' || goal.deletedAt) return null;
  const plusOne = () => {
    const id = newId();
    dispatch({ type: 'progress/add', id, goalId: goal.id, date: ctx.today, value: 1 });
    toast(`+1 ${goal.target.unit}`.trim(), { actionLabel: 'Undo', onAction: () => dispatch({ type: 'progress/void', id: newId(), entryId: id }) });
  };
  return (
    <div className="row" style={{ gap: 6 }}>
      {goal.target.value <= 1000 && <Button variant="soft" size="sm" onClick={plusOne} aria-label={`Add 1 to ${goal.title}`}><Plus size={14} /> 1</Button>}
      <Button variant={compact ? 'ghost' : 'primary'} size="sm" onClick={() => setOpen(true)} aria-label={`Update progress of ${goal.title}`}><Pencil size={13} /> Update progress</Button>
      {open && <ProgressModal goal={goal} onClose={() => setOpen(false)} />}
    </div>
  );
}

export function ProgressModal({ goal, entry, onClose }: { goal: Goal; entry?: GoalProgress; onClose: () => void }) {
  const dispatch = useDispatch();
  const data = useData();
  const ctx = useGrowthCtx();
  const [mode, setMode] = useState<'add' | 'total'>('add');
  const [value, setValue] = useState(entry ? String(entry.value) : '');
  const [date, setDate] = useState(entry?.date ?? ctx.today);
  const [note, setNote] = useState(entry?.note ?? '');
  const [error, setError] = useState('');
  const unit = goalUnit(goal);
  const soFar = achievedBy(goal, data, date || ctx.today, ctx) ?? 0;

  const save = () => {
    const n = Number(value.replace(',', '.'));
    if (!value.trim() || !Number.isFinite(n)) return setError('Please enter a number.');
    const amount = mode === 'total' ? n - soFar : n;
    if (!date || date > ctx.today) return setError('Please choose today or an earlier day.');
    if (date < goalStart(goal, ctx.tz)) return setError(`This goal starts on ${dayName(goalStart(goal, ctx.tz))}.`);
    if (amount === 0 && !entry) return setError(mode === 'total' ? 'That is already the total.' : 'Please enter an amount other than 0.');
    dispatch({ type: 'progress/add', id: newId(), goalId: goal.id, date, value: Math.round(amount * 1e6) / 1e6, note: note.trim() || undefined, replaces: entry?.id });
    toast(entry ? 'Entry corrected. The earlier version stays in the history.' : 'Progress saved');
    onClose();
  };
  return (
    <Modal open small onClose={onClose} title={entry ? 'Correct this entry' : 'Update progress'} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={save}>Save</Button></>}>
      <form className="stack" style={{ gap: 14 }} onSubmit={(e) => { e.preventDefault(); save(); }}>
        <p className="soft">{goal.title}: <strong>{withUnit(soFar, unit)}</strong> of {withUnit(goal.target?.value ?? 100, unit)} by {dayName(date || ctx.today)}</p>
        {!entry && <Segmented label="How to enter progress" value={mode} onChange={setMode} options={[{ value: 'add', label: 'Add an amount' }, { value: 'total', label: 'Set the new total' }]} />}
        <Field label={`${mode === 'add' ? 'Amount' : 'New total'}${unit ? ` (${unit})` : ''}`} htmlFor="pr-value"><input id="pr-value" className="input" inputMode="decimal" autoComplete="off" value={value} onChange={(e) => setValue(e.target.value)} placeholder={mode === 'add' ? 'e.g. 1' : `e.g. ${num(soFar + 1)}`} /></Field>
        <Field label="Date" htmlFor="pr-date"><input id="pr-date" type="date" className="input" max={ctx.today} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Note (optional)" htmlFor="pr-note"><input id="pr-note" className="input" maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        {error && <p className="error-text" role="alert">{error}</p>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
