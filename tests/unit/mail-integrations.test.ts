// @vitest-environment node
// Phase 7B: Gmail + Microsoft Graph mail, privacy first, against mock providers.
// Covers OAuth (scopes, PKCE, no secrets), token expiry and refresh, permissions,
// read-only behaviour, disconnect / revoke, and that nothing is logged or stored.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IntegrationService } from '../../src/main/integrations/integration-service';
import { MailService } from '../../src/main/integrations/mail-service';
import { MemorySecretStore } from '../../src/main/sync/secret-store';
import { createEmptyData } from '../../src/shared/defaults';
import { GmailProvider, GraphMailProvider, htmlToText, MAIL_PAGE_SIZE } from '../../src/shared/integrations/mail';
import { MAIL_SCOPES } from '../../src/shared/integrations/oauth';
import type { AppData } from '../../src/shared/types';
import { FakeMail, GMAIL_SCOPE } from './helpers/fake-mail';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); vi.restoreAllMocks(); });

function setup(opts: { calendarConnectionFor?: string } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'myzone-mail-'));
  dirs.push(dir);
  const fake = new FakeMail();
  const secrets = new MemorySecretStore();
  if (opts.calendarConnectionFor) {
    fs.writeFileSync(path.join(dir, 'integrations.json'), JSON.stringify({ version: 1, configs: { google: { clientId: '1234-abc.apps.googleusercontent.com' }, microsoft: { clientId: '11111111-2222-3333-4444-555555555555', tenant: 'common' } }, connections: [{ id: 'cal-1', provider: 'google', email: opts.calendarConnectionFor, writeAllowed: false, needsReconnect: false, connectedAt: '2026-12-01T00:00:00Z', calendars: [] }] }));
    secrets.set('oauth-cal-1', JSON.stringify({ access_token: 'cal-access', refresh_token: 'cal-refresh', expires_at: Date.UTC(2030, 0, 1) }));
  }
  let data: AppData = createEmptyData();
  let clock = Date.UTC(2026, 11, 14, 3, 0);
  const opened: string[] = [];
  const calendars = new IntegrationService({
    dir, secrets, fetch: fake.fetch, background: false, now: () => new Date(clock),
    ds: { get current() { return data; }, dispatch: () => ({ ok: true }) },
    openExternal: (url) => { opened.push(url); },
    googleBackend: async () => ({ url: 'https://proj.supabase.test/functions/v1/google-oauth', headers: { Authorization: 'Bearer user-session', apikey: 'sb_publishable_x' } }),
    startLoopback: async (state) => ({
      redirectUri: 'http://127.0.0.1:53999',
      wait: async () => {
        const u = new URL(opened.at(-1)!);
        if (u.searchParams.get('state') !== state) throw new Error('state mismatch');
        return { code: 'mail-code' };
      },
      close: () => undefined,
    }),
  });
  if (!opts.calendarConnectionFor) {
    expect(calendars.configure('google', '1234-abc.apps.googleusercontent.com').ok).toBe(true);
    expect(calendars.configure('microsoft', '11111111-2222-3333-4444-555555555555', 'common').ok).toBe(true);
  }
  const mail = new MailService({ dir, secrets, fetch: fake.fetch, calendars });
  void data; data = createEmptyData();
  return { dir, fake, secrets, calendars, mail, opened, tick: (ms: number) => { clock += ms; } };
}

const apiCalls = (f: FakeMail) => f.log.filter((r) => /gmail\.googleapis\.com|graph\.microsoft\.com/.test(r.url));

