// @vitest-environment node
// Phase 7A: the Google token broker Edge Function (supabase/functions/google-oauth),
// run in Node with a tiny Deno shim. Checks: only signed-in users, only loopback
// redirects, the secret is added on the server and never returned.
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('npm:@supabase/supabase-js@2', () => ({
  createClient: () => ({ auth: { getUser: async (jwt: string) => (jwt === 'good-user-jwt' ? { data: { user: { id: 'u1' } }, error: null } : { data: { user: null }, error: new Error('bad jwt') }) } }),
}));

let handler: (req: Request) => Promise<Response>;
const googleCalls: { body: string }[] = [];

beforeAll(async () => {
  const env: Record<string, string> = { GOOGLE_CLIENT_ID: 'cid.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'super-secret-value', SUPABASE_URL: 'http://x', SUPABASE_ANON_KEY: 'anon' };
  (globalThis as unknown as { Deno: unknown }).Deno = { env: { get: (k: string) => env[k] }, serve: (h: typeof handler) => { handler = h; } };
  vi.stubGlobal('fetch', async (url: string, init: { body: URLSearchParams }) => {
    googleCalls.push({ body: init.body.toString() });
    expect(url).toBe('https://oauth2.googleapis.com/token');
    return new Response(JSON.stringify({ access_token: 'ya29.token', refresh_token: '1//refresh', expires_in: 3599, scope: 'openid', id_token: 'h.p.s', token_type: 'Bearer', extra_field: 'dropped' }), { status: 200 });
  });
  const fn = '../../supabase/functions/google-oauth/' + 'index.ts'; // Deno code: not part of the app's type check
  await import(/* @vite-ignore */ fn);
});

const call = (body: unknown, auth = 'Bearer good-user-jwt', method = 'POST') =>
  handler(new Request('http://localhost/functions/v1/google-oauth', { method, headers: { Authorization: auth, 'Content-Type': 'application/json' }, body: method === 'POST' ? JSON.stringify(body) : undefined }));

describe('google-oauth token broker', () => {
  it('refuses callers that are not signed in', async () => {
    expect((await call({ grant_type: 'refresh_token', refresh_token: 'r' }, 'Bearer nope')).status).toBe(401);
    expect((await call({}, '', 'GET')).status).toBe(405);
    expect(googleCalls).toHaveLength(0);
  });

  it('only accepts loopback redirects and known grant types', async () => {
    expect((await call({ grant_type: 'authorization_code', code: 'c', code_verifier: 'v', redirect_uri: 'https://evil.example/cb' })).status).toBe(400);
    expect((await call({ grant_type: 'password', username: 'a' })).status).toBe(400);
    expect(googleCalls).toHaveLength(0);
  });

  it('adds the secret on the server, returns only token fields, never the secret', async () => {
    const res = await call({ grant_type: 'authorization_code', code: '4/abc', code_verifier: 'verifier', redirect_uri: 'http://127.0.0.1:53682' });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain('super-secret-value');
    expect(JSON.parse(text)).toMatchObject({ access_token: 'ya29.token', refresh_token: '1//refresh', expires_in: 3599 });
    expect(JSON.parse(text).extra_field).toBeUndefined();
    const sent = new URLSearchParams(googleCalls[0].body);
    expect(sent.get('client_secret')).toBe('super-secret-value');
    expect(sent.get('code_verifier')).toBe('verifier');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect((await call({ grant_type: 'refresh_token', refresh_token: '1//refresh' })).status).toBe(200);
  });
});
