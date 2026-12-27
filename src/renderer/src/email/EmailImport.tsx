// "From email": pick one message and turn it into a task, a goal note or an event.
// Nothing is fetched until the user searches; the list shows sender, subject and
// date only; the chosen message lives in this dialog's memory and is dropped when
// it closes. Only the details the user ticks are copied.
import { ArrowLeft, ExternalLink, Mail, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { dateKey } from '@shared/logic/dates';
import type { MailListItem, MailMessage } from '@shared/ipc';
import { api } from '../api';
import { toast } from '../components/Toast';
import { Button, Field, Modal, Segmented, TextInput } from '../components/ui';
import { useData, useDispatch } from '../store/useAppStore';
import { useCalendarSettings, useEventCategories } from '../pages/calendar/shared';
import { buildFromEmail, composeText, defaultChoices, TEXT_LIMIT, type EmailChoices, type EmailTarget } from './convert';
import { MAIL_NAME } from './MailCard';
import { useMail } from './useMail';

const TARGET_LABEL: Record<EmailTarget, string> = { task: 'Task', note: 'Goal note', event: 'Calendar event' };

/** The "From email" button; hidden until an email account is connected. */
export function FromEmailButton({ target }: { target: EmailTarget }) {
  const st = useMail();
  const [open, setOpen] = useState(false);
  if (!st?.available || st.connections.length === 0) return null;
  return (
    <>
      <Button variant="soft" onClick={() => setOpen(true)} data-testid="from-email"><Mail size={16} /> From email</Button>
      {open && <EmailImportModal initialTarget={target} onClose={() => setOpen(false)} />}
    </>
  );
}

export function EmailImportModal({ initialTarget, onClose }: { initialTarget: EmailTarget; onClose: () => void }) {
  const st = useMail();
  const data = useData();
  const dispatch = useDispatch();
  const cal = useCalendarSettings();
  const cats = useEventCategories();
  const conns = st?.connections ?? [];
  const [connId, setConnId] = useState(conns[0]?.id ?? '');
  const [q, setQ] = useState('');
  const [list, setList] = useState<MailListItem[] | null>(null);
  const [next, setNext] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState<MailMessage | null>(null);
  const [c, setC] = useState<EmailChoices | null>(null);
  const [withText, setWithText] = useState(false);
  const goals = useMemo(() => data.goals.filter((g) => !g.deletedAt && g.status !== 'archived'), [data.goals]);

  const conn = conns.find((x) => x.id === connId) ?? conns[0];

  const search = async (page?: string) => {
    if (!conn) return;
    setBusy(true); setError('');
    try {
      const r = await api.mail.search(conn.id, q, page);
      if (!r.ok) { setError(r.error); return; }
      setList(page ? [...(list ?? []), ...r.items] : r.items);
      setNext(r.nextPageToken);
    } finally { setBusy(false); }
  };

  const pick = async (item: MailListItem) => {
    if (!conn) return;
    setBusy(true); setError('');
    try {
      const r = await api.mail.open(conn.id, item.id);
      if (!r.ok) { setError(r.error); return; }
      setMsg(r.message);
      setC({ ...defaultChoices(r.message, initialTarget), date: initialTarget === 'event' ? dateKey(r.message.receivedAt) : undefined });
      setWithText(false);
    } finally { setBusy(false); }
  };

  const back = () => { setMsg(null); setC(null); setWithText(false); setError(''); };

  const create = async () => {
    if (!msg || !c) return;
    setError('');
    try {
      const action = buildFromEmail(msg, { ...c, body: withText ? c.body : '' }, { data, tz: cal.tz, eventCategoryId: cats.live[0]?.id ?? 'ecat-personal' });
      const ok = await dispatch(action);
      if (!ok) { setError('That could not be saved. Check the details and try again.'); return; }
      toast(`${TARGET_LABEL[c.target]} created from the email ✉️`);
      onClose();
    } catch (err) { setError((err as Error).message); }
  };

  const set = (patch: Partial<EmailChoices>) => setC((x) => (x ? { ...x, ...patch } : x));
  const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

  const footer = msg && c ? (
    <><Button variant="ghost" onClick={back}><ArrowLeft size={14} /> Back</Button><Button onClick={create} data-testid="email-create">Create {TARGET_LABEL[c.target].toLowerCase()}</Button></>
  ) : <Button variant="ghost" onClick={onClose}>Close</Button>;

  return (
    <Modal open onClose={onClose} title={msg ? 'Make it a…' : 'From email'} footer={footer}>
      {!conn ? <p className="muted">Connect an email account in Settings → Connected email first.</p> : !msg || !c ? (
        <div className="stack" style={{ gap: 10 }}>
          <p className="muted" style={{ fontSize: 12.5, margin: 0 }}>Search your mail, then pick one message. Only the sender, subject and date are shown here; nothing is saved unless you create something from it.</p>
          {conns.length > 1 && (
            <Field label="Account"><select className="input" value={conn.id} onChange={(e) => { setConnId(e.target.value); setList(null); }} aria-label="Email account">
              {conns.map((x) => <option key={x.id} value={x.id}>{x.email ?? MAIL_NAME[x.provider]}</option>)}
            </select></Field>
          )}
          <form className="row" style={{ gap: 8 }} onSubmit={(e) => { e.preventDefault(); void search(); }}>
            <TextInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={conn.provider === 'google' ? 'e.g. from:anna invoice' : 'e.g. invoice'} aria-label="Search email" maxLength={200} style={{ flex: 1 }} />
            <Button type="submit" disabled={busy}><Search size={14} /> {q.trim() ? 'Search' : 'Show recent'}</Button>
          </form>
          {error && <p className="error-text" role="alert">{error}</p>}
          {list && (
            <ul className="email-list" aria-label="Emails">
              {list.map((m) => (
                <li key={m.id}>
                  <button type="button" className="email-item" onClick={() => pick(m)} disabled={busy}>
                    <span className="grow truncate"><b>{m.subject}</b><span className="muted truncate" style={{ display: 'block', fontSize: 12 }}>{m.from}</span></span>
                    <span className="muted" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{when(m.receivedAt)}</span>
                  </button>
                </li>
              ))}
              {list.length === 0 && <li className="muted" style={{ padding: 8 }}>No emails found.</li>}
              {next && <li><Button size="sm" variant="ghost" disabled={busy} onClick={() => search(next)}>More</Button></li>}
            </ul>
          )}
        </div>
      ) : (
        <div className="stack" style={{ gap: 10 }} data-testid="email-convert">
          <div className="email-summary">
            <div><b>{msg.subject}</b></div>
            <div className="muted" style={{ fontSize: 12.5 }}>{msg.from} · {when(msg.receivedAt)}</div>
            {msg.link && <a href={msg.link} target="_blank" rel="noreferrer" style={{ fontSize: 12.5 }}><ExternalLink size={12} /> Open in {msg.provider === 'google' ? 'Gmail' : 'Outlook'}</a>}
          </div>
          <Segmented label="Make it a" value={c.target} onChange={(t) => set({ target: t, date: t === 'event' ? c.date ?? dateKey(msg.receivedAt) : c.target === 'event' ? undefined : c.date })}
            options={(['task', 'note', 'event'] as EmailTarget[]).map((t) => ({ value: t, label: TARGET_LABEL[t] }))} />
          <Field label="Title"><TextInput value={c.title} onChange={(e) => set({ title: e.target.value })} maxLength={c.target === 'note' ? 200 : 300} aria-label="Title" /></Field>

          {c.target === 'task' && <Field label="Due date (optional)"><TextInput type="date" value={c.date ?? ''} onChange={(e) => set({ date: e.target.value || undefined })} aria-label="Due date" /></Field>}
          {c.target === 'event' && (
            <div className="row wrap" style={{ gap: 8 }}>
              <Field label="Day"><TextInput type="date" value={c.date ?? ''} onChange={(e) => set({ date: e.target.value })} aria-label="Event day" /></Field>
              <Field label="Start (empty = all day)"><TextInput type="time" value={c.startTime ?? ''} onChange={(e) => set({ startTime: e.target.value || undefined })} aria-label="Start time" /></Field>
              {c.startTime && <Field label="End"><TextInput type="time" value={c.endTime ?? ''} onChange={(e) => set({ endTime: e.target.value || undefined })} aria-label="End time" /></Field>}
            </div>
          )}
          {(c.target === 'task' || c.target === 'note') && (
            <Field label={c.target === 'note' ? 'Goal' : 'Goal (optional)'}><select className="input" aria-label="Goal" value={c.goalId ?? ''} onChange={(e) => set({ goalId: e.target.value || undefined })}>
              <option value="">{c.target === 'note' ? 'No goal (plain note)' : 'None'}</option>
              {goals.map((g) => <option key={g.id} value={g.id}>{g.title}</option>)}
            </select></Field>
          )}

          <fieldset className="email-copy">
            <legend>Copy into it</legend>
            <label><input type="checkbox" checked={c.includeSender} onChange={(e) => set({ includeSender: e.target.checked })} /> Sender</label>
            <label><input type="checkbox" checked={c.includeDate} onChange={(e) => set({ includeDate: e.target.checked })} /> Date received</label>
            <label><input type="checkbox" checked={c.includeLink} disabled={!msg.link} onChange={(e) => set({ includeLink: e.target.checked })} /> Link to the email</label>
            <label><input type="checkbox" checked={withText} onChange={(e) => { setWithText(e.target.checked); if (e.target.checked && !c.body) set({ body: msg.bodyText.slice(0, TEXT_LIMIT[c.target]) }); }} /> Message text (you can trim it)</label>
          </fieldset>
          {withText && (
            <Field label={`Message text${msg.truncated ? ' (long email: only the start is shown)' : ''}`}>
              <textarea className="input" rows={7} value={c.body} maxLength={TEXT_LIMIT[c.target]} onChange={(e) => set({ body: e.target.value })} aria-label="Message text to copy" />
            </Field>
          )}
          <details className="muted" style={{ fontSize: 12.5 }}>
            <summary>Preview what will be saved</summary>
            <pre className="email-preview">{composeText(msg, { ...c, body: withText ? c.body : '' }) || '(only the title)'}</pre>
          </details>
          {error && <p className="error-text" role="alert">{error}</p>}
        </div>
      )}
    </Modal>
  );
}
