// OAuth plumbing shared by connected calendars (v1.7) and connected email (v1.8).
// Main process only. Tokens live in the Windows-encrypted (DPAPI) secret store and
// never reach the screens, logs or error messages.
import type { IntegrationProvider } from '@shared/ipc';
import { authUrl, GOOGLE_REVOKE, msAuthority, parseTokens, pkcePair, randomString, type OAuthConfig, type TokenSet } from '@shared/integrations/oauth';
import { scrub } from '@shared/integrations/http';
import { PROVIDER_LABEL, ProviderError, type FetchLike } from '@shared/integrations/types';
import type { SecretStore } from '../sync/secret-store';
import { startLoopback as realLoopback, type Loopback } from './oauth-loopback';

export interface OAuthClientOptions {
  secrets: SecretStore;
  fetch: FetchLike;
  openExternal(url: string): unknown;
  /** Google token broker (the user's Supabase Edge Function) and the signed-in user's token for it */
  googleBackend(): Promise<{ url: string; headers: Record<string, string> } | { error: string }>;
  config(provider: IntegrationProvider): OAuthConfig | undefined;
  now: () => Date;
  startLoopback?: (state: string) => Promise<Loopback>;
}

/** Something that can be marked "needs reconnect" when its tokens stop working. */
export interface ReconnectFlag { needsReconnect: boolean }

const NON_RESOURCE = /^(openid|email|profile)$/;

export class OAuthClient {
  constructor(private o: OAuthClientOptions) {}

  tokens(key: string): TokenSet | null {
    const raw = this.o.secrets.get(key);
    try { return raw ? JSON.parse(raw) as TokenSet : null; } catch { return null; }
  }

  saveTokens(key: string, t: TokenSet) { this.o.secrets.set(key, JSON.stringify(t)); }

  removeTokens(key: string) { this.o.secrets.remove(key); }

  async requireBackend(provider: IntegrationProvider) {
    if (provider !== 'google') return;
    const b = await this.o.googleBackend();
    if ('error' in b) throw new Error(b.error);
  }

  async tokenRequest(provider: IntegrationProvider, params: Record<string, string>): Promise<Record<string, unknown>> {
    const cfg = this.o.config(provider);
    if (!cfg) throw new Error(`Set up ${PROVIDER_LABEL[provider]} first.`);
    let res;
    if (provider === 'microsoft') {
      const body = new URLSearchParams({ client_id: cfg.clientId, ...params }).toString();
      res = await this.o.fetch(`${msAuthority(cfg.tenant)}/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
    } else {
      const b = await this.o.googleBackend();
      if ('error' in b) throw new Error(b.error);
      res = await this.o.fetch(b.url, { method: 'POST', headers: { ...b.headers, 'Content-Type': 'application/json' }, body: JSON.stringify(params) });
    }
    let json: Record<string, unknown> = {};
    try { json = JSON.parse(await res.text()); } catch { /* empty */ }
    if (!res.ok || typeof json.access_token !== 'string') {
      const code = typeof json.error === 'string' ? json.error : `HTTP ${res.status}`;
      throw new ProviderError(code === 'invalid_grant' ? 'Access to this account has ended. Please reconnect.' : `Sign-in with ${PROVIDER_LABEL[provider]} failed (${scrub(code)}).`, res.status === 200 ? 400 : res.status, code);
    }
    return json;
  }

  /**
   * Sign in through the system browser (PKCE + loopback) and return the tokens.
   * `scopes` is the exact list asked for; nothing broader is requested.
   */
  async authorize(provider: IntegrationProvider, scopes: string[], loginHint?: string): Promise<TokenSet> {
    const cfg = this.o.config(provider);
    if (!cfg) throw new Error(`Set up ${PROVIDER_LABEL[provider]} first (Settings → Connected calendars).`);
    await this.requireBackend(provider);
    const state = randomString(24);
    const { verifier, challenge } = await pkcePair();
    const lb = await (this.o.startLoopback ?? realLoopback)(state);
    try {
      await this.o.openExternal(authUrl(provider, cfg, { redirectUri: lb.redirectUri, state, challenge, write: false, scopes, loginHint }));
      const { code } = await lb.wait();
      const params: Record<string, string> = { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: lb.redirectUri };
      if (provider === 'microsoft') params.scope = scopes.filter((s) => !NON_RESOURCE.test(s)).join(' ');
      return parseTokens(await this.tokenRequest(provider, params), this.o.now().getTime());
    } finally {
      lb.close();
    }
  }

  /**
   * A valid access token for one stored connection, refreshed when needed.
   * `onChange` is called when the connection's reconnect flag changes.
   */
  tokenSource(key: string, provider: IntegrationProvider, flag: ReconnectFlag, fallbackScope: string, onChange: (signal: 'saved' | 'needs-reconnect') => void) {
    return {
      accessToken: async (force = false) => {
        const t = this.tokens(key);
        if (!t) { flag.needsReconnect = true; onChange('saved'); throw new ProviderError('Please reconnect this account.', 401, 'invalid_grant'); }
        if (!force && t.expires_at > this.o.now().getTime()) return t.access_token;
        if (!t.refresh_token) { flag.needsReconnect = true; onChange('saved'); throw new ProviderError('Please reconnect this account.', 401, 'invalid_grant'); }
        try {
          const params: Record<string, string> = { grant_type: 'refresh_token', refresh_token: t.refresh_token };
          if (provider === 'microsoft') params.scope = (t.scope ?? '').split(/\s+/).filter((s) => s && !NON_RESOURCE.test(s)).join(' ') || fallbackScope;
          const next = parseTokens(await this.tokenRequest(provider, params), this.o.now().getTime(), t);
          this.saveTokens(key, next);
          if (flag.needsReconnect) { flag.needsReconnect = false; onChange('saved'); }
          return next.access_token;
        } catch (err) {
          if (err instanceof ProviderError && err.needsSignIn) { flag.needsReconnect = true; onChange('needs-reconnect'); }
          throw err;
        }
      },
    };
  }

  /** Google: revoke the grant at Google. Returns true when Google confirmed (or it was already invalid). */
  async revokeGoogle(key: string): Promise<boolean> {
    const t = this.tokens(key);
    if (!t) return false;
    try {
      const res = await this.o.fetch(GOOGLE_REVOKE, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: t.refresh_token ?? t.access_token }).toString() });
      return res.ok || res.status === 400; // 400 = already invalid
    } catch { return false; } // offline: the tokens are still deleted by the caller
  }
}
