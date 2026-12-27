// Authorized JSON requests to Google / Microsoft APIs: one retry with a fresh
// token on 401, polite retries on 429 / 5xx (Retry-After), and errors that
// never contain tokens or message bodies.
import { ProviderError, type FetchLike, type TokenSource } from './types';

export interface HttpOptions { fetch: FetchLike; tokens: TokenSource; sleep?: (ms: number) => Promise<void>; maxRetries?: number }

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Remove anything that looks like a token or secret from a message. */
export function scrub(s: string): string {
  return s
    .replace(/(access_token|refresh_token|id_token|code|client_secret|code_verifier)=([^&\s"]+)/gi, '$1=[hidden]')
    .replace(/"(access_token|refresh_token|id_token|client_secret)"\s*:\s*"[^"]*"/gi, '"$1":"[hidden]"')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/g, 'Bearer [hidden]')
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+/g, '[token]')
    .replace(/ya29\.[A-Za-z0-9._-]+/g, '[token]')
    .slice(0, 300);
}

export class Http {
  constructor(private o: HttpOptions) {}

  async json<T>(method: string, url: string, body?: unknown, extraHeaders: Record<string, string> = {}): Promise<{ status: number; data: T; headers: { get(n: string): string | null } }> {
    const sleep = this.o.sleep ?? wait;
    let refreshed = false;
    for (let attempt = 0; ; attempt++) {
      const token = await this.o.tokens.accessToken(refreshed);
      const res = await this.o.fetch(url, {
        method,
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...extraHeaders },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      if (res.status === 401 && !refreshed) { refreshed = true; continue; }
      if ((res.status === 429 || res.status >= 500) && attempt < (this.o.maxRetries ?? 3)) {
        const ra = Number(res.headers.get('retry-after'));
        await sleep(Number.isFinite(ra) && ra > 0 ? Math.min(ra, 60) * 1000 : 500 * 2 ** attempt);
        continue;
      }
      const text = await res.text();
      let data: unknown = null;
      try { data = text ? JSON.parse(text) : null; } catch { data = null; }
      if (!res.ok) {
        const err = (data as { error?: { message?: string; code?: string | number; errors?: { reason?: string }[] } | string } | null)?.error;
        const code = typeof err === 'string' ? err : (err?.errors?.[0]?.reason ?? (typeof err?.code === 'string' ? err.code : undefined));
        const message = typeof err === 'object' && err?.message ? err.message : `HTTP ${res.status}`;
        throw new ProviderError(scrub(message), res.status, code);
      }
      return { status: res.status, data: data as T, headers: res.headers };
    }
  }
}
