// Local Supabase test helpers. Only the public (anon / publishable) key is used:
// the tests act exactly like the app, never with service_role.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

function localEnv(): { url: string; anonKey: string } | null {
  if (process.env.SUPABASE_TEST_URL && process.env.SUPABASE_TEST_ANON_KEY) {
    return { url: process.env.SUPABASE_TEST_URL, anonKey: process.env.SUPABASE_TEST_ANON_KEY };
  }
  try {
    const cli = process.env.SUPABASE_CLI ?? 'supabase';
    const out = execFileSync(cli, ['status', '-o', 'env'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const get = (k: string) => out.match(new RegExp(`^${k}="?([^"\\n]+)"?`, 'm'))?.[1];
    const url = get('API_URL');
    const anonKey = get('PUBLISHABLE_KEY') ?? get('ANON_KEY');
    return url && anonKey ? { url, anonKey } : null;
  } catch {
    return null;
  }
}

export const env = localEnv();

export const newClient = () => createClient(env!.url, env!.anonKey, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});

export interface TestUser { client: SupabaseClient; id: string; email: string; password: string }

export async function signUp(label: string): Promise<TestUser> {
  const client = newClient();
  const email = `myzone-${label}-${randomUUID().slice(0, 8)}@example.test`;
  const password = `Test-${randomUUID()}`;
  const { data, error } = await client.auth.signUp({ email, password });
  if (error) throw error;
  if (!data.session) throw new Error('Sign-up needs email confirmation; disable it for local tests');
  return { client, id: data.user!.id, email, password };
}

export const change = (over: Record<string, unknown> = {}) => ({
  op_id: randomUUID(),
  table: 'goals',
  uuid: randomUUID(),
  local_id: 'goal-1',
  scope: null,
  position: 0,
  data: { id: 'goal-1', title: 'Private goal' },
  created_at: '2026-12-14T10:00:00.000Z',
  updated_at: '2026-12-14T10:00:00.000Z',
  deleted_at: null,
  deleted: false,
  version: 1,
  base_server_version: null,
  ...over,
});
