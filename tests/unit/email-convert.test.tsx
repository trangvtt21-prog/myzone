// Phase 7B: converting one chosen email into a task, goal note or calendar event.
// The user picks what is copied; the provider message id and link are kept.
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { applyAction } from '@shared/actions';
import { createEmptyData } from '@shared/defaults';
import { actionSchema } from '@shared/schema';
import type { MailMessage } from '@shared/ipc';
import type { Action, AppData } from '@shared/types';
import { buildFromEmail, composeText, defaultChoices } from '@/email/convert';

const msg: MailMessage = {
  provider: 'google', connectionId: 'c1', id: '18c2f0a9b7e', threadId: '18c2f0a9b7e', from: 'Anna Tran <anna@example.test>', to: 'chang@example.test',
  subject: 'Invoice for December', receivedAt: '2026-12-14T02:00:00.000Z', bodyText: 'Please pay invoice #42 by Friday.\nPRIVATE-DETAIL', truncated: false,
  link: 'https://mail.google.com/mail/u/0/#all/18c2f0a9b7e',
};
const NOW = '2026-12-14T05:00:00.000Z';
const fmt = (iso: string) => iso.slice(0, 16).replace('T', ' ');

function apply(data: AppData, a: ReturnType<typeof buildFromEmail>) {
  const full = { ...a, at: NOW } as Action;
  const p = actionSchema.safeParse(full);
  if (!p.success) throw new Error(p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  return applyAction(data, p.data as Action);
}

function withGoal(): AppData {
  const d = createEmptyData();
  return { ...d, goals: [{ id: 'g1', title: 'Pay off debts', color: 'mint', startDate: '2026-01-01', deadline: '2026-12-31', progressMode: 'manual', progress: 0, milestones: [], status: 'active', pinnedToWidget: false, createdAt: NOW, updatedAt: NOW, categoryId: d.goalCategories[0]?.id ?? 'gc', priority: 'medium', order: 0 } as unknown as AppData['goals'][number]] };
}

describe('buildFromEmail', () => {
  it('task: only the chosen details, provider id and link kept, valid for the store', () => {
    const data = withGoal();
    const a = buildFromEmail(msg, { ...defaultChoices(msg), includeDate: false, body: 'Please pay invoice #42 by Friday.', date: '2026-12-19', goalId: 'g1' }, { data, tz: 'Asia/Ho_Chi_Minh', eventCategoryId: 'ecat-personal', now: NOW, fmtDate: fmt });
    const next = apply(data, a);
    const task = next.tasks.at(-1)!;
    expect(task).toMatchObject({ title: 'Invoice for December', dueDate: '2026-12-19', goalId: 'g1', completed: false });
    expect(task.notes).toBe('From: Anna Tran <anna@example.test>\nEmail: https://mail.google.com/mail/u/0/#all/18c2f0a9b7e\n\nPlease pay invoice #42 by Friday.');
    expect(task.notes).not.toMatch(/PRIVATE-DETAIL|Received/);
    expect(task.sourceEmail).toEqual({ provider: 'google', messageId: '18c2f0a9b7e', threadId: '18c2f0a9b7e', link: msg.link, importedAt: NOW });
  });

  it('nothing ticked: just the title and the source id (no link when the link is unticked)', () => {
    const data = createEmptyData();
    const c = { ...defaultChoices(msg), includeSender: false, includeDate: false, includeLink: false, body: '' };
    expect(composeText(msg, c, fmt)).toBe('');
    const next = apply(data, buildFromEmail(msg, c, { data, tz: 'UTC', eventCategoryId: 'ecat-personal', now: NOW }));
    const task = next.tasks.at(-1)!;
    expect(task.notes).toBeUndefined();
    expect(task.sourceEmail).toEqual({ provider: 'google', messageId: msg.id, threadId: msg.threadId, importedAt: NOW });
  });

  it('goal note: linked to the goal, tagged, text limited to what was kept', () => {
    const data = withGoal();
    const a = buildFromEmail({ ...msg, provider: 'microsoft', link: 'https://outlook.office365.com/owa/?ItemID=AAMk1' }, { ...defaultChoices(msg, 'note'), body: 'Please pay invoice #42 by Friday.', goalId: 'g1' }, { data, tz: 'UTC', eventCategoryId: 'ecat-personal', now: NOW, fmtDate: fmt });
    const note = apply(data, a).notes.at(-1)!;
    expect(note).toMatchObject({ title: 'Invoice for December', format: 'plain', tags: ['email'], links: [{ type: 'goal', id: 'g1' }] });
    expect(note.content).toBe('From: Anna Tran <anna@example.test>\nReceived: 2026-12-14 02:00\nEmail: https://outlook.office365.com/owa/?ItemID=AAMk1\n\nPlease pay invoice #42 by Friday.');
    expect(note.sourceEmail).toMatchObject({ provider: 'microsoft', messageId: msg.id, link: 'https://outlook.office365.com/owa/?ItemID=AAMk1' });
  });

  it('calendar event: all-day or timed in the calendar time zone; internal source with the email reference', () => {
    const data = createEmptyData();
    const ctx = { data, tz: 'Asia/Ho_Chi_Minh', eventCategoryId: data.eventCategories[0].id, now: NOW, fmtDate: fmt };
    const allDay = apply(data, buildFromEmail(msg, { ...defaultChoices(msg, 'event'), date: '2026-12-19', includeSender: false }, ctx)).events.at(-1)!;
    expect(allDay).toMatchObject({ source: 'internal', allDay: true, start: '2026-12-19', end: '2026-12-19', timeZone: 'Asia/Ho_Chi_Minh', status: 'confirmed' });
    expect(allDay.sourceEmail).toMatchObject({ messageId: msg.id });
    const timed = apply(data, buildFromEmail(msg, { ...defaultChoices(msg, 'event'), date: '2026-12-19', startTime: '14:30' }, ctx)).events.at(-1)!;
    expect(timed).toMatchObject({ allDay: false, start: '2026-12-19T14:30', end: '2026-12-19T15:30' });
    const late = apply(data, buildFromEmail(msg, { ...defaultChoices(msg, 'event'), date: '2026-12-19', startTime: '23:00', endTime: '01:00' }, ctx)).events.at(-1)!;
    expect(late).toMatchObject({ start: '2026-12-19T23:00', end: '2026-12-20T01:00' });
    expect(() => buildFromEmail(msg, { ...defaultChoices(msg, 'event') }, ctx)).toThrow(/Pick the day/);
    expect(() => buildFromEmail(msg, { ...defaultChoices(msg), title: '  ' }, ctx)).toThrow(/title/);
    expect(() => buildFromEmail(msg, { ...defaultChoices(msg), goalId: 'missing' }, ctx)).toThrow(/goal/);
  });

  it('long text is cut to what each item can hold', () => {
    const data = createEmptyData();
    const body = 'x'.repeat(9000);
    const t = apply(data, buildFromEmail(msg, { ...defaultChoices(msg), body }, { data, tz: 'UTC', eventCategoryId: 'ecat-personal', now: NOW }));
    expect(t.tasks.at(-1)!.notes!.length).toBe(4000);
  });
});

describe('From email dialog', () => {
  beforeEach(() => { localStorage.clear(); window.location.hash = '#/tasks'; });

  it('lists only after a search, reads one picked message, and creates a task with the chosen parts', async () => {
    const { api } = await import('@/api');
    const calls: string[] = [];
    api.mail = {
      status: async () => ({ available: true, providers: { google: { configured: true, backendReady: true }, microsoft: { configured: false, backendReady: true } }, connections: [{ id: 'c1', provider: 'google', email: 'chang@gmail.test', needsReconnect: false, connectedAt: NOW }], secureStorage: 'os-encrypted' }),
      onStatus: () => () => undefined,
      connect: async () => ({ ok: false, error: 'n/a' }),
      disconnect: async () => ({ ok: true, revoked: true }),
      search: async (_id, q) => { calls.push(`search:${q}`); return { ok: true, items: [{ id: msg.id, from: msg.from, subject: msg.subject, receivedAt: msg.receivedAt }] }; },
      open: async (_id, id) => { calls.push(`open:${id}`); return { ok: true, message: msg }; },
    };
    const { App } = await import('@/App');
    await act(async () => { render(<App />); });
    await act(async () => { fireEvent.click(await screen.findByTestId('from-email')); });
    expect(calls).toEqual([]); // nothing read just by opening the dialog
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Show recent/ })); });
    expect(calls).toEqual(['search:']);
    const list = screen.getByRole('list', { name: 'Emails' });
    expect(within(list).queryByText(/PRIVATE-DETAIL|Please pay/)).toBeNull(); // the list never shows message text
    await act(async () => { fireEvent.click(within(list).getByText('Invoice for December')); });
    expect(calls).toEqual(['search:', 'open:18c2f0a9b7e']);
    expect(screen.queryByLabelText('Message text to copy')).toBeNull(); // text is not shown or copied unless asked
    fireEvent.click(screen.getByLabelText('Date received'));
    fireEvent.click(screen.getByLabelText(/Message text/));
    const ta = screen.getByLabelText('Message text to copy') as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: 'Please pay invoice #42 by Friday.' } });
    await act(async () => { fireEvent.click(screen.getByTestId('email-create')); });
    const saved = JSON.parse(localStorage.getItem('myzone:data')!) as AppData;
    const task = saved.tasks.find((x) => x.title === 'Invoice for December')!;
    expect(task.notes).toBe('From: Anna Tran <anna@example.test>\nEmail: https://mail.google.com/mail/u/0/#all/18c2f0a9b7e\n\nPlease pay invoice #42 by Friday.');
    expect(task.sourceEmail).toMatchObject({ provider: 'google', messageId: '18c2f0a9b7e', link: msg.link });
    expect(JSON.stringify(saved)).not.toMatch(/PRIVATE-DETAIL/);
  });
});
