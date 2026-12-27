// Turning provider changes into the app's external event mirrors.
// - Each provider event becomes exactly one row with a stable id, so two
//   devices (or a repeated sync) never create duplicates.
// - Only rows of the calendar being synced are touched; internal events never are.
import { isValidTimeZone } from '../logic/tz';
import { uuidV5 } from '../storage/rows';
import type { ExternalEvent } from '../types';
import { SOURCE_OF, type EventChanges, type NormalizedEvent, type ProviderId } from './types';

export const externalKey = (calendarId: string, providerEventId: string) => `${calendarId}::${providerEventId}`;
export const externalRowId = (provider: ProviderId, calendarId: string, providerEventId: string) =>
  uuidV5(`external-event|${SOURCE_OF[provider]}|${calendarId}|${providerEventId}`);

export interface CalendarRef { provider: ProviderId; connectionId: string; calendarId: string; calendarName: string; color?: string }

export function toExternalEvent(ref: CalendarRef, e: NormalizedEvent, syncedAt: string): ExternalEvent {
  const ev: ExternalEvent = {
    id: externalRowId(ref.provider, ref.calendarId, e.providerEventId),
    source_provider: SOURCE_OF[ref.provider],
    external_event_id: externalKey(ref.calendarId, e.providerEventId),
    provider_event_id: e.providerEventId,
    calendar_id: ref.calendarId,
    calendar_name: ref.calendarName.slice(0, 300),
    connection_id: ref.connectionId,
    title: e.title,
    allDay: e.allDay,
    start: e.start,
    end: e.end,
    timeZone: isValidTimeZone(e.timeZone) ? e.timeZone : 'UTC',
    status: e.status,
    last_synced_at: syncedAt,
  };
  if (e.notes) ev.notes = e.notes;
  if (e.location) ev.location = e.location;
  if (e.etag) ev.etag = e.etag;
  if (e.updatedAt) ev.updated_at = e.updatedAt;
  if (e.htmlLink && e.htmlLink.startsWith('https://')) ev.html_link = e.htmlLink;
  if (e.recurringEventId) ev.recurring_event_id = e.recurringEventId;
  if (ref.color && /^#[0-9a-fA-F]{6}$/.test(ref.color)) ev.color = ref.color;
  return ev;
}

const comparable = (e: ExternalEvent) => JSON.stringify([e.title, e.notes, e.location, e.allDay, e.start, e.end, e.timeZone, e.status, e.etag, e.calendar_name, e.color, e.html_link]);

export interface MergePlan { upserts: ExternalEvent[]; removeIds: string[]; added: number; updated: number; removed: number; unchanged: number }

/** What to change in the app for one calendar's provider changes. */
export function planMerge(current: ExternalEvent[], ref: CalendarRef, ch: EventChanges, syncedAt: string): MergePlan {
  const source = SOURCE_OF[ref.provider];
  const mine = current.filter((x) => x.source_provider === source && x.calendar_id === ref.calendarId);
  const byKey = new Map(mine.map((x) => [x.external_event_id, x]));
  const plan: MergePlan = { upserts: [], removeIds: [], added: 0, updated: 0, removed: 0, unchanged: 0 };
  const seen = new Set<string>();
  for (const e of ch.upserts) {
    const next = toExternalEvent(ref, e, syncedAt);
    if (seen.has(next.external_event_id)) continue; // a provider listing the same event twice
    seen.add(next.external_event_id);
    const prev = byKey.get(next.external_event_id);
    if (!prev) { plan.upserts.push(next); plan.added++; continue; }
    if (comparable(prev) === comparable(next)) { plan.unchanged++; continue; }
    plan.upserts.push({ ...next, id: prev.id });
    plan.updated++;
  }
  const gone = new Set(ch.removed.map((id) => externalKey(ref.calendarId, id)));
  for (const x of mine) {
    if (seen.has(x.external_event_id)) continue;
    // Incremental: removed explicitly. Full list: anything not listed is gone.
    if (gone.has(x.external_event_id) || ch.full) { plan.removeIds.push(x.id); plan.removed++; }
  }
  return plan;
}

/** Rows of a calendar or a whole connection (used when it is turned off or disconnected). */
export function rowsOf(current: ExternalEvent[], filter: { connectionId: string; calendarId?: string }): string[] {
  return current.filter((x) => x.connection_id === filter.connectionId && (!filter.calendarId || x.calendar_id === filter.calendarId)).map((x) => x.id);
}
