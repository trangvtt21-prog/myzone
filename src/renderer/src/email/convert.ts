// Turning one email into a task, a goal note or a calendar event. The user picks
// the target and exactly which details are copied; nothing else from the message
// is kept. The new item remembers the provider's message id and a link back.
import { nanoid } from 'nanoid';
import type { ActionInput, AppData, CalendarEvent } from '@shared/types';
import type { MailMessage } from '@shared/ipc';
import { FALLBACK_CATEGORY_ID } from '@shared/defaults';
import { nextOrder } from '@shared/logic/tasks';
import { addDaysKey } from '@shared/logic/tz';
import { newNote, newTask } from '../factories';

export type EmailTarget = 'task' | 'note' | 'event';

export interface EmailChoices {
  target: EmailTarget;
  title: string;
  includeSender: boolean;
  includeDate: boolean;
  includeLink: boolean;
  /** the part of the message text the user kept ('' = none) */
  body: string;
  /** task: optional due date; event: the day (YYYY-MM-DD) */
  date?: string;
  /** event: HH:mm, or empty for all day */
  startTime?: string;
  endTime?: string;
  /** task: belongs to this goal; note: a goal note for this goal */
  goalId?: string;
}

export const TEXT_LIMIT: Record<EmailTarget, number> = { task: 4000, note: 100_000, event: 20_000 };

export function defaultChoices(msg: MailMessage, target: EmailTarget = 'task'): EmailChoices {
  return { target, title: msg.subject.slice(0, 200), includeSender: true, includeDate: true, includeLink: true, body: '' };
}

export function emailSource(msg: MailMessage, choices: Pick<EmailChoices, 'includeLink'>, now: string) {
  return {
    provider: msg.provider,
    messageId: msg.id,
    ...(msg.threadId ? { threadId: msg.threadId.slice(0, 500) } : {}),
    ...(choices.includeLink && msg.link && /^https:\/\//.test(msg.link) ? { link: msg.link } : {}),
    importedAt: now,
  };
}

/** The text that goes into the new item: only the parts the user ticked. */
export function composeText(msg: MailMessage, c: EmailChoices, fmtDate: (iso: string) => string = (iso) => new Date(iso).toLocaleString()): string {
  const lines: string[] = [];
  if (c.includeSender && msg.from) lines.push(`From: ${msg.from}`);
  if (c.includeDate) lines.push(`Received: ${fmtDate(msg.receivedAt)}`);
  if (c.includeLink && msg.link) lines.push(`Email: ${msg.link}`);
  const body = c.body.trim();
  const out = [lines.join('\n'), body].filter(Boolean).join('\n\n');
  return out.slice(0, TEXT_LIMIT[c.target]);
}

export interface BuildContext {
  data: AppData;
  /** calendar time zone */
  tz: string;
  eventCategoryId: string;
  now?: string;
  fmtDate?: (iso: string) => string;
}

/** The single change that creates the new item. Throws a friendly message when something is missing. */
export function buildFromEmail(msg: MailMessage, c: EmailChoices, ctx: BuildContext): ActionInput {
  const now = ctx.now ?? new Date().toISOString();
  const title = c.title.trim().slice(0, c.target === 'note' ? 200 : 300);
  if (!title) throw new Error('Please give it a title.');
  const text = composeText(msg, c, ctx.fmtDate);
  const sourceEmail = emailSource(msg, c, now);
  const goal = c.goalId ? ctx.data.goals.find((g) => g.id === c.goalId && !g.deletedAt) : undefined;
  if (c.goalId && !goal) throw new Error('That goal was not found.');

  if (c.target === 'task') {
    if (c.date && !/^\d{4}-\d{2}-\d{2}$/.test(c.date)) throw new Error('Check the due date.');
    const task = newTask({
      title, categoryId: ctx.data.categories[0]?.id ?? FALLBACK_CATEGORY_ID, order: nextOrder(ctx.data.tasks),
      ...(text ? { notes: text } : {}), ...(c.date ? { dueDate: c.date } : {}), ...(goal ? { goalId: goal.id } : {}), sourceEmail,
    });
    return { type: 'task/add', task };
  }

  if (c.target === 'note') {
    const note = newNote({
      title, content: text, text, format: 'plain', tags: ['email'], color: 'blue',
      links: goal ? [{ type: 'goal', id: goal.id }] : [], sourceEmail,
    });
    return { type: 'note/add', note };
  }

  const day = c.date ?? '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('Pick the day of the event.');
  const timed = !!c.startTime;
  if (timed && (!/^\d{2}:\d{2}$/.test(c.startTime!) || (c.endTime && !/^\d{2}:\d{2}$/.test(c.endTime)))) throw new Error('Check the times.');
  let end = day;
  if (timed) {
    const endTime = c.endTime || addHour(c.startTime!);
    end = endTime > c.startTime! ? `${day}T${endTime}` : `${addDaysKey(day, 1)}T${endTime}`;
  }
  const event: CalendarEvent = {
    id: nanoid(), source: 'internal', title, allDay: !timed, start: timed ? `${day}T${c.startTime}` : day, end,
    timeZone: ctx.tz, categoryId: ctx.eventCategoryId, status: 'confirmed', reminders: [], documents: [],
    ...(text ? { notes: text } : {}), ...(goal ? { goalId: goal.id } : {}), sourceEmail, createdAt: now, updatedAt: now,
  };
  return { type: 'event/add', event };
}

function addHour(hhmm: string) {
  const [h, m] = hhmm.split(':').map(Number);
  const t = Math.min(h * 60 + m + 60, 23 * 60 + 59);
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}
