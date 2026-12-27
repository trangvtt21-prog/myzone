// Goal form parts: what the number is, which habits add to it, and a target for each month.
import { Plus, Trash2 } from 'lucide-react';
import { splitEvenly } from '@shared/logic/growth';
import type { Goal, MonthKey } from '@shared/types';
import { monthName, num, withUnit } from '../../lib/fmt';
import { useData } from '../../store/useAppStore';
import { Button, Field, IconButton, cx } from '../ui';

export type PlanDraft = Record<MonthKey, string>;
export type LinkDraft = { habitId: string; perCheckIn: string }[];
export const parseNum = (s: string) => { const n = Number(s.trim().replace(',', '.')); return s.trim() && Number.isFinite(n) ? n : null; };
export const planDraft = (g?: Goal | null): PlanDraft => Object.fromEntries((g?.monthlyPlan ?? []).map((p) => [p.month, String(p.target)]));
/** Months left empty have no target. Returns null if something is not a number of 0 or more. */
export function readPlan(draft: PlanDraft, months: MonthKey[]): NonNullable<Goal['monthlyPlan']> | null {
  const out: NonNullable<Goal['monthlyPlan']> = [];
  for (const month of months) {
    if (!draft[month]?.trim()) continue;
    const n = parseNum(draft[month]);
    if (n === null || n < 0) return null;
    out.push({ month, target: n });
  }
  return out;
}

export function PlanEditor({ months, draft, onChange, target, unit }: { months: MonthKey[]; draft: PlanDraft; onChange: (d: PlanDraft) => void; target: number | null; unit: string }) {
  const total = months.reduce((s, m) => s + (parseNum(draft[m] ?? '') ?? 0), 0);
  const any = months.some((m) => draft[m]?.trim());
  const off = any && target !== null && Math.abs(total - target) > 1e-6;
  return (
    <div className="stack" style={{ gap: 10 }}>
      <p className="muted" style={{ fontSize: 12.5 }}>Months do not have to be equal. An empty month has no target.</p>
      <div className="plan-grid">
        {months.map((m) => (
          <label key={m}><span>{monthName(m, { month: 'short', year: 'numeric' })}</span>
            <input className="input input-sm" inputMode="decimal" aria-label={`Target for ${monthName(m)}`} value={draft[m] ?? ''} placeholder="–" onChange={(e) => onChange({ ...draft, [m]: e.target.value })} /></label>
        ))}
      </div>
      <div className="row-between wrap">
        <span className={cx('plan-total', off && 'off')} role="status">
          Planned: {withUnit(total, unit)}{target !== null && <> of {withUnit(target, unit)}</>}{off && ` (${num(Math.abs(target! - total))} ${total < target! ? 'not planned yet' : 'more than the target'})`}
        </span>
        <div className="row" style={{ gap: 4 }}>
          <Button variant="soft" size="sm" disabled={target === null} onClick={() => onChange(Object.fromEntries(splitEvenly(target!, months).map((p) => [p.month, String(p.target)])))}>Split evenly</Button>
          <Button variant="ghost" size="sm" disabled={!any} onClick={() => onChange({})}>Clear</Button>
        </div>
      </div>
    </div>
  );
}

export function HabitLinks({ value, onChange, unit }: { value: LinkDraft; onChange: (v: LinkDraft) => void; unit: string }) {
  const { habits } = useData();
  const free = habits.filter((h) => !h.archived && !value.some((l) => l.habitId === h.id));
  return (
    <div className="stack" style={{ gap: 8 }}>
      <p className="muted" style={{ fontSize: 12.5 }}>A habit only counts towards this goal if you link it here. Each check-in adds the amount you choose.</p>
      {value.map((l) => {
        const h = habits.find((x) => x.id === l.habitId);
        return (
          <div key={l.habitId} className="row">
            <span className="grow truncate">{h ? `${h.emoji ?? ''} ${h.name}` : 'Deleted habit'}</span>
            <input className="input input-sm" style={{ width: 84 }} inputMode="decimal" aria-label={`${unit || 'Amount'} per check-in of ${h?.name ?? 'habit'}`} value={l.perCheckIn} onChange={(e) => onChange(value.map((x) => (x.habitId === l.habitId ? { ...x, perCheckIn: e.target.value } : x)))} />
            <span className="muted" style={{ fontSize: 12.5 }}>{unit} per check-in</span>
            <IconButton label={`Unlink ${h?.name ?? 'habit'}`} danger small onClick={() => onChange(value.filter((x) => x.habitId !== l.habitId))}><Trash2 size={14} /></IconButton>
          </div>
        );
      })}
      {free.length > 0 && (
        <Field label="Link a habit" htmlFor="goal-habit">
          <div className="row"><Plus size={15} aria-hidden />
            <select id="goal-habit" className="select" value="" onChange={(e) => { if (e.target.value) onChange([...value, { habitId: e.target.value, perCheckIn: '1' }]); }}>
              <option value="">Choose a habit…</option>
              {free.map((h) => <option key={h.id} value={h.id}>{h.emoji} {h.name}</option>)}
            </select></div>
        </Field>
      )}
    </div>
  );
}
