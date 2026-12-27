// Connected calendars (Google Calendar, Outlook / Microsoft 365) for the Windows
// app. Runs in the main process only: tokens never reach the screens.
//
// - OAuth 2.0 + PKCE in the system browser, loopback redirect, minimal scopes
//   (read-only until the user allows changes).
// - Tokens: Windows-encrypted (DPAPI) secret store of their own; never logged.
// - Google's code exchange / refresh goes through the user's backend (Supabase
//   Edge Function) that holds the client secret; Microsoft needs no secret.
// - Incremental sync per selected calendar (Google syncToken, Graph deltaLink);
//   provider ids are kept and every event maps to one stable row (no duplicates).
// - External events are only changed by sync, or when the user explicitly edits
//   / deletes one here, which is sent to the provider first with If-Match.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Action, AppData } from '@shared/types';
import type { ConnectedCalendar, ExternalEventDraft, IntegrationConnection, IntegrationProvider, IntegrationsStatus, OpResult } from '@shared/ipc';
import { emailFromIdToken, hasWrite, MICROSOFT_CONSENT_PAGES, SCOPES, validateOAuthConfig, type OAuthConfig } from '@shared/integrations/oauth';
import { planMerge, rowsOf, toExternalEvent, type CalendarRef } from '@shared/integrations/calendar-merge';
import { GoogleCalendarProvider } from '@shared/integrations/google-calendar';
import { GraphCalendarProvider } from '@shared/integrations/graph-calendar';
import { scrub } from '@shared/integrations/http';
import { PROVIDER_LABEL, ProviderError, type CalendarProvider, type FetchLike } from '@shared/integrations/types';
import type { SecretStore } from '../sync/secret-store';
import type { Loopback } from './oauth-loopback';
import { OAuthClient } from './oauth-client';

const STATE_FILE = 'integrations.json';
const AUTO_INTERVAL_MS = 15 * 60_000;

interface StoredCalendar { id: string; name: string; primary: boolean; canEdit: boolean; color?: string; selected: boolean; cursor?: string; lastSyncAt?: string; lastError?: string }
interface StoredConnection { id: string; provider: IntegrationProvider; email: string | null; writeAllowed: boolean; needsReconnect: boolean; connectedAt: string; lastSyncAt?: string; lastError?: string; calendars: StoredCalendar[] }
interface State { version: 1; configs: Partial<Record<IntegrationProvider, OAuthConfig>>; connections: StoredConnection[] }

export interface DataHost {
  readonly current: AppData;
  dispatch(action: Action, from: 'main'): { ok: boolean; error?: string };
}

export interface IntegrationServiceOptions {
  dir: string;
  secrets: SecretStore;
  ds: DataHost;
  fetch: FetchLike;
  openExternal(url: string): unknown;
  /** Google token broker (the user's Supabase Edge Function) and the signed-in user's token for it */
  googleBackend(): Promise<{ url: string; headers: Record<string, string> } | { error: string }>;
  now?: () => Date;
  background?: boolean;
  startLoopback?: (state: string) => Promise<Loopback>;
}

type Listener = (s: IntegrationsStatus) => void;
const fail = (error: string) => ({ ok: false as const, error });
const tokenKey = (id: string) => `oauth-${id}`;

export class IntegrationService {
  private state: State;
  private listeners = new Set<Listener>();
  private syncing: Promise<OpResult<{ added: number; updated: number; removed: number }>> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private now: () => Date;
  /** Shared with connected email (v1.8), which uses the same app registrations. */
  readonly oauth: OAuthClient;

  constructor(private o: IntegrationServiceOptions) {
    this.now = o.now ?? (() => new Date());
    this.state = this.read();
    this.oauth = new OAuthClient({ secrets: o.secrets, fetch: o.fetch, openExternal: o.openExternal, googleBackend: o.googleBackend, config: (p) => this.state.configs[p], now: () => this.now(), startLoopback: o.startLoopback });
  }

