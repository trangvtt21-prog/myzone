// Mock Google Calendar + Microsoft Graph + their token endpoints, with the
// behaviour the app relies on: paging, sync tokens / delta links, 410 for an
// expired cursor, deleted events, etags + If-Match (412), token expiry.
import type { FetchLike } from '../../../src/shared/integrations/types';

export interface FakeEvent { id: string; cal: string; title: string; allDay?: boolean; start: string; end: string; seq: number; deleted?: boolean; etag: string }

const res = (status: number, body: unknown, headers: Record<string, string> = {}) => ({
  status, ok: status >= 200 && status < 300,
  headers: { get: (n: string) => headers[n.toLowerCase()] ?? null },
  text: async () => (body === undefined ? '' : JSON.stringify(body)),
});

export class FakeProviders {
  seq = 0;
  events = new Map<string, FakeEvent>();
  calendars: Record<'google' | 'microsoft', { id: string; name: string; primary: boolean; canEdit: boolean }[]> = {
    google: [{ id: 'me@gmail.test', name: 'Me', primary: true, canEdit: true }, { id: 'family#cal', name: 'Family', primary: false, canEdit: false }],
    microsoft: [{ id: 'AAMkCal1', name: 'Calendar', primary: true, canEdit: true }, { id: 'AAMkCal2', name: 'Birthdays', primary: false, canEdit: false }],
  };
  /** access tokens currently valid, by provider */
  valid = new Set<string>();
  issued = 0;
  grantedScope: Record<string, string> = {};
  revoked: string[] = [];
  expiredCursors = new Set<string>();
  /** every request, for checks (no secrets in app requests, If-Match present…) */
  log: { url: string; method: string; headers: Record<string, string>; body?: string }[] = [];
  pageSize = 2;
  refreshTokensValid = new Set<string>();

  add(cal: string, e: Partial<FakeEvent> & { id: string; title: string; start: string; end: string }) {
    const ev: FakeEvent = { cal, allDay: false, ...e, seq: ++this.seq, etag: `"e${this.seq}"` };
    this.events.set(`${cal}|${e.id}`, ev);
    return ev;
  }
  change(cal: string, id: string, patch: Partial<FakeEvent>) {
    const ev = this.events.get(`${cal}|${id}`)!;
    Object.assign(ev, patch, { seq: ++this.seq, etag: `"e${this.seq}"` });
  }
  remove(cal: string, id: string) { this.change(cal, id, { deleted: true }); }

  private issue(provider: string, scope: string, rotate: boolean) {
    const access = `${provider}-access-${++this.issued}`;
    this.valid.add(access);
    const refresh = `${provider}-refresh-${this.issued}`;
    this.refreshTokensValid.add(refresh);
    this.grantedScope[access] = scope;
    const idClaims = btoa(JSON.stringify({ email: provider === 'google' ? 'chang@gmail.test' : 'chang@outlook.test' })).replace(/=+$/, '');
    return { access_token: access, refresh_token: rotate ? refresh : undefined, expires_in: 3600, scope, id_token: `h.${idClaims}.s`, token_type: 'Bearer' };
  }

  fetch: FetchLike = async (url, init = {}) => {
    const method = init.method ?? 'GET';
    const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    this.log.push({ url, method, headers, body: init.body });
    const u = new URL(url);

    // ----- token endpoints -----
    if (u.hostname === 'proj.supabase.test' && u.pathname === '/functions/v1/google-oauth') {
      if (headers.authorization !== 'Bearer user-session') return res(401, { error: 'unauthorized' });
      const b = JSON.parse(init.body ?? '{}');
      if (b.client_secret) return res(400, { error: 'app must not send a secret' });
      if (b.grant_type === 'authorization_code') {
        if (!b.code_verifier || !/^http:\/\/127\.0\.0\.1:\d+$/.test(b.redirect_uri)) return res(400, { error: 'invalid_request' });
        return res(200, this.issue('google', b.code === 'code-write' ? 'openid email https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/calendar.events' : 'openid email https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/calendar.events.readonly', true));
      }
      if (b.grant_type === 'refresh_token') {
        if (!this.refreshTokensValid.has(b.refresh_token)) return res(400, { error: 'invalid_grant' });
        const t = this.issue('google', 'openid email https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/calendar.events.readonly', false);
        return res(200, t);
      }
    }
    if (u.hostname === 'login.microsoftonline.com' && u.pathname.endsWith('/oauth2/v2.0/token')) {
      const b = new URLSearchParams(init.body ?? '');
      if (b.get('client_secret')) return res(400, { error: 'public client must not send a secret' });
      if (b.get('grant_type') === 'authorization_code') {
        if (!b.get('code_verifier')) return res(400, { error: 'invalid_request' });
        return res(200, this.issue('microsoft', b.get('scope')!.includes('ReadWrite') ? 'Calendars.ReadWrite User.Read' : 'Calendars.Read User.Read', true));
      }
      if (b.get('grant_type') === 'refresh_token') {
        if (!this.refreshTokensValid.has(b.get('refresh_token')!)) return res(400, { error: 'invalid_grant' });
        this.refreshTokensValid.delete(b.get('refresh_token')!); // Microsoft rotates refresh tokens
        return res(200, this.issue('microsoft', 'Calendars.Read User.Read', true));
      }
    }
    if (url.startsWith('https://oauth2.googleapis.com/revoke')) { this.revoked.push(new URLSearchParams(init.body ?? '').get('token')!); return res(200, {}); }

    // ----- APIs need a valid token -----
    const token = (headers.authorization ?? '').replace(/^Bearer /, '');
    if (!this.valid.has(token)) return res(401, { error: { message: 'Invalid Credentials', code: 401 } });
    const canWrite = /calendar\.events(\s|$)|ReadWrite/.test(this.grantedScope[token] ?? '');

    if (u.hostname === 'www.googleapis.com') return this.google(u, method, headers, init.body, canWrite);
    if (u.hostname === 'graph.microsoft.com') return this.graph(u, method, headers, init.body, canWrite);
    return res(404, { error: 'not found' });
  };

