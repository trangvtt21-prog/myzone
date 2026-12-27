// Connected email (v1.8): Gmail API and Microsoft Graph mail behind one interface.
//
// Privacy rules built in here:
// - Nothing runs in the background: these calls happen only when the user opens
//   the "From email" picker, searches, or picks a message.
// - A search returns only sender, subject and date for one page (20) of messages,
//   never bodies or snippets. Gmail is asked for those headers only (`fields`).
// - Only the one message the user picks is read in full (its text; attachments
//   are never downloaded). The app keeps nothing unless the user copies it.
// - Read-only: there is no send, reply, forward, move or delete call anywhere.
import { Http } from './http';
import { ProviderError, type FetchLike, type ProviderId, type TokenSource } from './types';

export const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1/users/me';
export const GRAPH_MAIL_API = 'https://graph.microsoft.com/v1.0';
export const MAIL_PAGE_SIZE = 20;
/** Longest message text handed to the screen (the user still chooses what is copied). */
export const MAX_BODY_CHARS = 20_000;

export interface MailSummary { id: string; from: string; subject: string; receivedAt: string }
export interface MailContent {
  id: string;
  threadId?: string;
  from: string;
  to: string;
  subject: string;
  receivedAt: string;
  bodyText: string;
  truncated: boolean;
  /** opens the message in Gmail / Outlook on the web */
  link?: string;
}

export interface MailProvider {
  readonly id: ProviderId;
  search(query: string, pageToken?: string): Promise<{ items: MailSummary[]; nextPageToken?: string }>;
  get(messageId: string): Promise<MailContent>;
}

const enc = encodeURIComponent;
const MESSAGE_ID = /^[A-Za-z0-9_\-=+/.]{1,500}$/;

export function checkMessageId(id: string) {
  if (typeof id !== 'string' || !MESSAGE_ID.test(id)) throw new ProviderError('That email could not be found.', 400, 'bad_id');
  return id;
}

export function checkQuery(q: string) {
  const s = String(q ?? '').replace(/[\r\n\t]+/g, ' ').trim();
  if (s.length > 200) throw new ProviderError('Please use a shorter search.', 400, 'bad_query');
  return s;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

/** Plain text from an email's HTML (no scripts or styles; links keep their text only). */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head|title)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|blockquote)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+\d*);/gi, (m, e: string) => {
      if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/[ \t ]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function clip(text: string): { bodyText: string; truncated: boolean } {
  const t = text.replace(/\r\n/g, '\n').trim();
  return t.length > MAX_BODY_CHARS ? { bodyText: t.slice(0, MAX_BODY_CHARS), truncated: true } : { bodyText: t, truncated: false };
}

function base64UrlToText(data: string): string {
  const b = atob(data.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (data.length % 4)) % 4));
  return new TextDecoder().decode(Uint8Array.from(b, (c) => c.charCodeAt(0)));
}

function isoOr(s: string | undefined, fallback: string) {
  const d = s ? new Date(s) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toISOString() : fallback;
}

// ---------------- Gmail ----------------

interface GHeader { name: string; value: string }
interface GPart { mimeType?: string; filename?: string; headers?: GHeader[]; body?: { data?: string; attachmentId?: string; size?: number }; parts?: GPart[] }
interface GMessage { id: string; threadId?: string; internalDate?: string; payload?: GPart }

const header = (p: GPart | undefined, name: string) => p?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? '';

/** The message text: text/plain if there is one, otherwise text/html turned into text. Attachments are skipped. */
export function gmailBody(p: GPart | undefined): string {
  const plain: string[] = [];
  const html: string[] = [];
  const walk = (part: GPart | undefined) => {
    if (!part) return;
    if (part.filename || part.body?.attachmentId) return; // attachment: never downloaded
    if (part.body?.data && part.mimeType === 'text/plain') plain.push(base64UrlToText(part.body.data));
    else if (part.body?.data && part.mimeType === 'text/html') html.push(base64UrlToText(part.body.data));
    part.parts?.forEach(walk);
  };
  walk(p);
  return plain.length ? plain.join('\n\n') : htmlToText(html.join('\n'));
}

export class GmailProvider implements MailProvider {
  readonly id = 'google' as const;
  private http: Http;
  constructor(fetch: FetchLike, tokens: TokenSource, sleep?: (ms: number) => Promise<void>) { this.http = new Http({ fetch, tokens, sleep }); }

