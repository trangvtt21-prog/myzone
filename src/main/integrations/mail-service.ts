// Connected email (Gmail, Outlook / Microsoft 365) for the Windows app. Main process only.
//
// Privacy first:
// - Its own sign-in and tokens, separate from calendars, with read-only scopes
//   (gmail.readonly / Mail.Read). No send, modify or delete permission exists.
// - No timers and no background reading: the mailbox is touched only when the
//   user searches in the "From email" picker or picks one message.
// - Nothing from the mailbox is stored here. Only what the user chooses to copy
//   into a task, note or event is saved (by the screens, as a normal change).
// - Tokens stay in the Windows-encrypted secret store; errors are scrubbed and
//   message content is never logged.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { IntegrationProvider, MailConnection, MailListItem, MailMessage, MailStatus, OpResult } from '@shared/ipc';
import { emailFromIdToken, MAIL_SCOPES, MICROSOFT_CONSENT_PAGES } from '@shared/integrations/oauth';
import { GmailProvider, GraphMailProvider, type MailProvider } from '@shared/integrations/mail';
import { scrub } from '@shared/integrations/http';
import { PROVIDER_LABEL, ProviderError, type FetchLike } from '@shared/integrations/types';
import type { SecretStore } from '../sync/secret-store';
import type { IntegrationService } from './integration-service';

const STATE_FILE = 'mail.json';

interface StoredMailConnection { id: string; provider: IntegrationProvider; email: string | null; needsReconnect: boolean; connectedAt: string }
interface State { version: 1; connections: StoredMailConnection[] }

export interface MailServiceOptions {
  dir: string;
  secrets: SecretStore;
  fetch: FetchLike;
  /** connected calendars: shares the app registrations and the OAuth client */
  calendars: IntegrationService;
}

type Listener = (s: MailStatus) => void;
const fail = (error: string) => ({ ok: false as const, error });
const tokenKey = (id: string) => `mail-${id}`;

export class MailService {
  private state: State;
  private listeners = new Set<Listener>();

  constructor(private o: MailServiceOptions) {
    this.state = this.read();
    o.calendars.mailConnected = (p) => this.state.connections.some((c) => c.provider === p);
    o.calendars.mailUsesGoogleAccount = (email) => this.state.connections.some((c) => c.provider === 'google' && c.email === email);
    o.calendars.onConfigChange(() => this.emit());
  }

