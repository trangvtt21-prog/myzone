// Private cloud sync for the browser / installed phone app (PWA). Same account,
// same Supabase tables and the same sync engine as the Windows app, so changes
// made on one device appear on the other.
//
// - Only the project URL and the publishable (anon) key are kept; secret keys
//   are refused (validateSyncConfig).
// - The login session is kept in this app's own IndexedDB (never in logs or the
//   URL), and is removed on disconnect.
// - Nothing is uploaded until the user agreed on this device ("Yes, start syncing").
// - The phone may close the app at any moment: every step is safe to repeat
//   (see IdbLocalPort and the content-addressed file paths).
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import type { OpResult, SyncApi, SyncConflictEntry, SyncDevice, SyncHistoryEntry, SyncStatus } from '@shared/ipc';
import { DEFAULT_SYNC_CONFIG, redact, validateSyncConfig, type SyncConfig } from '@shared/sync/config';
import { SupabaseRemote } from '@shared/sync/supabase-remote';
import { syncAppearance, type SyncedAppearance } from '@shared/sync/appearance';
import { backoffDelay, DEVICE_LOCAL_FIELDS, isSyncTable, PULL_PAGE, SyncEngine, stripDeviceFields } from '@shared/sync/engine';
import { rowKey } from '@shared/storage/rows';
import type { Action, LibraryDocument } from '@shared/types';
import type { IdbStore } from '../storage/idb';
import { sha256Hex } from '../storage/browser-library';
import { IdbLocalPort, type ConflictRec, type HistoryRec, type SyncHost } from './idb-local';

export const BUCKET = 'user-files';
const CONFIG_KEY = 'sync-config';
const AUTH_PREFIX = 'auth:';
const AUTO_INTERVAL_MS = 5 * 60_000;
const CHANGE_DEBOUNCE_MS = 4000;
const REMOTE_DEBOUNCE_MS = 1500;

export const objectPath = (userId: string, doc: Pick<LibraryDocument, 'id' | 'sha256' | 'ext'>) =>
  `${userId}/${doc.id.replace(/[^A-Za-z0-9_-]/g, '_')}/${doc.sha256}${doc.ext ? `.${doc.ext.replace(/[^A-Za-z0-9]/g, '')}` : ''}`;

interface StoredBlob { type: string; bytes: ArrayBuffer }

export interface BrowserSyncOptions extends SyncHost {
  idb: IdbStore;
  ready: Promise<void>;
  /** false when the tables database is not in use */
  hasDatabase(): boolean;
  dispatch(action: Action): Promise<void>;
  onDataChange(cb: () => void): () => void;
  /** re-check library files after downloads (clears "missing" flags) */
  recoverLibrary(): Promise<unknown>;
  /** keep a downloaded file next to a different one with the same name */
  importCopy(file: File, folderId?: string): Promise<void>;
  download(name: string, text: string): void;
  appVersion: string;
  /** theme palette + mode, kept in step across devices via the account profile */
  appearance?: { get(): SyncedAppearance; apply(a: SyncedAppearance): void | Promise<void> };
  background?: boolean;
  now?: () => Date;
  /** for tests: a ready-made client factory */
  createClient?: (url: string, key: string, opts: object) => SupabaseClient;
}

type Listener = (s: SyncStatus) => void;
const no = (error: string) => ({ ok: false as const, error });

export function deviceLabel(): string {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const kind = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? (/Mobile/.test(ua) ? 'Android phone' : 'Android tablet') : 'Browser';
  const standalone = typeof matchMedia !== 'undefined' && matchMedia('(display-mode: standalone)').matches;
  return `${kind}${standalone ? ' (app)' : ''}`;
}

