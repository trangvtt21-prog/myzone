// @vitest-environment node
// Phase 7A: Google Calendar + Microsoft Graph calendar sync against mock providers.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { IntegrationService } from '../../src/main/integrations/integration-service';
import { MemorySecretStore } from '../../src/main/sync/secret-store';
import { applyAction } from '../../src/shared/actions';
import { createEmptyData } from '../../src/shared/defaults';
import { actionSchema } from '../../src/shared/schema';
import { planMerge, externalRowId } from '../../src/shared/integrations/calendar-merge';
import { scrub } from '../../src/shared/integrations/http';
import type { Action, AppData } from '../../src/shared/types';
import { FakeProviders } from './helpers/fake-calendars';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

function host(initial: AppData = createEmptyData()) {
  const h = {
    current: initial,
    dispatch(a: Action) {
      const p = actionSchema.safeParse(a);
      if (!p.success) return { ok: false, error: p.error.issues[0]?.message };
      h.current = applyAction(h.current, p.data as Action);
      return { ok: true };
    },
  };
  return h;
}

function setup(opts: { backend?: boolean } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'myzone-int-'));
  dirs.push(dir);
  const fake = new FakeProviders();
  const secrets = new MemorySecretStore();
  const ds = host();
  let clock = Date.UTC(2026, 11, 14, 3, 0);
  const opened: string[] = [];
  let nextCode = 'code-read';
  const svc = new IntegrationService({
    dir, secrets, ds, fetch: fake.fetch, background: false, now: () => new Date(clock),
    openExternal: (url) => { opened.push(url); },
    googleBackend: async () => opts.backend === false ? { error: 'Sign in to your private cloud first.' } : { url: 'https://proj.supabase.test/functions/v1/google-oauth', headers: { Authorization: 'Bearer user-session', apikey: 'sb_publishable_x' } },
    // The browser part of sign-in: the user approves, the provider redirects back with the same state.
    startLoopback: async (state) => ({
      redirectUri: 'http://127.0.0.1:53682',
      wait: async () => {
        const u = new URL(opened.at(-1)!);
        if (u.searchParams.get('state') !== state) throw new Error('state mismatch');
        return { code: nextCode };
      },
      close: () => undefined,
    }),
  });
  return { dir, fake, secrets, ds, svc, opened, tick: (ms: number) => { clock += ms; }, code: (c: string) => { nextCode = c; } };
}

const ext = (d: AppData) => d.externalEvents.map((e) => `${e.source_provider}:${e.calendar_name}:${e.title}:${e.start}`).sort();

