// @vitest-environment node
// DataService + backups against real files in a temp folder. electron-store is
// replaced by a tiny JSON-file store with the same surface the app uses.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fixture from './fixtures/v1-data.json';

vi.mock('electron-store', () => {
  class FileStore {
    path: string;
    constructor(opts: { name: string; cwd: string; defaults: Record<string, unknown> }) {
      this.path = path.join(opts.cwd, `${opts.name}.json`);
      if (!fs.existsSync(this.path)) fs.writeFileSync(this.path, JSON.stringify(opts.defaults ?? {}));
      JSON.parse(fs.readFileSync(this.path, 'utf8')); // throw on corrupt, like electron-store
    }
    get store() { return JSON.parse(fs.readFileSync(this.path, 'utf8')); }
    set store(v: Record<string, unknown>) { fs.writeFileSync(this.path, JSON.stringify(v, null, '\t')); }
    set(k: string, v: unknown) { this.store = { ...this.store, [k]: v }; }
  }
  return { default: FileStore };
});

const { DataService } = await import('../../src/main/data-service');
const { listBackups, backupPath } = await import('../../src/main/backups');
const { SCHEMA_VERSION } = await import('../../src/shared/schema');

let dir: string;
const dataFile = () => path.join(dir, 'myzone-data.json');
const readData = () => JSON.parse(fs.readFileSync(dataFile(), 'utf8'));
const at = '2026-12-14T10:00:00.000Z';

beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'myzone-ds-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

