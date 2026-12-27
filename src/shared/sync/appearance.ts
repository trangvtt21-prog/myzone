// Theme sync between Windows and phone.
//
// The palette and light/dark mode are small device settings, not app data, so
// they are not stored in the synced tables. Instead they live on the signed-in
// account's own profile (Supabase Auth user metadata, key `myzone_appearance`),
// which only that user can read or change. No database change is needed.
// The newest change (by `updatedAt`) wins.
import type { SupabaseClient } from '@supabase/supabase-js';
import { THEME_PALETTES } from '../schema';
import type { ThemePalette } from '../types';

export const APPEARANCE_META_KEY = 'myzone_appearance';
const MODES = ['light', 'dark', 'system'] as const;
type Mode = (typeof MODES)[number];

export interface SyncedAppearance {
  palette: ThemePalette;
  mode: Mode;
  /** ISO time of the change; null = never chosen (defaults) */
  updatedAt: string | null;
}

export function parseSyncedAppearance(raw: unknown): SyncedAppearance | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (!(THEME_PALETTES as readonly string[]).includes(r.palette as string)) return null;
  if (!(MODES as readonly string[]).includes(r.mode as string)) return null;
  if (typeof r.updatedAt !== 'string' || r.updatedAt.length > 40 || Number.isNaN(Date.parse(r.updatedAt))) return null;
  return { palette: r.palette as ThemePalette, mode: r.mode as Mode, updatedAt: r.updatedAt };
}

const time = (s: string | null) => (s ? Date.parse(s) || 0 : 0);

/** Which side should change: 'pull' = apply remote here, 'push' = upload local, 'none' = equal. */
export function decideAppearance(local: SyncedAppearance, remote: SyncedAppearance | null): 'pull' | 'push' | 'none' {
  if (!remote) return local.updatedAt ? 'push' : 'none';
  const l = time(local.updatedAt), r = time(remote.updatedAt);
  if (r > l) return 'pull';
  if (l > r) return 'push';
  return 'none';
}

/**
 * One reconcile round. Never throws: theme sync must not break data sync.
 * Returns what happened, for tests and the sync log.
 */
export async function syncAppearance(
  client: Pick<SupabaseClient, 'auth'>,
  local: SyncedAppearance,
  apply: (a: SyncedAppearance) => void | Promise<void>,
): Promise<'pulled' | 'pushed' | 'none' | 'failed'> {
  try {
    const { data, error } = await client.auth.getUser();
    if (error || !data.user) return 'failed';
    const remote = parseSyncedAppearance(data.user.user_metadata?.[APPEARANCE_META_KEY]);
    const d = decideAppearance(local, remote);
    if (d === 'pull' && remote) { await apply(remote); return 'pulled'; }
    if (d === 'push') {
      const { error: e } = await client.auth.updateUser({ data: { [APPEARANCE_META_KEY]: local } });
      return e ? 'failed' : 'pushed';
    }
    return 'none';
  } catch {
    return 'failed';
  }
}
