import { Emo } from '../../components/Emo';
import { Search as IcSearch } from 'lucide-react';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Filter, FolderCog, Pencil, Plus, Repeat2, Search, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { nanoid } from 'nanoid';
import { CAL_SOURCES, calendarItems, compareItems, itemsOnDay, minutesIntoDay, monthGridKeys, wallAt, weekKeys, type CalFilter, type CalItem, type CalSource, type CalStatus } from '@shared/logic/calendar';
import { addDaysKey, daysBetweenKeys, instantToWall, parseWall, todayKeyIn, wallDateKey, wallToInstant } from '@shared/logic/tz';
import { EVENT_STATUSES, PASTEL_COLORS } from '@shared/schema';
import type { CalendarEvent, EventCategory } from '@shared/types';
import { toast } from '../../components/Toast';
import { Button, Card, ColorPicker, EmptyState, IconButton, Modal, Segmented, cx } from '../../components/ui';
import { useNow } from '../../hooks/useNow';
import { useOpenParam } from '../../hooks/useOpenParam';
import { TasksArt } from '../../illustrations/cosmos';
import { useData, useDispatch } from '../../store/useAppStore';
import { EventDetailModal } from './EventDetail';
import { EventFormModal, type EventDraft } from './EventForm';
import { ItemChip, canDrag, colorProps, formatDateKey, itemColor, formatTime, useCalendarSettings, useEventCategories, zoneLabel } from './shared';
import { FromEmailButton } from '../../email/EmailImport';

type View = 'month' | 'week' | 'day' | 'agenda';
/** Days listed in the agenda. */
const AGENDA_DAYS = 30;
const HOUR_PX = 48;
const STATUS_OPTIONS: { value: CalStatus; label: string }[] = [
  ...EVENT_STATUSES.map((s) => ({ value: s as CalStatus, label: s[0].toUpperCase() + s.slice(1) })),
  { value: 'open', label: 'Open (tasks, habits)' }, { value: 'done', label: 'Done (tasks, habits)' },
];

