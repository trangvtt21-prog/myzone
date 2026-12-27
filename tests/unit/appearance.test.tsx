import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/App';
import { useAppStore } from '@/store/useAppStore';
import { DEFAULT_SETTINGS } from '@shared/defaults';
import { settingsSchema, THEME_PALETTES } from '@shared/schema';
import { APPEARANCE_META_KEY, decideAppearance, parseSyncedAppearance, syncAppearance, type SyncedAppearance } from '@shared/sync/appearance';

const A = (palette: 'classic' | 'celestial', updatedAt: string | null, mode: 'light' | 'dark' | 'system' = 'light'): SyncedAppearance => ({ palette, mode, updatedAt });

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

describe('appearance settings', () => {
  it('defaults to the classic palette and old settings files stay valid', () => {
    expect(DEFAULT_SETTINGS.appearance).toEqual({ palette: 'classic', updatedAt: null });
    const { appearance: _drop, ...old } = DEFAULT_SETTINGS; // a settings file from v1.9 has no appearance
    const merged = { ...DEFAULT_SETTINGS, ...old };
    expect(settingsSchema.safeParse(merged).success).toBe(true);
    expect(settingsSchema.shape.appearance.safeParse({ palette: 'celestial', updatedAt: '2026-12-16T04:00:00.000Z' }).success).toBe(true);
    expect(settingsSchema.shape.appearance.safeParse({ palette: 'neon', updatedAt: null }).success).toBe(false);
  });
});

describe('theme sync (account profile)', () => {
  it('parses only well-formed remote values', () => {
    expect(parseSyncedAppearance(A('celestial', '2026-12-16T04:00:00.000Z'))).toEqual(A('celestial', '2026-12-16T04:00:00.000Z'));
    expect(parseSyncedAppearance({ palette: 'x', mode: 'light', updatedAt: '2026-12-16T04:00:00Z' })).toBeNull();
    expect(parseSyncedAppearance({ palette: 'classic', mode: 'blue', updatedAt: '2026-12-16T04:00:00Z' })).toBeNull();
    expect(parseSyncedAppearance({ palette: 'classic', mode: 'dark', updatedAt: 'not a date' })).toBeNull();
    expect(parseSyncedAppearance(null)).toBeNull();
  });

  it('newest change wins; untouched defaults never overwrite the cloud', () => {
    expect(decideAppearance(A('classic', null), null)).toBe('none');
    expect(decideAppearance(A('classic', null), A('celestial', '2026-12-16T01:00:00Z'))).toBe('pull');
    expect(decideAppearance(A('celestial', '2026-12-16T02:00:00Z'), A('classic', '2026-12-16T01:00:00Z'))).toBe('push');
    expect(decideAppearance(A('celestial', '2026-12-16T02:00:00Z'), null)).toBe('push');
    expect(decideAppearance(A('celestial', '2026-12-16T02:00:00Z'), A('celestial', '2026-12-16T02:00:00Z'))).toBe('none');
  });

  it('pulls a newer theme from the cloud and applies it', async () => {
    const remote = A('celestial', '2026-12-16T03:00:00.000Z', 'dark');
    const { client, updates } = fakeClient({ [APPEARANCE_META_KEY]: remote, other: 1 });
    const apply = vi.fn();
    expect(await syncAppearance(client, A('classic', '2026-12-15T00:00:00.000Z'), apply)).toBe('pulled');
    expect(apply).toHaveBeenCalledWith(remote);
    expect(updates).toEqual([]);
  });

  it('pushes a newer local theme, touching only its own profile key', async () => {
    const local = A('celestial', '2026-12-16T05:00:00.000Z', 'system');
    const { client, updates } = fakeClient({ [APPEARANCE_META_KEY]: A('classic', '2026-12-16T01:00:00.000Z') });
    const apply = vi.fn();
    expect(await syncAppearance(client, local, apply)).toBe('pushed');
    expect(updates).toEqual([{ [APPEARANCE_META_KEY]: local }]);
    expect(apply).not.toHaveBeenCalled();
  });

  it('never throws when offline or refused', async () => {
    expect(await syncAppearance(fakeClient({}, { failGet: true }).client, A('celestial', '2026-12-16T05:00:00Z'), vi.fn())).toBe('failed');
    expect(await syncAppearance(fakeClient({}, { failUpdate: true }).client, A('celestial', '2026-12-16T05:00:00Z'), vi.fn())).toBe('failed');
  });
});

describe('Theme Gallery (browser fallback API)', () => {
  beforeEach(() => { localStorage.clear(); delete document.documentElement.dataset.palette; window.location.hash = '#/settings'; });
  afterEach(() => cleanup());

  it('previews without saving, applies and persists Dreamy Celestial, and keeps data', async () => {
    localStorage.setItem('myzone:data', JSON.stringify({ schemaVersion: 1, goals: [], tasks: [{ id: 't1', title: 'Keep me', completed: false, category: 'work', priority: 'medium', createdAt: '2026-12-01T00:00:00.000Z' }], habits: [], notes: [] }));
    await act(async () => { render(<App />); });
    expect(document.documentElement.dataset.palette).toBe('classic');
    const card = await screen.findByTestId('theme-celestial');

    await act(async () => { fireEvent.click(card.querySelector('button')!); }); // Preview
    expect(document.documentElement.dataset.palette).toBe('celestial');
    expect(JSON.parse(localStorage.getItem('myzone:settings') ?? '{}').appearance?.palette ?? 'classic').toBe('classic');
    expect(screen.getByText(/Previewing Dreamy Celestial/)).toBeTruthy();

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Cancel' })); });
    expect(document.documentElement.dataset.palette).toBe('classic');

    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Apply' })[0]); });
    expect(document.documentElement.dataset.palette).toBe('celestial');
    const saved = JSON.parse(localStorage.getItem('myzone:settings')!);
    expect(saved.appearance.palette).toBe('celestial');
    expect(Date.parse(saved.appearance.updatedAt)).toBeGreaterThan(0);
    expect(JSON.parse(localStorage.getItem('myzone:data')!).tasks.map((t: { title: string }) => t.title)).toEqual(['Keep me']);
  });

  it('switching light/dark stamps the appearance time so it can sync', async () => {
    await act(async () => { render(<App />); });
    await screen.findByTestId('theme-celestial');
    await act(async () => { fireEvent.click(screen.getByRole('tab', { name: /Dark/ })); });
    const saved = JSON.parse(localStorage.getItem('myzone:settings')!);
    expect(saved.theme).toBe('dark');
    expect(Date.parse(saved.appearance.updatedAt)).toBeGreaterThan(0);
  });
});

