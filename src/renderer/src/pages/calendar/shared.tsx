import { CircleCheck, Flag, Repeat2, Square, SquareCheck, Target } from 'lucide-react';
import type { CSSProperties } from 'react';
import { PASTEL_COLORS } from '@shared/schema';
import { instantToWall, offsetMinutes, formatOffset, parseWall, wallToInstant } from '@shared/logic/tz';
import type { CalItem } from '@shared/logic/calendar';
import type { CalendarEvent, EventCategory } from '@shared/types';
import { useData, useSettings } from '../../store/useAppStore';
import { cx } from '../../components/ui';

export const isPastel = (c?: string): boolean => !!c && (PASTEL_COLORS as readonly string[]).includes(c);

/** className + style for a pastel name or a custom #hex color. */
export function colorProps(c?: string): { className: string; style?: CSSProperties } {
  if (!c) return { className: 'tint-lavender' };
  if (isPastel(c)) return { className: `tint-${c}` };
  return { className: 'tint-custom', style: { '--tint': c, '--tint-soft': `${c}33`, '--tint-ink': 'var(--text)' } as CSSProperties };
}

export function useCalendarSettings() {
  const s = useSettings();
  return { tz: s.calendar.timeZone, weekStartsOn: s.weekStartsOn, defaultView: s.calendar.defaultView, defaultReminder: s.calendar.defaultReminderMinutes };
}

export function useEventCategories() {
  const { eventCategories } = useData();
  const live = eventCategories.filter((c) => !c.deletedAt).sort((a, b) => a.order - b.order);
  return { live, byId: new Map(eventCategories.map((c) => [c.id, c])) };
}

/** The color an item is drawn with: its own color, else its category's. */
export function itemColor(it: CalItem, cats: Map<string, EventCategory>): string | undefined {
  if (it.source === 'internal') return it.color ?? cats.get(it.categoryId ?? '')?.color;
  if (it.source === 'external') return it.color ?? 'blue';
  return it.color;
}

const timeFmt = new Map<string, Intl.DateTimeFormat>();
export function formatTime(ms: number, tz: string): string {
  let f = timeFmt.get(tz);
  if (!f) { f = new Intl.DateTimeFormat(undefined, { timeZone: tz, hour: 'numeric', minute: '2-digit' }); timeFmt.set(tz, f); }
  return f.format(new Date(ms));
}
export function formatDateKey(key: string, opts: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric' }): string {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString(undefined, { ...opts, timeZone: 'UTC' });
}
export const zoneLabel = (tz: string, ms = Date.now()) => `${tz.replace(/_/g, ' ')} (${formatOffset(offsetMinutes(ms, tz))})`;

/** Human description of when an item happens, in the display zone. */
export function describeWhen(it: CalItem, tz: string): string {
  if (it.allDay) return it.startKey === it.endKey ? `${formatDateKey(it.startKey, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })} · all day`
    : `${formatDateKey(it.startKey)} – ${formatDateKey(it.endKey)} · all day`;
  const start = `${formatDateKey(it.startKey, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}, ${formatTime(it.startMs!, tz)}`;
  if (it.endMs === it.startMs) return start;
  return it.endKey === it.startKey ? `${start} – ${formatTime(it.endMs!, tz)}` : `${start} – ${formatDateKey(it.endKey)}, ${formatTime(it.endMs!, tz)}`;
}

/** Same event moment, written in the event's own zone (shown when it differs from the display zone). */
export function describeInZone(e: CalendarEvent, occurrenceStartMs: number | undefined): string {
  if (e.allDay || occurrenceStartMs === undefined) return '';
  const w = instantToWall(occurrenceStartMs, e.timeZone);
  const dur = wallToInstant(parseWall(e.end), e.timeZone) - wallToInstant(parseWall(e.start), e.timeZone);
  const end = instantToWall(occurrenceStartMs + dur, e.timeZone);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(w.hour)}:${p(w.minute)} – ${p(end.hour)}:${p(end.minute)} ${e.timeZone.replace(/_/g, ' ')}`;
}

export function ItemChip({ it, tz, cats, compact, onOpen, draggable }: {
  it: CalItem; tz: string; cats: Map<string, EventCategory>; compact?: boolean; onOpen: (it: CalItem) => void; draggable?: boolean;
}) {
  const cp = colorProps(itemColor(it, cats));
  const icon = it.source === 'external' ? (it.external?.source_provider === 'google' ? 'G' : 'O') : null;
  const Mark = it.source === 'task' ? (it.status === 'done' ? SquareCheck : Square) : it.source === 'habit' && it.status === 'done' ? CircleCheck : it.source === 'goal' ? Target : it.source === 'milestone' ? Flag : it.source === 'internal' && it.recurring ? Repeat2 : null;
  return (
    <button type="button" className={cx('cal-chip', cp.className, `src-${it.source}`, `st-${it.status}`, compact && 'compact')} style={cp.style}
      draggable={draggable} data-item-key={it.key}
      onDragStart={(e) => { e.dataTransfer.setData('text/x-cal-item', it.key); e.dataTransfer.effectAllowed = 'move'; }}
      onClick={(e) => { e.stopPropagation(); onOpen(it); }}
      title={`${it.title} · ${describeWhen(it, tz)}`}>
      {icon && <span className="cal-provider" aria-label={it.external?.source_provider === 'google' ? 'Google Calendar' : 'Outlook'}>{icon}</span>}
      {Mark && <Mark size={11} className="cal-mark" aria-hidden />}
      {!it.allDay && it.source !== 'goal' && <span className="cal-time">{formatTime(it.startMs!, tz)} </span>}
      {it.source === 'goal' && <span className="cal-time">{formatTime(it.startMs!, tz)} </span>}
      <span className="cal-title">{it.title}</span>
    </button>
  );
}

/** Which items can be dragged: internal events and tasks (moving a task only changes its due date). */
export const canDrag = (it: CalItem) => it.source === 'internal' || it.source === 'task';