describe('Google Calendar', () => {
  it('connects read-only with PKCE through the backend, syncs incrementally without duplicates', async () => {
    const t = setup();
    expect(t.svc.configure('google', 'not-an-id').ok).toBe(false);
    expect(t.svc.configure('google', '1234-abc.apps.googleusercontent.com').ok).toBe(true);
    for (let i = 1; i <= 5; i++) t.fake.add('me@gmail.test', { id: `ev${i}`, title: `Event ${i}`, start: `2026-12-${10 + i}T02:00:00Z`, end: `2026-12-${10 + i}T03:00:00Z` });
    t.fake.add('me@gmail.test', { id: 'allday', title: 'Holiday', allDay: true, start: '2026-12-24', end: '2026-12-26' });
    t.fake.add('family#cal', { id: 'f1', title: 'Family dinner', start: '2026-12-20T11:00:00Z', end: '2026-12-20T13:00:00Z' });

    const c = await t.svc.connect('google');
    expect(c.ok).toBe(true);
    const auth = new URL(t.opened[0]);
    expect(auth.hostname).toBe('accounts.google.com');
    expect(auth.searchParams.get('code_challenge_method')).toBe('S256');
    expect(auth.searchParams.get('scope')).toContain('calendar.events.readonly');
    expect(auth.searchParams.get('scope')).not.toMatch(/calendar\.events(\s|$)/);
    expect(t.opened[0]).not.toMatch(/client_secret/);

    const st = await t.svc.status();
    const conn = st.connections[0];
    expect(conn.email).toBe('chang@gmail.test');
    expect(conn.writeAllowed).toBe(false);
    expect(conn.calendars.map((k) => [k.name, k.selected])).toEqual([['Me', true], ['Family', false]]);

    const r1 = await t.svc.syncNow();
    expect(r1).toMatchObject({ ok: true, added: 6 });
    expect(t.ds.current.externalEvents).toHaveLength(6);
    const holiday = t.ds.current.externalEvents.find((e) => e.title === 'Holiday')!;
    expect(holiday).toMatchObject({ allDay: true, start: '2026-12-24', end: '2026-12-25', source_provider: 'google', provider_event_id: 'allday', calendar_id: 'me@gmail.test' });
    expect(holiday.id).toBe(externalRowId('google', 'me@gmail.test', 'allday'));
    // Pages of 2 were followed; the first sync used a time window, later ones the sync token.
    const lists = t.fake.log.filter((l) => l.url.includes('/events?'));
    expect(lists.length).toBe(3);
    expect(lists[0].url).toContain('timeMin=');

    // Changes at Google: an update, a delete, a new one.
    t.fake.change('me@gmail.test', 'ev1', { title: 'Event 1 (moved)', start: '2026-12-11T05:00:00Z', end: '2026-12-11T06:00:00Z' });
    t.fake.remove('me@gmail.test', 'ev2');
    t.fake.add('me@gmail.test', { id: 'ev9', title: 'New one', start: '2026-12-30T01:00:00Z', end: '2026-12-30T02:00:00Z' });
    const r2 = await t.svc.syncNow();
    expect(r2).toMatchObject({ ok: true, added: 1, updated: 1, removed: 1 });
    expect(t.fake.log.at(-1)!.url).toContain('syncToken=');
    expect(t.fake.log.at(-1)!.url).not.toContain('timeMin=');
    expect(t.ds.current.externalEvents.find((e) => e.provider_event_id === 'ev1')!.title).toBe('Event 1 (moved)');
    expect(t.ds.current.externalEvents.some((e) => e.provider_event_id === 'ev2')).toBe(false);
    expect(t.ds.current.externalEvents).toHaveLength(6);

    // Nothing new: nothing changes.
    const before = t.ds.current;
    expect(await t.svc.syncNow()).toMatchObject({ ok: true, added: 0, updated: 0, removed: 0 });
    expect(t.ds.current).toBe(before);
  });

  it('an expired sync token (410) leads to a full sync that also catches deletions', async () => {
    const t = setup();
    t.svc.configure('google', '1234-abc.apps.googleusercontent.com');
    t.fake.add('me@gmail.test', { id: 'a', title: 'A', start: '2026-12-15T01:00:00Z', end: '2026-12-15T02:00:00Z' });
    t.fake.add('me@gmail.test', { id: 'b', title: 'B', start: '2026-12-16T01:00:00Z', end: '2026-12-16T02:00:00Z' });
    await t.svc.connect('google');
    await t.svc.syncNow();
    // b is deleted, and the token expires before the app hears about it
    t.fake.events.delete('me@gmail.test|b');
    t.fake.expiredCursors.add(`g-sync-${t.fake.seq}`);
    const r = await t.svc.syncNow();
    expect(r).toMatchObject({ ok: true, removed: 1 });
    expect(ext(t.ds.current)).toEqual(['google:Me:A:2026-12-15T01:00:00.000Z']);
  });

  it('Google needs the backend (no client secret in the app)', async () => {
    const t = setup({ backend: false });
    t.svc.configure('google', '1234-abc.apps.googleusercontent.com');
    const r = await t.svc.connect('google');
    expect(r).toMatchObject({ ok: false });
    expect(t.opened).toHaveLength(0);
    // Every token request the app made had no secret in it.
    for (const l of t.fake.log) expect(`${l.url} ${l.body ?? ''}`).not.toMatch(/client_secret/);
  });

  it('turning a calendar on syncs it, turning it off removes only its copies', async () => {
    const t = setup();
    t.svc.configure('google', '1234-abc.apps.googleusercontent.com');
    t.fake.add('me@gmail.test', { id: 'a', title: 'Mine', start: '2026-12-15T01:00:00Z', end: '2026-12-15T02:00:00Z' });
    t.fake.add('family#cal', { id: 'f', title: 'Family', start: '2026-12-15T01:00:00Z', end: '2026-12-15T02:00:00Z' });
    const id = ((await t.svc.connect('google')) as { connectionId: string }).connectionId;
    await t.svc.syncNow();
    await t.svc.selectCalendar(id, 'family#cal', true);
    expect(t.ds.current.externalEvents).toHaveLength(2);
    await t.svc.selectCalendar(id, 'family#cal', false);
    expect(ext(t.ds.current)).toEqual(['google:Me:Mine:2026-12-15T01:00:00.000Z']);
  });
});

