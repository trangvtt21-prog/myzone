// Google OAuth token broker for Myzone (Supabase Edge Function).
//
// Google requires a client secret at its token endpoint, and a secret must not
// be shipped inside an app. This function keeps it on the server:
//   - only signed-in users of YOUR Supabase project can call it;
//   - it only exchanges an authorization code (with PKCE verifier) or refreshes
//     a token for YOUR Google OAuth client;
//   - it never stores or logs tokens, codes or the secret.
//
// Secrets (set once):  supabase secrets set GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=...
// Deploy:              supabase functions deploy google-oauth --no-verify-jwt
//   (--no-verify-jwt because the function checks the user itself, which also
//    works with the new publishable keys)
import { createClient } from 'npm:@supabase/supabase-js@2';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' });
  const clientId = Deno.env.get('GOOGLE_CLIENT_ID');
  const clientSecret = Deno.env.get('GOOGLE_CLIENT_SECRET');
  if (!clientId || !clientSecret) return json(500, { error: 'not_configured' });

  // Only signed-in users of this project.
  const auth = req.headers.get('Authorization') ?? '';
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } });
  const { data: user, error: userError } = await supabase.auth.getUser(auth.replace(/^Bearer\s+/i, ''));
  if (userError || !user?.user) return json(401, { error: 'unauthorized' });

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json(400, { error: 'invalid_request' }); }
  const params = new URLSearchParams({ client_id: clientId, client_secret: clientSecret });
  if (body.grant_type === 'authorization_code') {
    const { code, code_verifier, redirect_uri } = body as Record<string, string>;
    // Installed-app loopback redirects only.
    if (typeof code !== 'string' || typeof code_verifier !== 'string' || typeof redirect_uri !== 'string' || !/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(redirect_uri)) return json(400, { error: 'invalid_request' });
    params.set('grant_type', 'authorization_code');
    params.set('code', code);
    params.set('code_verifier', code_verifier);
    params.set('redirect_uri', redirect_uri);
  } else if (body.grant_type === 'refresh_token' && typeof body.refresh_token === 'string') {
    params.set('grant_type', 'refresh_token');
    params.set('refresh_token', body.refresh_token);
  } else {
    return json(400, { error: 'unsupported_grant_type' });
  }

  const res = await fetch(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: params });
  const out = await res.json().catch(() => ({ error: 'bad_response' }));
  // Pass through only what the app needs.
  const pick = ({ access_token, refresh_token, expires_in, scope, id_token, token_type, error }: Record<string, unknown>) => ({ access_token, refresh_token, expires_in, scope, id_token, token_type, error });
  return json(res.ok ? 200 : res.status, pick(out));
});
