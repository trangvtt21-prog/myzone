// External calendar (and, in Phase 7B, mail) providers. Shared, transport-
// agnostic code: no Electron, Node or browser-only APIs here, only fetch.

export type ProviderId = 'google' | 'microsoft';
/** Name used in stored events (kept from schema v3: Microsoft = "outlook"). */
export const SOURCE_OF: Record<ProviderId, 'google' | 'outlook'> = { google: 'google', microsoft: 'outlook' };
export const PROVIDER_LABEL: Record<ProviderId, string> = { google: 'Google Calendar', microsoft: 'Outlook / Microsoft 365' };

export interface ExternalCalendar {
  id: string;
  name: string;
  primary: boolean;
  /** the account may change events in it (provider side) */
  canEdit: boolean;
  color?: string;
  timeZone?: string;
}

/** A provider event in one common shape. Times: all-day = YYYY-MM-DD (end inclusive); timed = UTC ISO instants. */
export interface NormalizedEvent {
  providerEventId: string;
  calendarId: string;
  title: string;
  notes?: string;
  location?: string;
  allDay: boolean;
  start: string;
  end: string;
  timeZone: string;
  status: 'confirmed' | 'tentative' | 'cancelled';
  etag?: string;
  updatedAt?: string;
  htmlLink?: string;
  recurringEventId?: string;
}

export interface EventChanges {
  /** created or changed since the cursor */
  upserts: NormalizedEvent[];
  /** provider event ids removed (deleted or cancelled) */
  removed: string[];
  /** cursor for the next incremental sync (Google syncToken / Graph deltaLink) */
  cursor: string;
  /** the old cursor was rejected: this is a full list, anything not in it is gone */
  full: boolean;
}

/** Fields the user may change in an external event (only on explicit request). */
export interface EventDraft {
  title: string;
  notes?: string;
  location?: string;
  allDay: boolean;
  /** all-day: YYYY-MM-DD (end inclusive); timed: UTC ISO instants */
  start: string;
  end: string;
  timeZone: string;
}

export interface CalendarProvider {
  readonly id: ProviderId;
  listCalendars(): Promise<ExternalCalendar[]>;
  /** cursor null = first (full) sync */
  changes(calendarId: string, cursor: string | null): Promise<EventChanges>;
  createEvent(calendarId: string, draft: EventDraft): Promise<NormalizedEvent>;
  /** etag: fails with a 412 ProviderError if the event changed in the meantime */
  updateEvent(calendarId: string, providerEventId: string, draft: EventDraft, etag?: string): Promise<NormalizedEvent>;
  deleteEvent(calendarId: string, providerEventId: string, etag?: string): Promise<void>;
}

export class ProviderError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) { super(message); }
  get expiredCursor() { return this.status === 410 || this.code === 'fullSyncRequired' || this.code === 'syncStateNotFound' || this.code === 'resyncRequired'; }
  get changedMeanwhile() { return this.status === 412; }
  get needsSignIn() { return this.status === 401 || this.code === 'invalid_grant'; }
  get forbidden() { return this.status === 403; }
}

/** Something that returns a valid access token (refreshing if needed). */
export interface TokenSource {
  accessToken(forceRefresh?: boolean): Promise<string>;
}

export type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ status: number; ok: boolean; headers: { get(name: string): string | null }; text(): Promise<string> }>;