describe('Microsoft Graph calendar', () => {
  it('delta sync, removed items, token refresh with rotation, internal events untouched', async () => {
    const t = setup();
    expect(t.svc.configure('microsoft', 'f2b6a1c0-1111-4222-8333-944455556666').ok).toBe(true);
    t.ds.current = applyAction(t.ds.current, { type: 'event/add', event: { id: 'internal-1', source: 'internal', title: 'My own event', categoryId: t.ds.current.eventCategories[0].id, allDay: true, start: '2026-12-15', end: '2026-12-15', timeZone: 'Asia/Ho_Chi_Minh', status: 'confirmed', reminders: [], documents: [], createdAt: '2026-12-14T00:00:00.000Z', updatedAt: '2026-12-14T00:00:00.000Z' }, at: '2026-12-14T00:00:00.000Z' } as Action);
    for (let i = 1; i <= 3; i++) t.fake.add('AAMkCal1', { id: `m${i}`, title: `Meeting ${i}`, start: `2026-12-1${i}T02:00:00Z`, end: `2026-12-1${i}T03:00:00Z` });
    t.fake.add('AAMkCal1', { id: 'trip', title: 'Trip', allDay: true, start: '2026-12-20', end: '2026-12-23' });
    await t.svc.connect('microsoft');
    const auth = new URL(t.opened[0]);
    expect(auth.hostname).toBe('login.microsoftonline.com');
    expect(auth.searchParams.get('scope')).toContain('Calendars.Read');
    expect(auth.searchParams.get('scope')).not.toContain('ReadWrite');
    expect(await t.svc.syncNow()).toMatchObject({ ok: true, added: 4 });
    expect(t.ds.current.externalEvents.find((e) => e.title === 'Trip')).toMatchObject({ allDay: true, start: '2026-12-20', end: '2026-12-22', source_provider: 'outlook' });
    expect(t.ds.current.externalEvents.find((e) => e.title === 'Meeting 1')!.start).toBe('2026-12-11T02:00:00.000Z');

    t.fake.remove('AAMkCal1', 'm2');
    t.fake.change('AAMkCal1', 'm3', { title: 'Meeting 3 (renamed)' });
    // The access token expires: the app refreshes (and keeps the rotated refresh token).
    t.tick(2 * 3600_000);
    expect(await t.svc.syncNow()).toMatchObject({ ok: true, removed: 1, updated: 1 });
    expect(t.fake.log.some((l) => l.url.includes('/token') && l.body?.includes('grant_type=refresh_token'))).toBe(true);
    t.tick(2 * 3600_000);
    expect(await t.svc.syncNow()).toMatchObject({ ok: true }); // second refresh uses the rotated token
    expect(t.ds.current.events.map((e) => e.title)).toEqual(['My own event']);

    // Expired delta link -> full resync.
    t.fake.expiredCursors.add(String(t.fake.seq));
    expect((await t.svc.syncNow()).ok).toBe(true);
    expect(t.ds.current.externalEvents).toHaveLength(3);
  });

  it('a refused refresh asks the user to reconnect instead of failing silently', async () => {
    const t = setup();
    t.svc.configure('microsoft', 'f2b6a1c0-1111-4222-8333-944455556666');
    await t.svc.connect('microsoft');
    t.fake.refreshTokensValid.clear();
    t.tick(2 * 3600_000);
    const r = await t.svc.syncNow();
    expect(r.ok).toBe(false);
    expect((await t.svc.status()).connections[0].needsReconnect).toBe(true);
  });
});

