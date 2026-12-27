// Private cloud sync for the Windows app (main process only: the screens never
// see tokens or keys). Ties together Supabase Auth, the sync engine, the
// SQLite outbox and the file sync, and decides when to sync.
import fs from 'node:fs';
import path from 'node:path';
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import { DEFAULT_SYNC_CONFIG, redact, validateSyncConfig, type SyncConfig } from '@shared/sync/config';
import { SupabaseRemote } from '@shared/sync/supabase-remote';
import { syncAppearance, type SyncedAppearance } from '@shared/sync/appearance';
import { backoffDelay, isSyncTable, SyncEngine, PULL_PAGE, stripDeviceFields, DEVICE_LOCAL_FIELDS } from '@shared/sync/engine';
import { rowKey } from '@shared/storage/rows';
import type { OpResult, SyncConflictEntry, SyncDevice, SyncHistoryEntry, SyncStatus } from '@shared/ipc';
import type { DataService } from '../data-service';
import { SqliteLocalPort } from './sqlite-local';
import { FileSync } from './file-sync';
import type { SecretStore } from './secret-store';

const CONFIG_FILE = 'sync-config.json';
const AUTO_INTERVAL_MS = 5 * 60_000;
const CHANGE_DEBOUNCE_MS = 4000;
const REMOTE_DEBOUNCE_MS = 1500;

export interface SyncServiceOptions {
  ds: DataService;
  dir: string;
  secrets: SecretStore;
  libraryRoot: () => string;
  appVersion: string;
  deviceName: string;
  platform: string;
  now?: () => Date;
  /** false in tests: no timers, no realtime */
  background?: boolean;
  /** called after cloud rows or files arrived (e.g. to re-check the library folder) */
  onFilesMayHaveChanged?: () => void;
  /** theme palette + mode, kept in step across devices via the account profile */
  appearance?: { get(): SyncedAppearance; apply(a: SyncedAppearance): void };
}

type Listener = (s: SyncStatus) => void;

export class SyncService {
  private config: SyncConfig;
  private client: SupabaseClient | null = null;
  private session: Session | null = null;
  private port: SqliteLocalPort | null = null;
  private files: FileSync | null = null;
  private running: Promise<OpResult<{ pulled: number; pushed: number; conflicts: number }>> | null = null;
  private again = false;
  private failures = 0;
  private retryTimer: NodeJS.Timeout | null = null;
  private changeTimer: NodeJS.Timeout | null = null;
  private remoteTimer: NodeJS.Timeout | null = null;
  private interval: NodeJS.Timeout | null = null;
  private nextRetryAt: string | null = null;
  private lastError: string | null = null;
  private listeners = new Set<Listener>();
  private channel: ReturnType<SupabaseClient['channel']> | null = null;
  private unsubData: (() => void) | null = null;
  private now: () => Date;

  constructor(private o: SyncServiceOptions) {
    this.now = o.now ?? (() => new Date());
    this.config = this.readConfig();
    const db = o.ds.database;
    if (db) this.port = new SqliteLocalPort(o.ds, db, this.now);
    if (db && this.isEnabledFlag()) db.captureChanges = true;
  }

  // ---------- setup ----------

  /** Restore the session (if any) and start background syncing. */
  async start(): Promise<void> {
    if (!this.config.url || !this.config.anonKey || !this.port) return;
    this.makeClient();
    const { data } = await this.client!.auth.getSession();
    this.onSession(data.session);
    if (this.o.background !== false) {
      this.unsubData = this.o.ds.onChange(() => this.scheduleChange());
      this.interval = setInterval(() => { if (this.canSync() && this.config.autoSync) void this.syncNow('interval'); }, AUTO_INTERVAL_MS);
    }
    if (this.canSync() && this.config.autoSync) void this.syncNow('startup');
  }

  stop() {
    for (const t of [this.retryTimer, this.changeTimer, this.remoteTimer]) if (t) clearTimeout(t);
    if (this.interval) clearInterval(this.interval);
    this.unsubData?.();
    void this.channel?.unsubscribe();
    this.client?.auth.stopAutoRefresh().catch(() => undefined);
  }

