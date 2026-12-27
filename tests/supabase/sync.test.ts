// Phase 5 end-to-end: two Windows devices (DataService + SQLite + SyncService)
// syncing through a local Supabase stack, plus a separate second account.
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { env, newClient } from './helpers';

vi.mock('electron-store', () => {
  class FileStore {
    path: string;
    constructor(opts: { name: string; cwd: string; defaults: Record<string, unknown> }) {
      this.path = path.join(opts.cwd, `${opts.name}.json`);
      if (!fs.existsSync(this.path)) fs.writeFileSync(this.path, JSON.stringify(opts.defaults ?? {}));
    }
    get store() { return JSON.parse(fs.readFileSync(this.path, 'utf8')); }
    set store(v: Record<string, unknown>) { fs.writeFileSync(this.path, JSON.stringify(v, null, '\t')); }
  }
  return { default: FileStore };
});

const { DataService } = await import('../../src/main/data-service');
const { SyncService } = await import('../../src/main/sync/sync-service');
const { EncryptedFileSecretStore } = await import('../../src/main/sync/secret-store');
const { richData } = await import('../unit/helpers/rich-data');
const { canonicalJson } = await import('../../src/shared/storage/rows');
const { stripDeviceFields } = await import('../../src/shared/sync/engine');
import type { AppData } from '../../src/shared/types';

// Test "encryption" that is clearly not plain text (DPAPI stands in on Windows).
const fakeEnc = {
  isEncryptionAvailable: () => true,
  encryptString: (s: string) => Buffer.from(Buffer.from(s, 'utf8').map((b) => b ^ 0x5a)),
  decryptString: (b: Buffer) => Buffer.from(b.map((x) => x ^ 0x5a)).toString('utf8'),
};

const at = (m = 0) => new Date(Date.UTC(2026, 11, 14, 11, m)).toISOString();
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const dirs: string[] = [];
const cleanup: (() => void)[] = [];
const logged: string[] = [];

function device(name: string, initial?: AppData) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `myzone-sb-${name}-`));
  dirs.push(dir);
  const lib = path.join(dir, 'library');
  fs.mkdirSync(lib, { recursive: true });
  if (initial) fs.writeFileSync(path.join(dir, 'myzone-data.json'), JSON.stringify(initial, null, '\t'));
  const ds = new DataService(dir);
  const secrets = new EncryptedFileSecretStore(path.join(dir, 'secure'), fakeEnc);
  const sync = new SyncService({ ds, dir, secrets, libraryRoot: () => lib, appVersion: '1.5.0-test', deviceName: `test-${name}`, platform: 'linux', background: false });
  cleanup.push(() => { sync.stop(); ds.dispose(); });
  return { dir, lib, ds, sync, secrets };
}

function synced(d: AppData) {
  const by = <T extends { id: string }>(l: T[]) => [...l].sort((a, b) => a.id.localeCompare(b.id));
  return canonicalJson({
    goalCategories: by(d.goalCategories), goals: by(d.goals), tasks: by(d.tasks), categories: by(d.categories), habits: by(d.habits),
    notes: by(d.notes), eventCategories: by(d.eventCategories), events: by(d.events), externalEvents: by(d.externalEvents),
    noteFolders: by(d.noteFolders), docFolders: by(d.docFolders), documents: by(d.documents).map((x) => stripDeviceFields('documents', x as never)),
    goalProgress: by(d.goalProgress), activityLog: by(d.activityLog), reviews: by(d.reviews),
  });
}

async function mailCode(email: string): Promise<string> {
  for (let i = 0; i < 30; i++) {
    const r = await fetch(`http://127.0.0.1:54324/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`);
    const j = await r.json() as { messages: { ID: string }[] };
    if (j.messages?.length) {
      const m = await (await fetch(`http://127.0.0.1:54324/api/v1/message/${j.messages[0].ID}`)).json() as { Text: string; HTML: string };
      const code = (m.Text || m.HTML).match(/\b(\d{6})\b/)?.[1];
      if (code) return code;
    }
    await new Promise((res) => setTimeout(res, 300));
  }
  throw new Error('no recovery email');
}

const email = `myzone-sync-${randomUUID().slice(0, 8)}@example.test`;
const password = `Sync-Test-${randomUUID().slice(0, 8)}A1`;