describe('changes only with the user\'s permission', () => {
  it('writes are refused until allowed; then sent with If-Match and never overwrite newer provider changes', async () => {
    const t = setup();
    t.svc.configure('google', '1234-abc.apps.googleusercontent.com');
    t.fake.add('me@gmail.test', { id: 'x', title: 'Dentist', start: '2026-12-15T01:00:00Z', end: '2026-12-15T02:00:00Z' });
    const id = ((await t.svc.connect('google')) as { connectionId: string }).connectionId;
    await t.svc.syncNow();
    const row = t.ds.current.externalEvents[0];
    const draft = { title: 'Dentist (moved)', allDay: false, start: '2026-12-16T01:00:00.000Z', end: '2026-12-16T02:00:00.000Z', timeZone: 'Asia/Ho_Chi_Minh' };

    const refused = await t.svc.updateEvent(row.id, draft);
    expect(refused).toMatchObject({ ok: false });
    expect((refused as { error: string }).error).toMatch(/Allow changes/);
    expect(t.fake.log.some((l) => l.method === 'PATCH')).toBe(false);

    t.code('code-write');
    expect((await t.svc.setWriteAccess(id, true)).ok).toBe(true);
    expect(new URL(t.opened.at(-1)!).searchParams.get('scope')).toMatch(/calendar\.events(\s|$)/);
    expect(await t.svc.updateEvent(row.id, draft)).toEqual({ ok: true });
    const patch = t.fake.log.find((l) => l.method === 'PATCH')!;
    expect(patch.headers['if-match']).toBe(row.etag);
    expect(t.ds.current.externalEvents[0]).toMatchObject({ id: row.id, title: 'Dentist (moved)', start: '2026-12-16T01:00:00.000Z' });

    // Someone changes it in Google; our copy is now out of date -> 412, nothing overwritten.
    t.fake.change('me@gmail.test', 'x', { title: 'Dentist (changed on phone)' });
    const stale = await t.svc.updateEvent(row.id, { ...draft, title: 'Mine' });
    expect(stale.ok).toBe(false);
    expect(t.fake.events.get('me@gmail.test|x')!.title).toBe('Dentist (changed on phone)');
    await t.svc.syncNow();
    expect(t.ds.current.externalEvents[0].title).toBe('Dentist (changed on phone)');

    // Read-only calendars stay read-only.
    await t.svc.selectCalendar(id, 'family#cal', true);
    expect((await t.svc.createEvent(id, 'family#cal', draft)).ok).toBe(false);
    // Create + delete in an editable calendar.
    const made = await t.svc.createEvent(id, 'me@gmail.test', { ...draft, title: 'Made in the app' });
    expect(made.ok).toBe(true);
    expect(t.ds.current.externalEvents.some((e) => e.title === 'Made in the app')).toBe(true);
    expect((await t.svc.deleteEvent((made as { id: string }).id)).ok).toBe(true);
    expect(t.ds.current.externalEvents.some((e) => e.title === 'Made in the app')).toBe(false);
    await t.svc.syncNow();
    expect(t.ds.current.externalEvents.filter((e) => e.title === 'Made in the app')).toHaveLength(0);
  });
});