  private read(): State {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(this.o.dir, STATE_FILE), 'utf8')) as State;
      if (raw?.version === 1 && Array.isArray(raw.connections)) return raw;
    } catch { /* first start */ }
    return { version: 1, connections: [] };
  }

  private write() {
    const file = path.join(this.o.dir, STATE_FILE);
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(this.state, null, 2));
    fs.renameSync(`${file}.tmp`, file);
  }

  onStatus(l: Listener) { this.listeners.add(l); return () => { this.listeners.delete(l); }; }
  private emit() { void this.status().then((s) => this.listeners.forEach((l) => l(s))); }

  async status(): Promise<MailStatus> {
    const backend = await this.o.calendars.googleBackend().catch(() => ({ error: 'unavailable' }));
    return {
      available: true,
      providers: {
        google: { configured: !!this.o.calendars.config('google'), backendReady: 'url' in backend, ...('error' in backend ? { backendHint: backend.error } : {}) },
        microsoft: { configured: !!this.o.calendars.config('microsoft'), backendReady: true },
      },
      connections: this.state.connections.map((c): MailConnection => ({ id: c.id, provider: c.provider, email: c.email, needsReconnect: c.needsReconnect, connectedAt: c.connectedAt })),
      secureStorage: this.o.secrets.kind,
    };
  }

  private conn(id: string): StoredMailConnection {
    const c = this.state.connections.find((x) => x.id === id);
    if (!c) throw new Error('That email account is not connected.');
    return c;
  }

  private provider(c: StoredMailConnection): MailProvider {
    const ts = this.o.calendars.oauth.tokenSource(tokenKey(c.id), c.provider, c, 'offline_access Mail.Read', (sig) => { this.write(); if (sig === 'needs-reconnect') this.emit(); });
    return c.provider === 'google' ? new GmailProvider(this.o.fetch, ts) : new GraphMailProvider(this.o.fetch, ts);
  }

  async connect(provider: IntegrationProvider): Promise<OpResult<{ connectionId: string }>> {
    try {
      const t = await this.o.calendars.oauth.authorize(provider, MAIL_SCOPES[provider]);
      const email = emailFromIdToken(t.id_token);
      let c = this.state.connections.find((x) => x.provider === provider && email && x.email === email);
      if (!c) {
        c = { id: randomUUID(), provider, email, needsReconnect: false, connectedAt: new Date().toISOString() };
        this.state.connections.push(c);
      }
      c.needsReconnect = false;
      this.o.calendars.oauth.saveTokens(tokenKey(c.id), t);
      this.write();
      this.emit();
      return { ok: true, connectionId: c.id };
    } catch (err) {
      return fail(scrub((err as Error).message));
    }
  }

  private friendly(err: unknown, c?: StoredMailConnection) {
    if (err instanceof ProviderError) {
      if (err.needsSignIn) return `Access to ${c?.email ?? 'this account'} has ended. Please reconnect it in Settings → Connected email.`;
      if (err.forbidden) return `${c ? PROVIDER_LABEL[c.provider] : 'The provider'} did not allow reading this email. Reconnect and give the app permission to read your mail.`;
      if (err.status === 404) return 'That email is no longer there (it may have been moved or deleted).';
    }
    return scrub((err as Error)?.message ?? 'Something went wrong.');
  }

  /** One page of sender / subject / date, only when the user searches. */
  async search(connectionId: string, query: string, pageToken?: string): Promise<OpResult<{ items: MailListItem[]; nextPageToken?: string }>> {
    let c: StoredMailConnection | undefined;
    try {
      c = this.conn(connectionId);
      if (c.needsReconnect) return fail(`Please reconnect ${c.email ?? 'this account'} first.`);
      const r = await this.provider(c).search(query, pageToken);
      return { ok: true, items: r.items, ...(r.nextPageToken ? { nextPageToken: r.nextPageToken } : {}) };
    } catch (err) { return fail(this.friendly(err, c)); }
  }

  /** Reads the one message the user picked. Nothing is kept here. */
  async open(connectionId: string, messageId: string): Promise<OpResult<{ message: MailMessage }>> {
    let c: StoredMailConnection | undefined;
    try {
      c = this.conn(connectionId);
      if (c.needsReconnect) return fail(`Please reconnect ${c.email ?? 'this account'} first.`);
      const m = await this.provider(c).get(messageId);
      return { ok: true, message: { ...m, provider: c.provider, connectionId: c.id } };
    } catch (err) { return fail(this.friendly(err, c)); }
  }

  async disconnect(connectionId: string): Promise<OpResult<{ revoked: boolean; manualRevokeUrl?: string; keptForCalendar?: boolean }>> {
    const c = this.state.connections.find((x) => x.id === connectionId);
    if (!c) return fail('That email account is not connected.');
    // Google revokes everything this app was given for the account; keep it while a
    // connected calendar still uses the same account (its tokens are separate).
    const shared = c.provider === 'google' && this.o.calendars.calendarUsesGoogleAccount(c.email);
    const revoked = c.provider === 'google' && !shared ? await this.o.calendars.oauth.revokeGoogle(tokenKey(c.id)) : false;
    this.o.calendars.oauth.removeTokens(tokenKey(c.id));
    this.state.connections = this.state.connections.filter((x) => x.id !== connectionId);
    this.write();
    this.emit();
    return { ok: true, revoked, ...(shared ? { keptForCalendar: true } : {}), ...(c.provider === 'microsoft' ? { manualRevokeUrl: MICROSOFT_CONSENT_PAGES[0] } : {}) };
  }
}