describe('connected email: sign-in and permissions', () => {
  it('Gmail: read-only scope only, PKCE, secret stays on the backend, tokens only in secure storage', async () => {
    const t = setup();
    const r = await t.mail.connect('google');
    expect(r.ok).toBe(true);
    const auth = new URL(t.opened[0]);
    expect(auth.hostname).toBe('accounts.google.com');
    expect(auth.searchParams.get('scope')).toBe(`openid email ${GMAIL_SCOPE}`);
    expect(auth.searchParams.get('scope')).not.toMatch(/gmail\.(send|modify|compose|insert)|mail\.google\.com|calendar/);
    expect(auth.searchParams.get('code_challenge_method')).toBe('S256');
    expect(auth.searchParams.has('include_granted_scopes')).toBe(false);
    const tokenCall = t.fake.log.find((x) => x.url.includes('google-oauth'))!;
    expect(tokenCall.body).not.toMatch(/client_secret/);
    // Connecting reads nothing from the mailbox.
    expect(apiCalls(t.fake)).toHaveLength(0);
    // Tokens: in the secret store under the mail key, never in mail.json.
    const st = await t.mail.status();
    expect(st.connections).toEqual([expect.objectContaining({ provider: 'google', email: 'chang@gmail.test', needsReconnect: false })]);
    const file = fs.readFileSync(path.join(t.dir, 'mail.json'), 'utf8');
    expect(file).not.toMatch(/access|refresh|token/i);
    expect(t.secrets.get(`mail-${st.connections[0].id}`)).toMatch(/google-mail-access/);
    expect(JSON.stringify(st)).not.toMatch(/mail-access|mail-refresh/);
    // The shared app registration cannot be swapped under a live mail connection.
    expect(t.calendars.configure('google', '9999-zzz.apps.googleusercontent.com').ok).toBe(false);
  });

  it('Microsoft: Mail.Read only, public client without a secret', async () => {
    const t = setup();
    expect((await t.mail.connect('microsoft')).ok).toBe(true);
    const auth = new URL(t.opened[0]);
    expect(auth.hostname).toBe('login.microsoftonline.com');
    expect(auth.searchParams.get('scope')!.split(' ').sort()).toEqual([...MAIL_SCOPES.microsoft].sort());
    expect(auth.searchParams.get('scope')).not.toMatch(/Send|ReadWrite|Calendars/);
    const body = new URLSearchParams(t.fake.log.find((x) => x.url.endsWith('/oauth2/v2.0/token'))!.body);
    expect(body.get('scope')).toBe('offline_access User.Read Mail.Read');
    expect(body.has('client_secret')).toBe(false);
  });

  it('when the user did not grant mail access, it says so and reads nothing', async () => {
    const t = setup();
    t.fake.grant.google = 'openid email';
    const c = await t.mail.connect('google');
    const r = await t.mail.search(c.ok ? c.connectionId : '', '');
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/did not allow reading/);
  });

  it('is read-only by construction: GET requests only, and no send / delete anywhere', async () => {
    const t = setup();
    const g = await t.mail.connect('google'); const m = await t.mail.connect('microsoft');
    for (const c of [g, m]) {
      if (!c.ok) throw new Error('connect failed');
      const s = await t.mail.search(c.connectionId, 'invoice');
      if (!s.ok) throw new Error(s.error);
      await t.mail.open(c.connectionId, s.items[0].id);
    }
    expect(apiCalls(t.fake).every((x) => x.method === 'GET')).toBe(true);
    const names = (o: object) => Object.getOwnPropertyNames(Object.getPrototypeOf(o));
    for (const p of [GmailProvider, GraphMailProvider]) expect(Object.getOwnPropertyNames(p.prototype).filter((n) => /send|reply|forward|delete|trash|move|modify|draft/i.test(n))).toEqual([]);
    expect(names(t.mail).filter((n) => /send|reply|forward|delete|trash|move|modify|draft/i.test(n))).toEqual([]);
    const { MAIL_METHODS } = await import('../../src/main/mail-ipc');
    expect([...MAIL_METHODS].sort()).toEqual(['connect', 'disconnect', 'open', 'search']);
  });
});

