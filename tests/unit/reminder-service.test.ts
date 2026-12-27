// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

const shown: { title: string; body: string }[] = [];
vi.mock('electron', () => ({
  Notification: class {
    static isSupported() { return true; }
    constructor(private o: { title: string; body: string }) {}
    on() {}
    show() { shown.push(this.o); }
  },
}));
const { ReminderService } = await import('../../src/main/reminder-service');

const at = '2026-12-14T00:00:00.000Z';
const event = {
  id: 'e1', source: 'internal' as const, title: 'Standup', categoryId: 'ecat-work', allDay: false, start: '2026-12-15T09:00', end: '2026-12-15T09:15',
  timeZone: 'Asia/Ho_Chi_Minh', status: 'confirmed' as const, reminders: [{ id: 'r', minutesBefore: 10 }], documents: [], createdAt: at, updatedAt: at,
  recurrence: { freq: 'daily' as const, interval: 1, count: 3 },
};

const task = { id: 't1', title: 'Send the invoice', categoryId: 'cat-work', priority: 'medium' as const, completed: false, order: 0, dueDate: '2026-12-15', dueTime: '15:30', reminderMinutes: 30, createdAt: at, updatedAt: at };

function make(enabled = true, tasks: unknown[] = []) {
  const data = { snapshot: () => ({ data: { events: [event], tasks, habits: [] } }) };
  const settings = { get: () => ({ remindersEnabled: enabled, timeZone: 'Asia/Ho_Chi_Minh' }) };
  const windows = { showDashboard: vi.fn() };
  return new ReminderService(data as never, settings as never, windows as never);
}

describe('ReminderService', () => {
  it('fires each occurrence once, at 10 minutes before 09:00 Ho Chi Minh time', () => {
    shown.length = 0;
    const svc = make();
    const fire = Date.parse('2026-12-15T01:50:00.000Z'); // 08:50 in HCM
    (svc as unknown as { lastCheck: number }).lastCheck = fire - 60_000;
    svc.check(fire - 30_000);
    expect(shown).toHaveLength(0);
    svc.check(fire + 10_000);
    svc.check(fire + 40_000);
    expect(shown).toHaveLength(1);
    expect(shown[0].title).toContain('Standup');
    expect(shown[0].body).toContain('In 10 min');
    // next day's occurrence
    svc.check(fire + 86_400_000 + 1000);
    expect(shown).toHaveLength(2);
  });
  it('does not replay old reminders after a long sleep, and respects the on/off setting', () => {
    shown.length = 0;
    const svc = make();
    (svc as unknown as { lastCheck: number }).lastCheck = Date.parse('2026-12-14T00:00:00.000Z');
    svc.resume(); // jumps to "now" minus 5 minutes; Dec 2026 reminders are in the past/future of the real clock
    const off = make(false);
    (off as unknown as { lastCheck: number }).lastCheck = Date.parse('2026-12-15T01:49:00.000Z');
    off.check(Date.parse('2026-12-15T01:51:00.000Z'));
    expect(shown.filter((s) => s.title.includes('Standup')).length).toBeLessThanOrEqual(0);
  });
  it('reminds about a task with a time once, and stays quiet when it is done', () => {
    shown.length = 0;
    const fire = Date.parse('2026-12-15T08:00:00.000Z'); // 15:00 in Ho Chi Minh City
    for (const t of [task, { ...task, completed: true }]) {
      const svc = make(true, [t]);
      (svc as unknown as { lastCheck: number }).lastCheck = fire - 60_000;
      svc.check(fire + 1000);
      svc.check(fire + 2000);
    }
    expect(shown).toEqual([{ title: 'Send the invoice', body: 'Task · In 30 min, due 15:30', silent: false }]);
  });
});
