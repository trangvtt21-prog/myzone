// Google Calendar API v3. Read: calendarList + events (singleEvents, showDeleted)
// with syncToken for incremental sync; 410 Gone -> full sync. Writes only when
// the user asks, with If-Match so a newer Google version is never overwritten.
import { Http } from './http';
import { addDays, isDateKey, toUtcIso } from './dates';
import type { CalendarProvider, EventChanges, EventDraft, ExternalCalendar, FetchLike, NormalizedEvent, TokenSource } from './types';
import { ProviderError } from './types';

export const GOOGLE_API = 'https://www.googleapis.com/calendar/v3';
/** First sync looks this far back (later changes arrive through the sync token). */
export const GOOGLE_HISTORY_DAYS = 180;

interface GTime { date?: string; dateTime?: string; timeZone?: string }
interface GEvent {
  id: string; status?: string; summary?: string; description?: string; location?: string; start?: GTime; end?: GTime;
  etag?: string; updated?: string; htmlLink?: string; recurringEventId?: string;
}

const enc = encodeURIComponent;

export class GoogleCalendarProvider implements CalendarProvider {
  readonly id = 'google' as const;
  private http: Http;
  constructor(fetch: FetchLike, tokens: TokenSource, private now: () => Date = () => new Date(), sleep?: (ms: number) => Promise<void>) {
    this.http = new Http({ fetch, tokens, sleep });
  }

  async listCalendars(): Promise<ExternalCalendar[]> {
    const out: ExternalCalendar[] = [];
    let page: string | undefined;
    do {
      const { data } = await this.http.json<{ items?: { id: string; summary?: string; summaryOverride?: string; primary?: boolean; accessRole?: string; backgroundColor?: string; timeZone?: string }[]; nextPageToken?: string }>(
        'GET', `${GOOGLE_API}/users/me/calendarList?minAccessRole=reader&maxResults=250${page ? `&pageToken=${enc(page)}` : ''}`);
      for (const c of data.items ?? []) {
        out.push({ id: c.id, name: c.summaryOverride ?? c.summary ?? c.id, primary: !!c.primary, canEdit: c.accessRole === 'owner' || c.accessRole === 'writer', color: c.backgroundColor, timeZone: c.timeZone });
      }
      page = data.nextPageToken;
    } while (page);
    return out;
  }

  static normalize(calendarId: string, e: GEvent): NormalizedEvent | null {
    if (!e.start || !e.end) return null;
    const allDay = !!e.start.date;
    const start = allDay ? e.start.date! : toUtcIso(e.start.dateTime!);
    // Google all-day end dates are exclusive; ours are inclusive.
    const end = allDay ? addDays(e.end.date!, -1) : toUtcIso(e.end.dateTime!);
    return {
      providerEventId: e.id, calendarId, title: (e.summary ?? '(no title)').slice(0, 300), notes: e.description?.slice(0, 20000), location: e.location?.slice(0, 300),
      allDay, start, end: allDay && end < start ? start : end, timeZone: e.start.timeZone ?? e.end.timeZone ?? 'UTC',
      status: e.status === 'tentative' ? 'tentative' : e.status === 'cancelled' ? 'cancelled' : 'confirmed',
      etag: e.etag, updatedAt: e.updated ? toUtcIso(e.updated) : undefined, htmlLink: e.htmlLink, recurringEventId: e.recurringEventId,
    };
  }

  async changes(calendarId: string, cursor: string | null): Promise<EventChanges> {
    try {
      return await this.list(calendarId, cursor);
    } catch (err) {
      if (cursor && err instanceof ProviderError && err.expiredCursor) return this.list(calendarId, null);
      throw err;
    }
  }

  private async list(calendarId: string, cursor: string | null): Promise<EventChanges> {
    const upserts: NormalizedEvent[] = [];
    const removed: string[] = [];
    const base = `${GOOGLE_API}/calendars/${enc(calendarId)}/events?singleEvents=true&showDeleted=true&maxResults=250`;
    const first = cursor ? `${base}&syncToken=${enc(cursor)}` : `${base}&timeMin=${enc(new Date(this.now().getTime() - GOOGLE_HISTORY_DAYS * 86_400_000).toISOString())}`;
    let page: string | undefined;
    let next: string | undefined;
    do {
      const { data } = await this.http.json<{ items?: GEvent[]; nextPageToken?: string; nextSyncToken?: string }>('GET', page ? `${first}&pageToken=${enc(page)}` : first);
      for (const e of data.items ?? []) {
        if (e.status === 'cancelled') { removed.push(e.id); continue; }
        const n = GoogleCalendarProvider.normalize(calendarId, e);
        if (n) upserts.push(n);
      }
      page = data.nextPageToken;
      next = data.nextSyncToken;
    } while (page);
    if (!next) throw new ProviderError('Google did not return a sync token', 500);
    return { upserts, removed, cursor: next, full: cursor === null };
  }

  private body(d: EventDraft, tz?: string) {
    const time = (v: string, inclusiveEnd: boolean) => d.allDay ? { date: inclusiveEnd ? addDays(v, 1) : v } : { dateTime: v, timeZone: tz ?? d.timeZone };
    if (d.allDay && (!isDateKey(d.start) || !isDateKey(d.end))) throw new Error('All-day events need dates');
    return { summary: d.title, description: d.notes ?? '', location: d.location ?? '', start: time(d.start, false), end: time(d.end, true) };
  }

  async createEvent(calendarId: string, draft: EventDraft): Promise<NormalizedEvent> {
    const { data } = await this.http.json<GEvent>('POST', `${GOOGLE_API}/calendars/${enc(calendarId)}/events`, this.body(draft));
    return GoogleCalendarProvider.normalize(calendarId, data)!;
  }

  async updateEvent(calendarId: string, id: string, draft: EventDraft, etag?: string): Promise<NormalizedEvent> {
    const { data } = await this.http.json<GEvent>('PATCH', `${GOOGLE_API}/calendars/${enc(calendarId)}/events/${enc(id)}`, this.body(draft), etag ? { 'If-Match': etag } : {});
    return GoogleCalendarProvider.normalize(calendarId, data)!;
  }

  async deleteEvent(calendarId: string, id: string, etag?: string): Promise<void> {
    await this.http.json('DELETE', `${GOOGLE_API}/calendars/${enc(calendarId)}/events/${enc(id)}`, undefined, etag ? { 'If-Match': etag } : {});
  }
}