describe('connected email: picking a message', () => {
  it('Gmail search returns one page of sender / subject / date only; one picked message is read, attachments never', async () => {
    const t = setup();
    const c = await t.mail.connect('google');
    if (!c.ok) throw new Error(c.error);
    const page1 = await t.mail.search(c.connectionId, '');
    if (!page1.ok) throw new Error(page1.error);
    expect(page1.items).toHaveLength(MAIL_PAGE_SIZE);
    expect(Object.keys(page1.items[0]).sort()).toEqual(['from', 'id', 'receivedAt', 'subject']);
    expect(page1.items[0]).toMatchObject({ id: 'm001', from: 'Anna Tran <anna@example.test>', subject: 'Invoice for December' });
    const listUrls = apiCalls(t.fake).filter((x) => /messages\/m\d+/.test(x.url)).map((x) => new URL(x.url));
    expect(listUrls.every((u) => u.searchParams.get('format') === 'metadata' && u.searchParams.get('fields') === 'id,internalDate,payload/headers')).toBe(true);
    expect(listUrls.flatMap((u) => u.searchParams.getAll('metadataHeaders')).every((h) => ['From', 'Subject', 'Date'].includes(h))).toBe(true);

    const page2 = await t.mail.search(c.connectionId, '', page1.nextPageToken);
    expect(page2.ok && page2.items.map((x) => x.id)).toEqual(['m021', 'm022', 'm023', 'm024', 'm025']);
    const found = await t.mail.search(c.connectionId, 'from:anna');
    expect(found.ok && found.items.map((x) => x.id)).toEqual(['m001']);

    const before = apiCalls(t.fake).length;
    const o = await t.mail.open(c.connectionId, 'm001');
    if (!o.ok) throw new Error(o.error);
    expect(apiCalls(t.fake).length - before).toBe(1);
    expect(o.message).toMatchObject({ provider: 'google', id: 'm001', threadId: 't-m001', subject: 'Invoice for December', to: 'chang@example.test', truncated: false, link: 'https://mail.google.com/mail/u/0/#all/t-m001' });
    expect(o.message.bodyText).toBe('Hi Chang,\nPlease pay invoice #42 by Friday.\nSECRET-BODY-LINE\nThanks, Anna');
    expect(t.fake.log.some((x) => /attachments/.test(x.url))).toBe(false);
    // Nothing from the mailbox was written to disk.
    for (const f of fs.readdirSync(t.dir)) expect(fs.readFileSync(path.join(t.dir, f), 'utf8')).not.toMatch(/Invoice|SECRET-BODY|anna@/);
    // Bad ids are refused before any request.
    const n = apiCalls(t.fake).length;
    expect((await t.mail.open(c.connectionId, '../../x y')).ok).toBe(false);
    expect(apiCalls(t.fake).length).toBe(n);
    expect((await t.mail.open(c.connectionId, 'm999')).ok).toBe(false);
  });

  it('Outlook: newest first or $search, safe paging links, HTML turned into text, web link kept', async () => {
    const t = setup();
    const c = await t.mail.connect('microsoft');
    if (!c.ok) throw new Error(c.error);
    const p1 = await t.mail.search(c.connectionId, '');
    if (!p1.ok) throw new Error(p1.error);
    expect(p1.items).toHaveLength(MAIL_PAGE_SIZE);
    expect(p1.items[0]).toMatchObject({ from: 'Anna Tran <anna@example.test>' });
    expect(apiCalls(t.fake)[0].url).toContain('$orderby=receivedDateTime%20desc');
    expect(apiCalls(t.fake)[0].url).toContain('$select=id,subject,from,receivedDateTime');
    const p2 = await t.mail.search(c.connectionId, '', p1.nextPageToken);
    expect(p2.ok && p2.items).toHaveLength(5);
    expect((await t.mail.search(c.connectionId, '', 'https://evil.test/v1.0/me/messages')).ok).toBe(false);
    const s = await t.mail.search(c.connectionId, 'invoice');
    expect(s.ok && s.items.map((x) => x.id)).toEqual(['m001']);
    expect(decodeURIComponent(apiCalls(t.fake).at(-1)!.url)).toContain('$search="invoice"');
    const o = await t.mail.open(c.connectionId, 'm001');
    if (!o.ok) throw new Error(o.error);
    expect(o.message.bodyText).toBe('Hi Chang,\nPlease pay invoice #42 by Friday.\nSECRET-BODY-LINE');
    expect(o.message.link).toMatch(/^https:\/\/outlook\.office365\.com\//);
    expect(apiCalls(t.fake).at(-1)!.headers.prefer).toBe('outlook.body-content-type="text"');
  });

  it('htmlToText drops scripts and styles and decodes entities', () => {
    expect(htmlToText('<style>p{}</style><script>alert(1)</script><p>A &amp; B&nbsp;&#8211; <a href="x">link</a></p><ul><li>one</li></ul>')).toBe('A & B – link\n• one');
  });
});

describe('connected email: expiry, disconnect, privacy', () => {
  it('refreshes expired tokens (Microsoft rotates them) and asks to reconnect when access ends', async () => {
    const t = setup();
    const g = await t.mail.connect('google'); const m = await t.mail.connect('microsoft');
    if (!g.ok || !m.ok) throw new Error('connect failed');
    t.tick(2 * 3600_000); // both access tokens expired
    expect((await t.mail.search(g.connectionId, 'invoice')).ok).toBe(true);
    expect((await t.mail.search(m.connectionId, 'invoice')).ok).toBe(true);
    const refreshes = t.fake.log.filter((x) => (x.body ?? '').includes('refresh_token'));
    expect(refreshes).toHaveLength(2);
    const msRefresh = t.secrets.get(`mail-${m.connectionId}`)!;
    expect(JSON.parse(msRefresh).refresh_token).toMatch(/microsoft-mail-refresh-4/); // the rotated one was kept

    // Token rejected by the provider before it expires locally: one forced refresh, then it works.
    t.fake.expireAllAccessTokens();
    expect((await t.mail.search(g.connectionId, '')).ok).toBe(true);

    // Access removed at the provider: refresh fails, the account asks to reconnect.
    t.fake.expireAllAccessTokens();
    t.fake.refreshValid.clear();
    const r = await t.mail.search(m.connectionId, '');
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/has ended\. Please reconnect/);
    expect((await t.mail.status()).connections.find((c) => c.id === m.connectionId)!.needsReconnect).toBe(true);
    const again = await t.mail.search(m.connectionId, '');
    expect(!again.ok && again.error).toMatch(/reconnect/);
    // Reconnecting clears it.
    expect((await t.mail.connect('microsoft')).ok).toBe(true);
    expect((await t.mail.status()).connections.find((c) => c.id === m.connectionId)!.needsReconnect).toBe(false);
  });

  it('disconnect revokes at Google and deletes tokens; Microsoft gets the consent page link', async () => {
    const t = setup();
    const g = await t.mail.connect('google'); const m = await t.mail.connect('microsoft');
    if (!g.ok || !m.ok) throw new Error('connect failed');
    const gd = await t.mail.disconnect(g.connectionId);
    expect(gd).toEqual({ ok: true, revoked: true });
    expect(t.fake.revoked).toEqual(['google-mail-refresh-1']);
    expect(t.secrets.get(`mail-${g.connectionId}`)).toBeNull();
    const md = await t.mail.disconnect(m.connectionId);
    expect(md).toMatchObject({ ok: true, revoked: false, manualRevokeUrl: 'https://account.live.com/consent/Manage' });
    expect(t.secrets.get(`mail-${m.connectionId}`)).toBeNull();
    expect((await t.mail.status()).connections).toEqual([]);
    expect((await t.mail.search(g.connectionId, '')).ok).toBe(false);
    expect(apiCalls(t.fake).length).toBe(0);
  });

  it('Google grant shared with a connected calendar of the same account is kept until both are disconnected', async () => {
    const t = setup({ calendarConnectionFor: 'chang@gmail.test' });
    const g = await t.mail.connect('google');
    if (!g.ok) throw new Error(g.error);
    // The app registration cannot be changed under a live mail connection.
    expect(t.calendars.configure('google', '9999-zzz.apps.googleusercontent.com').ok).toBe(false);
    const md = await t.mail.disconnect(g.connectionId);
    expect(md).toEqual({ ok: true, revoked: false, keptForCalendar: true });
    expect(t.fake.revoked).toEqual([]);
    expect(t.secrets.get(`mail-${g.connectionId}`)).toBeNull();
    // Now the calendar is the last user of the grant: it revokes.
    const cd = await t.calendars.disconnect('cal-1', false);
    expect(cd).toMatchObject({ ok: true, revoked: true });
    expect(t.fake.revoked).toEqual(['cal-refresh']);

    // And the other way round: calendar first keeps the grant for mail.
    const t2 = setup({ calendarConnectionFor: 'chang@gmail.test' });
    const g2 = await t2.mail.connect('google');
    const cd2 = await t2.calendars.disconnect('cal-1', false);
    expect(cd2).toMatchObject({ ok: true, revoked: false, keptForMail: true });
    expect(g2.ok && (await t2.mail.disconnect(g2.connectionId))).toEqual({ ok: true, revoked: true });
  });

  it('never logs tokens or message content, and errors carry no tokens', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => undefined));
    const t = setup();
    const g = await t.mail.connect('google'); const m = await t.mail.connect('microsoft');
    if (!g.ok || !m.ok) throw new Error('connect failed');
    const results: unknown[] = [];
    for (const id of [g.connectionId, m.connectionId]) {
      results.push(await t.mail.search(id, 'invoice'), await t.mail.open(id, 'm001'), await t.mail.open(id, 'nope'));
    }
    t.fake.expireAllAccessTokens(); t.fake.refreshValid.clear();
    results.push(await t.mail.search(g.connectionId, ''), await t.mail.connect('google').then(() => t.mail.disconnect(g.connectionId)));
    const printed = spies.flatMap((s) => s.mock.calls.flat()).map(String).join('\n');
    expect(printed).not.toMatch(/mail-access|mail-refresh|SECRET-BODY|Invoice/);
    expect(spies.every((s) => s.mock.calls.length === 0)).toBe(true);
    const errors = results.filter((r): r is { ok: false; error: string } => !!r && (r as { ok: boolean }).ok === false).map((r) => r.error).join('\n');
    expect(errors).not.toMatch(/mail-access|mail-refresh|Bearer/);
  });
});
