// OAuth 2.0 authorization code flow with PKCE for an installed app.
// - Microsoft: public client, no client secret at all.
// - Google: Google requires a client secret for its token endpoint, so the code
//   exchange and refresh go through YOUR backend (a Supabase Edge Function,
//   supabase/functions/google-oauth) that keeps the secret. The app never has it.
// Minimal scopes: read-only first; write access is asked for only when the
// user turns on "Allow changes from this app".
import type { ProviderId } from './types';

export interface OAuthConfig {
  /** OAuth client id (public, not a secret) */
  clientId: string;
  /** Microsoft only: "common", "consumers", "organizations" or a tenant id */
  tenant?: string;
}

export interface TokenSet {
  access_token: string;
  refresh_token?: string;
  /** epoch ms */
  expires_at: number;
  scope?: string;
  id_token?: string;
}

export const SCOPES: Record<ProviderId, { read: string[]; write: string[] }> = {
  google: {
    read: ['openid', 'email', 'https://www.googleapis.com/auth/calendar.calendarlist.readonly', 'https://www.googleapis.com/auth/calendar.events.readonly'],
    write: ['openid', 'email', 'https://www.googleapis.com/auth/calendar.calendarlist.readonly', 'https://www.googleapis.com/auth/calendar.events'],
  },
  microsoft: {
    read: ['openid', 'email', 'offline_access', 'User.Read', 'Calendars.Read'],
    write: ['openid', 'email', 'offline_access', 'User.Read', 'Calendars.ReadWrite'],
  },
};

/**
 * Email (v1.8): a separate sign-in with its own tokens, read-only. Reading one chosen
 * message's text needs gmail.readonly / Mail.Read (Gmail's metadata scope and Graph's
 * Mail.ReadBasic cannot return the body). No send, modify or delete scope is ever asked for.
 */
export const MAIL_SCOPES: Record<ProviderId, string[]> = {
  google: ['openid', 'email', 'https://www.googleapis.com/auth/gmail.readonly'],
  microsoft: ['openid', 'email', 'offline_access', 'User.Read', 'Mail.Read'],
};

export const GOOGLE_AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_REVOKE = 'https://oauth2.googleapis.com/revoke';
export const msAuthority = (tenant = 'common') => `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0`;
/** Where a person removes the app's access to their Microsoft account (Microsoft has no revoke call for apps). */
export const MICROSOFT_CONSENT_PAGES = ['https://account.live.com/consent/Manage', 'https://myapps.microsoft.com'];

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export function randomString(bytes = 32): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return b64url(a);
}

export async function pkcePair(): Promise<{ verifier: string; challenge: string }> {
  const verifier = randomString(48);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  return { verifier, challenge: b64url(digest) };
}

export function authUrl(provider: ProviderId, cfg: OAuthConfig, o: { redirectUri: string; state: string; challenge: string; write: boolean; scopes?: string[]; loginHint?: string }): string {
  const scope = (o.scopes ?? (o.write ? SCOPES[provider].write : SCOPES[provider].read)).join(' ');
  const p = new URLSearchParams({ client_id: cfg.clientId, redirect_uri: o.redirectUri, response_type: 'code', scope, state: o.state, code_challenge: o.challenge, code_challenge_method: 'S256' });
  if (o.loginHint) p.set('login_hint', o.loginHint);
  if (provider === 'google') {
    p.set('access_type', 'offline');
    p.set('prompt', 'consent');
    return `${GOOGLE_AUTH}?${p}`;
  }
  p.set('response_mode', 'query');
  p.set('prompt', 'select_account');
  return `${msAuthority(cfg.tenant)}/authorize?${p}`;
}

/** Read the token endpoint's answer into a TokenSet (expires a minute early). */
export function parseTokens(json: Record<string, unknown>, now: number, previous?: TokenSet): TokenSet {
  if (typeof json.access_token !== 'string') throw new Error(typeof json.error === 'string' ? `Sign-in failed (${json.error})` : 'Sign-in failed');
  const life = Number(json.expires_in ?? 3600);
  return {
    access_token: json.access_token,
    // Providers may rotate refresh tokens; keep the old one when no new one is sent.
    refresh_token: typeof json.refresh_token === 'string' ? json.refresh_token : previous?.refresh_token,
    expires_at: now + Math.max(60, life - 60) * 1000,
    scope: typeof json.scope === 'string' ? json.scope : previous?.scope,
    id_token: typeof json.id_token === 'string' ? json.id_token : previous?.id_token,
  };
}

/** Email shown in the app (from the id token; display only, never trusted for access). */
export function emailFromIdToken(idToken?: string): string | null {
  if (!idToken) return null;
  try {
    const part = idToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(atob(part + '='.repeat((4 - (part.length % 4)) % 4))) as { email?: string; preferred_username?: string };
    return (claims.email ?? claims.preferred_username ?? null)?.slice(0, 200) ?? null;
  } catch { return null; }
}

/** Did the provider grant write access? */
export function hasWrite(provider: ProviderId, scope?: string): boolean {
  const s = (scope ?? '').split(/\s+/);
  return provider === 'google' ? s.includes('https://www.googleapis.com/auth/calendar.events') || s.includes('https://www.googleapis.com/auth/calendar')
    : s.some((x) => /Calendars\.ReadWrite$/i.test(x));
}

export function validateOAuthConfig(provider: ProviderId, clientId: string, extra: { tenant?: string } = {}): { ok: true; cfg: OAuthConfig } | { ok: false; error: string } {
  const id = String(clientId ?? '').trim();
  if (provider === 'google' && !/^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/.test(id)) return { ok: false, error: 'That does not look like a Google OAuth client id (…apps.googleusercontent.com).' };
  if (provider === 'microsoft' && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return { ok: false, error: 'That does not look like a Microsoft application (client) id.' };
  const tenant = (extra.tenant ?? 'common').trim() || 'common';
  if (!/^[A-Za-z0-9.-]{1,100}$/.test(tenant)) return { ok: false, error: 'Unknown tenant.' };
  return { ok: true, cfg: { clientId: id, ...(provider === 'microsoft' ? { tenant } : {}) } };
}