export function CalendarPage() {
  const data = useData();
  const dispatch = useDispatch();
  const cal = useCalendarSettings();
  const cats = useEventCategories();
  const tz = cal.tz;
  const now = useNow();
  const today = todayKeyIn(tz, now);
  const [view, setView] = useState<View>(cal.defaultView);
  const [cursor, setCursor] = useState(today);
  const [search, setSearch] = useState('');
  const [sources, setSources] = useState<Set<CalSource>>(new Set(CAL_SOURCES.map((s) => s.value)));
  const [hiddenCats, setHiddenCats] = useState<Set<string>>(new Set());
  const [statuses, setStatuses] = useState<Set<CalStatus>>(new Set(STATUS_OPTIONS.map((s) => s.value)));
  const [showFilters, setShowFilters] = useState(false);
  const [managing, setManaging] = useState(false);
  const [detail, setDetail] = useState<CalItem | null>(null);
  const [draft, setDraft] = useState<EventDraft | null>(null);

  const filter: CalFilter = useMemo(() => ({
    sources,
    categoryIds: hiddenCats.size ? new Set([...cats.byId.keys()].filter((id) => !hiddenCats.has(id))) : undefined,
    statuses: statuses.size === STATUS_OPTIONS.length ? undefined : statuses,
  }), [sources, hiddenCats, statuses, cats.byId]);

  const [y, m] = cursor.split('-').map(Number);
  const days = view === 'month' ? monthGridKeys(y, m, cal.weekStartsOn) : view === 'week' ? weekKeys(cursor, cal.weekStartsOn) : view === 'agenda' ? Array.from({ length: AGENDA_DAYS }, (_, i) => addDaysKey(cursor, i)) : [cursor];
  const items = useMemo(() => calendarItems(data, days[0], days[days.length - 1], tz, filter), [data, days[0], days[days.length - 1], tz, filter]);
  const searchResults = useMemo(() => (search.trim()
    ? calendarItems(data, addDaysKey(today, -365), addDaysKey(today, 365), tz, { ...filter, search }).filter((it) => it.source !== 'habit').slice(0, 200)
    : []), [data, search, today, tz, filter]);
  const byKey = (key: string) => items.find((i) => i.key === key);

  const step = (dir: -1 | 1) => {
    if (view === 'day') setCursor(addDaysKey(cursor, dir));
    else if (view === 'week') setCursor(addDaysKey(cursor, 7 * dir));
    else if (view === 'agenda') setCursor(addDaysKey(cursor, AGENDA_DAYS * dir));
    else {
      const total = (y * 12 + (m - 1)) + dir;
      setCursor(`${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}-01`);
    }
  };
  const title = view === 'month'
    ? new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' })
    : view === 'agenda' ? `${formatDateKey(days[0], { month: 'short', day: 'numeric' })} – ${formatDateKey(days[days.length - 1], { month: 'short', day: 'numeric', year: 'numeric' })}`
    : view === 'week' ? `${formatDateKey(days[0], { month: 'short', day: 'numeric' })} – ${formatDateKey(days[6], { month: 'short', day: 'numeric', year: 'numeric' })}`
      : formatDateKey(cursor, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });

  useOpenParam('date', (d) => { if (/^\d{4}-\d{2}-\d{2}$/.test(d)) { setCursor(d); if (view !== 'month') setView('day'); } });
  useOpenParam('new', () => newAt(today, 9 * 60));

  // ----- create / edit -----
  const newAt = (dayKey: string, minutes?: number) => {
    if (minutes === undefined) return setDraft({ start: dayKey, end: dayKey, allDay: true });
    const startMs = wallToInstant({ ...parseWall(dayKey), hour: Math.floor(minutes / 60), minute: minutes % 60 }, tz);
    setDraft({ start: wallAt(startMs, tz), end: wallAt(startMs + 3_600_000, tz), allDay: false });
  };
  const openEdit = (it: CalItem) => {
    const e = it.event!;
    setDetail(null);
    if (e.allDay) {
      const span = daysBetweenKeys(e.start, e.end);
      const s = it.recurring ? it.occurrenceDate! : e.start;
      return setDraft({ event: e, occurrenceDate: it.recurring ? it.occurrenceDate : undefined, start: s, end: addDaysKey(s, span), allDay: true });
    }
    const dur = it.endMs! - it.startMs!;
    setDraft({ event: e, occurrenceDate: it.recurring ? it.occurrenceDate : undefined, start: wallAt(it.startMs!, e.timeZone), end: wallAt(it.startMs! + dur, e.timeZone), allDay: false });
  };

  // ----- drag and drop -----
  /** Drop an item on a day (all-day area / month cell) or at a time (minutes) on a day. */
  const drop = (ev: DragEvent, dayKey: string, minutes?: number) => {
    ev.preventDefault();
    const it = byKey(ev.dataTransfer.getData('text/x-cal-item'));
    if (!it || !canDrag(it)) return;
    if (it.source === 'task') {
      // Moving a task only changes when it is due. The task itself is never copied or deleted.
      const time = minutes === undefined ? undefined : `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
      // A drop on the time grid sets the time, one on the all-day row clears it, a month cell keeps it.
      const dueTime = time ?? (view === 'month' ? undefined : null);
      if (it.startKey !== dayKey || dueTime !== undefined) dispatch({ type: 'task/update', id: it.refId, patch: { dueDate: dayKey, ...(dueTime !== undefined ? { dueTime } : {}) } });
      return;
    }
    const e = it.event!;
    let start: string; let end: string; let allDay = e.allDay; let timeZone = e.timeZone;
    if (minutes === undefined) {
      if (e.allDay || view === 'month') {
        // Keep the time, shift by days.
        const delta = daysBetweenKeys(it.startKey, dayKey);
        if (delta === 0) return;
        if (e.allDay) {
          start = addDaysKey(it.occurrenceDate!, delta); end = addDaysKey(start, daysBetweenKeys(e.start, e.end));
        } else {
          const sMs = it.startMs!; const dur = it.endMs! - it.startMs!;
          const w = instantToWall(sMs, e.timeZone);
          const ns = wallToInstant({ ...parseWall(addDaysKey(wallDateKey(w), delta)), hour: w.hour, minute: w.minute }, e.timeZone);
          start = wallAt(ns, e.timeZone); end = wallAt(ns + dur, e.timeZone);
        }
      } else {
        // Timed event dropped on the all-day row of a day: becomes an all-day event.
        allDay = true; start = dayKey; end = dayKey;
      }
    } else {
      const sMs = wallToInstant({ ...parseWall(dayKey), hour: Math.floor(minutes / 60), minute: minutes % 60 }, tz);
      const dur = e.allDay ? 3_600_000 : it.endMs! - it.startMs!;
      if (e.allDay) { allDay = false; timeZone = tz; }
      start = wallAt(sMs, timeZone); end = wallAt(sMs + dur, timeZone);
    }
    if (it.recurring) {
      const now2 = new Date().toISOString();
      const { id: _id, recurrence: _r, ...rest } = e;
      void _id; void _r;
      dispatch({ type: 'event/detachOccurrence', id: e.id, date: it.occurrenceDate!, event: { ...rest, id: nanoid(), allDay, timeZone, start, end, createdAt: now2, updatedAt: now2 } as CalendarEvent });
      toast('Moved this occurrence only');
    } else if (timeZone !== e.timeZone) {
      dispatch({ type: 'event/update', id: e.id, patch: { start, end, allDay, timeZone } });
    } else {
      dispatch({ type: 'event/move', id: e.id, start, end, allDay });
    }
  };

  const toggle = <T,>(set: Set<T>, v: T, setter: (s: Set<T>) => void) => {
    const n = new Set(set);
    if (n.has(v)) n.delete(v); else n.add(v);
    setter(n);
  };
  const activeFilters = (CAL_SOURCES.length - sources.size) + hiddenCats.size + (STATUS_OPTIONS.length - statuses.size);

  return (
    <div className="page calendar-page">
      <div className="page-header">
        <div>
          <h1>Calendar <Emo /></h1>
          <p>Events, due dates, goals and habits together. Times are in {zoneLabel(tz)}.</p>
        </div>
        <div className="row wrap">
          <Button variant="ghost" onClick={() => setManaging(true)}><FolderCog size={16} /> Categories</Button>
          <FromEmailButton target="event" />
          <Button onClick={() => newAt(view === 'month' && cursor.slice(0, 7) === today.slice(0, 7) ? today : cursor, 9 * 60)}><Plus size={16} /> New event</Button>
        </div>
      </div>

      <Card className="cal-toolbar">
        <div className="row">
          <IconButton label="Previous" onClick={() => step(-1)}><ChevronLeft size={18} /></IconButton>
          <Button variant="ghost" size="sm" onClick={() => setCursor(today)}>Today</Button>
          <IconButton label="Next" onClick={() => step(1)}><ChevronRight size={18} /></IconButton>
          <h2 className="cal-title-text" aria-live="polite">{title}</h2>
        </div>
        <div className="search-box">
          <Search size={15} />
          <input className="input" type="search" aria-label="Search events" placeholder="Search events, tasks, goals…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Button variant={activeFilters ? 'soft' : 'ghost'} size="sm" onClick={() => setShowFilters((s) => !s)} aria-expanded={showFilters}><Filter size={14} /> Filters{activeFilters ? ` (${activeFilters})` : ''}</Button>
        <Segmented label="Calendar view" value={view} onChange={setView} options={[{ value: 'month', label: 'Month' }, { value: 'week', label: 'Week' }, { value: 'day', label: 'Day' }, { value: 'agenda', label: 'Agenda' }]} />
      </Card>

      {showFilters && (
        <Card className="cal-filters">
          <fieldset><legend>Show</legend>
            {CAL_SOURCES.map((s) => <label key={s.value}><input type="checkbox" checked={sources.has(s.value)} onChange={() => toggle(sources, s.value, setSources)} /> {s.label}</label>)}
          </fieldset>
          <fieldset><legend>Event categories</legend>
            {cats.live.map((c) => <label key={c.id}><input type="checkbox" checked={!hiddenCats.has(c.id)} onChange={() => toggle(hiddenCats, c.id, setHiddenCats)} /> {c.icon} {c.name}</label>)}
          </fieldset>
          <fieldset><legend>Status</legend>
            {STATUS_OPTIONS.map((s) => <label key={s.value}><input type="checkbox" checked={statuses.has(s.value)} onChange={() => toggle(statuses, s.value, setStatuses)} /> {s.label}</label>)}
          </fieldset>
          <Button variant="ghost" size="sm" onClick={() => { setSources(new Set(CAL_SOURCES.map((s) => s.value))); setHiddenCats(new Set()); setStatuses(new Set(STATUS_OPTIONS.map((s) => s.value))); }}>Reset</Button>
        </Card>
      )}

      {search.trim() ? (
        <Card>
          <div className="card-title"><h2><Emo icon={IcSearch} tone="blue" />{' '}{searchResults.length} result{searchResults.length === 1 ? '' : 's'}</h2><span className="muted">past and next 12 months</span></div>
          {searchResults.length === 0 ? <p className="muted">Nothing found.</p> : (
            <div className="list" role="list" aria-label="Search results">
              {searchResults.map((it) => (
                <button type="button" role="listitem" key={it.key} className="list-item compact cal-result" onClick={() => setDetail(it)}>
                  <span className="cal-result-date">{formatDateKey(it.startKey)}</span>
                  <span className="grow item-title">{it.title}</span>
                  <span className="muted">{it.allDay ? 'all day' : formatTime(it.startMs!, tz)}</span>
                </button>
              ))}
            </div>
          )}
        </Card>
      ) : view === 'month' ? (
        <MonthView days={days} month={m} today={today} items={items} tz={tz} cats={cats.byId}
          onOpen={setDetail} onNew={(k) => newAt(k, 9 * 60)} onDrop={drop} onMore={(k) => { setCursor(k); setView('day'); }} />
      ) : view === 'agenda' ? (
        <Agenda days={days} today={today} items={items} tz={tz} cats={cats.byId} onOpen={setDetail} onNew={(k) => newAt(k, 9 * 60)} />
      ) : (
        <TimeGrid days={days} today={today} now={now} items={items} tz={tz} cats={cats.byId}
          onOpen={setDetail} onNew={newAt} onDrop={drop} />
      )}

      {detail && <EventDetailModal item={detail} tz={tz} onClose={() => setDetail(null)} onEdit={openEdit} />}
      {draft && <EventFormModal draft={draft} onClose={() => setDraft(null)} />}
      {managing && <EventCategoryManager onClose={() => setManaging(false)} />}
    </div>
  );
}

// ---------------- Month ----------------

function MonthView({ days, month, today, items, tz, cats, onOpen, onNew, onDrop, onMore }: {
  days: string[]; month: number; today: string; items: CalItem[]; tz: string; cats: Map<string, EventCategory>;
  onOpen: (it: CalItem) => void; onNew: (k: string) => void; onDrop: (e: DragEvent, k: string) => void; onMore: (k: string) => void;
}) {
  const [over, setOver] = useState<string | null>(null);
  const heads = days.slice(0, 7);
  return (
    <div className="cal-month" role="grid" aria-label="Month">
      <div className="cal-month-head" role="row">{heads.map((k) => <div key={k} role="columnheader">{formatDateKey(k, { weekday: 'short' })}</div>)}</div>
      <div className="cal-month-body">
        {days.map((k) => {
          const dayItems = itemsOnDay(items, k);
          const habits = dayItems.filter((i) => i.source === 'habit');
          const rest = dayItems.filter((i) => i.source !== 'habit').sort(compareItems);
          const shown = rest.slice(0, 3);
          const inMonth = Number(k.slice(5, 7)) === month;
          return (
            <div key={k} role="gridcell" aria-label={formatDateKey(k, { weekday: 'long', month: 'long', day: 'numeric' })} data-day={k}
              className={cx('cal-cell', !inMonth && 'out', k === today && 'today', over === k && 'drop-over')}
              onClick={() => onNew(k)}
              onDragOver={(e) => { e.preventDefault(); setOver(k); }} onDragLeave={() => setOver(null)}
              onDrop={(e) => { setOver(null); onDrop(e, k); }}>
              <div className="cal-daynum">{Number(k.slice(8))}</div>
              {shown.map((it) => <ItemChip key={it.key} it={it} tz={tz} cats={cats} compact onOpen={onOpen} draggable={canDrag(it)} />)}
              {rest.length > 3 && <button type="button" className="cal-more" onClick={(e) => { e.stopPropagation(); onMore(k); }}>+{rest.length - 3} more</button>}
              {habits.length > 0 && (
                <button type="button" className="cal-habits" onClick={(e) => { e.stopPropagation(); onMore(k); }} title={habits.map((h) => h.title).join(', ')}>
                  {habits.filter((h) => h.status === 'done').length}/{habits.length} habits
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ---------------- Agenda ----------------

function Agenda({ days, today, items, tz, cats, onOpen, onNew }: { days: string[]; today: string; items: CalItem[]; tz: string; cats: Map<string, EventCategory>; onOpen: (it: CalItem) => void; onNew: (k: string) => void }) {
  const rows = days.map((k) => ({ k, list: itemsOnDay(items, k).filter((i) => i.source !== 'habit').sort(compareItems), habits: itemsOnDay(items, k).filter((i) => i.source === 'habit') })).filter((r) => r.list.length > 0 || r.k === today);
  if (!rows.some((r) => r.list.length || r.habits.length)) return <Card><EmptyState art={<TasksArt />} title="Nothing planned in these days" action={<Button variant="soft" onClick={() => onNew(days[0])}><Plus size={15} /> New event</Button>} /></Card>;
  return (
    <Card className="agenda">
      {rows.map(({ k, list, habits }) => (
        <section key={k} className={cx('agenda-day', k === today && 'today')} aria-label={formatDateKey(k, { weekday: 'long', month: 'long', day: 'numeric' })}>
          <button type="button" className="agenda-date" onClick={() => onNew(k)} title="Add an event on this day"><strong>{Number(k.slice(8))}</strong><span>{formatDateKey(k, { weekday: 'short' })}<br />{formatDateKey(k, { month: 'short' })}</span></button>
          <div className="agenda-items">
            {list.length === 0 && <p className="muted">Nothing planned today.</p>}
            {list.map((it) => {
              const cp = colorProps(itemColor(it, cats));
              return <button key={it.key} type="button" className={cx('agenda-item', cp.className, `st-${it.status}`)} style={cp.style} onClick={() => onOpen(it)}><span className="agenda-time">{it.allDay ? 'All day' : formatTime(it.startMs!, tz)}</span><span className="cal-title grow">{it.title}</span><span className="muted">{CAL_SOURCES.find((s) => s.value === it.source)?.label.replace(/s$/, '')}</span></button>;
            })}
            {habits.length > 0 && <p className="muted agenda-habits">{habits.filter((h) => h.status === 'done').length} of {habits.length} habits: {habits.map((h) => h.title).join(', ')}</p>}
          </div>
        </section>
      ))}
    </Card>
  );
}

// ---------------- Week / Day ----------------

interface Placed { it: CalItem; top: number; height: number; lane: number; lanes: number }

/** Lay out timed items of one day in side-by-side lanes when they overlap. */
function layoutDay(items: CalItem[], dayKey: string, tz: string): Placed[] {
  const timed = items.filter((i) => !i.allDay).map((it) => {
    const s = minutesIntoDay(it.startMs!, dayKey, tz);
    const e = Math.max(minutesIntoDay(it.endMs!, dayKey, tz), s + 20); // zero-length goal deadlines still visible
    return { it, s, e };
  }).sort((a, b) => a.s - b.s || b.e - a.e);
  const out: Placed[] = [];
  let group: typeof timed = [];
  let groupEnd = -1;
  const flush = () => {
    const laneEnds: number[] = [];
    const placed = group.map((g) => {
      let lane = laneEnds.findIndex((end) => end <= g.s);
      if (lane === -1) { lane = laneEnds.length; laneEnds.push(g.e); } else laneEnds[lane] = g.e;
      return { it: g.it, top: (g.s / 60) * HOUR_PX, height: ((g.e - g.s) / 60) * HOUR_PX, lane, lanes: 0 };
    });
    placed.forEach((p) => { p.lanes = laneEnds.length; out.push(p); });
    group = [];
  };
  for (const t of timed) {
    if (group.length && t.s >= groupEnd) flush();
    group.push(t);
    groupEnd = Math.max(groupEnd, t.e);
  }
  if (group.length) flush();
  return out;
}

function TimeGrid({ days, today, now, items, tz, cats, onOpen, onNew, onDrop }: {
  days: string[]; today: string; now: number; items: CalItem[]; tz: string; cats: Map<string, EventCategory>;
  onOpen: (it: CalItem) => void; onNew: (k: string, minutes?: number) => void; onDrop: (e: DragEvent, k: string, minutes?: number) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState<string | null>(null);
  // Start the day view at 07:00 rather than midnight.
  useEffect(() => { if (scroller.current) scroller.current.scrollTop = 7 * HOUR_PX - 8; }, []);
  const minutesAt = (e: { clientY: number; currentTarget: EventTarget }) => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const m = Math.round((((e.clientY - rect.top) / HOUR_PX) * 60) / 30) * 30;
    return Math.max(0, Math.min(23 * 60 + 30, m));
  };
  // Hours of the day: 23 or 25 on DST-change days in zones that have DST.
  const hours = Array.from({ length: 24 }, (_, h) => h);
  const nowKey = todayKeyIn(tz, now);
  return (
    <div className={cx('cal-timegrid', days.length === 1 && 'single')}>
      <div className="cal-tg-head">
        <div className="cal-gutter" />
        {days.map((k) => (
          <div key={k} className={cx('cal-tg-day', k === today && 'today')}>
            <span>{formatDateKey(k, { weekday: 'short' })}</span> <strong>{Number(k.slice(8))}</strong>
          </div>
        ))}
      </div>
      <div className="cal-tg-allday">
        <div className="cal-gutter">all-day</div>
        {days.map((k) => (
          <div key={k} className={cx('cal-allday-cell', over === `a:${k}` && 'drop-over')} data-allday={k}
            onClick={() => onNew(k)}
            onDragOver={(e) => { e.preventDefault(); setOver(`a:${k}`); }} onDragLeave={() => setOver(null)}
            onDrop={(e) => { setOver(null); onDrop(e, k); }}>
            {itemsOnDay(items, k).filter((i) => i.allDay).map((it) => <ItemChip key={it.key} it={it} tz={tz} cats={cats} compact onOpen={onOpen} draggable={canDrag(it)} />)}
          </div>
        ))}
      </div>
      <div className="cal-tg-scroll" ref={scroller}>
        <div className="cal-tg-body" style={{ height: 24 * HOUR_PX }}>
          <div className="cal-gutter">
            {hours.map((h) => <div key={h} className="cal-hour-label" style={{ top: h * HOUR_PX }}>{h === 0 ? '' : `${String(h).padStart(2, '0')}:00`}</div>)}
          </div>
          {days.map((k) => {
            return (
              <div key={k} className={cx('cal-tg-col', over === k && 'drop-over')} data-day={k}
                onClick={(e) => onNew(k, minutesAt(e))}
                onDragOver={(e) => { e.preventDefault(); setOver(k); }} onDragLeave={() => setOver(null)}
                onDrop={(e) => { setOver(null); onDrop(e, k, minutesAt(e)); }}>
                {hours.map((h) => <div key={h} className="cal-hour-line" style={{ top: h * HOUR_PX }} />)}
                {k === nowKey && <div className="cal-now" style={{ top: (minutesIntoDay(now, k, tz) / 60) * HOUR_PX }} aria-label="Now" />}
                {layoutDay(itemsOnDay(items, k), k, tz).map(({ it, top, height, lane, lanes }) => {
                  const cp = colorProps(it.source === 'internal' ? it.color ?? cats.get(it.categoryId ?? '')?.color : it.color);
                  return (
                    <button key={it.key} type="button" className={cx('cal-block', height < 34 && 'short', cp.className, `src-${it.source}`, `st-${it.status}`)} data-item-key={it.key}
                      style={{ ...cp.style, top, height: Math.max(height, 20), left: `calc(${(lane / lanes) * 100}% + 2px)`, width: `calc(${100 / lanes}% - 4px)` }}
                      draggable={canDrag(it)}
                      onDragStart={(e) => { e.dataTransfer.setData('text/x-cal-item', it.key); e.dataTransfer.effectAllowed = 'move'; }}
                      onClick={(e) => { e.stopPropagation(); onOpen(it); }} title={it.title}>
                      <span className="cal-time">{formatTime(it.startMs!, tz)}{it.endMs !== it.startMs ? `–${formatTime(it.endMs!, tz)}` : ''}</span>
                      <span className="cal-title">{it.title}{it.recurring && <Repeat2 size={11} aria-label="repeats" />}</span>
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ---------------- Categories ----------------

function EventCategoryManager({ onClose }: { onClose: () => void }) {
  const dispatch = useDispatch();
  const { events } = useData();
  const cats = useEventCategories();
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const add = () => {
    const n = name.trim();
    if (!n) return;
    dispatch({ type: 'eventCategory/add', category: { id: nanoid(), name: n, color: PASTEL_COLORS[cats.live.length % PASTEL_COLORS.length], icon: '📌', order: Math.max(-1, ...cats.live.map((c) => c.order)) + 1, createdAt: new Date().toISOString() } });
    setName('');
  };
  const move = (i: number, dir: -1 | 1) => {
    const ids = cats.live.map((c) => c.id);
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    dispatch({ type: 'eventCategory/reorder', ids });
  };
  return (
    <Modal open onClose={onClose} title="Event categories" footer={<Button onClick={onClose}>Done</Button>}>
      <div className="stack">
        <p className="muted" style={{ fontSize: 13 }}>Events keep their category if you delete it, so Undo brings everything back.</p>
        <div className="list" role="list" aria-label="Event categories">
          {cats.live.map((c, i) => (
            <div key={c.id} role="listitem" className="list-item">
              {editing === c.id ? <EventCategoryEditor category={c} onDone={() => setEditing(null)} /> : <>
                <span className={cx('chip', colorProps(c.color).className)} style={colorProps(c.color).style}>{c.icon ?? '📌'}</span>
                <div className="grow"><div className="item-title">{c.name}</div><div className="item-meta">{events.filter((e) => e.categoryId === c.id && !e.deletedAt).length} events</div></div>
                <IconButton label={`Move ${c.name} up`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={15} /></IconButton>
                <IconButton label={`Move ${c.name} down`} disabled={i === cats.live.length - 1} onClick={() => move(i, 1)}><ArrowDown size={15} /></IconButton>
                <IconButton label={`Edit ${c.name}`} onClick={() => setEditing(c.id)}><Pencil size={15} /></IconButton>
                <IconButton label={`Delete ${c.name}`} danger disabled={cats.live.length <= 1} onClick={() => {
                  dispatch({ type: 'eventCategory/delete', id: c.id });
                  toast(`Category “${c.name}” deleted`, { actionLabel: 'Undo', onAction: () => dispatch({ type: 'eventCategory/restore', id: c.id }), duration: 7000 });
                }}><Trash2 size={15} /></IconButton>
              </>}
            </div>
          ))}
        </div>
        <form className="row" onSubmit={(e) => { e.preventDefault(); add(); }}>
          <input className="input" aria-label="New event category" placeholder="New category, e.g. Travel" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          <Button type="submit" variant="soft"><Plus size={15} /> Add</Button>
        </form>
      </div>
    </Modal>
  );
}

function EventCategoryEditor({ category, onDone }: { category: EventCategory; onDone: () => void }) {
  const dispatch = useDispatch();
  const [name, setName] = useState(category.name);
  const [icon, setIcon] = useState(category.icon ?? '');
  const [color, setColor] = useState(category.color);
  const save = () => {
    if (!name.trim()) return;
    dispatch({ type: 'eventCategory/update', id: category.id, patch: { name: name.trim(), icon: icon.trim() || null, color } });
    onDone();
  };
  return (
    <form className="stack grow" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <div className="row">
        <input className="input" style={{ width: 64 }} aria-label="Category icon" value={icon} maxLength={16} onChange={(e) => setIcon(e.target.value)} />
        <input className="input" aria-label="Event category name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="row-between">
        <div className="row">
          {PASTEL_COLORS.includes(color as never) ? <ColorPicker value={color as never} onChange={setColor} /> : <ColorPicker value={'pink'} onChange={setColor} />}
          <input type="color" aria-label="Custom category color" value={color.startsWith('#') ? color : '#c8a2e8'} onChange={(e) => setColor(e.target.value)} />
        </div>
        <div className="row"><Button variant="ghost" size="sm" onClick={onDone}>Cancel</Button><Button size="sm" type="submit">Save</Button></div>
      </div>
    </form>
  );
}
