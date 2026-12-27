import { Bell, CalendarDays, ExternalLink, MapPin, Paperclip, Pencil, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { CalItem } from '@shared/logic/calendar';
import { api } from '../../api';
import { toast } from '../../components/Toast';
import { Button, CheckButton, Modal, cx } from '../../components/ui';
import { useData, useDispatch } from '../../store/useAppStore';
import { reminderLabel } from './EventForm';
import { LinkedNotes } from '../NotesPage';
import { CopyToCalendar, ExternalActions, ExternalDetails, PROVIDER_NAME } from './ExternalEvent';
import { colorProps, describeInZone, describeWhen, itemColor, useEventCategories } from './shared';

const SOURCE_LABEL = { internal: 'Event', task: 'Task', goal: 'Goal deadline', milestone: 'Milestone', habit: 'Habit', external: 'Synced event' } as const;

export function EventDetailModal({ item, tz, onClose, onEdit }: { item: CalItem; tz: string; onClose: () => void; onEdit: (it: CalItem) => void }) {
  const dispatch = useDispatch();
  const data = useData();
  const cats = useEventCategories();
  const [askScope, setAskScope] = useState(false);
  const e = item.event;
  const cp = colorProps(itemColor(item, cats.byId));
  const cat = e ? cats.byId.get(e.categoryId) : undefined;
  const task = item.source === 'task' ? data.tasks.find((t) => t.id === item.refId) : e?.taskId ? data.tasks.find((t) => t.id === e.taskId) : undefined;
  const goal = item.goalId ? data.goals.find((g) => g.id === item.goalId) : undefined;
  const habit = item.source === 'habit' ? data.habits.find((h) => h.id === item.refId) : undefined;
  const inZone = e && e.timeZone !== tz ? describeInZone(e, item.startMs) : '';

  const deleteEvent = (scope: 'one' | 'all') => {
    if (!e) return;
    if (scope === 'one' && item.recurring) {
      dispatch({ type: 'event/skipOccurrence', id: e.id, date: item.occurrenceDate! });
      toast('Deleted this occurrence', { actionLabel: 'Undo', onAction: () => dispatch({ type: 'event/unskipOccurrence', id: e.id, date: item.occurrenceDate! }), duration: 7000 });
    } else {
      dispatch({ type: 'event/delete', id: e.id });
      toast(`“${e.title}” deleted`, { actionLabel: 'Undo', onAction: () => dispatch({ type: 'event/restore', id: e.id }), duration: 7000 });
    }
    onClose();
  };

  return (
    <Modal open small onClose={onClose} title={<span className="row" style={{ gap: 8 }}><span className={cx('cal-dot', cp.className)} style={cp.style} /> {item.title}</span>}
      footer={e ? <>
        {askScope ? <>
          <Button variant="ghost" onClick={() => setAskScope(false)}>Cancel</Button>
          <Button variant="danger" onClick={() => deleteEvent('one')}>This occurrence</Button>
          <Button variant="danger" onClick={() => deleteEvent('all')}>All events</Button>
        </> : <>
          <Button variant="ghost" onClick={() => (item.recurring ? setAskScope(true) : deleteEvent('all'))}><Trash2 size={15} /> Delete</Button>
          <Button onClick={() => onEdit(item)}><Pencil size={15} /> Edit</Button>
        </>}
      </> : item.external ? <ExternalActions x={item.external} onDone={onClose} /> : <Button onClick={onClose}>Close</Button>}>
      <div className="stack event-detail" style={{ gap: 10 }}>
        <div className="item-meta">
          <span className="chip">{item.external ? PROVIDER_NAME[item.external.source_provider] : SOURCE_LABEL[item.source]}</span>
          {item.external?.calendar_name && <span className="chip">{item.external.calendar_name}</span>}
          {item.external && item.external.status && item.external.status !== 'confirmed' && <span className={cx('chip', `st-${item.external.status}`)}>{item.external.status}</span>}
          {cat && <span className={cx('chip', colorProps(cat.color).className)} style={colorProps(cat.color).style}>{cat.icon} {cat.name}</span>}
          {e && <span className={cx('chip', `st-${e.status}`)}>{e.status}</span>}
          {item.recurring && <span className="chip">Repeats {e?.recurrence?.interval && e.recurrence.interval > 1 ? `every ${e.recurrence.interval} ` : ''}{e?.recurrence?.freq}</span>}
        </div>
        <div><CalendarDays size={14} style={{ verticalAlign: -2 }} /> {describeWhen(item, tz)}</div>
        {inZone && <div className="muted" style={{ fontSize: 13 }}>{inZone}</div>}
        {e?.location && <div><MapPin size={14} style={{ verticalAlign: -2 }} /> {e.location}</div>}
        {e && e.reminders.length > 0 && <div className="muted" style={{ fontSize: 13 }}><Bell size={13} aria-hidden /> {e.reminders.map((r) => reminderLabel(r.minutesBefore)).join(', ')}</div>}
        {e?.notes && <div className="event-notes">{e.notes}</div>}
        {e && e.documents.length > 0 && (
          <div>
            <div className="field-label">Related documents</div>
            {e.documents.map((d) => (
              <div key={d.id} className="row">
                <Paperclip size={13} aria-hidden /> {d.url
                  ? <button type="button" className="link-button" onClick={() => api.app.openDocument(d.url!).then((r) => { if (!r.ok) toast(r.error ?? 'Could not open'); })}>{d.title} <ExternalLink size={12} /></button>
                  : <span>{d.title}</span>}
                {d.note && <span className="muted"> · {d.note}</span>}
              </div>
            ))}
          </div>
        )}

        {task && (
          <div className="list-item compact">
            <CheckButton checked={task.completed} onChange={() => dispatch({ type: 'task/toggle', id: task.id })} label={task.completed ? `Mark “${task.title}” as not done` : `Complete “${task.title}”`} />
            <div className="grow"><div className="item-title">{task.title}</div><div className="item-meta">Task{task.dueDate ? ` · due ${task.dueDate}` : ''}</div></div>
            <Link to="/tasks" className="btn btn-ghost btn-sm" onClick={onClose}>To-do</Link>
          </div>
        )}
        {item.source === 'task' && !task && <p className="muted">This task no longer exists.</p>}
        {goal && <Link to={`/goals/${goal.id}`} className="btn btn-soft btn-sm" onClick={onClose}>Open goal “{goal.title}”</Link>}
        {habit && (
          <div className="list-item compact">
            <CheckButton checked={habit.checkIns.includes(item.startKey)} onChange={() => dispatch({ type: 'habit/toggleCheckIn', id: habit.id, date: item.startKey })} label={`Check in ${habit.name} for ${item.startKey}`} />
            <div className="grow"><div className="item-title">{habit.name}</div><div className="item-meta">Habit · {item.startKey}</div></div>
          </div>
        )}
        {item.external && <ExternalDetails x={item.external} />}
        {e && <CopyToCalendar e={e} />}
        {e && <LinkedNotes type="event" id={e.id} />}
        {(item.source === 'task' || item.source === 'habit' || item.source === 'goal' || item.source === 'milestone') && (
          <p className="muted" style={{ fontSize: 12.5 }}>Shown from your {SOURCE_LABEL[item.source].toLowerCase()}s. Changes here update the original; the calendar never keeps a copy.</p>
        )}
      </div>
    </Modal>
  );
}
