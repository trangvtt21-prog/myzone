// Google / Outlook events in the calendar. They are copies kept by calendar sync:
// read-only here unless the user turned on "Allow changes from this app" for
// that account, and even then every change is sent to the provider first and
// needs the user's click (never automatic).
import { CloudUpload, ExternalLink, MapPin, Pencil, Trash2 } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { ExternalEventDraft, IntegrationConnection, IntegrationsStatus } from '@shared/ipc';
import { parseWall, wallToInstant, instantToWall, formatWall } from '@shared/logic/tz';
import type { CalendarEvent, ExternalEvent } from '@shared/types';
import { api } from '../../api';
import { toast } from '../../components/Toast';
import { Button, ConfirmDialog, Field, Modal, Switch } from '../../components/ui';

export const PROVIDER_NAME = { google: 'Google Calendar', outlook: 'Outlook' } as const;

export function useIntegrations(): IntegrationsStatus | null {
  const [s, setS] = useState<IntegrationsStatus | null>(null);
  useEffect(() => {
    let alive = true;
    api.integrations.status().then((x) => { if (alive) setS(x); }).catch(() => undefined);
    const off = api.integrations.onStatus(setS);
    return () => { alive = false; off(); };
  }, []);
  return s;
}

/** Can this copy be changed from the app (account allows it and the calendar is editable)? */
export function writableFor(x: ExternalEvent, st: IntegrationsStatus | null): { conn: IntegrationConnection; calendarName: string } | null {
  const conn = st?.connections.find((c) => c.id === x.connection_id);
  const cal = conn?.calendars.find((k) => k.id === x.calendar_id);
  return conn && cal && conn.writeAllowed && cal.canEdit && !conn.needsReconnect ? { conn, calendarName: cal.name } : null;
}

export function ExternalDetails({ x }: { x: ExternalEvent }) {
  return (
    <>
      {x.location && <div><MapPin size={14} style={{ verticalAlign: -2 }} /> {x.location}</div>}
      {x.notes && <div className="event-notes">{x.notes}</div>}
      <p className="muted" style={{ fontSize: 12.5, margin: 0 }}>
        From {PROVIDER_NAME[x.source_provider]}{x.calendar_name ? ` · ${x.calendar_name}` : ''}. This is a synced copy{x.last_synced_at ? `, last updated ${new Date(x.last_synced_at).toLocaleString()}` : ''}.
      </p>
      {x.html_link && <a className="btn btn-ghost btn-sm" href={x.html_link} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Open in {PROVIDER_NAME[x.source_provider]}</a>}
    </>
  );
}

export function ExternalActions({ x, onDone }: { x: ExternalEvent; onDone: () => void }) {
  const st = useIntegrations();
  const w = writableFor(x, st);
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  if (!w) return <Button onClick={onDone}>Close</Button>;
  const name = PROVIDER_NAME[x.source_provider];
  return (
    <>
      <Button variant="ghost" onClick={() => setConfirm(true)}><Trash2 size={15} /> Delete in {name}</Button>
      <Button onClick={() => setEditing(true)}><Pencil size={15} /> Edit</Button>
      {editing && <ExternalEditModal title={`Edit in ${name}`} saveLabel={`Save to ${name}`} initial={draftOf(x)} onClose={() => setEditing(false)}
        onSave={async (d) => { const r = await api.integrations.updateEvent(x.id, d); if (r.ok) { toast(`Saved to ${name} ✓`); onDone(); } return r; }} />}
      <ConfirmDialog open={confirm} title={`Delete in ${name}?`} confirmLabel={`Delete in ${name}`}
        message={<>“{x.title}” will be deleted from <b>{w.calendarName}</b> in {name} ({w.conn.email}), for everyone who sees that calendar.</>}
        onCancel={() => setConfirm(false)}
        onConfirm={async () => { setConfirm(false); const r = await api.integrations.deleteEvent(x.id); if (r.ok) { toast(`Deleted in ${name}`); onDone(); } else toast(r.error, { duration: 9000 }); }} />
    </>
  );
}

export function draftOf(x: ExternalEvent): ExternalEventDraft {
  return { title: x.title, notes: x.notes, location: x.location, allDay: x.allDay, start: x.start, end: x.end, timeZone: x.timeZone };
}

/** An internal event as a provider draft (times converted to UTC instants). */
export function draftFromInternal(e: CalendarEvent): ExternalEventDraft {
  if (e.allDay) return { title: e.title, notes: e.notes, location: e.location, allDay: true, start: e.start, end: e.end, timeZone: e.timeZone };
  const iso = (wall: string) => new Date(wallToInstant(parseWall(wall), e.timeZone)).toISOString();
  return { title: e.title, notes: e.notes, location: e.location, allDay: false, start: iso(e.start), end: iso(e.end), timeZone: e.timeZone };
}