describe('DataService migration safety', () => {
  it('backs up the exact v1 file before migrating, then saves v2', () => {
    const original = JSON.stringify(fixture, null, 2);
    fs.writeFileSync(dataFile(), original);
    const ds = new DataService(dir);
    const snap = ds.snapshot();
    expect(snap.status?.readOnly).toBe(false);
    expect(snap.status?.migrationBackup).toMatch(/^myzone-data\.pre-migration\.v1\..+\.json$/);
    const backup = fs.readFileSync(backupPath(dir, snap.status!.migrationBackup!), 'utf8');
    expect(backup).toBe(original); // byte-for-byte
    expect(readData().schemaVersion).toBe(SCHEMA_VERSION);
    expect(readData().migrationLog.at(-1).backupFile).toBe(snap.status!.migrationBackup);
    ds.dispose();
  });

  it('does not migrate or back up again on the next start', () => {
    fs.writeFileSync(dataFile(), JSON.stringify(fixture));
    new DataService(dir).dispose();
    const ds = new DataService(dir);
    expect(ds.snapshot().status?.migrationBackup).toBeUndefined();
    expect(listBackups(dir).filter((b) => b.reason === 'pre-migration')).toHaveLength(1);
    ds.dispose();
  });

  it('rolls back to the pre-migration backup, and the rollback can itself be undone', () => {
    fs.writeFileSync(dataFile(), JSON.stringify(fixture));
    const ds = new DataService(dir);
    const pre = ds.snapshot().status!.migrationBackup!;
    // Make a v2-only change.
    expect(ds.dispatch({ type: 'goalCategory/add', category: { id: 'c-new', name: 'New', color: 'blue', order: 9, createdAt: at }, at }).ok).toBe(true);
    ds.flush();
    expect(readData().goalCategories).toHaveLength(7);

    const res = ds.restoreBackup(pre);
    expect(res.ok).toBe(true);
    // The rolled-back data is the v1 data, migrated again (so the running app still works) …
    expect(ds.snapshot().data.goalCategories).toHaveLength(6);
    expect(ds.snapshot().data.goals.map((g) => g.id)).toEqual(fixture.goals.map((g) => g.id));
    // … and the v2 state from before the rollback was kept.
    const preRestore = listBackups(dir).find((b) => b.file === res.backup)!;
    expect(preRestore.reason).toBe('pre-restore');
    expect(JSON.parse(fs.readFileSync(backupPath(dir, res.backup!), 'utf8')).goalCategories).toHaveLength(7);
    // Undo the rollback.
    expect(ds.restoreBackup(res.backup!).ok).toBe(true);
    expect(ds.snapshot().data.goalCategories).toHaveLength(7);
    ds.dispose();
  });

  it('the pre-migration file is a valid v1 document that a v1.0.0 app can load', () => {
    fs.writeFileSync(dataFile(), JSON.stringify(fixture));
    const ds = new DataService(dir);
    const doc = JSON.parse(fs.readFileSync(backupPath(dir, ds.snapshot().status!.migrationBackup!), 'utf8'));
    expect(doc.schemaVersion).toBe(1);
    expect(doc.goalCategories).toBeUndefined();
    expect(doc).toEqual(fixture);
    ds.dispose();
  });

  it('opens newer data read-only and never writes it', () => {
    const newer = { ...fixture, schemaVersion: 99, journal: [{ id: 'j' }] };
    fs.writeFileSync(dataFile(), JSON.stringify(newer));
    const before = fs.readFileSync(dataFile(), 'utf8');
    const ds = new DataService(dir);
    expect(ds.snapshot().status?.readOnly).toBe(true);
    const r = ds.dispatch({ type: 'task/clearCompleted', at });
    expect(r.ok).toBe(false);
    ds.dispose();
    expect(fs.readFileSync(dataFile(), 'utf8')).toBe(before);
  });

  it('writes invalid items to a quarantine file', () => {
    const broken = JSON.parse(JSON.stringify(fixture));
    broken.tasks.push({ id: 'bad' });
    fs.writeFileSync(dataFile(), JSON.stringify(broken));
    const ds = new DataService(dir);
    const st = ds.snapshot().status!;
    expect(st.droppedCount).toBe(1);
    const q = JSON.parse(fs.readFileSync(path.join(dir, st.quarantineFile!), 'utf8'));
    expect(q.items[0]).toMatchObject({ collection: 'tasks', item: { id: 'bad' } });
    expect(readData().tasks).toHaveLength(1);
    ds.dispose();
  });

  it('snapshots current data before an import replaces it', () => {
    const ds = new DataService(dir);
    ds.dispatch({ type: 'goal/add', goal: { id: 'g', title: 'Keep me', color: 'pink', startDate: at, deadline: '2027-01-01T00:00:00.000Z', progressMode: 'time', manualProgress: 0, milestones: [], status: 'active', pinnedToWidget: false, createdAt: at, updatedAt: at, categoryId: 'gcat-growth', priority: 'medium', order: 0 }, at });
    ds.flush();
    const empty = ds.snapshot().data;
    expect(ds.dispatch({ type: 'data/restore', data: { ...empty, goals: [] }, at }).ok).toBe(true);
    const pre = listBackups(dir).find((b) => b.reason === 'pre-import')!;
    expect(pre.counts?.goals).toBe(1);
    ds.dispose();
  });

  it('the pre-import snapshot includes changes made moments before (not yet saved)', () => {
    const ds = new DataService(dir);
    ds.dispatch({ type: 'goal/add', goal: { id: 'g2', title: 'Just added', color: 'pink', startDate: at, deadline: '2027-01-01T00:00:00.000Z', progressMode: 'time', manualProgress: 0, milestones: [], status: 'active', pinnedToWidget: false, createdAt: at, updatedAt: at, categoryId: 'gcat-growth', priority: 'medium', order: 0 }, at });
    // no flush: the save timer has not fired yet
    expect(ds.dispatch({ type: 'data/restore', data: { ...ds.snapshot().data, goals: [] }, at }).ok).toBe(true);
    const pre = listBackups(dir).find((b) => b.reason === 'pre-import')!;
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'backups', pre.file), 'utf8')).goals.map((g: { id: string }) => g.id)).toContain('g2');
    ds.dispose();
  });

  it('rejects library actions coming from a window, accepts them from the main process', () => {
    const ds = new DataService(dir);
    const doc = { id: 'd1', name: 'a.pdf', relPath: '../../outside.pdf', ext: 'pdf', mimeType: 'application/pdf', size: 1, sha256: 'a'.repeat(64), tags: [], storageStatus: 'SYNCED', originalName: 'a.pdf', createdAt: at, updatedAt: at };
    const r = ds.dispatch({ type: 'document/upsert', document: doc, at });
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/handled by the app/) });
    expect(ds.dispatch({ type: 'document/markSynced', id: 'd1', at }, 'renderer').ok).toBe(false);
    expect(ds.snapshot().data.documents).toEqual([]);
    expect(ds.dispatch({ type: 'document/upsert', document: { ...doc, relPath: 'a.pdf', storageStatus: 'LOCAL_ONLY' }, at }, 'main').ok).toBe(true);
    expect(ds.dispatch({ type: 'document/setTags', id: 'd1', tags: ['ok'], at }).ok).toBe(true);
    ds.dispose();
  });

  it('snapshots all data before a notes & documents restore, and runs history hooks first', () => {
    const ds = new DataService(dir);
    const seen: string[] = [];
    ds.onBeforeApply((a, d) => seen.push(`${a.type}:${d.notes.length}`));
    ds.dispatch({ type: 'note/add', note: { id: 'n', title: 'Keep', content: 'x', color: 'cream', pinned: false, createdAt: at, updatedAt: at }, at });
    ds.flush();
    expect(ds.dispatch({ type: 'knowledge/restore', notes: [], noteFolders: [], docFolders: [], documents: [], at }, 'main').ok).toBe(true);
    expect(seen).toEqual(['note/add:0', 'knowledge/restore:1']);
    expect(listBackups(dir).find((b) => b.reason === 'pre-import')?.counts?.notes).toBe(1);
    ds.dispose();
  });

  it('refuses backup names that try to escape the backups folder', () => {
    const ds = new DataService(dir);
    expect(ds.restoreBackup('../myzone-data.json').ok).toBe(false);
    expect(ds.restoreBackup('myzone-data.x/../../evil.json').ok).toBe(false);
    ds.dispose();
  });
});
