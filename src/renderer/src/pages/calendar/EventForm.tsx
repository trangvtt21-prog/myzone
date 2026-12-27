import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { nanoid } from 'nanoid';
import { EVENT_STATUSES, PASTEL_COLORS } from '@shared/schema';
import { eventTimesValid, findDuplicate } from '@shared/logic/calendar';
import { COMMON_TIME_ZONES, addDaysKey, daysBetweenKeys } from '@shared/logic/tz';
import type { CalendarEvent, EventDocument, Recurrence, Reminder } from '@shared/types';
import { toast } from '../../components/Toast';
import { Button, Field, IconButton, Modal, Segmented, Switch, cx, tint } from '../../components/ui';
import { useData, useDispatch } from '../../store/useAppStore';
import { useCalendarSettings, useEventCategories, zoneLabel } from './shared';

export interface EventDraft {
  /** event being edited (series or single); undefined = new */
  event?: CalendarEvent;
  /** set when the user opened one occurrence of a recurring series */
  occurrenceDate?: string;
  /** initial wall-clock values for the form, in the form's zone */
  start: string;
  end: string;
  allDay: boolean;
}

export const REMINDER_PRESETS = [
  { value: 0, label: 'At start' }, { value: 5, label: '5 minutes before' }, { value: 10, label: '10 minutes before' },
  { value: 15, label: '15 minutes before' }, { value: 30, label: '30 minutes before' }, { value: 60, label: '1 hour before' },
  { value: 120, label: '2 hours before' }, { value: 1440, label: '1 day before' }, { value: 10080, label: '1 week before' },
];
export const reminderLabel = (m: number) => REMINDER_PRESETS.find((p) => p.value === m)?.label
  ?? (m % 1440 === 0 ? `${m / 1440} days before` : m % 60 === 0 ? `${m / 60} hours before` : `${m} minutes before`);
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

type RepeatEnd = 'never' | 'until' | 'count';

