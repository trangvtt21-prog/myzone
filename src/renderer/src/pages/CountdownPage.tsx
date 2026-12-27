import { CalendarDays, ImagePlus, Pencil, Pin, PinOff, Plus, Target, Trash2, X } from 'lucide-react';
import { nanoid } from 'nanoid';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { eventOccurrences, wallAt } from '@shared/logic/calendar';
import { countdownTarget, sortCountdowns, timePassed } from '@shared/logic/countdowns';
import { goalStanding } from '@shared/logic/growth';
import { addDaysKey, parseWall, wallToInstant } from '@shared/logic/tz';
import { COUNTDOWN_ART } from '@shared/schema';
import type { Countdown, CountdownArt, Goal, PastelColor } from '@shared/types';
import { TimeLeft } from '../components/Countdown';
import { Emo } from '../components/Emo';
import { toast } from '../components/Toast';
import { Button, ColorPicker, EmptyState, Card, Field, IconButton, Modal, ProgressBar, Segmented, cx, tint } from '../components/ui';
import { useGrowthCtx, useNow } from '../hooks/useNow';
import { useOpenParam } from '../hooks/useOpenParam';
import { CountdownEmptyArt, CountdownScene } from '../illustrations/cosmos';
import { smallPicture } from '../lib/picture';
import { useData, useDispatch } from '../store/useAppStore';

const ART_LABEL: Record<CountdownArt, string> = { galaxy: 'Galaxy', planet: 'Planet', moon: 'Moon', orbit: 'Orbit', constellation: 'Stars' };
const fmt = (iso: string, tz: string) => new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: tz });
type Entry = { kind: 'own' | 'event'; key: string; item: Countdown; target: string } | { kind: 'goal'; key: string; goal: Goal; target: string };
type Show = 'all' | 'own' | 'goal' | 'event';