describe('disconnect, revoke and secrets', () => {
  it('Google: revokes, deletes tokens, can keep or remove copies; internal calendar keeps working', async () => {
    const t = setup();
    t.svc.configure('google', '1234-abc.apps.googleusercontent.com');
    t.fake.add('me@gmail.test', { id: 'a', title: 'A', start: '2026-12-15T01:00:00Z', end: '2026-12-15T02:00:00Z' });
    const id = ((await t.svc.connect('google')) as { connectionId: string }).connectionId;
    await t.svc.syncNow();
    const stateFile = fs.readFileSync(path.join(t.dir, 'integrations.json'), 'utf8');
    expect(stateFile).not.toMatch(/access-|refresh-|access_token|refresh_token/);
    expect(t.secrets.get(`oauth-${id}`)).toContain('refresh_token');

    const r = await t.svc.disconnect(id, true);
    expect(r).toMatchObject({ ok: true, revoked: true, removed: 1 });
    expect(t.fake.revoked).toHaveLength(1);
    expect(t.secrets.get(`oauth-${id}`)).toBeNull();
    expect(t.ds.current.externalEvents).toHaveLength(0);
    expect((await t.svc.status()).connections).toHaveLength(0);
    expect(t.ds.dispatch({ type: 'event/add', event: { id: 'e1', source: 'internal', title: 'Still works', categoryId: t.ds.current.eventCategories[0].id, allDay: true, start: '2026-12-15', end: '2026-12-15', timeZone: 'Asia/Ho_Chi_Minh', status: 'confirmed', reminders: [], documents: [], createdAt: '2026-12-14T00:00:00.000Z', updatedAt: '2026-12-14T00:00:00.000Z' }, at: '2026-12-14T00:00:00.000Z' } as Action).ok).toBe(true);
  });

  it('Microsoft: tokens deleted and the page to remove app access is offered', async () => {
    const t = setup();
    t.svc.configure('microsoft', 'f2b6a1c0-1111-4222-8333-944455556666');
    t.fake.add('AAMkCal1', { id: 'm', title: 'M', start: '2026-12-15T01:00:00Z', end: '2026-12-15T02:00:00Z' });
    const id = ((await t.svc.connect('microsoft')) as { connectionId: string }).connectionId;
    await t.svc.syncNow();
    const r = await t.svc.disconnect(id, false);
    expect(r).toMatchObject({ ok: true, removed: 0, manualRevokeUrl: expect.stringMatching(/^https:\/\//) });
    expect(t.ds.current.externalEvents).toHaveLength(1); // kept as the user chose
  });

  it('error messages never contain tokens', () => {
    expect(scrub('failed: Bearer ya29.abcDEF-123 refresh_token=1//0gabc code=4/xyz {"access_token":"secret"}')).not.toMatch(/ya29|1\/\/0g|4\/xyz|"secret"/);
  });
});

describe('merge rules', () => {
  it('two devices produce the same rows for the same provider events', () => {
    const ref = { provider: 'google' as const, connectionId: 'c1', calendarId: 'cal', calendarName: 'Me' };
    const ch = { upserts: [{ providerEventId: 'e', calendarId: 'cal', title: 'T', allDay: true, start: '2026-12-15', end: '2026-12-15', timeZone: 'UTC', status: 'confirmed' as const }], removed: [], cursor: 'x', full: true };
    const a = planMerge([], ref, ch, '2026-12-14T00:00:00.000Z');
    const b = planMerge([], { ...ref, connectionId: 'other-device' }, ch, '2026-12-14T01:00:00.000Z');
    expect(a.upserts[0].id).toBe(b.upserts[0].id);
    expect(a.upserts[0].external_event_id).toBe('cal::e');
    // Same event listed twice by a provider -> one row.
    expect(planMerge([], ref, { ...ch, upserts: [ch.upserts[0], ch.upserts[0]] }, 'x'.replace('x', '2026-12-14T00:00:00.000Z')).upserts).toHaveLength(1);
  });
});