  async search(query: string, pageToken?: string) {
    const q = checkQuery(query);
    const { data } = await this.http.json<{ messages?: { id: string }[]; nextPageToken?: string }>('GET',
      `${GMAIL_API}/messages?maxResults=${MAIL_PAGE_SIZE}${q ? `&q=${enc(q)}` : ''}${pageToken ? `&pageToken=${enc(String(pageToken).slice(0, 500))}` : ''}`);
    const items: MailSummary[] = [];
    for (const m of data.messages ?? []) {
      // Headers only: sender, subject, date. No snippet, no body.
      const { data: g } = await this.http.json<GMessage>('GET',
        `${GMAIL_API}/messages/${enc(checkMessageId(m.id))}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date&fields=id,internalDate,payload/headers`);
      items.push({ id: g.id, from: header(g.payload, 'From'), subject: header(g.payload, 'Subject') || '(no subject)', receivedAt: isoOr(g.internalDate ? new Date(Number(g.internalDate)).toISOString() : header(g.payload, 'Date'), new Date(0).toISOString()) });
    }
    return { items, ...(data.nextPageToken ? { nextPageToken: data.nextPageToken } : {}) };
  }

  async get(messageId: string): Promise<MailContent> {
    const { data: g } = await this.http.json<GMessage>('GET', `${GMAIL_API}/messages/${enc(checkMessageId(messageId))}?format=full`);
    return {
      id: g.id,
      threadId: g.threadId,
      from: header(g.payload, 'From'),
      to: header(g.payload, 'To'),
      subject: header(g.payload, 'Subject') || '(no subject)',
      receivedAt: isoOr(g.internalDate ? new Date(Number(g.internalDate)).toISOString() : header(g.payload, 'Date'), new Date(0).toISOString()),
      ...clip(gmailBody(g.payload)),
      link: `https://mail.google.com/mail/u/0/#all/${enc(g.threadId ?? g.id)}`,
    };
  }
}

// ---------------- Microsoft Graph ----------------

interface MAddress { emailAddress?: { name?: string; address?: string } }
interface MMessage { id: string; subject?: string; from?: MAddress; toRecipients?: MAddress[]; receivedDateTime?: string; body?: { contentType?: string; content?: string }; webLink?: string; conversationId?: string }

const addr = (a?: MAddress) => {
  const n = a?.emailAddress?.name?.trim();
  const e = a?.emailAddress?.address?.trim();
  return n && e && n !== e ? `${n} <${e}>` : (e ?? n ?? '');
};

export class GraphMailProvider implements MailProvider {
  readonly id = 'microsoft' as const;
  private http: Http;
  constructor(fetch: FetchLike, tokens: TokenSource, sleep?: (ms: number) => Promise<void>) { this.http = new Http({ fetch, tokens, sleep }); }

  async search(query: string, pageToken?: string) {
    const q = checkQuery(query);
    let url: string;
    if (pageToken) {
      if (!pageToken.startsWith(`${GRAPH_MAIL_API}/`)) throw new ProviderError('That page of results is no longer available.', 400, 'bad_page');
      url = pageToken;
    } else {
      // $search cannot be combined with $orderby; without a search, newest first.
      url = `${GRAPH_MAIL_API}/me/messages?$select=id,subject,from,receivedDateTime&$top=${MAIL_PAGE_SIZE}${q ? `&$search=${enc(`"${q.replace(/"/g, '')}"`)}` : '&$orderby=receivedDateTime%20desc'}`;
    }
    const { data } = await this.http.json<{ value?: MMessage[]; '@odata.nextLink'?: string }>('GET', url);
    const items = (data.value ?? []).map((m): MailSummary => ({ id: m.id, from: addr(m.from), subject: m.subject || '(no subject)', receivedAt: isoOr(m.receivedDateTime, new Date(0).toISOString()) }));
    const next = data['@odata.nextLink'];
    return { items, ...(next && next.startsWith(`${GRAPH_MAIL_API}/`) ? { nextPageToken: next } : {}) };
  }

  async get(messageId: string): Promise<MailContent> {
    const { data: m } = await this.http.json<MMessage>('GET',
      `${GRAPH_MAIL_API}/me/messages/${enc(checkMessageId(messageId))}?$select=id,subject,from,toRecipients,receivedDateTime,body,webLink,conversationId`,
      undefined, { Prefer: 'outlook.body-content-type="text"' });
    const raw = m.body?.content ?? '';
    const text = m.body?.contentType?.toLowerCase() === 'html' ? htmlToText(raw) : raw;
    const link = typeof m.webLink === 'string' && /^https:\/\/[a-z0-9.-]*(outlook\.(office|office365|live)\.com|outlook\.com)\//i.test(m.webLink) ? m.webLink : undefined;
    return {
      id: m.id,
      threadId: m.conversationId,
      from: addr(m.from),
      to: (m.toRecipients ?? []).map(addr).filter(Boolean).join(', '),
      subject: m.subject || '(no subject)',
      receivedAt: isoOr(m.receivedDateTime, new Date(0).toISOString()),
      ...clip(text),
      ...(link ? { link } : {}),
    };
  }
}