  private page<T>(list: T[], start: number) { return { items: list.slice(start, start + this.pageSize), next: start + this.pageSize < list.length ? start + this.pageSize : null }; }

  private google(u: URL, method: string, headers: Record<string, string>, body: string | undefined, canWrite: boolean) {
    const p = u.pathname.replace('/calendar/v3', '');
    if (p === '/users/me/calendarList') return res(200, { items: this.calendars.google.map((c) => ({ id: c.id, summary: c.name, primary: c.primary, accessRole: c.canEdit ? 'owner' : 'reader', backgroundColor: '#f7b8cc' })) });
    const m = p.match(/^\/calendars\/([^/]+)\/events(?:\/([^/]+))?$/);
    if (!m) return res(404, {});
    const cal = decodeURIComponent(m[1]);
    const evId = m[2] && decodeURIComponent(m[2]);
    const toG = (e: FakeEvent) => e.deleted ? { id: e.id, status: 'cancelled' } : {
      id: e.id, status: 'confirmed', summary: e.title, etag: e.etag, updated: '2026-12-14T00:00:00Z', htmlLink: `https://calendar.google.com/event?eid=${e.id}`,
      start: e.allDay ? { date: e.start } : { dateTime: e.start, timeZone: 'Asia/Ho_Chi_Minh' }, end: e.allDay ? { date: e.end } : { dateTime: e.end, timeZone: 'Asia/Ho_Chi_Minh' },
    };
    if (method === 'GET' && !evId) {
      const sync = u.searchParams.get('syncToken');
      if (sync && u.searchParams.get('timeMin')) return res(400, { error: { message: 'syncToken with timeMin', code: 400 } });
      if (sync && this.expiredCursors.has(sync)) return res(410, { error: { message: 'Sync token is no longer valid', code: 410, errors: [{ reason: 'fullSyncRequired' }] } });
      const since = sync ? Number(sync.replace('g-sync-', '')) : -1;
      const all = [...this.events.values()].filter((e) => e.cal === cal && (since < 0 ? !e.deleted : e.seq > since)).sort((a, b) => a.seq - b.seq);
      const start = Number(u.searchParams.get('pageToken') ?? 0);
      const { items, next } = this.page(all, start);
      return res(200, { items: items.map(toG), ...(next !== null ? { nextPageToken: String(next) } : { nextSyncToken: `g-sync-${this.seq}` }) });
    }
    if (!canWrite) return res(403, { error: { message: 'Insufficient Permission', code: 403 } });
    const cur = evId ? this.events.get(`${cal}|${evId}`) : undefined;
    if (evId && (!cur || cur.deleted)) return res(404, { error: { message: 'Not Found', code: 404 } });
    if (cur && headers['if-match'] && headers['if-match'] !== cur.etag) return res(412, { error: { message: 'Precondition Failed', code: 412 } });
    if (method === 'DELETE') { this.remove(cal, evId!); return res(204, undefined); }
    const b = JSON.parse(body ?? '{}');
    const fields = { title: b.summary, allDay: !!b.start.date, start: b.start.date ?? b.start.dateTime, end: b.end.date ?? b.end.dateTime };
    if (method === 'POST') return res(200, toG(this.add(cal, { id: `new${this.seq + 1}`, ...fields })));
    this.change(cal, evId!, fields);
    return res(200, toG(this.events.get(`${cal}|${evId}`)!));
  }

