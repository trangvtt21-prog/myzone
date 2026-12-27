// Mock Gmail API + Microsoft Graph mail + their token endpoints. Records every
// request so tests can check: read-only (GET only), headers-only listing, no
// attachment downloads, no secrets sent by the app, refresh and revoke.
import type { FetchLike } from '../../../src/shared/integrations/types';

const res = (status: number, body: unknown, headers: Record<string, string> = {}) => ({
  status, ok: status >= 200 && status < 300,
  headers: { get: (n: string) => headers[n.toLowerCase()] ?? null },
  text: async () => (body === undefined ? '' : JSON.stringify(body)),
});
const b64url = (s: string) => Buffer.from(s, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export interface FakeMessage { id: string; from: string; to: string; subject: string; at: string; text: string; html?: string; attachment?: boolean }

export const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';

export class FakeMail {
  messages: FakeMessage[] = [];
  valid = new Set<string>();
  scopeOf: Record<string, string> = {};
  refreshValid = new Set<string>();
  revoked: string[] = [];
  issued = 0;
  /** what the user ticks on the consent screen (tests can take mail access away) */
  grant: { google: string; microsoft: string } = { google: `openid email ${GMAIL_SCOPE}`, microsoft: 'Mail.Read User.Read' };
  log: { url: string; method: string; headers: Record<string, string>; body?: string }[] = [];

  constructor(n = 25) {
    for (let i = 1; i <= n; i++) {
      this.messages.push({
        id: `m${String(i).padStart(3, '0')}`, from: i === 1 ? 'Anna Tran <anna@example.test>' : `sender${i}@example.test`, to: 'chang@example.test',
        subject: i === 1 ? 'Invoice for December' : `Newsletter ${i}`, at: new Date(Date.UTC(2026, 11, 14, 2, 0) - i * 3600_000).toISOString(),
        text: i === 1 ? 'Hi Chang,\nPlease pay invoice #42 by Friday.\nSECRET-BODY-LINE\nThanks, Anna' : `Body ${i}`,
        html: i === 1 ? '<p>Hi Chang,</p><p>Please pay invoice <b>#42</b> by Friday.</p><p>SECRET-BODY-LINE</p>' : undefined,
        attachment: i === 1,
      });
    }
  }

  private issue(provider: 'google' | 'microsoft', rotate: boolean) {
    const access = `${provider}-mail-access-${++this.issued}`;
    const refresh = `${provider}-mail-refresh-${this.issued}`;
    this.valid.add(access);
    this.refreshValid.add(refresh);
    this.scopeOf[access] = this.grant[provider];
    const claims = btoa(JSON.stringify({ email: provider === 'google' ? 'chang@gmail.test' : 'chang@outlook.test' })).replace(/=+$/, '');
    return { access_token: access, refresh_token: rotate ? refresh : undefined, expires_in: 3600, scope: this.grant[provider], id_token: `h.${claims}.s` };
  }

  /** Make every access token stop working at the provider (e.g. revoked elsewhere). */
  expireAllAccessTokens() { this.valid.clear(); }

  fetch: FetchLike = async (url, init = {}) => {
    const method = init.method ?? 'GET';
    const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    this.log.push({ url, method, headers, body: init.body });
    const u = new URL(url);

    if (u.hostname === 'proj.supabase.test' && u.pathname === '/functions/v1/google-oauth') {
      if (headers.authorization !== 'Bearer user-session') return res(401, { error: 'unauthorized' });
      const b = JSON.parse(init.body ?? '{}');
      if (b.client_secret) return res(400, { error: 'app must not send a secret' });
      if (b.grant_type === 'authorization_code') return b.code_verifier ? res(200, this.issue('google', true)) : res(400, { error: 'invalid_request' });
      if (b.grant_type === 'refresh_token') return this.refreshValid.has(b.refresh_token) ? res(200, this.issue('google', false)) : res(400, { error: 'invalid_grant' });
    }
    if (u.hostname === 'login.microsoftonline.com' && u.pathname.endsWith('/oauth2/v2.0/token')) {
      const b = new URLSearchParams(init.body ?? '');
      if (b.get('client_secret')) return res(400, { error: 'public client must not send a secret' });
      if (b.get('grant_type') === 'authorization_code') return b.get('code_verifier') ? res(200, this.issue('microsoft', true)) : res(400, { error: 'invalid_request' });
      if (b.get('grant_type') === 'refresh_token') {
        const r = b.get('refresh_token')!;
        if (!this.refreshValid.has(r)) return res(400, { error: 'invalid_grant' });
        this.refreshValid.delete(r); // Microsoft rotates refresh tokens
        return res(200, this.issue('microsoft', true));
      }
    }
    if (url.startsWith('https://oauth2.googleapis.com/revoke')) { this.revoked.push(new URLSearchParams(init.body ?? '').get('token')!); return res(200, {}); }

    const token = (headers.authorization ?? '').replace(/^Bearer /, '');
    if (!this.valid.has(token)) return res(401, { error: { message: 'Invalid Credentials', code: 401 } });
    if (method !== 'GET') return res(405, { error: { message: 'mock: read-only', code: 405 } });
    const scope = this.scopeOf[token] ?? '';

    if (u.hostname === 'gmail.googleapis.com') {
      if (!scope.includes(GMAIL_SCOPE)) return res(403, { error: { message: 'Request had insufficient authentication scopes.', code: 403, errors: [{ reason: 'insufficientPermissions' }] } });
      return this.gmail(u);
    }
    if (u.hostname === 'graph.microsoft.com') {
      if (!/Mail\.Read/.test(scope)) return res(403, { error: { code: 'ErrorAccessDenied', message: 'Access is denied.' } });
      return this.graph(u, headers);
    }
    return res(404, { error: 'not found' });
  };

  private find(q: string) {
    const s = q.toLowerCase().replace(/^from:/, '');
    return this.messages.filter((m) => !s || m.subject.toLowerCase().includes(s) || m.from.toLowerCase().includes(s));
  }

  private gmail(u: URL) {
    const base = '/gmail/v1/users/me/messages';
    if (u.pathname === base) {
      const list = this.find(u.searchParams.get('q') ?? '');
      const start = Number(u.searchParams.get('pageToken') ?? 0);
      const size = Number(u.searchParams.get('maxResults') ?? 100);
      const page = list.slice(start, start + size);
      return res(200, { messages: page.map((m) => ({ id: m.id, threadId: `t-${m.id}` })), ...(start + size < list.length ? { nextPageToken: String(start + size) } : {}) });
    }
    const id = decodeURIComponent(u.pathname.slice(base.length + 1));
    if (id.includes('/')) return res(404, { error: { message: 'not found', code: 404 } }); // attachments are never asked for
    const m = this.messages.find((x) => x.id === id);
    if (!m) return res(404, { error: { message: 'Requested entity was not found.', code: 404 } });
    const hdrs = [{ name: 'From', value: m.from }, { name: 'To', value: m.to }, { name: 'Subject', value: m.subject }, { name: 'Date', value: new Date(m.at).toUTCString() }];
    if (u.searchParams.get('format') === 'metadata') {
      const want = u.searchParams.getAll('metadataHeaders');
      return res(200, { id: m.id, internalDate: String(Date.parse(m.at)), payload: { headers: hdrs.filter((h) => want.includes(h.name)) } }); // fields= keeps out snippet etc.
    }
    const parts = [
      { mimeType: 'multipart/alternative', parts: [
        { mimeType: 'text/plain', body: { data: b64url(m.text) } },
        ...(m.html ? [{ mimeType: 'text/html', body: { data: b64url(m.html) } }] : []),
      ] },
      ...(m.attachment ? [{ mimeType: 'application/pdf', filename: 'invoice.pdf', body: { attachmentId: 'att1', size: 9999 } }] : []),
    ];
    return res(200, { id: m.id, threadId: `t-${m.id}`, internalDate: String(Date.parse(m.at)), snippet: m.text.slice(0, 50), payload: { mimeType: 'multipart/mixed', headers: hdrs, parts } });
  }

  private graph(u: URL, _headers: Record<string, string>) {
    const base = '/v1.0/me/messages';
    const addr = (s: string) => { const m = /^(.*)<(.+)>$/.exec(s); return { emailAddress: m ? { name: m[1].trim(), address: m[2] } : { address: s } }; };
    if (u.pathname === base) {
      const search = (u.searchParams.get('$search') ?? '').replace(/"/g, '');
      const list = this.find(search);
      const top = Number(u.searchParams.get('$top') ?? 10);
      const skip = Number(u.searchParams.get('$skip') ?? 0);
      const page = list.slice(skip, skip + top);
      const next = skip + top < list.length ? `https://graph.microsoft.com/v1.0/me/messages?$select=id,subject,from,receivedDateTime&$top=${top}&$skip=${skip + top}` : undefined;
      return res(200, { value: page.map((m) => ({ id: m.id, subject: m.subject, from: addr(m.from), receivedDateTime: m.at })), ...(next ? { '@odata.nextLink': next } : {}) });
    }
    const id = decodeURIComponent(u.pathname.slice(base.length + 1));
    const m = this.messages.find((x) => x.id === id);
    if (!m) return res(404, { error: { code: 'ErrorItemNotFound', message: 'The specified object was not found in the store.' } });
    // Ignores the Prefer header on purpose: the app must handle HTML too.
    return res(200, { id: m.id, subject: m.subject, from: addr(m.from), toRecipients: [addr(m.to)], receivedDateTime: m.at, body: m.html ? { contentType: 'html', content: m.html } : { contentType: 'text', content: m.text }, webLink: `https://outlook.office365.com/owa/?ItemID=${m.id}&exvsurl=1`, conversationId: `c-${m.id}` });
  }
}