  onStatus(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  private emit() {
    const s = this.status();
    this.listeners.forEach((l) => l(s));
  }

  private readConfig(): SyncConfig {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(this.o.dir, CONFIG_FILE), 'utf8'));
      const v = raw.url && raw.anonKey ? validateSyncConfig(raw.url, raw.anonKey) : null;
      return { ...DEFAULT_SYNC_CONFIG, autoSync: raw.autoSync !== false, ...(v?.ok ? { url: v.url, anonKey: v.anonKey } : {}) };
    } catch {
      return { ...DEFAULT_SYNC_CONFIG };
    }
  }

  private writeConfig() {
    const file = path.join(this.o.dir, CONFIG_FILE);
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(this.config, null, 2));
    fs.renameSync(`${file}.tmp`, file);
  }

  private makeClient() {
    const secrets = this.o.secrets;
    this.client = createClient(this.config.url!, this.config.anonKey!, {
      auth: {
        // The session lives in Windows-encrypted storage (DPAPI), never in plain files or logs.
        storage: { getItem: (k) => secrets.get(k), setItem: (k, v) => secrets.set(k, v), removeItem: (k) => secrets.remove(k) },
        storageKey: 'myzone-auth',
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
      global: { headers: { 'x-client-info': `myzone/${this.o.appVersion}` } },
    });
    this.files = new FileSync(this.client, this.o.ds, this.o.libraryRoot, this.now);
    this.client.auth.onAuthStateChange((_event, session) => this.onSession(session));
  }

  private onSession(session: Session | null) {
    const before = this.session?.user.id ?? null;
    this.session = session;
    const db = this.o.ds.database;
    if (session && db) {
      const last = db.getMeta('sync_user_id');
      if (last && last !== session.user.id) {
        // A different account: never mix data between accounts.
        this.port?.reset();
        db.captureChanges = false;
      }
      if (this.o.background !== false && !this.channel && this.isEnabledFlag()) this.subscribeRealtime();
    }
    if (before !== (session?.user.id ?? null)) this.emit();
  }

  private subscribeRealtime() {
    if (!this.client) return;
    // Realtime applies the same Row Level Security: only this account's changes arrive.
    this.channel = this.client.channel('myzone-sync')
      .on('postgres_changes', { event: '*', schema: 'public' }, () => {
        if (!this.config.autoSync) return;
        if (this.remoteTimer) clearTimeout(this.remoteTimer);
        this.remoteTimer = setTimeout(() => void this.syncNow('remote change'), REMOTE_DEBOUNCE_MS);
      })
      .subscribe();
  }

  /** The theme changed on this device: sync it soon (no-op when sync is off). */
  appearanceChanged() {
    this.scheduleChange();
  }

  private scheduleChange() {
    if (!this.canSync() || !this.config.autoSync) return;
    if (this.changeTimer) clearTimeout(this.changeTimer);
    this.changeTimer = setTimeout(() => void this.syncNow('change'), CHANGE_DEBOUNCE_MS);
  }

  private isEnabledFlag(): boolean {
    const db = this.o.ds.database;
    return !!db && !!db.getMeta('sync_consent_at') && !!db.getMeta('sync_user_id');
  }

  private canSync(): boolean {
    return !!this.client && !!this.session && !!this.port && this.isEnabledFlag() && this.o.ds.database?.getMeta('sync_user_id') === this.session.user.id;
  }

  // ---------- status ----------

  status(): SyncStatus {
    const db = this.o.ds.database;
    const q = (sql: string) => (db ? (db.db.prepare(sql).get() as { n: number }).n : 0);
    const last = db ? db.db.prepare('SELECT finished_at, ok, error FROM sync_history ORDER BY id DESC LIMIT 1').get() as { finished_at: string; ok: number; error: string | null } | undefined : undefined;
    return {
      available: !!this.port,
      ...(this.port ? {} : { reason: 'Sync needs the local database, which is not in use on this computer.' }),
      configured: !!(this.config.url && this.config.anonKey),
      url: this.config.url,
      signedIn: !!this.session,
      email: this.session?.user.email ?? null,
      enabled: this.canSync(),
      autoSync: this.config.autoSync,
      syncing: !!this.running,
      lastSyncAt: last?.finished_at ?? null,
      lastOk: last ? !!last.ok : null,
      lastError: this.lastError ?? (last && !last.ok ? last.error : null),
      nextRetryAt: this.nextRetryAt,
      pending: q('SELECT COUNT(*) AS n FROM sync_outbox'),
      failing: q('SELECT COUNT(*) AS n FROM sync_outbox WHERE last_error IS NOT NULL'),
      conflicts: q('SELECT COUNT(*) AS n FROM sync_conflicts WHERE dismissed_at IS NULL'),
      filesWaiting: this.o.ds.current.documents.filter((d) => d.storageStatus === 'SYNC_PENDING' && !d.deletedAt).length,
      filesCloudOnly: this.files ? this.files.missingHere().length : 0,
      deviceId: db?.getMeta('device_id') ?? null,
      deviceName: this.o.deviceName,
      secureStorage: this.o.secrets.kind,
    };
  }

  /**
   * Address and sign-in headers for one of the user's own Supabase Edge
   * Functions (used for the Google token broker, which keeps the Google client
   * secret on the server). The headers carry this user's session, never a secret key.
   */
  async edgeFunction(name: string): Promise<{ url: string; headers: Record<string, string> } | { error: string }> {
    if (!this.config.url || !this.config.anonKey || !this.client) return { error: 'Google needs your private cloud (Supabase) to be connected first: it keeps the Google client secret safely on the server.' };
    const { data } = await this.client.auth.getSession();
    if (!data.session) return { error: 'Sign in to your private cloud first (Settings → Private cloud sync).' };
    return { url: `${this.config.url.replace(/\/$/, '')}/functions/v1/${name}`, headers: { Authorization: `Bearer ${data.session.access_token}`, apikey: this.config.anonKey } };
  }

  // ---------- configuration and account ----------

  configure(url: string, anonKey: string): OpResult {
    const v = validateSyncConfig(String(url ?? ''), String(anonKey ?? ''));
    if (!v.ok) return v;
    if (this.session) return { ok: false, error: 'Disconnect this device first, then change the project.' };
    this.config = { ...this.config, url: v.url, anonKey: v.anonKey };
    this.writeConfig();
    this.stop();
    this.channel = null;
    this.makeClient();
    this.emit();
    return { ok: true };
  }

  clearConfig(): OpResult {
    if (this.session) return { ok: false, error: 'Disconnect this device first.' };
    this.config = { ...DEFAULT_SYNC_CONFIG };
    this.writeConfig();
    this.client = null;
    this.files = null;
    this.emit();
    return { ok: true };
  }

  private need(): SupabaseClient {
    if (!this.client) throw new Error('Enter your Supabase project first.');
    return this.client;
  }

  async signIn(email: string, password: string): Promise<OpResult> {
    try {
      const { data, error } = await this.need().auth.signInWithPassword({ email: String(email).trim(), password: String(password) });
      if (error) return { ok: false, error: friendlyAuthError(error.message) };
      this.onSession(data.session);
      this.emit();
      return { ok: true };
    } catch (err) { return { ok: false, error: redact((err as Error).message) }; }
  }

  async signUp(email: string, password: string): Promise<OpResult<{ needsConfirmation: boolean }>> {
    try {
      const { data, error } = await this.need().auth.signUp({ email: String(email).trim(), password: String(password) });
      if (error) return { ok: false, error: friendlyAuthError(error.message) };
      if (data.session) this.onSession(data.session);
      this.emit();
      return { ok: true, needsConfirmation: !data.session };
    } catch (err) { return { ok: false, error: redact((err as Error).message) }; }
  }

  /** Sends an email with a one-time code (no link needed in a desktop app). */
  async sendPasswordReset(email: string): Promise<OpResult> {
    try {
      const { error } = await this.need().auth.resetPasswordForEmail(String(email).trim());
      if (error) return { ok: false, error: friendlyAuthError(error.message) };
      return { ok: true };
    } catch (err) { return { ok: false, error: redact((err as Error).message) }; }
  }

  async completePasswordReset(email: string, code: string, newPassword: string): Promise<OpResult> {
    try {
      const c = this.need();
      const v = await c.auth.verifyOtp({ email: String(email).trim(), token: String(code).trim(), type: 'recovery' });
      if (v.error) return { ok: false, error: friendlyAuthError(v.error.message) };
      const u = await c.auth.updateUser({ password: String(newPassword) });
      if (u.error) return { ok: false, error: friendlyAuthError(u.error.message) };
      this.onSession((await c.auth.getSession()).data.session);
      this.emit();
      return { ok: true };
    } catch (err) { return { ok: false, error: redact((err as Error).message) }; }
  }

  /** The user agreed to copy this device's data to their private account. */
  async enable(): Promise<OpResult> {
    const db = this.o.ds.database;
    if (!db || !this.port) return { ok: false, error: 'Sync needs the local database.' };
    if (!this.session) return { ok: false, error: 'Sign in first.' };
    db.setMeta('sync_user_id', this.session.user.id);
    db.setMeta('sync_consent_at', this.now().toISOString());
    db.captureChanges = true;
    this.port.queueAll();
    if (this.o.background !== false && !this.channel) this.subscribeRealtime();
    this.emit();
    const r = await this.syncNow('first sync');
    return r.ok ? { ok: true } : r;
  }

  setAutoSync(on: boolean): OpResult {
    this.config = { ...this.config, autoSync: !!on };
    this.writeConfig();
    this.emit();
    if (on) this.scheduleChange();
    return { ok: true };
  }

  // ---------- syncing ----------

  syncNow(trigger = 'manual'): Promise<OpResult<{ pulled: number; pushed: number; conflicts: number }>> {
    if (this.running) { this.again = true; return this.running; }
    if (!this.canSync()) return Promise.resolve({ ok: false, error: this.session ? 'Sync is not turned on for this account yet.' : 'Sign in to sync.' });
    this.running = this.runOnce(trigger).finally(() => {
      this.running = null;
      this.emit();
      if (this.again) { this.again = false; void this.syncNow('follow-up'); }
    });
    this.emit();
    return this.running;
  }

  private async runOnce(trigger: string): Promise<OpResult<{ pulled: number; pushed: number; conflicts: number }>> {
    const db = this.o.ds.database!;
    const started = this.now().toISOString();
    this.o.ds.flush(); // queue every local edit first
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null; }
    const record = (ok: boolean, r: { pulled?: number; pushed?: number; conflicts?: number; up?: number; down?: number }, error: string | null) => {
      db.db.prepare('INSERT INTO sync_history (started_at, finished_at, ok, trigger, pulled, pushed, conflicts, files_up, files_down, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(started, this.now().toISOString(), ok ? 1 : 0, trigger, r.pulled ?? 0, r.pushed ?? 0, r.conflicts ?? 0, r.up ?? 0, r.down ?? 0, error);
      db.db.exec('DELETE FROM sync_history WHERE id NOT IN (SELECT id FROM sync_history ORDER BY id DESC LIMIT 200)');
    };
    try {
      const engine = new SyncEngine(new SupabaseRemote(this.client!), this.port!, this.now);
      const files = await this.files!.uploadPending(this.session!.user.id);
      const r = await engine.run();
      if (this.o.appearance) await syncAppearance(this.client!, this.o.appearance.get(), (a) => this.o.appearance!.apply(a));
      // Data problems are retried with backoff; a file that cannot be uploaded
      // (moved, changed) is reported but does not hold back the data sync.
      const ok = r.errors.length === 0;
      const notes = [...r.errors, ...files.errors.map((e) => `File ${e}`)];
      record(ok, { pulled: r.pulled, pushed: r.pushed, conflicts: r.conflicts.length, up: files.uploaded }, notes.length ? notes.slice(0, 5).join('; ') : null);
      await this.reportDevice(ok ? null : r.errors[0]);
      if (ok) { this.failures = 0; this.nextRetryAt = null; this.lastError = null; } else this.scheduleRetry(r.errors[0]);
      if (r.pulled > 0 || files.uploaded > 0) this.o.onFilesMayHaveChanged?.();
      return ok ? { ok: true, pulled: r.pulled, pushed: r.pushed, conflicts: r.conflicts.length } : { ok: false, error: r.errors[0] };
    } catch (err) {
      const msg = redact((err as Error).message);
      record(false, {}, msg);
      this.scheduleRetry(msg);
      return { ok: false, error: msg };
    }
  }

  private scheduleRetry(error: string) {
    this.lastError = error;
    const delay = backoffDelay(this.failures++);
    this.nextRetryAt = new Date(this.now().getTime() + delay).toISOString();
    if (this.o.background !== false) this.retryTimer = setTimeout(() => void this.syncNow('retry'), delay);
  }

  private async reportDevice(error: string | null) {
    try {
      await this.client!.from('devices').upsert({
        device_id: this.port!.deviceId(), name: this.o.deviceName.slice(0, 100), platform: this.o.platform, app_version: this.o.appVersion,
        last_sync_at: this.now().toISOString(), last_pull_cursor: this.port!.cursor(), last_error: error?.slice(0, 500) ?? null, updated_at: this.now().toISOString(),
      }, { onConflict: 'user_id,device_id' });
    } catch { /* status only */ }
  }

  // ---------- history, conflicts, devices ----------

  history(): SyncHistoryEntry[] {
    const db = this.o.ds.database;
    if (!db) return [];
    return (db.db.prepare('SELECT * FROM sync_history ORDER BY id DESC LIMIT 50').all() as Record<string, unknown>[]).map((r) => ({
      id: Number(r.id), startedAt: String(r.started_at), finishedAt: String(r.finished_at), ok: !!r.ok, trigger: (r.trigger as string) ?? null,
      pulled: Number(r.pulled), pushed: Number(r.pushed), conflicts: Number(r.conflicts), filesUp: Number(r.files_up), filesDown: Number(r.files_down), error: (r.error as string) ?? null,
    }));
  }

  conflicts(): SyncConflictEntry[] {
    const db = this.o.ds.database;
    if (!db) return [];
    return (db.db.prepare('SELECT * FROM sync_conflicts WHERE dismissed_at IS NULL ORDER BY id DESC LIMIT 100').all() as Record<string, unknown>[]).map((r) => {
      const local = r.local_data ? JSON.parse(String(r.local_data)) : null;
      const remote = r.remote_data ? JSON.parse(String(r.remote_data)) : null;
      const any = (local ?? remote ?? {}) as Record<string, unknown>;
      return {
        id: Number(r.id), detectedAt: String(r.detected_at), table: String(r.table_name), key: String(r.row_key), kept: r.kept as 'local' | 'remote',
        reason: String(r.reason), local, remote, title: String(any.title ?? any.name ?? any.date ?? r.row_key).slice(0, 120),
      };
    });
  }

  dismissConflict(id: number): OpResult {
    this.o.ds.database?.db.prepare('UPDATE sync_conflicts SET dismissed_at = ? WHERE id = ?').run(this.now().toISOString(), Number(id));
    this.emit();
    return { ok: true };
  }

  /** Bring back the version that lost: it is saved as a new local change and synced. */
  useConflictVersion(id: number): OpResult {
    const db = this.o.ds.database;
    const c = this.conflicts().find((x) => x.id === Number(id));
    if (!db || !c) return { ok: false, error: 'That conflict was not found.' };
    const lost = c.kept === 'local' ? c.remote : c.local;
    if (!lost || !isSyncTable(c.table)) return { ok: false, error: 'There is no other version to bring back.' };
    const t = c.table;
    try {
      this.o.ds.applyFromSync((rows) => {
        const i = rows[t].findIndex((r) => rowKey(t, r) === c.key);
        if (i < 0) return; // the item no longer exists here; nothing to change
        const keep = DEVICE_LOCAL_FIELDS[t] ?? [];
        const data: Record<string, unknown> = { ...stripDeviceFields(t, lost) };
        for (const f of keep) if (rows[t][i].data[f] !== undefined) data[f] = rows[t][i].data[f];
        rows[t][i] = { ...rows[t][i], data };
      }, () => {
        db.db.prepare('UPDATE sync_conflicts SET dismissed_at = ? WHERE id = ?').run(this.now().toISOString(), c.id);
      }, { capture: true });
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
    this.emit();
    this.scheduleChange();
    return { ok: true };
  }

  async devices(): Promise<SyncDevice[]> {
    if (!this.client || !this.session) return [];
    const { data } = await this.client.from('devices').select('device_id, name, platform, app_version, last_sync_at, last_error').order('last_sync_at', { ascending: false });
    const me = this.port?.deviceId();
    return (data ?? []).map((d) => ({ deviceId: d.device_id, name: d.name, platform: d.platform, appVersion: d.app_version, lastSyncAt: d.last_sync_at, lastError: d.last_error, thisDevice: d.device_id === me }));
  }

  // ---------- files ----------

  async downloadFile(docId: string): Promise<OpResult<{ keptBoth: boolean }>> {
    if (!this.files || !this.session) return { ok: false, error: 'Sign in to download files.' };
    const r = await this.files.download(String(docId));
    if (!r.ok) return r;
    this.o.onFilesMayHaveChanged?.();
    this.emit();
    return { ok: true, keptBoth: !!r.keptBoth };
  }

  async downloadAllFiles(): Promise<OpResult<{ downloaded: number; errors: string[] }>> {
    if (!this.files || !this.session) return { ok: false, error: 'Sign in to download files.' };
    let downloaded = 0;
    const errors: string[] = [];
    for (const d of this.files.missingHere()) {
      const r = await this.files.download(d.id);
      if (r.ok) downloaded++; else errors.push(`${d.name}: ${r.error}`);
    }
    if (downloaded) this.o.onFilesMayHaveChanged?.();
    this.emit();
    return { ok: true, downloaded, errors };
  }

  // ---------- export and disconnect ----------

  /** Everything this account has in the cloud, as one JSON file (no tokens or keys). */
  async exportAccount(file: string): Promise<OpResult<{ path: string; rows: number; files: number }>> {
    if (!this.client || !this.session) return { ok: false, error: 'Sign in first.' };
    if (fs.existsSync(file)) return { ok: false, error: 'Choose a new file name; existing files are never overwritten.' };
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
      const files = await this.files!.listAll(this.session.user.id);
      const { data: devices } = await this.client.from('devices').select('device_id, name, platform, app_version, last_sync_at');
      const out = {
        format: 'myzone-cloud-export', version: 1, exportedAt: this.now().toISOString(),
        account: { id: this.session.user.id, email: this.session.user.email }, project: this.config.url,
        rows, files, devices: devices ?? [],
      };
      fs.writeFileSync(file, JSON.stringify(out, null, 2), { flag: 'wx' });
      return { ok: true, path: file, rows: rows.length, files: files.length };
    } catch (err) {
      return { ok: false, error: redact((err as Error).message) };
    }
  }

  async disconnect(deleteCloudData: boolean): Promise<OpResult<{ deletedRows?: number; deletedFiles?: number }>> {
    const result: { deletedRows?: number; deletedFiles?: number } = {};
    try {
      if (deleteCloudData) {
        if (!this.client || !this.session) return { ok: false, error: 'Sign in first to delete your cloud data.' };
        result.deletedFiles = await this.files!.deleteAll(this.session.user.id);
        const { data, error } = await this.client.rpc('sync_delete_my_data');
        if (error) return { ok: false, error: redact(error.message) };
        result.deletedRows = Number(data);
      }
      await this.client?.auth.signOut({ scope: 'local' }).catch(() => undefined);
    } finally {
      this.o.secrets.clear();
      this.session = null;
      void this.channel?.unsubscribe();
      this.channel = null;
      this.port?.reset();
      const db = this.o.ds.database;
      if (db) db.captureChanges = false;
      this.failures = 0;
      this.nextRetryAt = null;
      this.lastError = null;
      if (this.retryTimer) clearTimeout(this.retryTimer);
      this.emit();
    }
    return { ok: true, ...result };
  }
}

function friendlyAuthError(msg: string): string {
  const m = redact(msg);
  if (/invalid login credentials/i.test(m)) return 'That email and password do not match.';
  if (/email not confirmed/i.test(m)) return 'Please confirm your email first (check your inbox).';
  if (/token has expired or is invalid|otp/i.test(m)) return 'That code is wrong or has expired. Ask for a new one.';
  if (/password should be|weak password/i.test(m)) return 'Please choose a stronger password.';
  if (/signups not allowed|signup is disabled/i.test(m)) return 'New accounts are turned off for this project.';
  if (/fetch failed|network|ENOTFOUND|ECONNREFUSED/i.test(m)) return 'Could not reach your Supabase project. Check the internet connection and the project URL.';
  return m;
}
