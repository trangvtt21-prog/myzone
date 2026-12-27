// Fires Windows notifications for calendar event reminders.
import { Notification } from 'electron';
import { remindersBetween, type DueReminder } from '@shared/logic/calendar';
import type { DataService } from './data-service';
import type { SettingsService } from './settings-service';
import type { WindowManager } from './windows';

const TICK_MS = 30_000;
/** On start (or after sleep) only reminders from the last few minutes are shown, not a backlog. */
const CATCH_UP_MS = 5 * 60_000;

export class ReminderService {
  private timer: NodeJS.Timeout | null = null;
  private lastCheck = Date.now() - CATCH_UP_MS;
  private fired = new Set<string>();

  constructor(private data: DataService, private settings: SettingsService, private windows: WindowManager) {}

  start() {
    this.check();
    this.timer = setInterval(() => this.check(), TICK_MS);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
  }

  /** After waking from sleep, skip anything older than the catch-up window. */
  resume() {
    this.lastCheck = Math.max(this.lastCheck, Date.now() - CATCH_UP_MS);
    this.check();
  }

  check(now = Date.now()) {
    const from = this.lastCheck;
    this.lastCheck = now;
    if (!this.settings.get('calendar').remindersEnabled) return;
    for (const r of remindersBetween(this.data.snapshot().data.events, from, now + 1)) {
      if (this.fired.has(r.key)) continue;
      this.fired.add(r.key);
      this.show(r);
    }
    if (this.fired.size > 5000) this.fired = new Set([...this.fired].slice(-1000));
  }

  private show(r: DueReminder) {
    if (!Notification.isSupported()) return;
    const tz = this.settings.get('calendar').timeZone;
    const when = r.event.allDay ? 'All day' : new Intl.DateTimeFormat(undefined, { timeZone: tz, hour: 'numeric', minute: '2-digit', weekday: 'short' }).format(new Date(r.startMs));
    const lead = r.minutesBefore === 0 ? 'Starting now' : r.minutesBefore < 60 ? `In ${r.minutesBefore} min` : r.minutesBefore % 1440 === 0 ? `In ${r.minutesBefore / 1440} day(s)` : `In ${Math.round(r.minutesBefore / 60)} h`;
    const n = new Notification({ title: `📅 ${r.event.title}`, body: `${lead} · ${when}${r.event.location ? ` · ${r.event.location}` : ''}`, silent: false });
    n.on('click', () => this.windows.showDashboard('/calendar'));
    n.show();
  }
}