export class BrowserSync implements SyncApi {
  private config: SyncConfig = { ...DEFAULT_SYNC_CONFIG };
  private client: SupabaseClient | null = null;
  private session: Session | null = null;
  readonly port: IdbLocalPort;
  private running: Promise<OpResult<{ pulled: number; pushed: number; conflicts: number }>> | null = null;
  private again = false;
  private failures = 0;
  private timers: { retry?: ReturnType<typeof setTimeout>; change?: ReturnType<typeof setTimeout>; remote?: ReturnType<typeof setTimeout>; interval?: ReturnType<typeof setInterval> } = {};
  private nextRetryAt: string | null = null;
  private lastError: string | null = null;
  private listeners = new Set<Listener>();
  private channel: ReturnType<SupabaseClient['channel']> | null = null;
  private now: () => Date;
  private started: Promise<void>;
  private cleanup: (() => void)[] = [];
  private lastStatus: SyncStatus | null = null;

  constructor(private o: BrowserSyncOptions) {
    this.now = o.now ?? (() => new Date());
    this.port = new IdbLocalPort(o.idb, o, this.now);
    this.started = this.start().catch((err) => { this.lastError = redact((err as Error).message); });
  }

  private get bg() { return this.o.background !== false && typeof window !== 'undefined'; }
  private online() { return typeof navigator === 'undefined' || navigator.onLine !== false; }

  // ---------- setup ----------

  private async start() {
    await this.o.ready;
    const raw = await this.o.idb.get<Partial<SyncConfig>>('kv', CONFIG_KEY);
    const v = raw?.url && raw.anonKey ? validateSyncConfig(raw.url, raw.anonKey) : null;
    this.config = { ...DEFAULT_SYNC_CONFIG, autoSync: raw?.autoSync !== false, ...(v?.ok ? { url: v.url, anonKey: v.anonKey } : {}) };
    if (this.config.url && this.config.anonKey) {
      await this.makeClient();
      const { data } = await this.client!.auth.getSession();
      await this.onSession(data.session);
    }
    if (this.bg) this.listen();
    if (await this.canSync() && this.config.autoSync) void this.syncNow('startup');
  }

  /** Phone app lifecycle: sync when coming back, try to finish when leaving. */
  private listen() {
    const on = <K extends keyof WindowEventMap>(target: Window | Document, ev: K | string, fn: () => void) => {
      target.addEventListener(ev, fn);
      this.cleanup.push(() => target.removeEventListener(ev, fn));
    };
    on(window, 'online', () => { this.emit(); void this.auto('back online'); });
    on(window, 'offline', () => this.emit());
    on(document, 'visibilitychange', () => {
      if (document.visibilityState === 'visible') void this.auto('app opened');
      else void this.auto('app hidden'); // best effort: anything unfinished is sent next time
    });
    on(window, 'pagehide', () => { void this.auto('app closing'); });
    this.cleanup.push(this.o.onDataChange(() => this.scheduleChange()));
    this.timers.interval = setInterval(() => { if (document.visibilityState !== 'hidden') void this.auto('interval'); }, AUTO_INTERVAL_MS);
  }

  private async auto(trigger: string) {
    if (!this.config.autoSync || !this.online()) return;
    if (await this.canSync()) void this.syncNow(trigger);
  }

  stop() {
    for (const t of [this.timers.retry, this.timers.change, this.timers.remote]) if (t) clearTimeout(t);
    if (this.timers.interval) clearInterval(this.timers.interval);
    this.cleanup.forEach((f) => f());
    this.cleanup = [];
    void this.channel?.unsubscribe();
    this.channel = null;
    void this.client?.auth.stopAutoRefresh().catch(() => undefined);
  }

  onStatus(l: Listener): () => void {
    this.listeners.add(l);
    return () => { this.listeners.delete(l); };
  }

  private emit() {
    void this.status().then((s) => { this.lastStatus = s; this.listeners.forEach((l) => l(s)); });
  }

  private async writeConfig() {
    await this.o.idb.put('kv', CONFIG_KEY, { ...this.config });
  }

