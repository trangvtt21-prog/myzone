import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/App';
import { DEFAULT_SETTINGS } from '@shared/defaults';
import { settingsSchema } from '@shared/schema';
import { APPEARANCE_META_KEY, decideAppearance, parseSyncedAppearance, syncAppearance, type SyncedAppearance } from '@shared/sync/appearance';
import { themeBoot } from '../../build/theme-boot.mjs';

// The browser API reads the saved settings once, when it is first imported.
vi.hoisted(() => localStorage.setItem('myzone:settings', JSON.stringify({ onboarded: true })));

const A = (mode: SyncedAppearance['mode'], updatedAt: string | null): SyncedAppearance => ({ palette: 'cosmic', mode, updatedAt });
const saved = () => JSON.parse(localStorage.getItem('myzone:settings') ?? '{}');

function fakeClient(meta: Record<string, unknown> = {}, opts: { failGet?: boolean; failUpdate?: boolean } = {}) {
  const updates: unknown[] = [];
  const client = {
    auth: {
      getUser: vi.fn(async () => (opts.failGet ? { data: { user: null }, error: { message: 'offline' } } : { data: { user: { user_metadata: meta } }, error: null })),
      updateUser: vi.fn(async (u: { data: Record<string, unknown> }) => { updates.push(u.data); return { data: {}, error: opts.failUpdate ? { message: 'nope' } : null }; }),
    },
  };
  return { client: client as never, updates };
}

describe('theme sync (account profile)', () => {
  it('uses its own profile key and accepts only well-formed values', () => {
    expect(APPEARANCE_META_KEY).toMatch(/^myzone/);
    expect(parseSyncedAppearance(A('dark', '2026-12-16T04:00:00.000Z'))).toEqual(A('dark', '2026-12-16T04:00:00.000Z'));
    expect(parseSyncedAppearance({ palette: 'classic', mode: 'light', updatedAt: '2026-12-16T04:00:00Z' })).toBeNull();
    expect(parseSyncedAppearance({ palette: 'cosmic', mode: 'blue', updatedAt: '2026-12-16T04:00:00Z' })).toBeNull();
    expect(parseSyncedAppearance({ palette: 'cosmic', mode: 'dark', updatedAt: 'not a date' })).toBeNull();
    expect(settingsSchema.safeParse(DEFAULT_SETTINGS).success).toBe(true);
  });
  it('newest change wins; untouched defaults never overwrite the cloud', () => {
    expect(decideAppearance(A('dark', null), null)).toBe('none');
    expect(decideAppearance(A('dark', null), A('light', '2026-12-16T01:00:00Z'))).toBe('pull');
    expect(decideAppearance(A('light', '2026-12-16T02:00:00Z'), A('dark', '2026-12-16T01:00:00Z'))).toBe('push');
    expect(decideAppearance(A('light', '2026-12-16T02:00:00Z'), A('light', '2026-12-16T02:00:00Z'))).toBe('none');
  });
  it('pulls, pushes and never throws when offline', async () => {
    const remote = A('light', '2026-12-16T03:00:00.000Z');
    const apply = vi.fn();
    const pull = fakeClient({ [APPEARANCE_META_KEY]: remote, other: 1 });
    expect(await syncAppearance(pull.client, A('dark', '2026-12-15T00:00:00.000Z'), apply)).toBe('pulled');
    expect(apply).toHaveBeenCalledWith(remote);
    const local = A('system', '2026-12-16T05:00:00.000Z');
    const push = fakeClient({ [APPEARANCE_META_KEY]: remote });
    expect(await syncAppearance(push.client, local, vi.fn())).toBe('pushed');
    expect(push.updates).toEqual([{ [APPEARANCE_META_KEY]: local }]);
    expect(await syncAppearance(fakeClient({}, { failGet: true }).client, local, vi.fn())).toBe('failed');
    expect(await syncAppearance(fakeClient({}, { failUpdate: true }).client, local, vi.fn())).toBe('failed');
  });
});

describe('choosing a theme', () => {
  beforeEach(() => { window.location.hash = '#/settings'; });
  afterEach(() => cleanup());
  const html = document.documentElement;

  it('the header switch changes the theme and saves it, with a time so it can sync', async () => {
    await act(async () => { render(<App />); });
    expect(html.dataset.theme).toBe('dark');
    const toggle = await screen.findByRole('switch', { name: 'Dark mode' });
    await act(async () => { fireEvent.click(toggle); });
    expect(html.dataset.theme).toBe('light');
    expect(saved().theme).toBe('light');
    expect(Date.parse(saved().appearance.updatedAt)).toBeGreaterThan(0);
    expect(JSON.parse(localStorage.getItem('myzone:boot')!)).toEqual({ theme: 'light', motion: 'system' });
  });
  it('Settings offers both skies and "match my device", and reduced movement', async () => {
    await act(async () => { render(<App />); });
    const group = await screen.findByRole('radiogroup', { name: 'Theme' });
    expect(within(group).getAllByRole('radio').map((r) => r.querySelector('strong')!.textContent)).toEqual(['Cosmic Night', 'Celestial Daylight', 'Match my device']);
    await act(async () => { fireEvent.click(within(group).getByRole('radio', { name: /Match my device/ })); });
    expect(saved().theme).toBe('system');
    await act(async () => { fireEvent.click(screen.getByRole('tab', { name: 'Reduced' })); });
    expect(html.dataset.motion).toBe('reduced');
  });
  it('the start-up script sets the saved theme before the app runs', () => {
    const run = (boot: unknown) => {
      let source = '';
      (themeBoot().generateBundle as unknown as (this: unknown) => void).call({ emitFile: (f: { source: string }) => { source = f.source; } });
      if (boot === null) localStorage.removeItem('myzone:boot'); else localStorage.setItem('myzone:boot', typeof boot === 'string' ? boot : JSON.stringify(boot));
      new Function(source)();
      return [html.dataset.theme, html.dataset.motion];
    };
    expect(run(null)[0]).toBe('dark');
    expect(run({ theme: 'light', motion: 'reduced' })).toEqual(['light', 'reduced']);
    expect(run('{broken')[0]).toBe('dark');
  });
});

describe('theme tokens', () => {
  const css = readFileSync('src/renderer/src/theme/global.css', 'utf8');
  const block = (from: string) => css.slice(css.indexOf(from)).split('\n}')[0];
  const token = (b: string, name: string) => new RegExp(`--${name}: (#[0-9a-f]{6});`).exec(b)![1];
  const lum = (hex: string) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  it.each([['light', ':root {'], ['dark', ":root[data-theme='dark'] {"]])('text is readable on every surface (%s)', (_name, start) => {
    const b = block(start);
    for (const text of ['text', 'text-soft', 'muted', 'danger']) for (const surface of ['bg', 'bg-2', 'surface', 'surface-2']) expect(ratio(token(b, text), token(b, surface)), `${text} on ${surface}`).toBeGreaterThanOrEqual(4.5);
    expect(ratio(token(b, 'on-primary'), token(b, 'primary'))).toBeGreaterThanOrEqual(4.5);
  });
  it('components use tokens, never their own colours', () => {
    const other = ['cosmic', 'growth', 'mobile'].map((f) => readFileSync(`src/renderer/src/theme/${f}.css`, 'utf8')).join('\n').replace(/#000\b/g, '');
    expect(other.match(/#[0-9a-f]{3,8}\b|rgba?\(/gi) ?? []).toEqual([]);
  });
});
