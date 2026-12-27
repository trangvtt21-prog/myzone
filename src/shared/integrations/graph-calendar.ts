// Microsoft Graph calendars (Outlook.com and Microsoft 365). Read: calendars +
// calendarView/delta in a fixed window (deltaLink = cursor; "@removed" = deleted).
// Writes only when the user asks, with If-Match on the event's etag.
import { Http } from './http';
import { addDays, isDateKey, toUtcIso } from './dates';
import type { CalendarProvider, EventChanges, EventDraft, ExternalCalendar, FetchLike, NormalizedEvent, TokenSource } from './types';
import { ProviderError } from './types';

export const GRAPH_API = 'https://graph.microsoft.com/v1.0';
export const GRAPH_WINDOW = { pastDays: 180, futureDays: 730 };

interface MTime { dateTime: string; timeZone?: string }
interface MEvent {
  id: string; '@removed'?: { reason?: string }; '@odata.etag'?: string; subject?: string; body?: { contentType?: string; content?: string }; bodyPreview?: string;
  location?: { displayName?: string }; start?: MTime; end?: MTime; isAllDay?: boolean; isCancelled?: boolean; showAs?: string;
  lastModifiedDateTime?: string; webLink?: string; seriesMasterId?: string; originalStartTimeZone?: string;
}

const enc = encodeURIComponent;
const PREFER = { Prefer: 'outlook.timezone="UTC", outlook.body-content-type="text", odata.maxpagesize=100' };

export class GraphCalendarProvider implements CalendarProvider {
  readonly id = 'microsoft' as const;
  private http: Http;
  constructor(fetch: FetchLike, tokens: TokenSource, private now: () => Date = () => new Date(), sleep?: (ms: number) => Promise<void>) {
    this.http = new Http({ fetch, tokens, sleep });
  }

  async listCalendars(): Promise<ExternalCalendar[]> {
    const out: ExternalCalendar[] = [];
    let url: string | undefined = `${GRAPH_API}/me/calendars?$select=id,name,isDefaultCalendar,canEdit,hexColor&$top=100`;
    while (url) {
      const { data }: { data: { value?: { id: string; name?: string; isDefaultCalendar?: boolean; canEdit?: boolean; hexColor?: string }[]; '@odata.nextLink'?: string } } = await this.http.json('GET', url);
      for (const c of data.value ?? []) out.push({ id: c.id, name: c.name ?? 'Calendar', primary: !!c.isDefaultCalendar, canEdit: !!c.canEdit, color: c.hexColor || undefined });
      url = data['@odata.nextLink'];
    }
    return out;
  }

  static normalize(calendarId: string, e: MEvent): NormalizedEvent | null {
    if (!e.start || !e.end) return null;
    const allDay = !!e.isAllDay;
    const start = allDay ? e.start.dateTime.slice(0, 10) : toUtcIso(e.start.dateTime, true);
    // Graph all-day ends are exclusive midnights; ours are inclusive dates.
    const end = allDay ? addDays(e.end.dateTime.slice(0, 10), -1) : toUtcIso(e.end.dateTime, true);
    return {
      providerEventId: e.id, calendarId, title: (e.subject || '(no title)').slice(0, 300), notes: (e.body?.content ?? e.bodyPreview)?.slice(0, 20000) || undefined,
      location: e.location?.displayName?.slice(0, 300) || undefined, allDay, start, end: allDay && end < start ? start : end,
      timeZone: 'UTC', status: e.isCancelled ? 'cancelled' : e.showAs === 'tentative' ? 'tentative' : 'confirmed',
      etag: e['@odata.etag'], updatedAt: e.lastModifiedDateTime ? toUtcIso(e.lastModifiedDateTime, true) : undefined, htmlLink: e.webLink, recurringEventId: e.seriesMasterId,
    };
  }

  async changes(calendarId: string, cursor: string | null): Promise<EventChanges> {
    try {
      return await this.delta(calendarId, cursor);
    } catch (err) {
      if (cursor && err instanceof ProviderError && err.expiredCursor) return this.delta(calendarId, null);
      throw err;
    }
  }

  private async delta(calendarId: string, cursor: string | null): Promise<EventChanges> {
    const now = this.now().getTime();
    const from = new Date(now - GRAPH_WINDOW.pastDays * 86_400_000).toISOString();
    const to = new Date(now + GRAPH_WINDOW.futureDays * 86_400_000).toISOString();
    let url: string | undefined = cursor ?? `${GRAPH_API}/me/calendars/${enc(calendarId)}/calendarView/delta?startDateTime=${enc(from)}&endDateTime=${enc(to)}`;
    if (!url.startsWith(`${GRAPH_API}/`)) throw new ProviderError('Unexpected sync link', 400);
    const upserts: NormalizedEvent[] = [];
    const removed: string[] = [];
    let deltaLink: string | undefined;
    while (url) {
      const { data }: { data: { value?: MEvent[]; '@odata.nextLink'?: string; '@odata.deltaLink'?: string } } = await this.http.json('GET', url, undefined, PREFER);
      for (const e of data.value ?? []) {
        if (e['@removed'] || e.isCancelled) { removed.push(e.id); continue; }
        const n = GraphCalendarProvider.normalize(calendarId, e);
        if (n) upserts.push(n);
      }
      url = data['@odata.nextLink'];
      deltaLink = data['@odata.deltaLink'] ?? deltaLink;
      if (url && !url.startsWith(`${GRAPH_API}/`)) throw new ProviderError('Unexpected paging link', 400);
    }
    if (!deltaLink) throw new ProviderError('Microsoft did not return a delta link', 500);
    return { upserts, removed, cursor: deltaLink, full: cursor === null };
  }

  private body(d: EventDraft) {
    if (d.allDay && (!isDateKey(d.start) || !isDateKey(d.end))) throw new Error('All-day events need dates');
    const t = (v: string, inclusiveEnd: boolean) => d.allDay
      ? { dateTime: `${inclusiveEnd ? addDays(v, 1) : v}T00:00:00`, timeZone: d.timeZone }
      : { dateTime: v.replace(/Z$/, ''), timeZone: 'UTC' };
    return { subject: d.title, body: { contentType: 'text', content: d.notes ?? '' }, location: { displayName: d.location ?? '' }, isAllDay: d.allDay, start: t(d.start, false), end: t(d.end, true) };
  }

  async createEvent(calendarId: string, draft: EventDraft): Promise<NormalizedEvent> {
    const { data } = await this.http.json<MEvent>('POST', `${GRAPH_API}/me/calendars/${enc(calendarId)}/events`, this.body(draft), PREFER);
    return GraphCalendarProvider.normalize(calendarId, data)!;
  }

  async updateEvent(calendarId: string, id: string, draft: EventDraft, etag?: string): Promise<NormalizedEvent> {
    const { data } = await this.http.json<MEvent>('PATCH', `${GRAPH_API}/me/events/${enc(id)}`, this.body(draft), { ...PREFER, ...(etag ? { 'If-Match': etag } : {}) });
    return GraphCalendarProvider.normalize(calendarId, data)!;
  }

  async deleteEvent(_calendarId: string, id: string, etag?: string): Promise<void> {
    await this.http.json('DELETE', `${GRAPH_API}/me/events/${enc(id)}`, undefined, etag ? { 'If-Match': etag } : {});
  }
}