  private async makeClient() {
    const idb = this.o.idb;
    const opts = {
      auth: {
        // The session stays in this app's private IndexedDB (not in localStorage, the URL or logs).
        storage: {
          getItem: async (k: string) => (await idb.get<string>('kv', AUTH_PREFIX + k)) ?? null,
          setItem: (k: string, v: string) => idb.put('kv', AUTH_PREFIX + k, v),
          removeItem: (k: string) => idb.delete('kv', AUTH_PREFIX + k),
        },
        storageKey: 'myzone-auth',
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
      global: { headers: { 'x-client-info': `myzone-web/${this.o.appVersion}` } },
    };
    const create = this.o.createClient ?? (await import('@supabase/supabase-js')).createClient;
    this.client = create(this.config.url!, this.config.anonKey!, opts) as SupabaseClient;
    this.client.auth.onAuthStateChange((_e, session) => { void this.onSession(session); });
  }

  private async meta<T = string>(k: string) { return this.o.idb.get<T>('meta', k); }

  private async onSession(session: Session | null) {
    const before = this.session?.user.id ?? null;
    this.session = session;
    if (session) {
      const last = await this.meta('sync_user_id');
      if (last && last !== session.user.id) await this.port.reset(); // never mix accounts
      if (this.bg && !this.channel && await this.isEnabledFlag()) this.subscribeRealtime();
    }
    if (before !== (session?.user.id ?? null)) this.emit();
  }

  private subscribeRealtime() {
    if (!this.client) return;
    this.channel = this.client.channel('myzone-sync')
      .on('postgres_changes', { event: '*', schema: 'public' }, () => {
        if (!this.config.autoSync) return;
        if (this.timers.remote) clearTimeout(this.timers.remote);
        this.timers.remote = setTimeout(() => void this.auto('remote change'), REMOTE_DEBOUNCE_MS);
      })
      .subscribe();
  }

  /** The theme changed on this device: sync it soon (no-op when sync is off). */
  appearanceChanged() {
    this.scheduleChange();
  }

  private scheduleChange() {
    if (!this.config.autoSync || !this.session) return;
    this.emit();
    if (this.timers.change) clearTimeout(this.timers.change);
    if (this.bg) this.timers.change = setTimeout(() => void this.auto('change'), CHANGE_DEBOUNCE_MS);
  }

  private async isEnabledFlag() {
    return !!(await this.meta('sync_consent_at')) && !!(await this.meta('sync_user_id'));
  }

  private async canSync() {
    return !!this.client && !!this.session && this.o.hasDatabase() && await this.isEnabledFlag() && (await this.meta('sync_user_id')) === this.session.user.id;
  }

  // ---------- status ----------

  async status(): Promise<SyncStatus> {
    await this.started;
    const enabled = await this.canSync();
    const docs = this.o.current().documents;
    const lastList = await this.o.idb.getAll<HistoryRec>('sync_history').catch(() => [] as HistoryRec[]);
    const last = lastList.at(-1);
    const conflicts = (await this.o.idb.getAll<ConflictRec>('sync_conflicts').catch(() => [] as ConflictRec[])).filter((c) => !c.dismissed_at).length;
    return {
      available: this.o.hasDatabase(),
      ...(this.o.hasDatabase() ? {} : { reason: 'Sync needs the app database (IndexedDB), which this browser does not allow.' }),
      configured: !!(this.config.url && this.config.anonKey),
      url: this.config.url,
      signedIn: !!this.session,
      email: this.session?.user.email ?? null,
      enabled,
      autoSync: this.config.autoSync,
      syncing: !!this.running,
      lastSyncAt: last?.finished_at ?? null,
      lastOk: last ? last.ok : null,
      lastError: this.lastError ?? (last && !last.ok ? last.error : null),
      nextRetryAt: this.nextRetryAt,
      pending: enabled ? await this.port.pendingCount() : 0,
      failing: enabled ? await this.port.failingCount() : 0,
      conflicts,
      filesWaiting: docs.filter((d) => d.storageStatus === 'SYNC_PENDING' && !d.deletedAt).length,
      filesCloudOnly: (await this.missingHere()).length,
      deviceId: (await this.meta('device_id')) ?? null,
      deviceName: deviceLabel(),
      secureStorage: 'browser',
      online: this.online(),
    };
  }

  // ---------- configuration and account ----------

  async configure(url: string, anonKey: string): Promise<OpResult> {
    await this.started;
    const v = validateSyncConfig(String(url ?? ''), String(anonKey ?? ''));
    if (!v.ok) return v;
    if (this.session) return no('Disconnect this device first, then change the project.');
    this.config = { ...this.config, url: v.url, anonKey: v.anonKey };
    await this.writeConfig();
    this.stop();
    await this.makeClient();
    if (this.bg) this.listen();
    this.emit();
    return { ok: true };
  }

  async clearConfig(): Promise<OpResult> {
    await this.started;
    if (this.session) return no('Disconnect this device first.');
    this.config = { ...DEFAULT_SYNC_CONFIG };
    await this.writeConfig();
    this.client = null;
    this.emit();
    return { ok: true };
  }

  private need(): SupabaseClient {
    if (!this.client) throw new Error('Enter your Supabase project first.');
    return this.client;
  }

  private offlineError() { return this.online() ? null : no('You are offline. Connect to the internet and try again.'); }

  async signIn(email: string, password: string): Promise<OpResult> {
    await this.started;
    const off = this.offlineError(); if (off) return off;
    try {
      const { data, error } = await this.need().auth.signInWithPassword({ email: String(email).trim(), password: String(password) });
      if (error) return no(friendlyAuthError(error.message));
      await this.onSession(data.session);
      this.emit();
      return { ok: true };
    } catch (err) { return no(redact((err as Error).message)); }
  }

  async signUp(email: string, password: string): Promise<OpResult<{ needsConfirmation: boolean }>> {
    await this.started;
    const off = this.offlineError(); if (off) return off;
    try {
      const { data, error } = await this.need().auth.signUp({ email: String(email).trim(), password: String(password) });
      if (error) return no(friendlyAuthError(error.message));
      if (data.session) await this.onSession(data.session);
      this.emit();
      return { ok: true, needsConfirmation: !data.session };
    } catch (err) { return no(redact((err as Error).message)); }
  }

  async sendPasswordReset(email: string): Promise<OpResult> {
    await this.started;
    try {
      const { error } = await this.need().auth.resetPasswordForEmail(String(email).trim());
      return error ? no(friendlyAuthError(error.message)) : { ok: true };
    } catch (err) { return no(redact((err as Error).message)); }
  }

  async completePasswordReset(email: string, code: string, newPassword: string): Promise<OpResult> {
    await this.started;
    try {
      const c = this.need();
      const v = await c.auth.verifyOtp({ email: String(email).trim(), token: String(code).trim(), type: 'recovery' });
      if (v.error) return no(friendlyAuthError(v.error.message));
      const u = await c.auth.updateUser({ password: String(newPassword) });
      if (u.error) return no(friendlyAuthError(u.error.message));
      await this.onSession((await c.auth.getSession()).data.session);
      this.emit();
      return { ok: true };
    } catch (err) { return no(redact((err as Error).message)); }
  }

  /** The user agreed, on this device, to sync its data with their private account. */
  async enable(): Promise<OpResult> {
    await this.started;
    if (!this.o.hasDatabase()) return no('Sync needs the app database.');
    if (!this.session) return no('Sign in first.');
    await this.o.idb.transaction(['meta'], 'readwrite', (tx) => {
      tx.objectStore('meta').put(this.session!.user.id, 'sync_user_id');
      tx.objectStore('meta').put(this.now().toISOString(), 'sync_consent_at');
    });
    if (this.bg && !this.channel) this.subscribeRealtime();
    this.emit();
    const r = await this.syncNow('first sync');
    return r.ok ? { ok: true } : r;
  }

  async setAutoSync(on: boolean): Promise<OpResult> {
    await this.started;
    this.config = { ...this.config, autoSync: !!on };
    await this.writeConfig();
    this.emit();
    if (on) this.scheduleChange();
    return { ok: true };
  }

  // ---------- syncing ----------

  syncNow(trigger = 'manual'): Promise<OpResult<{ pulled: number; pushed: number; conflicts: number }>> {
    if (this.running) { this.again = true; return this.running; }
    this.running = (async () => {
      await this.started;
      if (!(await this.canSync())) return no(this.session ? 'Sync is not turned on for this account yet.' : 'Sign in to sync.');
      if (!this.online()) return no('You are offline. Your changes are kept on this device and will sync when you are back online.');
      return this.runOnce(trigger);
    })().finally(() => {
      this.running = null;
      this.emit();
      if (this.again) { this.again = false; void this.syncNow('follow-up'); }
    });
    this.emit();
    return this.running;
  }

  private async record(h: Omit<HistoryRec, 'id'>) {
    await this.o.idb.transaction(['sync_history'], 'readwrite', (tx) => { tx.objectStore('sync_history').add(h); });
    const keys = await this.o.idb.keys('sync_history');
    if (keys.length > 200) {
      const old = keys.map(Number).sort((a, b) => a - b).slice(0, keys.length - 200);
      await this.o.idb.transaction(['sync_history'], 'readwrite', (tx) => { for (const k of old) tx.objectStore('sync_history').delete(k); });
    }
  }

  private async runOnce(trigger: string): Promise<OpResult<{ pulled: number; pushed: number; conflicts: number }>> {
    const started = this.now().toISOString();
    if (this.timers.retry) { clearTimeout(this.timers.retry); this.timers.retry = undefined; }
    const rec = (ok: boolean, r: { pulled?: number; pushed?: number; conflicts?: number; up?: number }, error: string | null) => this.record({
      started_at: started, finished_at: this.now().toISOString(), ok, trigger, pulled: r.pulled ?? 0, pushed: r.pushed ?? 0, conflicts: r.conflicts ?? 0, files_up: r.up ?? 0, files_down: 0, error,
    });
    try {
      const files = await this.uploadPending(this.session!.user.id);
      const engine = new SyncEngine(new SupabaseRemote(this.client!), this.port, this.now);
      const r = await engine.run();
      if (this.o.appearance) await syncAppearance(this.client!, this.o.appearance.get(), (a) => this.o.appearance!.apply(a));
      const ok = r.errors.length === 0;
      const notes = [...r.errors, ...files.errors.map((e) => `File ${e}`)];
      await rec(ok, { pulled: r.pulled, pushed: r.pushed, conflicts: r.conflicts.length, up: files.uploaded }, notes.length ? notes.slice(0, 5).join('; ') : null);
      await this.reportDevice(ok ? null : r.errors[0]);
      if (ok) { this.failures = 0; this.nextRetryAt = null; this.lastError = null; } else this.scheduleRetry(r.errors[0]);
      if (r.pulled > 0 || files.uploaded > 0) await this.o.recoverLibrary().catch(() => undefined);
      return ok ? { ok: true, pulled: r.pulled, pushed: r.pushed, conflicts: r.conflicts.length } : no(r.errors[0]);
    } catch (err) {
      const msg = redact((err as Error).message);
      await rec(false, {}, msg).catch(() => undefined);
      this.scheduleRetry(msg);
      return no(msg);
    }
  }

  private scheduleRetry(error: string) {
    this.lastError = error;
    const delay = backoffDelay(this.failures++);
    this.nextRetryAt = new Date(this.now().getTime() + delay).toISOString();
    if (this.bg) this.timers.retry = setTimeout(() => void this.auto('retry'), delay);
  }

  private async reportDevice(error: string | null) {
    try {
      await this.client!.from('devices').upsert({
        device_id: await this.port.deviceId(), name: deviceLabel().slice(0, 100), platform: 'web', app_version: this.o.appVersion,
        last_sync_at: this.now().toISOString(), last_pull_cursor: await this.port.cursor(), last_error: error?.slice(0, 500) ?? null, updated_at: this.now().toISOString(),
      }, { onConflict: 'user_id,device_id' });
    } catch { /* status only */ }
  }

  // ---------- history, conflicts, devices ----------

  async history(): Promise<SyncHistoryEntry[]> {
    const list = await this.o.idb.getAll<HistoryRec>('sync_history');
    return list.reverse().slice(0, 50).map((r) => ({
      id: r.id!, startedAt: r.started_at, finishedAt: r.finished_at, ok: r.ok, trigger: r.trigger, pulled: r.pulled, pushed: r.pushed,
      conflicts: r.conflicts, filesUp: r.files_up, filesDown: r.files_down, error: r.error,
    }));
  }

  async conflicts(): Promise<SyncConflictEntry[]> {
    const list = (await this.o.idb.getAll<ConflictRec>('sync_conflicts')).filter((c) => !c.dismissed_at).reverse().slice(0, 100);
    return list.map((r) => {
      const any = (r.local_data ?? r.remote_data ?? {}) as Record<string, unknown>;
      return {
        id: r.id!, detectedAt: r.detected_at, table: r.table, key: r.row_key, kept: r.kept, reason: r.reason, local: r.local_data, remote: r.remote_data,
        title: String(any.title ?? any.name ?? any.date ?? r.row_key).slice(0, 120),
      };
    });
  }

  private dismissWrite(id: number) {
    return (tx: IDBTransaction) => {
      const s = tx.objectStore('sync_conflicts');
      const req = s.get(id);
      req.onsuccess = () => { if (req.result) s.put({ ...req.result, dismissed_at: this.now().toISOString() }); };
    };
  }

  async dismissConflict(id: number): Promise<OpResult> {
    await this.o.idb.transaction(['sync_conflicts'], 'readwrite', this.dismissWrite(Number(id)));
    this.emit();
    return { ok: true };
  }

  async useConflictVersion(id: number): Promise<OpResult> {
    const c = (await this.conflicts()).find((x) => x.id === Number(id));
    if (!c) return no('That conflict was not found.');
    const lost = c.kept === 'local' ? c.remote : c.local;
    if (!lost || !isSyncTable(c.table)) return no('There is no other version to bring back.');
    const t = c.table;
    try {
      // The brought-back version differs from what the server has, so it is sent on the next sync.
      await this.o.applyFromSync((rows) => {
        const i = rows[t].findIndex((r) => rowKey(t, r) === c.key);
        if (i < 0) return;
        const data: Record<string, unknown> = { ...stripDeviceFields(t, lost) };
        for (const f of DEVICE_LOCAL_FIELDS[t] ?? []) if (rows[t][i].data[f] !== undefined) data[f] = rows[t][i].data[f];
        rows[t][i] = { ...rows[t][i], data };
      }, { stores: ['sync_conflicts'], write: this.dismissWrite(c.id) });
    } catch (err) { return no((err as Error).message); }
    this.emit();
    this.scheduleChange();
    return { ok: true };
  }

  async devices(): Promise<SyncDevice[]> {
    if (!this.client || !this.session) return [];
    const { data } = await this.client.from('devices').select('device_id, name, platform, app_version, last_sync_at, last_error').order('last_sync_at', { ascending: false });
    const me = await this.meta('device_id');
    return (data ?? []).map((d) => ({ deviceId: d.device_id, name: d.name, platform: d.platform, appVersion: d.app_version, lastSyncAt: d.last_sync_at, lastError: d.last_error, thisDevice: d.device_id === me }));
  }

  // ---------- files (bytes live in IndexedDB on this device) ----------

  private async missingHere(): Promise<LibraryDocument[]> {
    const keys = new Set(await this.o.idb.keys('blobs').catch(() => [] as string[]));
    return this.o.current().documents.filter((d) => !!(d.cloudFile as { path?: string } | undefined)?.path && !d.deletedAt && !keys.has(d.id));
  }

  private async remoteSize(p: string): Promise<number | null> {
    const dir = p.slice(0, p.lastIndexOf('/'));
    const name = p.slice(p.lastIndexOf('/') + 1);
    const { data, error } = await this.client!.storage.from(BUCKET).list(dir, { search: name, limit: 10 });
    if (error) throw new Error(redact(error.message));
    const size = (data?.find((x) => x.name === name)?.metadata as { size?: number } | undefined)?.size;
    return typeof size === 'number' ? size : null;
  }

  /**
   * Upload files the user chose to sync. The path contains the file's SHA-256,
   * so an upload that was cut off (app closed, network lost) is simply sent
   * again next time; a finished one is recognised and only checked.
   */
  async uploadPending(userId: string): Promise<{ uploaded: number; errors: string[] }> {
    const out = { uploaded: 0, errors: [] as string[] };
    const docs = this.o.current().documents.filter((d) => d.storageStatus === 'SYNC_PENDING' && d.syncConsentAt && !d.deletedAt);
    for (const doc of docs) {
      try {
        const b = await this.o.idb.get<StoredBlob>('blobs', doc.id);
        if (!b) { out.errors.push(`${doc.name}: the file is not on this device.`); continue; }
        if (b.bytes.byteLength !== doc.size || (await sha256Hex(b.bytes)) !== doc.sha256) { out.errors.push(`${doc.name}: the file changed since it was added.`); continue; }
        const p = objectPath(userId, doc);
        const up = await this.client!.storage.from(BUCKET).upload(p, new Blob([b.bytes], { type: doc.mimeType || 'application/octet-stream' }), { upsert: false, contentType: doc.mimeType || 'application/octet-stream' });
        if (up.error && !/exists|duplicate/i.test(up.error.message)) throw new Error(redact(up.error.message));
        const size = await this.remoteSize(p);
        if (size !== b.bytes.byteLength) throw new Error(`size check failed after upload (${size} vs ${b.bytes.byteLength})`);
        await this.o.dispatch({ type: 'document/markSynced', id: doc.id, cloudFile: { path: p, sha256: doc.sha256, size: b.bytes.byteLength }, at: this.now().toISOString() });
        out.uploaded++;
      } catch (err) {
        out.errors.push(`${doc.name}: ${redact((err as Error).message)}`);
      }
    }
    return out;
  }

  async downloadFile(docId: string): Promise<OpResult<{ keptBoth: boolean }>> {
    await this.started;
    if (!this.client || !this.session) return no('Sign in to download files.');
    const off = this.offlineError(); if (off) return off;
    const doc = this.o.current().documents.find((d) => d.id === String(docId));
    const cf = doc?.cloudFile as { path: string; sha256: string; size: number } | undefined;
    if (!doc || !cf?.path) return no('This file is not in your cloud storage.');
    try {
      const { data, error } = await this.client.storage.from(BUCKET).download(cf.path);
      if (error || !data) throw new Error(redact(error?.message ?? 'download failed'));
      const bytes = await data.arrayBuffer();
      if (bytes.byteLength !== cf.size || (await sha256Hex(bytes)) !== cf.sha256) return no('The downloaded file did not match its checksum, so it was not saved.');
      const existing = await this.o.idb.get<StoredBlob>('blobs', doc.id);
      let keptBoth = false;
      if (existing) {
        if ((await sha256Hex(existing.bytes)) === cf.sha256) return { ok: true, keptBoth: false };
        // A different file is already here: keep both, never replace it.
        const dot = doc.name.lastIndexOf('.');
        const name = dot > 0 ? `${doc.name.slice(0, dot)} (cloud copy)${doc.name.slice(dot)}` : `${doc.name} (cloud copy)`;
        await this.o.importCopy(new File([bytes], name, { type: doc.mimeType }), doc.folderId ?? undefined);
        keptBoth = true;
      } else {
        await this.o.idb.put('blobs', doc.id, { type: doc.mimeType || 'application/octet-stream', bytes } satisfies StoredBlob);
        const back = await this.o.idb.get<StoredBlob>('blobs', doc.id);
        if (!back || (await sha256Hex(back.bytes)) !== cf.sha256) { await this.o.idb.delete('blobs', doc.id); return no('The saved copy did not match its checksum.'); }
      }
      await this.o.recoverLibrary().catch(() => undefined);
      this.emit();
      return { ok: true, keptBoth };
    } catch (err) { return no(redact((err as Error).message)); }
  }

  async downloadAllFiles(): Promise<OpResult<{ downloaded: number; errors: string[] }>> {
    if (!this.client || !this.session) return no('Sign in to download files.');
    let downloaded = 0;
    const errors: string[] = [];
    for (const d of await this.missingHere()) {
      const r = await this.downloadFile(d.id);
      if (r.ok) downloaded++; else errors.push(`${d.name}: ${r.error}`);
    }
    return { ok: true, downloaded, errors };
  }

  private async walk(prefix: string, out: { path: string; size: number | null }[]) {
    const { data, error } = await this.client!.storage.from(BUCKET).list(prefix, { limit: 1000 });
    if (error) throw new Error(redact(error.message));
    for (const e of data ?? []) {
      const full = `${prefix}/${e.name}`;
      if (e.id) out.push({ path: full, size: (e.metadata as { size?: number } | null)?.size ?? null }); else await this.walk(full, out);
    }
    return out;
  }

  // ---------- export and disconnect ----------

  async exportAccount(): Promise<OpResult<{ path: string; rows: number; files: number }>> {
    await this.started;
    if (!this.client || !this.session) return no('Sign in first.');
    try {
      const remote = new SupabaseRemote(this.client);
      const rows: unknown[] = [];
      let since = 0;
      for (;;) {
        const page = await remote.pull(since, PULL_PAGE);
        rows.push(...page);
        if (page.length) since = page[page.length - 1].server_version;
        if (page.length < PULL_PAGE) break;
      }
      const files = await this.walk(this.session.user.id, []);
      const { data: devices } = await this.client.from('devices').select('device_id, name, platform, app_version, last_sync_at');
      const exportedAt = this.now().toISOString();
      const name = `myzone-cloud-export-${exportedAt.slice(0, 10)}.json`;
      this.o.download(name, JSON.stringify({
        format: 'myzone-cloud-export', version: 1, exportedAt,
        account: { id: this.session.user.id, email: this.session.user.email }, project: this.config.url, rows, files, devices: devices ?? [],
      }, null, 2));
      return { ok: true, path: name, rows: rows.length, files: files.length };
    } catch (err) { return no(redact((err as Error).message)); }
  }

  async disconnect(opts: { deleteCloudData: boolean }): Promise<OpResult<{ deletedRows?: number; deletedFiles?: number }>> {
    await this.started;
    const result: { deletedRows?: number; deletedFiles?: number } = {};
    try {
      if (opts?.deleteCloudData) {
        if (!this.client || !this.session) return no('Sign in first to delete your cloud data.');
        const files = (await this.walk(this.session.user.id, [])).map((f) => f.path);
        for (let i = 0; i < files.length; i += 100) {
          const { error } = await this.client.storage.from(BUCKET).remove(files.slice(i, i + 100));
          if (error) return no(redact(error.message));
        }
        result.deletedFiles = files.length;
        const { data, error } = await this.client.rpc('sync_delete_my_data');
        if (error) return no(redact(error.message));
        result.deletedRows = Number(data);
      }
      await this.client?.auth.signOut({ scope: 'local' }).catch(() => undefined);
    } finally {
      for (const k of await this.o.idb.keys('kv')) if (k.startsWith(AUTH_PREFIX)) await this.o.idb.delete('kv', k);
      this.session = null;
      void this.channel?.unsubscribe();
      this.channel = null;
      await this.port.reset();
      this.failures = 0;
      this.nextRetryAt = null;
      this.lastError = null;
      if (this.timers.retry) clearTimeout(this.timers.retry);
      this.emit();
    }
    return { ok: true, ...result };
  }

  /** Last status sent to listeners (for the small status chip). */
  get cachedStatus() { return this.lastStatus; }
}

export function friendlyAuthError(msg: string): string {
  const m = redact(msg);
  if (/invalid login credentials/i.test(m)) return 'That email and password do not match.';
  if (/email not confirmed/i.test(m)) return 'Please confirm your email first (check your inbox).';
  if (/token has expired or is invalid|otp/i.test(m)) return 'That code is wrong or has expired. Ask for a new one.';
  if (/password should be|weak password/i.test(m)) return 'Please choose a stronger password.';
  if (/signups not allowed|signup is disabled/i.test(m)) return 'New accounts are turned off for this project.';
  if (/failed to fetch|fetch failed|network|load failed/i.test(m)) return 'Could not reach your Supabase project. Check the internet connection and the project URL.';
  return m;
}