describe('Dreamy Celestial Home extras', () => {
  afterEach(() => cleanup());
  it('shows the sidebar logo and deadline wording only in Dreamy Celestial', async () => {
    window.location.hash = '#/';
    await act(async () => { render(<App />); });
    await screen.findByText('Productivity today');
    const setPalette = (palette: 'classic' | 'celestial') => act(async () => { await useAppStore.getState().setSetting('appearance', { palette, updatedAt: new Date().toISOString() }); });
    await setPalette('classic');
    expect(screen.queryByText('Your little space to grow')).toBeNull();
    expect(screen.getByRole('heading', { name: /Upcoming$/ })).toBeTruthy();
    await setPalette('celestial');
    expect(await screen.findByText('Your little space to grow')).toBeTruthy();
    expect(screen.getByRole('heading', { name: /Upcoming deadlines/ })).toBeTruthy();
    expect(screen.getByText('Tasks done', { selector: '.week-done span' })).toBeTruthy();
  });
});

describe('Sunflower Daylight', () => {
  afterEach(() => cleanup());

  it('is an additional gallery theme that can be saved and synced', () => {
    expect(THEME_PALETTES).toEqual(['classic', 'celestial', 'sunflower-daylight']);
    const a = { palette: 'sunflower-daylight', mode: 'light', updatedAt: '2026-12-22T04:00:00.000Z' } as const;
    expect(settingsSchema.shape.appearance.safeParse({ palette: a.palette, updatedAt: a.updatedAt }).success).toBe(true);
    expect(parseSyncedAppearance(a)).toEqual(a);
  });

  it('decorates Home from real data, and switching away removes it all', async () => {
    window.location.hash = '#/';
    const { container } = render(<App />);
    await screen.findByText('Productivity today');
    const setPalette = (palette: 'classic' | 'sunflower-daylight') => act(async () => { await useAppStore.getState().setSetting('appearance', { palette, updatedAt: new Date().toISOString() }); });
    await setPalette('sunflower-daylight');
    expect(document.documentElement.dataset.palette).toBe('sunflower-daylight');
    expect(await screen.findByText('Grow a better you')).toBeTruthy();
    expect(screen.getByRole('link', { name: /View all/ }).getAttribute('href')).toBe('#/calendar');
    expect(container.querySelectorAll('.sun-week .sun-day')).toHaveLength(7);
    expect(container.querySelectorAll('.sun-week .sun-day.today')).toHaveLength(1);
    // drawings are decorative only
    const pics = [...container.querySelectorAll('img.sun-pic')];
    expect(pics.length).toBeGreaterThan(5);
    expect(pics.every((i) => i.getAttribute('alt') === '' && i.getAttribute('aria-hidden') === 'true')).toBe(true);

    await setPalette('classic');
    expect(container.querySelector('.sun-pic')).toBeNull();
    expect(screen.queryByText('Grow a better you')).toBeNull();
    expect(screen.getByRole('heading', { name: /Upcoming$/ })).toBeTruthy();
  });
});

describe('Carnation Garden (the updated Classic Pastel)', () => {
  afterEach(() => cleanup());

  it('keeps the id "classic", so a saved or synced choice opens the new look', async () => {
    expect(THEME_PALETTES[0]).toBe('classic');
    const saved = { palette: 'classic', mode: 'light', updatedAt: '2026-12-16T04:00:00.000Z' } as const;
    expect(parseSyncedAppearance(saved)).toEqual(saved);
    window.location.hash = '#/settings';
    await act(async () => { render(<App />); });
    await act(async () => { await useAppStore.getState().setSetting('appearance', { palette: saved.palette, updatedAt: saved.updatedAt }); });
    const card = await screen.findByTestId('theme-classic');
    expect(card.textContent).toContain('Carnation Garden');
    expect(card.textContent).toContain('In use');
  });

  it('draws decorative carnations, and only in this theme', async () => {
    window.location.hash = '#/';
    const { container } = render(<App />);
    await screen.findByText('Productivity today');
    const setPalette = (palette: 'classic' | 'celestial' | 'sunflower-daylight') => act(async () => { await useAppStore.getState().setSetting('appearance', { palette, updatedAt: new Date().toISOString() }); });
    await setPalette('classic');
    const pics = [...container.querySelectorAll('img.car-pic')];
    expect(pics.length).toBeGreaterThan(4);
    expect(pics.every((i) => i.getAttribute('alt') === '' && i.getAttribute('aria-hidden') === 'true')).toBe(true);
    for (const other of ['celestial', 'sunflower-daylight'] as const) {
      await setPalette(other);
      expect(container.querySelector('.car-pic')).toBeNull();
    }
    await setPalette('classic');
  });
});