export function CountdownPage() {
  const data = useData();
  const ctx = useGrowthCtx();
  const now = useNow();
  const [show, setShow] = useState<Show>('all');
  const [editing, setEditing] = useState<Countdown | 'new' | null>(null);
  useOpenParam('new', () => setEditing('new'));

  const own: Entry[] = sortCountdowns(data.countdowns.map((c) => ({ ...c, target: countdownTarget(c, data, ctx.tz, ctx.today) })), now)
    .map((item) => ({ kind: item.eventId ? 'event' : 'own', key: item.id, item, target: item.target }));
  const goals: Entry[] = data.goals.filter((g) => !g.deletedAt && g.status === 'active').map((goal) => ({ kind: 'goal', key: goal.id, goal, target: goal.deadline }));
  const pinned = (e: Entry) => e.kind !== 'goal' && e.item.pinned;
  const past = (e: Entry) => Date.parse(e.target) <= now;
  const list = [...own, ...goals].filter((e) => show === 'all' || e.kind === show)
    .sort((a, b) => Number(past(a)) - Number(past(b)) || Number(pinned(b)) - Number(pinned(a)) || a.target.localeCompare(b.target));

  return (
    <div className="page">
      <div className="page-header">
        <div><h1>Countdown <Emo /></h1><p>What you are looking forward to, and how far away it is.</p></div>
        <div className="row wrap">
          <Segmented label="Show" value={show} onChange={setShow} options={[{ value: 'all', label: 'All' }, { value: 'own', label: 'Mine' }, { value: 'goal', label: 'Goals' }, { value: 'event', label: 'Events' }]} />
          <Button onClick={() => setEditing('new')}><Plus size={16} /> New countdown</Button>
        </div>
      </div>
      {list.length === 0 ? (
        <Card><EmptyState art={<CountdownEmptyArt />} title="Nothing to count down to" text="Add a trip, an exam or a birthday. Goals with a deadline show up here by themselves." action={<Button onClick={() => setEditing('new')}><Plus size={16} /> New countdown</Button>} /></Card>
      ) : (
        <div className="countdown-grid">{list.map((e, i) => <CountdownCard key={e.key} entry={e} featured={i === 0} now={now} onEdit={setEditing} />)}</div>
      )}
      {editing && <CountdownForm item={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function CountdownCard({ entry: e, featured, now, onEdit }: { entry: Entry; featured: boolean; now: number; onEdit: (c: Countdown) => void }) {
  const data = useData();
  const ctx = useGrowthCtx();
  const dispatch = useDispatch();
  const goal = e.kind === 'goal';
  const color = goal ? e.goal.color : e.item.color;
  const progress = goal ? goalStanding(e.goal, data, ctx).percent ?? 0 : timePassed(e.item, now);
  const remove = (c: Countdown) => {
    dispatch({ type: 'countdown/delete', id: c.id });
    toast('Countdown deleted', { actionLabel: 'Undo', onAction: () => dispatch({ type: 'countdown/restore', id: c.id }), duration: 7000 });
  };
  const cover = goal ? undefined : e.item.cover;
  return (
    <article className={cx('card countdown-card', featured && 'featured', cover && 'has-cover', tint(color))} data-goal-id={goal ? e.goal.id : undefined} aria-label={goal ? e.goal.title : e.item.title}>
      <div className="countdown-scene" aria-hidden="true">{cover ? <img src={cover} alt="" /> : <CountdownScene art={goal ? 'orbit' : e.item.art} />}</div>
      <div className="countdown-body">
        <span className="chip">{goal ? <><Target size={12} aria-hidden /> Goal</> : e.kind === 'event' ? <><CalendarDays size={12} aria-hidden /> Event</> : 'Countdown'}{!goal && e.item.pinned && <Pin size={11} aria-label="Pinned" />}</span>
        <h2>{goal ? <Link to={`/goals/${e.goal.id}`} className="goal-link">{e.goal.emoji} {e.goal.title}</Link> : <>{e.item.emoji} {e.item.title}</>}</h2>
        <p className="countdown-when">{fmt(e.target, ctx.tz)}</p>
        <TimeLeft target={e.target} color="lavender" size={featured ? 'lg' : 'md'} past={goal ? 'Deadline passed' : 'It has arrived'} />
        <div className="countdown-progress"><ProgressBar value={progress} color={color} small /><span>{Math.round(progress)}% {goal ? 'of the goal' : 'of the wait is over'}</span></div>
        {!goal && e.item.note && <p className="countdown-note">{e.item.note}</p>}
      </div>
      {!goal && <div className="countdown-actions">
        <IconButton small label={e.item.pinned ? 'Unpin' : 'Pin to the top'} onClick={() => dispatch({ type: 'countdown/update', id: e.item.id, patch: { pinned: !e.item.pinned } })}>{e.item.pinned ? <PinOff size={15} /> : <Pin size={15} />}</IconButton>
        <IconButton small label="Edit countdown" onClick={() => onEdit(e.item)}><Pencil size={15} /></IconButton>
        <IconButton small danger label="Delete countdown" onClick={() => remove(e.item)}><Trash2 size={15} /></IconButton>
      </div>}
    </article>
  );
}

function CountdownForm({ item, onClose }: { item: Countdown | null; onClose: () => void }) {
  const data = useData();
  const dispatch = useDispatch();
  const ctx = useGrowthCtx();
  const [type, setType] = useState<'own' | 'event'>(item?.eventId ? 'event' : 'own');
  const [title, setTitle] = useState(item?.title ?? '');
  const [note, setNote] = useState(item?.note ?? '');
  const [when, setWhen] = useState(item ? wallAt(Date.parse(item.target), ctx.tz) : `${addDaysKey(ctx.today, 30)}T09:00`);
  const [since, setSince] = useState(wallAt(item ? Date.parse(item.start) : Date.now(), ctx.tz));
  const [eventId, setEventId] = useState(item?.eventId ?? '');
  const [art, setArt] = useState<CountdownArt>(item?.art ?? 'galaxy');
  const [cover, setCover] = useState(item?.cover ?? '');
  const [color, setColor] = useState<PastelColor>(item?.color ?? 'pink');
  const [error, setError] = useState('');
  const file = useRef<HTMLInputElement>(null);
  // Events that still have a day to come, soonest first.
  const [events] = useState(() => {
    const seen = new Map<string, { id: string; title: string; day: string }>();
    for (const o of eventOccurrences(data.events, ctx.today, addDaysKey(ctx.today, 730), ctx.tz).sort((a, b) => a.startKey.localeCompare(b.startKey))) if (!seen.has(o.refId)) seen.set(o.refId, { id: o.refId, title: o.title, day: o.startKey });
    return [...seen.values()];
  });

  const pick = async (f?: File) => {
    if (!f) return;
    const url = await smallPicture(f);
    if (url) setCover(url); else setError('That file could not be read as a picture.');
  };
  const save = () => {
    const ev = type === 'event' ? data.events.find((x) => x.id === eventId) : undefined;
    if (type === 'event' && !ev) return setError('Choose an event.');
    const name = title.trim() || ev?.title || '';
    if (!name) return setError('Give the countdown a name.');
    if (type === 'own' && !when) return setError('Choose the date and time.');
    const start = new Date(wallToInstant(parseWall(since), ctx.tz)).toISOString();
    const now = new Date().toISOString();
    const base: Countdown = { id: item?.id ?? nanoid(), title: name, color, start, target: item?.target ?? now, art, pinned: item?.pinned ?? false, createdAt: item?.createdAt ?? now, updatedAt: now };
    const target = ev ? countdownTarget({ ...base, eventId: ev.id }, data, ctx.tz, ctx.today) : new Date(wallToInstant(parseWall(when), ctx.tz)).toISOString();
    if (target <= start) return setError('The date must be after the start.');
    if (item) dispatch({ type: 'countdown/update', id: item.id, patch: { title: name, note: note.trim() || null, color, start, target, art, cover: cover || null, eventId: ev?.id ?? null } });
    else dispatch({ type: 'countdown/add', countdown: { ...base, target, ...(note.trim() ? { note: note.trim() } : {}), ...(cover ? { cover } : {}), ...(ev ? { eventId: ev.id } : {}) } });
    toast(item ? 'Countdown updated' : 'Countdown started');
    onClose();
  };
  return (
    <Modal open onClose={onClose} title={item ? 'Edit countdown' : 'New countdown'} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={save}>{item ? 'Save' : 'Start countdown'}</Button></>}>
      <form className="form-grid" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <div className="full"><Segmented label="Count down to" value={type} onChange={setType} options={[{ value: 'own', label: 'A date' }, { value: 'event', label: 'A calendar event' }]} /></div>
        <Field label={type === 'event' ? 'Title (the event’s name if empty)' : 'Title'} className="full" htmlFor="cd-title"><input id="cd-title" className="input" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Trip to Đà Lạt" /></Field>
        {type === 'own' ? <Field label="Date and time" htmlFor="cd-when"><input id="cd-when" type="datetime-local" className="input" value={when} onChange={(e) => setWhen(e.target.value)} /></Field>
          : <Field label="Event" htmlFor="cd-event"><select id="cd-event" className="select" value={eventId} onChange={(e) => setEventId(e.target.value)}><option value="">{events.length ? 'Choose an event' : 'No upcoming events'}</option>{events.map((e) => <option key={e.id} value={e.id}>{e.title} ({e.day})</option>)}</select></Field>}
        <Field label="Counting since" htmlFor="cd-since"><input id="cd-since" type="datetime-local" className="input" value={since} onChange={(e) => e.target.value && setSince(e.target.value)} /></Field>
        <div className="field full"><span className="field-label">Picture</span>
          <div className="art-picker" role="radiogroup" aria-label="Picture">
            {COUNTDOWN_ART.map((a) => <button key={a} type="button" role="radio" aria-checked={!cover && art === a} className={cx('art-option', !cover && art === a && 'on')} onClick={() => { setArt(a); setCover(''); }}><span><CountdownScene art={a} /></span>{ART_LABEL[a]}</button>)}
            <button type="button" className={cx('art-option', cover && 'on')} onClick={() => file.current?.click()}><span>{cover ? <img src={cover} alt="" /> : <ImagePlus size={20} />}</span>Your own</button>
          </div>
          {cover && <Button size="sm" variant="ghost" onClick={() => setCover('')}><X size={14} /> Remove your picture</Button>}
          <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
        </div>
        <div className="field full"><span className="field-label">Color</span><ColorPicker value={color} onChange={setColor} /></div>
        <Field label="Note (optional)" className="full" htmlFor="cd-note"><textarea id="cd-note" className="textarea" maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        {error && <p className="error-text full" role="alert">{error}</p>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