const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

export function ExternalEditModal({ title, saveLabel, initial, onClose, onSave, extra }: {
  title: string; saveLabel: string; initial: ExternalEventDraft; onClose: () => void; onSave: (d: ExternalEventDraft) => Promise<{ ok: boolean; error?: string }>; extra?: ReactNode;
}) {
  const tz = initial.timeZone && initial.timeZone !== 'UTC' ? initial.timeZone : localZone();
  const toWall = (iso: string) => formatWall(instantToWall(Date.parse(iso), tz));
  const [t, setT] = useState(initial.title);
  const [allDay, setAllDay] = useState(initial.allDay);
  const [start, setStart] = useState(initial.allDay ? `${initial.start}T09:00` : toWall(initial.start));
  const [end, setEnd] = useState(initial.allDay ? `${initial.end}T10:00` : toWall(initial.end));
  const [location, setLocation] = useState(initial.location ?? '');
  const [notes, setNotes] = useState(initial.notes ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setBusy(true); setError('');
    const iso = (w: string) => new Date(wallToInstant(parseWall(w), tz)).toISOString();
    const d: ExternalEventDraft = allDay
      ? { title: t.trim(), notes, location, allDay, start: start.slice(0, 10), end: end.slice(0, 10), timeZone: tz }
      : { title: t.trim(), notes, location, allDay, start: iso(start), end: iso(end), timeZone: tz };
    const r = await onSave(d).catch((err: Error) => ({ ok: false, error: err.message }));
    setBusy(false);
    if (!r.ok) setError(r.error ?? 'Not saved'); else onClose();
  };
  return (
    <Modal open small onClose={onClose} title={title}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={busy || !t.trim() || end < start}><CloudUpload size={15} /> {busy ? 'Saving…' : saveLabel}</Button></>}>
      <div className="stack" style={{ gap: 10 }}>
        {extra}
        <Field label="Title" htmlFor="xe-title"><input id="xe-title" className="input" value={t} maxLength={300} onChange={(e) => setT(e.target.value)} /></Field>
        <Switch checked={allDay} onChange={setAllDay} label="All day" />
        <Field label="Starts" htmlFor="xe-start"><input id="xe-start" className="input" type={allDay ? 'date' : 'datetime-local'} value={allDay ? start.slice(0, 10) : start} onChange={(e) => setStart(allDay ? `${e.target.value}T09:00` : e.target.value)} /></Field>
        <Field label="Ends" htmlFor="xe-end"><input id="xe-end" className="input" type={allDay ? 'date' : 'datetime-local'} value={allDay ? end.slice(0, 10) : end} onChange={(e) => setEnd(allDay ? `${e.target.value}T10:00` : e.target.value)} /></Field>
        <Field label="Location" htmlFor="xe-loc"><input id="xe-loc" className="input" value={location} maxLength={300} onChange={(e) => setLocation(e.target.value)} /></Field>
        <Field label="Notes" htmlFor="xe-notes"><textarea id="xe-notes" className="input" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        <p className="muted" style={{ fontSize: 12.5, margin: 0 }}>Times are in {tz.replace(/_/g, ' ')}. Nothing is sent until you press “{saveLabel}”.</p>
        {error && <p className="form-error" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}

/** On an internal event: copy it into a connected calendar (only on request). */
export function CopyToCalendar({ e }: { e: CalendarEvent }) {
  const st = useIntegrations();
  const [open, setOpen] = useState(false);
  const targets = (st?.connections ?? []).filter((c) => c.writeAllowed && !c.needsReconnect)
    .flatMap((c) => c.calendars.filter((k) => k.canEdit).map((k) => ({ c, k, label: `${c.provider === 'google' ? 'Google' : 'Outlook'} · ${k.name}${c.email ? ` (${c.email})` : ''}` })));
  const [pick, setPick] = useState(0);
  if (!targets.length || e.recurrence) return null;
  const t = targets[Math.min(pick, targets.length - 1)];
  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}><CloudUpload size={14} /> Copy to Google / Outlook…</Button>
      {open && (
        <ExternalEditModal title="Copy to a connected calendar" saveLabel="Add to that calendar" initial={draftFromInternal(e)} onClose={() => setOpen(false)}
          extra={<Field label="Calendar" htmlFor="xe-cal"><select id="xe-cal" className="input" value={pick} onChange={(x) => setPick(Number(x.target.value))}>{targets.map((x, i) => <option key={`${x.c.id}|${x.k.id}`} value={i}>{x.label}</option>)}</select></Field>}
          onSave={async (d) => { const r = await api.integrations.createEvent(t.c.id, t.k.id, d); if (r.ok) toast('Added ✓ Your own event stays as it is.'); return r; }} />
      )}
    </>
  );
}