describe.skipIf(!env)('Supabase sync between two Windows devices', () => {
  let A: ReturnType<typeof device>;
  let B: ReturnType<typeof device>;

  beforeAll(() => {
    for (const k of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      const orig = console[k].bind(console);
      vi.spyOn(console, k).mockImplementation((...args: unknown[]) => { logged.push(args.map(String).join(' ')); orig(...args); });
    }
  });
  afterAll(() => {
    for (const c of cleanup) { try { c(); } catch { /* ignore */ } }
    for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
  });

  it('refuses service_role and secret keys in the app', () => {
    A = device('a', richData());
    const fakeService = `x.${Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url')}.y`;
    expect(A.sync.configure(env!.url, fakeService)).toMatchObject({ ok: false, error: expect.stringMatching(/service_role/) });
    expect(A.sync.configure(env!.url, 'sb_secret_abcdefghijklmnop')).toMatchObject({ ok: false, error: expect.stringMatching(/secret key/) });
    expect(A.sync.configure('http://example.com', env!.anonKey)).toMatchObject({ ok: false });
    expect(A.sync.configure(env!.url, env!.anonKey)).toEqual({ ok: true });
    expect(fs.readFileSync(path.join(A.dir, 'sync-config.json'), 'utf8')).not.toMatch(/service_role/);
  });

  it('device A signs up; nothing is uploaded until the user agrees', async () => {
    const r = await A.sync.signUp(email, password);
    expect(r).toMatchObject({ ok: true, needsConfirmation: false });
    const st = A.sync.status();
    expect(st).toMatchObject({ signedIn: true, email, enabled: false, pending: 0 });
    const peek = await (A.sync as unknown as { client: ReturnType<typeof newClient> }).client.rpc('sync_pull', { p_since: 0 });
    expect(peek.data).toEqual([]);
    // The session is stored encrypted, never as plain text.
    const files = fs.readdirSync(path.join(A.dir, 'secure'));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) expect(fs.readFileSync(path.join(A.dir, 'secure', f), 'utf8')).not.toMatch(/refresh_token|access_token|eyJ/);
  });

  it('after consent, A uploads everything', async () => {
    const r = await A.sync.enable();
    expect(r).toEqual({ ok: true });
    const st = A.sync.status();
    expect(st).toMatchObject({ enabled: true, pending: 0, failing: 0, lastOk: true });
    expect(A.sync.history()[0]).toMatchObject({ ok: true, trigger: 'first sync' });
    expect(A.sync.history()[0].pushed).toBeGreaterThan(700);
  });

  it('device B signs in to the same account and gets the same data', async () => {
    B = device('b');
    expect(B.sync.configure(env!.url, env!.anonKey)).toEqual({ ok: true });
    expect(await B.sync.signIn(email, 'wrong-password')).toMatchObject({ ok: false, error: 'That email and password do not match.' });
    expect(await B.sync.signIn(email, password)).toEqual({ ok: true });
    expect(await B.sync.enable()).toEqual({ ok: true });
    expect(synced(B.ds.current)).toBe(synced(A.ds.current));
    const devices = await B.sync.devices();
    expect(devices.map((d) => d.name).sort()).toEqual(['test-a', 'test-b']);
    expect(devices.find((d) => d.thisDevice)!.name).toBe('test-b');
  });

  it('changes on either device reach the other; conflicts keep the newer edit', async () => {
    B.ds.dispatch({ type: 'task/add', task: { id: randomUUID(), title: 'Made on B', categoryId: 'cat-work', priority: 'high', completed: false, order: 999, createdAt: at(1), updatedAt: at(1) }, at: at(1) });
    A.ds.dispatch({ type: 'goal/update', id: 'goal-1', patch: { title: 'Renamed on A' }, at: at(2) });
    A.ds.dispatch({ type: 'note/update', id: 'note-2', patch: { title: 'A edit' }, at: at(3) });
    B.ds.dispatch({ type: 'note/update', id: 'note-2', patch: { title: 'B edit (newer)' }, at: at(4) });
    expect((await B.sync.syncNow()).ok).toBe(true);
    const ra = await A.sync.syncNow();
    expect(ra).toMatchObject({ ok: true, conflicts: 1 });
    expect((await B.sync.syncNow()).ok).toBe(true);
    expect(A.ds.current.tasks.some((t) => t.title === 'Made on B')).toBe(true);
    expect(B.ds.current.goals.find((g) => g.id === 'goal-1')!.title).toBe('Renamed on A');
    expect(A.ds.current.notes.find((n) => n.id === 'note-2')!.title).toBe('B edit (newer)');
    expect(B.ds.current.notes.find((n) => n.id === 'note-2')!.title).toBe('B edit (newer)');
    const c = A.sync.conflicts();
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ kept: 'remote', title: 'A edit' });
    expect(synced(A.ds.current)).toBe(synced(B.ds.current));
  });

  it('goal progress, corrections, deleted-item history and reflections reach the other device', async () => {
    const goal = { ...B.ds.current.goals[0], id: 'books', title: 'Read 24 books', status: 'active' as const, startDate: '2026-01-01T00:00:00.000Z', deadline: '2026-12-31T16:59:00.000Z', createdAt: at(10), updatedAt: at(10),
      milestones: [], period: 'annual' as const, measure: 'number' as const, target: { value: 24, unit: 'books' }, monthlyPlan: [{ month: '2026-01', target: 2 }] };
    expect(A.ds.dispatch({ type: 'goal/add', goal, at: at(10) }).ok).toBe(true);
    expect(A.ds.dispatch({ type: 'progress/add', id: 'p1', goalId: 'books', date: '2026-02-03', value: 6, at: at(11) }).ok).toBe(true);
    expect((await A.sync.syncNow()).ok).toBe(true);
    expect((await B.sync.syncNow()).ok).toBe(true);
    expect(B.ds.current.goals.find((g) => g.id === 'books')).toMatchObject({ period: 'annual', target: { value: 24, unit: 'books' }, monthlyPlan: [{ month: '2026-01', target: 2 }] });
    expect(B.ds.dispatch({ type: 'progress/add', id: 'p2', goalId: 'books', date: '2026-02-03', value: 5, replaces: 'p1', at: at(12) }).ok).toBe(true);
    const review = B.ds.dispatch({ type: 'review/save', period: 'month', key: '2026-11', answers: { well: 'Reading' }, at: at(13) });
    expect(review.ok, JSON.stringify(review)).toBe(true);
    const done = B.ds.current.tasks.find((t) => t.completed)!;
    B.ds.dispatch({ type: 'task/delete', id: done.id, at: at(14) });
    expect((await B.sync.syncNow()).ok).toBe(true);
    expect((await A.sync.syncNow()).ok).toBe(true);
    expect(A.ds.current.goalProgress.filter((p) => p.goalId === 'books' && p.kind === 'entry').map((p) => p.id).sort()).toEqual(['p1', 'p2']);
    expect(A.ds.current.reviews.map((r) => r.key)).toContain('2026-11');
    expect(A.ds.current.activityLog.length).toBeGreaterThan(0);
    expect(synced(A.ds.current)).toBe(synced(B.ds.current));
  });

  it('only files the user chose are uploaded; B downloads them checked, never overwriting', async () => {
    const write = (name: string, text: string) => {
      fs.writeFileSync(path.join(A.lib, name), text);
      const b = Buffer.from(text);
      const id = randomUUID();
      A.ds.dispatch({ type: 'document/upsert', document: { id, name, relPath: name, ext: 'txt', mimeType: 'text/plain', size: b.length, sha256: sha(b), tags: [], storageStatus: 'LOCAL_ONLY', originalName: name, importedFrom: `C:\\Users\\Admin\\Desktop\\${name}`, createdAt: at(5), updatedAt: at(5) }, at: at(5) }, 'main');
      return id;
    };
    const chosen = write('Chosen.txt', 'sync me please ✨');
    const local = write('Private.txt', 'stays on this computer');
    A.ds.dispatch({ type: 'document/requestSync', id: chosen, consent: true, at: at(6) });
    expect((await A.sync.syncNow()).ok).toBe(true);
    const doc = A.ds.current.documents.find((d) => d.id === chosen)!;
    expect(doc.storageStatus).toBe('SYNCED');
    expect(A.ds.current.documents.find((d) => d.id === local)!.storageStatus).toBe('LOCAL_ONLY');
    const client = (A.sync as unknown as { client: ReturnType<typeof newClient> }).client;
    const uid = (await client.auth.getUser()).data.user!.id;
    const files = await client.storage.from('user-files').list(`${uid}/${chosen}`);
    expect(files.data).toHaveLength(1);
    expect((await client.storage.from('user-files').list(`${uid}/${local}`)).data).toEqual([]);
    // The path on A's computer never leaves it.
    const row = await client.from('documents').select('data').eq('data->>id', chosen).single();
    expect(row.data!.data.importedFrom).toBeUndefined();

    expect((await B.sync.syncNow()).ok).toBe(true);
    expect(B.sync.status().filesCloudOnly).toBe(1);
    const d = await B.sync.downloadFile(chosen);
    expect(d).toEqual({ ok: true, keptBoth: false });
    expect(fs.readFileSync(path.join(B.lib, 'Chosen.txt'), 'utf8')).toBe('sync me please ✨');
    // A different file in the way on a third device: both kept.
    const C = device('c');
    C.sync.configure(env!.url, env!.anonKey);
    await C.sync.signIn(email, password);
    await C.sync.enable();
    fs.writeFileSync(path.join(C.lib, 'Chosen.txt'), 'something else already here');
    const dc = await C.sync.downloadFile(chosen);
    expect(dc).toEqual({ ok: true, keptBoth: true });
    expect(fs.readFileSync(path.join(C.lib, 'Chosen.txt'), 'utf8')).toBe('something else already here');
    expect(fs.readFileSync(path.join(C.lib, 'Chosen (cloud copy).txt'), 'utf8')).toBe('sync me please ✨');
    await C.sync.disconnect(false);
  });

  it('a second account sees none of it', async () => {
    const X = device('x');
    X.sync.configure(env!.url, env!.anonKey);
    expect((await X.sync.signUp(`myzone-other-${randomUUID().slice(0, 8)}@example.test`, `Other-Pass-${randomUUID().slice(0, 6)}A1`)).ok).toBe(true);
    await X.sync.enable();
    expect(X.ds.current.goals).toEqual([]);
    expect(X.ds.current.tasks).toEqual([]);
    expect(X.sync.status().filesCloudOnly).toBe(0);
    const client = (X.sync as unknown as { client: ReturnType<typeof newClient> }).client;
    const all = await client.rpc('sync_pull', { p_since: 0, p_limit: 1000 });
    expect(all.data.every((r: { tbl: string }) => r.tbl === 'categories')).toBe(true); // only its own defaults
    expect((await X.sync.devices()).map((d) => d.name)).toEqual(['test-x']);
  });

  it('the session survives a restart and refreshes', async () => {
    const restarted = new SyncService({ ds: A.ds, dir: A.dir, secrets: A.secrets, libraryRoot: () => A.lib, appVersion: '1.5.0-test', deviceName: 'test-a', platform: 'linux', background: false });
    await restarted.start();
    expect(restarted.status()).toMatchObject({ signedIn: true, enabled: true, email });
    const client = (restarted as unknown as { client: ReturnType<typeof newClient> }).client;
    const before = (await client.auth.getSession()).data.session!.access_token;
    const r = await client.auth.refreshSession();
    expect(r.error).toBeNull();
    expect(r.data.session!.access_token).not.toBe(before);
    expect((await restarted.syncNow()).ok).toBe(true);
    restarted.stop();
  });

  it('account export has the data but no tokens or keys', async () => {
    const file = path.join(A.dir, 'export.json');
    const r = await A.sync.exportAccount(file);
    expect(r).toMatchObject({ ok: true, files: 1 });
    const text = fs.readFileSync(file, 'utf8');
    expect(JSON.parse(text).rows.length).toBeGreaterThan(700);
    expect(text).not.toMatch(/access_token|refresh_token|eyJhbGci|sb_publishable_/);
  });

  it('disconnect and delete cloud data: rows and files are gone, local data stays', async () => {
    const before = synced(A.ds.current);
    const client = (A.sync as unknown as { client: ReturnType<typeof newClient> }).client;
    const uid = (await client.auth.getUser()).data.user!.id;
    const r = await A.sync.disconnect(true);
    expect(r).toMatchObject({ ok: true, deletedFiles: 1 });
    expect((r as { deletedRows: number }).deletedRows).toBeGreaterThan(700);
    expect(A.sync.status()).toMatchObject({ signedIn: false, enabled: false, pending: 0 });
    expect(synced(A.ds.current)).toBe(before);
    expect(fs.readdirSync(path.join(A.dir, 'secure'))).toEqual([]);
    // B (still signed in to the same account) now finds nothing on the server.
    const bClient = (B.sync as unknown as { client: ReturnType<typeof newClient> }).client;
    expect((await bClient.rpc('sync_pull', { p_since: 0 })).data).toEqual([]);
    expect((await bClient.storage.from('user-files').list(uid)).data).toEqual([]);
  });

  it('password recovery with an emailed code (signs out other sessions)', async () => {
    const R = device('r');
    R.sync.configure(env!.url, env!.anonKey);
    expect(await R.sync.sendPasswordReset(email)).toEqual({ ok: true });
    const code = await mailCode(email);
    expect(await R.sync.completePasswordReset(email, '000000', 'New-Password-123')).toMatchObject({ ok: false });
    const newPw = `Reset-${randomUUID().slice(0, 8)}A1`;
    expect(await R.sync.completePasswordReset(email, code, newPw)).toEqual({ ok: true });
    expect(R.sync.status().signedIn).toBe(true);
    await R.sync.disconnect(false);
    const fresh = newClient();
    expect((await fresh.auth.signInWithPassword({ email, password: newPw })).error).toBeNull();
    expect((await fresh.auth.signInWithPassword({ email, password })).error).not.toBeNull();
  });

  it('nothing secret was ever logged', () => {
    const all = logged.join('\n');
    expect(all).not.toMatch(/eyJhbGci[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\./);
    expect(all).not.toMatch(/refresh_token|access_token/);
    expect(all).not.toContain(password);
  });
});