export function EventFormModal({ draft, onClose }: { draft: EventDraft; onClose: () => void }) {
  const dispatch = useDispatch();
  const data = useData();
  const cats = useEventCategories();
  const cal = useCalendarSettings();
  const e = draft.event;
  const isSeries = !!e?.recurrence;
  const [scope, setScope] = useState<'one' | 'all'>(draft.occurrenceDate ? 'one' : 'all');

  const [title, setTitle] = useState(e?.title ?? '');
  const [allDay, setAllDay] = useState(draft.allDay);
  const [startDate, setStartDate] = useState(draft.start.slice(0, 10));
  const [startTime, setStartTime] = useState(draft.allDay ? '09:00' : draft.start.slice(11, 16));
  const [endDate, setEndDate] = useState(draft.end.slice(0, 10));
  const [endTime, setEndTime] = useState(draft.allDay ? '10:00' : draft.end.slice(11, 16));
  const [timeZone, setTimeZone] = useState(e?.timeZone ?? cal.tz);
  const [categoryId, setCategoryId] = useState(e?.categoryId ?? cats.live[0]?.id ?? 'ecat-personal');
  const [color, setColor] = useState<string | undefined>(e?.color);
  const [status, setStatus] = useState<CalendarEvent['status']>(e?.status ?? 'confirmed');
  const [location, setLocation] = useState(e?.location ?? '');
  const [notes, setNotes] = useState(e?.notes ?? '');
  const [goalId, setGoalId] = useState(e?.goalId ?? '');
  const [taskId, setTaskId] = useState(e?.taskId ?? '');
  const [reminders, setReminders] = useState<Reminder[]>(e?.reminders ?? (cal.defaultReminder !== null ? [{ id: nanoid(), minutesBefore: cal.defaultReminder }] : []));
  const [documents, setDocuments] = useState<EventDocument[]>(e?.documents ?? []);
  const [docTitle, setDocTitle] = useState('');
  const [docUrl, setDocUrl] = useState('');
  const r = e?.recurrence;
  const [freq, setFreq] = useState<Recurrence['freq'] | 'none'>(r?.freq ?? 'none');
  const [interval, setIntervalN] = useState(r?.interval ?? 1);
  const [byWeekday, setByWeekday] = useState<number[]>(r?.byWeekday ?? []);
  const [repeatEnd, setRepeatEnd] = useState<RepeatEnd>(r?.until ? 'until' : r?.count ? 'count' : 'never');
  const [until, setUntil] = useState(r?.until ?? addDaysKey(draft.start.slice(0, 10), 90));
  const [count, setCount] = useState(r?.count ?? 10);
  const [error, setError] = useState('');

  const editingOne = isSeries && scope === 'one';
  const zones = [...new Set([timeZone, cal.tz, ...COMMON_TIME_ZONES])];

  const addDoc = () => {
    const t = docTitle.trim();
    const u = docUrl.trim();
    if (!t && !u) return;
    if (u && !/^(https?:\/\/|file:\/\/\/|mailto:)/i.test(u)) return setError('Document links must start with https://, file:/// or mailto:');
    setDocuments((d) => [...d, { id: nanoid(), title: t || u, ...(u ? { url: u } : {}) }]);
    setDocTitle(''); setDocUrl(''); setError('');
  };

  const save = () => {
    if (!title.trim()) return setError('Please give the event a name.');
    const start = allDay ? startDate : `${startDate}T${startTime}`;
    const end = allDay ? endDate : `${endDate}T${endTime}`;
    const recurrence: Recurrence | undefined = freq === 'none' || editingOne ? undefined : {
      freq, interval: Math.max(1, Math.min(99, interval)),
      ...(freq === 'weekly' && byWeekday.length ? { byWeekday } : {}),
      ...(repeatEnd === 'until' ? { until } : {}),
      ...(repeatEnd === 'count' ? { count: Math.max(1, Math.min(1000, count)) } : {}),
      ...(r?.exdates?.length ? { exdates: r.exdates } : {}),
    };
    const now = new Date().toISOString();
    const fields = {
      title: title.trim(), allDay, start, end, timeZone, categoryId, color, status, reminders, documents,
      location: location.trim() || undefined, notes: notes.trim() || undefined, goalId: goalId || undefined, taskId: taskId || undefined,
    };
    const candidate: CalendarEvent = { ...(e ?? {}), id: e?.id ?? nanoid(), source: 'internal', createdAt: e?.createdAt ?? now, updatedAt: now, ...fields, recurrence };
    if (!eventTimesValid(candidate)) return setError(allDay ? 'The end date can’t be before the start date.' : 'The end must be after the start.');

    if (!e) {
      if (findDuplicate(data.events, candidate)) return setError('An identical event already exists at that time.');
      dispatch({ type: 'event/add', event: candidate });
      toast('Event added 📅');
    } else if (editingOne) {
      const { id: _id, recurrence: _r, ...rest } = candidate;
      void _id; void _r;
      dispatch({ type: 'event/detachOccurrence', id: e.id, date: draft.occurrenceDate!, event: { ...rest, id: nanoid(), createdAt: now } as CalendarEvent });
      toast('Changed this occurrence only');
    } else {
      let seriesStart = start;
      let seriesEnd = end;
      if (draft.occurrenceDate && isSeries) {
        // Editing "all events" from one occurrence: apply the date shift and new times to the series.
        const delta = daysBetweenKeys(draft.occurrenceDate, startDate);
        const spanDays = daysBetweenKeys(startDate, endDate);
        const first = addDaysKey((e.allDay ? e.start : e.start.slice(0, 10)), delta);
        seriesStart = allDay ? first : `${first}T${startTime}`;
        seriesEnd = allDay ? addDaysKey(first, spanDays) : `${addDaysKey(first, spanDays)}T${endTime}`;
      }
      const patched = { ...candidate, start: seriesStart, end: seriesEnd };
      if (findDuplicate(data.events, patched)) return setError('An identical event already exists at that time.');
      dispatch({
        type: 'event/update', id: e.id,
        patch: {
          ...fields, start: seriesStart, end: seriesEnd, recurrence: recurrence ?? null, color: color ?? null,
          location: fields.location ?? null, notes: fields.notes ?? null, goalId: fields.goalId ?? null, taskId: fields.taskId ?? null,
        },
      });
      toast(isSeries ? 'All events in the series updated' : 'Event updated');
    }
    onClose();
  };

  const liveGoals = data.goals.filter((g) => !g.deletedAt);
  const openTasks = data.tasks.filter((t) => !t.completed || t.id === taskId);

  return (
    <Modal open onClose={onClose} title={e ? 'Edit event' : 'New event'} footer={<>
      <Button variant="ghost" onClick={onClose}>Cancel</Button>
      <Button onClick={save}>{e ? 'Save' : 'Add event'}</Button>
    </>}>
      <form className="form-grid" onSubmit={(ev) => { ev.preventDefault(); save(); }}>
        {isSeries && draft.occurrenceDate && (
          <div className="field full">
            <span className="field-label">This is a repeating event</span>
            <Segmented label="Apply changes to" value={scope} onChange={setScope} options={[
              { value: 'one', label: 'Only this one' }, { value: 'all', label: 'All events in the series' },
            ]} />
          </div>
        )}
        <Field label="Event name" className="full" htmlFor="ev-title">
          <input id="ev-title" className="input" value={title} maxLength={300} onChange={(x) => setTitle(x.target.value)} placeholder="e.g. Coffee with Lan" />
        </Field>
        <div className="field full row" style={{ gap: 16 }}>
          <Switch checked={allDay} onChange={setAllDay} label="All day" /> <span className="field-label">All day</span>
        </div>
        <Field label="Starts" htmlFor="ev-start-date">
          <div className="row">
            <input id="ev-start-date" type="date" className="input" value={startDate} onChange={(x) => {
              const d = daysBetweenKeys(startDate, x.target.value);
              setStartDate(x.target.value);
              if (x.target.value) setEndDate(addDaysKey(endDate, d));
            }} />
            {!allDay && <input type="time" aria-label="Start time" className="input" value={startTime} onChange={(x) => setStartTime(x.target.value)} />}
          </div>
        </Field>
        <Field label="Ends" htmlFor="ev-end-date">
          <div className="row">
            <input id="ev-end-date" type="date" className="input" value={endDate} onChange={(x) => setEndDate(x.target.value)} />
            {!allDay && <input type="time" aria-label="End time" className="input" value={endTime} onChange={(x) => setEndTime(x.target.value)} />}
          </div>
        </Field>
        {!allDay && (
          <Field label="Time zone" className="full" htmlFor="ev-tz">
            <select id="ev-tz" className="select" value={timeZone} onChange={(x) => setTimeZone(x.target.value)}>
              {zones.map((z) => <option key={z} value={z}>{zoneLabel(z)}</option>)}
            </select>
          </Field>
        )}
        <Field label="Category" htmlFor="ev-cat">
          <select id="ev-cat" className="select" value={categoryId} onChange={(x) => setCategoryId(x.target.value)}>
            {cats.live.map((c) => <option key={c.id} value={c.id}>{c.icon} {c.name}</option>)}
            {!cats.live.some((c) => c.id === categoryId) && <option value={categoryId}>(deleted category)</option>}
          </select>
        </Field>
        <Field label="Status" htmlFor="ev-status">
          <select id="ev-status" className="select" value={status} onChange={(x) => setStatus(x.target.value as CalendarEvent['status'])}>
            {EVENT_STATUSES.map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}
          </select>
        </Field>
        <div className="field full">
          <span className="field-label">Color</span>
          <div className="row wrap" role="radiogroup" aria-label="Event color">
            <button type="button" role="radio" aria-checked={!color} className={cx('swatch swatch-auto', !color && 'active')} title="Use category color" aria-label="Category color" onClick={() => setColor(undefined)}>A</button>
            {PASTEL_COLORS.map((c) => (
              <button key={c} type="button" role="radio" aria-checked={color === c} aria-label={c} title={c} className={cx('swatch', tint(c), color === c && 'active')} onClick={() => setColor(c)} />
            ))}
            <label className="row" style={{ gap: 6, fontSize: 13 }}>
              Custom <input type="color" aria-label="Custom color" value={color && color.startsWith('#') ? color : '#c8a2e8'} onChange={(x) => setColor(x.target.value)} />
            </label>
          </div>
        </div>

        {!editingOne && (
          <div className="field full">
            <span className="field-label">Repeat</span>
            <div className="row wrap">
              <select aria-label="Repeat" className="select" style={{ width: 'auto' }} value={freq} onChange={(x) => setFreq(x.target.value as typeof freq)}>
                <option value="none">Does not repeat</option>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly (same date)</option>
                <option value="yearly">Yearly</option>
              </select>
              {freq !== 'none' && <>
                <span className="muted">every</span>
                <input aria-label="Repeat interval" type="number" min={1} max={99} className="input" style={{ width: 70 }} value={interval} onChange={(x) => setIntervalN(Number(x.target.value))} />
                <span className="muted">{{ daily: 'day(s)', weekly: 'week(s)', monthly: 'month(s)', yearly: 'year(s)' }[freq]}</span>
              </>}
            </div>
            {freq === 'weekly' && (
              <div className="row wrap" style={{ marginTop: 6 }} aria-label="Repeat on">
                {WEEKDAYS.map((d, i) => (
                  <button key={d} type="button" aria-pressed={byWeekday.includes(i)} className={cx('day-toggle', byWeekday.includes(i) && 'active')}
                    onClick={() => setByWeekday((w) => (w.includes(i) ? w.filter((x) => x !== i) : [...w, i].sort()))}>{d}</button>
                ))}
              </div>
            )}
            {freq !== 'none' && (
              <div className="row wrap" style={{ marginTop: 6 }}>
                <select aria-label="Repeat ends" className="select" style={{ width: 'auto' }} value={repeatEnd} onChange={(x) => setRepeatEnd(x.target.value as RepeatEnd)}>
                  <option value="never">Never ends</option>
                  <option value="until">Ends on date</option>
                  <option value="count">Ends after</option>
                </select>
                {repeatEnd === 'until' && <input aria-label="Repeat until" type="date" className="input" style={{ width: 'auto' }} value={until} onChange={(x) => setUntil(x.target.value)} />}
                {repeatEnd === 'count' && <><input aria-label="Number of times" type="number" min={1} max={1000} className="input" style={{ width: 80 }} value={count} onChange={(x) => setCount(Number(x.target.value))} /> <span className="muted">times</span></>}
              </div>
            )}
          </div>
        )}

        <div className="field full">
          <span className="field-label">Reminders</span>
          {reminders.map((rm) => (
            <div key={rm.id} className="row">
              <span className="grow">🔔 {reminderLabel(rm.minutesBefore)}</span>
              <IconButton label={`Remove reminder ${reminderLabel(rm.minutesBefore)}`} danger small onClick={() => setReminders((l) => l.filter((x) => x.id !== rm.id))}><Trash2 size={14} /></IconButton>
            </div>
          ))}
          {reminders.length < 10 && (
            <select aria-label="Add reminder" className="select" value="" onChange={(x) => {
              const v = Number(x.target.value);
              if (x.target.value !== '' && !reminders.some((rm) => rm.minutesBefore === v)) setReminders((l) => [...l, { id: nanoid(), minutesBefore: v }].sort((a, b) => a.minutesBefore - b.minutesBefore));
            }}>
              <option value="">+ Add a reminder…</option>
              {REMINDER_PRESETS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
            </select>
          )}
        </div>

        <Field label="Location (optional)" className="full" htmlFor="ev-loc">
          <input id="ev-loc" className="input" value={location} maxLength={300} onChange={(x) => setLocation(x.target.value)} />
        </Field>
        <Field label="Notes (optional)" className="full" htmlFor="ev-notes">
          <textarea id="ev-notes" className="textarea" style={{ minHeight: 70 }} value={notes} maxLength={20000} onChange={(x) => setNotes(x.target.value)} />
        </Field>
        <div className="field full">
          <span className="field-label">Related documents</span>
          {documents.map((d) => (
            <div key={d.id} className="row">
              <span className="grow truncate">📎 {d.title}{d.url && d.url !== d.title ? <span className="muted"> · {d.url}</span> : null}</span>
              <IconButton label={`Remove document ${d.title}`} danger small onClick={() => setDocuments((l) => l.filter((x) => x.id !== d.id))}><Trash2 size={14} /></IconButton>
            </div>
          ))}
          <div className="row">
            <input className="input" aria-label="Document title" placeholder="Title" value={docTitle} maxLength={200} onChange={(x) => setDocTitle(x.target.value)} />
            <input className="input" aria-label="Document link" placeholder="https://… or file:///C:/…" value={docUrl} maxLength={2000} onChange={(x) => setDocUrl(x.target.value)} />
            <Button variant="soft" size="sm" onClick={addDoc}><Plus size={14} /> Add</Button>
          </div>
        </div>
        <Field label="Linked goal (optional)" htmlFor="ev-goal">
          <select id="ev-goal" className="select" value={goalId} onChange={(x) => setGoalId(x.target.value)}>
            <option value="">None</option>
            {liveGoals.map((g) => <option key={g.id} value={g.id}>{g.emoji} {g.title}</option>)}
          </select>
        </Field>
        <Field label="Linked task (optional)" htmlFor="ev-task">
          <select id="ev-task" className="select" value={taskId} onChange={(x) => setTaskId(x.target.value)}>
            <option value="">None</option>
            {openTasks.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
          </select>
        </Field>
        {error && <p className="error-text full" role="alert">{error}</p>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