  private graph(u: URL, method: string, headers: Record<string, string>, body: string | undefined, canWrite: boolean) {
    const p = u.pathname.replace('/v1.0', '');
    if (p === '/me/calendars') return res(200, { value: this.calendars.microsoft.map((c) => ({ id: c.id, name: c.name, isDefaultCalendar: c.primary, canEdit: c.canEdit, hexColor: '' })) });
    const toM = (e: FakeEvent) => e.deleted ? { id: e.id, '@removed': { reason: 'deleted' } } : {
      id: e.id, subject: e.title, '@odata.etag': `W/${e.etag}`, isAllDay: !!e.allDay, lastModifiedDateTime: '2026-12-14T00:00:00Z', webLink: `https://outlook.live.com/owa/?itemid=${e.id}`,
      start: { dateTime: e.allDay ? `${e.start}T00:00:00.0000000` : e.start.replace('Z', '.0000000'), timeZone: 'UTC' }, end: { dateTime: e.allDay ? `${e.end}T00:00:00.0000000` : e.end.replace('Z', '.0000000'), timeZone: 'UTC' },
      body: { contentType: 'text', content: 'details' },
    };
    const d = p.match(/^\/me\/calendars\/([^/]+)\/calendarView\/delta$/);
    if (d && method === 'GET') {
      if (!/outlook\.timezone="UTC"/.test(headers.prefer ?? '')) return res(400, { error: { code: 'BadRequest', message: 'expected UTC' } });
      const cal = decodeURIComponent(d[1]);
      const token = u.searchParams.get('$deltatoken');
      const skip = u.searchParams.get('$skiptoken');
      if (token && this.expiredCursors.has(token)) return res(410, { error: { code: 'syncStateNotFound', message: 'The sync state was not found' } });
      if (!token && !skip && (!u.searchParams.get('startDateTime') || !u.searchParams.get('endDateTime'))) return res(400, { error: { code: 'BadRequest', message: 'window required' } });
      const [since, start] = skip ? skip.split('-').map(Number) : [token ? Number(token) : -1, 0];
      const all = [...this.events.values()].filter((e) => e.cal === cal && (since < 0 ? !e.deleted : e.seq > since)).sort((a, b) => a.seq - b.seq);
      const { items, next } = this.page(all, start);
      const base = `https://graph.microsoft.com/v1.0/me/calendars/${encodeURIComponent(cal)}/calendarView/delta`;
      return res(200, { value: items.map(toM), ...(next !== null ? { '@odata.nextLink': `${base}?$skiptoken=${since}-${next}` } : { '@odata.deltaLink': `${base}?$deltatoken=${this.seq}` }) });
    }
    if (!canWrite) return res(403, { error: { code: 'ErrorAccessDenied', message: 'Access is denied.' } });
    const create = p.match(/^\/me\/calendars\/([^/]+)\/events$/);
    const one = p.match(/^\/me\/events\/([^/]+)$/);
    const parse = () => {
      const b = JSON.parse(body ?? '{}');
      return { title: b.subject, allDay: !!b.isAllDay, start: b.isAllDay ? b.start.dateTime.slice(0, 10) : `${b.start.dateTime}`.replace(/(\.\d+)?$/, '') + (b.start.dateTime.endsWith('Z') ? '' : 'Z'), end: b.isAllDay ? b.end.dateTime.slice(0, 10) : `${b.end.dateTime}`.replace(/(\.\d+)?$/, '') + (b.end.dateTime.endsWith('Z') ? '' : 'Z') };
    };
    if (create && method === 'POST') return res(201, toM(this.add(decodeURIComponent(create[1]), { id: `AAMkNew${this.seq + 1}`, ...parse() })));
    if (one) {
      const id = decodeURIComponent(one[1]);
      const cur = [...this.events.values()].find((e) => e.id === id && !e.deleted);
      if (!cur) return res(404, { error: { code: 'ErrorItemNotFound', message: 'not found' } });
      if (headers['if-match'] && headers['if-match'] !== `W/${cur.etag}`) return res(412, { error: { code: 'ErrorIrresolvableConflict', message: 'changed' } });
      if (method === 'DELETE') { this.remove(cur.cal, id); return res(204, undefined); }
      this.change(cur.cal, id, parse());
      return res(200, toM(this.events.get(`${cur.cal}|${id}`)!));
    }
    return res(404, {});
  }
}
