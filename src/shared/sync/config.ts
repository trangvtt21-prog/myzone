// Validation of the Supabase connection details the user enters. Only the
// public (anon / publishable) key may ever be used by the app: a service_role
// or secret key bypasses Row Level Security and must never be in a client.

export interface SyncConfig {
  url: string | null;
  anonKey: string | null;
  autoSync: boolean;
}

export const DEFAULT_SYNC_CONFIG: SyncConfig = { url: null, anonKey: null, autoSync: true };

function jwtRole(key: string): string | null {
  const parts = key.split('.');
  if (parts.length !== 3) return null;
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
    const role = JSON.parse(json).role;
    return typeof role === 'string' ? role : null;
  } catch {
    return null;
  }
}

export function validateSyncConfig(url: string, anonKey: string): { ok: true; url: string; anonKey: string } | { ok: false; error: string } {
  const u = url.trim().replace(/\/+$/, '');
  const k = anonKey.trim();
  let parsed: URL;
  try { parsed = new URL(u); } catch { return { ok: false, error: 'Enter the project URL, like https://abcd1234.supabase.co' }; }
  const local = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  if (parsed.protocol !== 'https:' && !(local && parsed.protocol === 'http:')) return { ok: false, error: 'The project URL must start with https://' };
  if (parsed.username || parsed.password || parsed.search || parsed.hash || (parsed.pathname && parsed.pathname !== '/')) return { ok: false, error: 'Use only the project URL, without a path' };
  if (/^sb_secret_/i.test(k)) return { ok: false, error: 'That is a secret key. Never put it in an app: use the publishable (anon) key instead.' };
  const role = jwtRole(k);
  if (role === 'service_role' || role === 'supabase_admin') return { ok: false, error: 'That is the service_role key, which bypasses all security. Use the anon (public) key instead.' };
  if (!/^sb_publishable_[A-Za-z0-9_-]{10,}$/.test(k) && role !== 'anon') return { ok: false, error: 'Enter the anon (public) key or the publishable key from Project Settings → API.' };
  if (k.length > 2000) return { ok: false, error: 'That key is too long' };
  return { ok: true, url: `${parsed.protocol}//${parsed.host}`, anonKey: k };
}

/** Remove anything that looks like a token or key from a message before it is shown or logged. */
export function redact(text: string): string {
  return text
    .replace(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '[token]')
    .replace(/sb_(secret|publishable)_[A-Za-z0-9_-]+/g, 'sb_$1_[key]')
    .replace(/(access_token|refresh_token|apikey|authorization)(["'=:\s]+)[^\s"'&,}]+/gi, '$1$2[redacted]');
}