  /** The app registration for a provider (also used by connected email). */
  config(provider: IntegrationProvider): OAuthConfig | undefined { return this.state.configs[provider]; }
  googleBackend() { return this.o.googleBackend(); }

  private configListeners = new Set<() => void>();
  onConfigChange(l: () => void) { this.configListeners.add(l); return () => { this.configListeners.delete(l); }; }
  /** Set by connected email so the registration is not changed under a live mail connection. */
  mailConnected: (provider: IntegrationProvider) => boolean = () => false;
  /** Set by connected email: does a mail connection still use this Google account? */
  mailUsesGoogleAccount: (email: string | null) => boolean = () => false;
  /** Does a calendar connection use this Google account? (Google revokes per app + account.) */
  calendarUsesGoogleAccount(email: string | null) { return this.state.connections.some((c) => c.provider === 'google' && c.email === email); }

  // ---------- state ----------

  private read(): State {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(this.o.dir, STATE_FILE), 'utf8')) as State;
      if (raw?.version === 1 && Array.isArray(raw.connections)) return raw;
    } catch { /* first start */ }
    return { version: 1, configs: {}, connections: [] };
  }

  private write() {
    const file = path.join(this.o.dir, STATE_FILE);
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(this.state, null, 2));
    fs.renameSync(`${file}.tmp`, file);
  }

  onStatus(l: Listener) { this.listeners.add(l); return () => { this.listeners.delete(l); }; }
  private emit() { void this.status().then((s) => this.listeners.forEach((l) => l(s))); }

  start() {
    if (this.o.background === false) return;
    this.timer = setInterval(() => { void this.syncNow(); }, AUTO_INTERVAL_MS);
    if (this.state.connections.length) setTimeout(() => void this.syncNow(), 15_000);
  }

  stop() { if (this.timer) clearInterval(this.timer); }

  async status(): Promise<IntegrationsStatus> {
    const backend = await this.o.googleBackend().catch(() => ({ error: 'unavailable' }));
    const counts = new Map<string, number>();
    for (const e of this.o.ds.current.externalEvents) { const k = `${e.connection_id}|${e.calendar_id}`; counts.set(k, (counts.get(k) ?? 0) + 1); }
    return {
      available: true,
      providers: {
        google: { configured: !!this.state.configs.google, clientId: this.state.configs.google?.clientId ?? null, needsBackend: true, backendReady: 'url' in backend, ...('error' in backend ? { backendHint: backend.error } : {}) },
        microsoft: { configured: !!this.state.configs.microsoft, clientId: this.state.configs.microsoft?.clientId ?? null, tenant: this.state.configs.microsoft?.tenant ?? 'common', needsBackend: false, backendReady: true },
      },
      connections: this.state.connections.map((c): IntegrationConnection => ({
        id: c.id, provider: c.provider, email: c.email, writeAllowed: c.writeAllowed, needsReconnect: c.needsReconnect, connectedAt: c.connectedAt,
        lastSyncAt: c.lastSyncAt, lastError: c.lastError,
        calendars: c.calendars.map((k): ConnectedCalendar => ({ id: k.id, name: k.name, primary: k.primary, canEdit: k.canEdit, color: k.color, selected: k.selected, lastSyncAt: k.lastSyncAt, lastError: k.lastError, events: counts.get(`${c.id}|${k.id}`) ?? 0 })),
      })),
      syncing: !!this.syncing,
      secureStorage: this.o.secrets.kind,
    };
  }

  configure(provider: IntegrationProvider, clientId: string, tenant?: string): OpResult {
    if (provider !== 'google' && provider !== 'microsoft') return fail('Unknown provider');
    if (this.state.connections.some((c) => c.provider === provider) || this.mailConnected(provider)) return fail(`Disconnect your ${PROVIDER_LABEL[provider]} account first, then change the app registration.`);
    const v = validateOAuthConfig(provider, clientId, { tenant });
    if (!v.ok) return v;
    this.state.configs[provider] = v.cfg;
    this.write();
    this.emit();
    this.configListeners.forEach((l) => l());
    return { ok: true };
  }

  private conn(id: string): StoredConnection {
    const c = this.state.connections.find((x) => x.id === id);
    if (!c) throw new Error('That connection was not found.');
    return c;
  }

  // ---------- tokens ----------

  private tokenSource(c: StoredConnection) {
    return this.oauth.tokenSource(tokenKey(c.id), c.provider, c, 'offline_access Calendars.Read', (sig) => { this.write(); if (sig === 'needs-reconnect') this.emit(); });
  }

  private provider(c: StoredConnection): CalendarProvider {
    const ts = this.tokenSource(c);
    return c.provider === 'google' ? new GoogleCalendarProvider(this.o.fetch, ts, this.now) : new GraphCalendarProvider(this.o.fetch, ts, this.now);
  }

  // ---------- connecting ----------

  private authorize(provider: IntegrationProvider, write: boolean, loginHint?: string) {
    return this.oauth.authorize(provider, write ? SCOPES[provider].write : SCOPES[provider].read, loginHint);
  }

  async connect(provider: IntegrationProvider): Promise<OpResult<{ connectionId: string }>> {
    try {
      const t = await this.authorize(provider, false);
      const email = emailFromIdToken(t.id_token);
      let c = this.state.connections.find((x) => x.provider === provider && email && x.email === email);
      if (!c) {
        c = { id: randomUUID(), provider, email, writeAllowed: false, needsReconnect: false, connectedAt: this.now().toISOString(), calendars: [] };
        this.state.connections.push(c);
      }
      c.needsReconnect = false;
      c.writeAllowed = c.writeAllowed && hasWrite(provider, t.scope);
      this.oauth.saveTokens(tokenKey(c.id), t);
      this.write();
      await this.refreshCalendars(c.id);
      this.emit();
      return { ok: true, connectionId: c.id };
    } catch (err) {
      return fail(scrub((err as Error).message));
    }
  }

  async refreshCalendars(connectionId: string): Promise<OpResult> {
    try {
      const c = this.conn(connectionId);
      const list = await this.provider(c).listCalendars();
      const old = new Map(c.calendars.map((k) => [k.id, k]));
      // New connection: only the main calendar is selected; the user picks the rest.
      const first = c.calendars.length === 0;
      c.calendars = list.map((k) => ({ ...k, selected: old.get(k.id)?.selected ?? (first && k.primary), cursor: old.get(k.id)?.cursor, lastSyncAt: old.get(k.id)?.lastSyncAt }));
      // A calendar that disappeared at the provider: remove its copies.
      const gone = [...old.keys()].filter((id) => !list.some((k) => k.id === id));
      for (const id of gone) this.dispatch({ type: 'externalEvent/applySync', upserts: [], removeIds: rowsOf(this.o.ds.current.externalEvents, { connectionId, calendarId: id }), at: this.now().toISOString() });
      c.lastError = undefined;
      this.write();
      this.emit();
      return { ok: true };
    } catch (err) {
      return fail(scrub((err as Error).message));
    }
  }

  async selectCalendar(connectionId: string, calendarId: string, selected: boolean): Promise<OpResult> {
    try {
      const c = this.conn(connectionId);
      const k = c.calendars.find((x) => x.id === calendarId);
      if (!k) return fail('That calendar was not found.');
      k.selected = selected;
      if (!selected) {
        k.cursor = undefined;
        this.dispatch({ type: 'externalEvent/applySync', upserts: [], removeIds: rowsOf(this.o.ds.current.externalEvents, { connectionId, calendarId }), at: this.now().toISOString() });
      }
      this.write();
      this.emit();
      if (selected) return this.syncNow(connectionId);
      return { ok: true };
    } catch (err) { return fail(scrub((err as Error).message)); }
  }

  private dispatch(action: Action) {
    const r = this.o.ds.dispatch(action, 'main');
    if (!r.ok) throw new Error(r.error ?? 'Could not save the calendar changes.');
  }

  // ---------- syncing (read only) ----------

  syncNow(connectionId?: string): Promise<OpResult<{ added: number; updated: number; removed: number }>> {
    if (this.syncing) return this.syncing;
    this.syncing = this.runSync(connectionId).finally(() => { this.syncing = null; this.emit(); });
    this.emit();
    return this.syncing;
  }

  private async runSync(connectionId?: string): Promise<OpResult<{ added: number; updated: number; removed: number }>> {
    const total = { added: 0, updated: 0, removed: 0 };
    const errors: string[] = [];
    for (const c of this.state.connections.filter((x) => !connectionId || x.id === connectionId)) {
      if (c.needsReconnect) { errors.push(`${PROVIDER_LABEL[c.provider]}: please reconnect.`); continue; }
      const p = this.provider(c);
      for (const k of c.calendars.filter((x) => x.selected)) {
        try {
          const ch = await p.changes(k.id, k.cursor ?? null);
          const at = this.now().toISOString();
          const ref: CalendarRef = { provider: c.provider, connectionId: c.id, calendarId: k.id, calendarName: k.name, color: k.color };
          const plan = planMerge(this.o.ds.current.externalEvents, ref, ch, at);
          if (plan.upserts.length || plan.removeIds.length) this.dispatch({ type: 'externalEvent/applySync', upserts: plan.upserts, removeIds: plan.removeIds, at });
          // The cursor moves only after the events are saved, so a crash in between just repeats this step.
          k.cursor = ch.cursor;
          k.lastSyncAt = at;
          k.lastError = undefined;
          total.added += plan.added; total.updated += plan.updated; total.removed += plan.removed;
        } catch (err) {
          k.lastError = scrub((err as Error).message);
          errors.push(`${k.name}: ${k.lastError}`);
          if (err instanceof ProviderError && err.needsSignIn) break;
        }
      }
      c.lastSyncAt = this.now().toISOString();
      c.lastError = errors.length ? errors[errors.length - 1] : undefined;
      this.write();
    }
    return errors.length ? fail(errors.slice(0, 3).join('; ')) : { ok: true, ...total };
  }

  // ---------- changes made by the user (explicit only) ----------

  async setWriteAccess(connectionId: string, allow: boolean): Promise<OpResult> {
    try {
      const c = this.conn(connectionId);
      if (!allow) { c.writeAllowed = false; this.write(); this.emit(); return { ok: true }; }
      const t = await this.authorize(c.provider, true, c.email ?? undefined);
      const email = emailFromIdToken(t.id_token);
      if (c.email && email && email !== c.email) return fail(`You signed in as ${email}, but this connection is ${c.email}. Nothing was changed.`);
      if (!hasWrite(c.provider, t.scope)) return fail('Permission to change events was not given.');
      this.oauth.saveTokens(tokenKey(c.id), t);
      c.writeAllowed = true;
      c.needsReconnect = false;
      this.write();
      this.emit();
      return { ok: true };
    } catch (err) { return fail(scrub((err as Error).message)); }
  }

  private writable(connectionId: string, calendarId: string) {
    const c = this.conn(connectionId);
    if (!c.writeAllowed) throw new Error(`Changes to ${PROVIDER_LABEL[c.provider]} are turned off. Turn on "Allow changes from this app" in Settings first.`);
    const k = c.calendars.find((x) => x.id === calendarId);
    if (!k) throw new Error('That calendar is not connected.');
    if (!k.canEdit) throw new Error(`“${k.name}” is read-only for your account.`);
    return { c, k };
  }

  private changedMessage(c: StoredConnection) {
    return `This event was changed in ${PROVIDER_LABEL[c.provider]} after the last sync, so nothing was overwritten. The latest version is being loaded; check it and try again.`;
  }

  async createEvent(connectionId: string, calendarId: string, draft: ExternalEventDraft): Promise<OpResult<{ id: string }>> {
    try {
      const { c, k } = this.writable(connectionId, calendarId);
      const created = await this.provider(c).createEvent(calendarId, draft);
      const row = toExternalEvent({ provider: c.provider, connectionId: c.id, calendarId, calendarName: k.name, color: k.color }, created, this.now().toISOString());
      this.dispatch({ type: 'externalEvent/applySync', upserts: [row], removeIds: [], at: this.now().toISOString() });
      return { ok: true, id: row.id };
    } catch (err) { return fail(scrub((err as Error).message)); }
  }

  private row(id: string) {
    const e = this.o.ds.current.externalEvents.find((x) => x.id === id);
    if (!e || !e.connection_id || !e.calendar_id || !e.provider_event_id) throw new Error('This event is not from a connected calendar on this computer.');
    return e;
  }

  async updateEvent(rowId: string, draft: ExternalEventDraft): Promise<OpResult> {
    let conn: StoredConnection | null = null;
    try {
      const e = this.row(rowId);
      const { c, k } = this.writable(e.connection_id!, e.calendar_id!);
      conn = c;
      const updated = await this.provider(c).updateEvent(k.id, e.provider_event_id!, draft, e.etag);
      const row = toExternalEvent({ provider: c.provider, connectionId: c.id, calendarId: k.id, calendarName: k.name, color: k.color }, updated, this.now().toISOString());
      this.dispatch({ type: 'externalEvent/applySync', upserts: [{ ...row, id: e.id }], removeIds: [], at: this.now().toISOString() });
      return { ok: true };
    } catch (err) {
      if (err instanceof ProviderError && err.changedMeanwhile && conn) { void this.syncNow(conn.id); return fail(this.changedMessage(conn)); }
      return fail(scrub((err as Error).message));
    }
  }

  async deleteEvent(rowId: string): Promise<OpResult> {
    let conn: StoredConnection | null = null;
    try {
      const e = this.row(rowId);
      const { c, k } = this.writable(e.connection_id!, e.calendar_id!);
      conn = c;
      try {
        await this.provider(c).deleteEvent(k.id, e.provider_event_id!, e.etag);
      } catch (err) {
        if (!(err instanceof ProviderError && (err.status === 404 || err.status === 410))) throw err; // already gone there
      }
      this.dispatch({ type: 'externalEvent/applySync', upserts: [], removeIds: [e.id], at: this.now().toISOString() });
      return { ok: true };
    } catch (err) {
      if (err instanceof ProviderError && err.changedMeanwhile && conn) { void this.syncNow(conn.id); return fail(this.changedMessage(conn)); }
      return fail(scrub((err as Error).message));
    }
  }

  // ---------- disconnecting ----------

  async disconnect(connectionId: string, removeEvents: boolean): Promise<OpResult<{ revoked: boolean; removed: number; manualRevokeUrl?: string; keptForMail?: boolean }>> {
    const c = this.state.connections.find((x) => x.id === connectionId);
    if (!c) return fail('That connection was not found.');
    // Google revokes everything this app was given for the account, so keep the grant
    // while connected email still uses the same account (its tokens are separate).
    const shared = c.provider === 'google' && this.mailUsesGoogleAccount(c.email);
    const revoked = c.provider === 'google' && !shared ? await this.oauth.revokeGoogle(tokenKey(c.id)) : false;
    this.oauth.removeTokens(tokenKey(c.id));
    let removed = 0;
    if (removeEvents) {
      const ids = rowsOf(this.o.ds.current.externalEvents, { connectionId });
      removed = ids.length;
      if (ids.length) this.dispatch({ type: 'externalEvent/applySync', upserts: [], removeIds: ids, at: this.now().toISOString() });
    }
    this.state.connections = this.state.connections.filter((x) => x.id !== connectionId);
    this.write();
    this.emit();
    return { ok: true, revoked, removed, ...(shared ? { keptForMail: true } : {}), ...(c.provider === 'microsoft' ? { manualRevokeUrl: MICROSOFT_CONSENT_PAGES[0] } : {}) };
  }
}
