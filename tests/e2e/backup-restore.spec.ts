import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readySettings } from './ready';
import { richData } from '../unit/helpers/rich-data';

// Phase 8 restore drill in the real app. Every way back is exercised and the
// result compared with the original data:
//   A. a copy of Chang's real backup (schema v1) -> migrates, and its pre-migration backup restores
//   B. a large varied data set: JSON export -> changes -> import -> restart -> undo the import
//      (pre-import snapshot) -> verified database copy -> import the copy.
const root = path.resolve(__dirname, '../..');
const REAL = path.join(root, 'tests', 'private', 'real-backup-2026-12-14_150916.json');
const launch = (userData: string) => (readySettings(userData), electron.launch({ args: [root, '--no-sandbox'], env: { ...process.env, MYZONE_USER_DATA: userData, MYZONE_LIBRARY_DIR: path.join(userData, 'library'), NODE_ENV: 'production' } }));

async function dashboard(app: ElectronApplication): Promise<Page> {
  await expect.poll(() => app.windows().find((p) => !p.url().includes('#/widget')), { timeout: 20_000 }).toBeTruthy();
  const dash = app.windows().find((p) => !p.url().includes('#/widget'))!;
  await dash.waitForLoadState('domcontentloaded');
  return dash;
}
const getData = (dash: Page) => dash.evaluate(() => (window as any).api.getData().then((s: any) => s.data));
const counts = (d: any) => Object.fromEntries(Object.entries(d).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, (v as unknown[]).length]));
async function stubDialogs(app: ElectronApplication, file: string) {
  await app.evaluate(({ dialog }, f) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: f })) as typeof dialog.showSaveDialog;
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [f] })) as typeof dialog.showOpenDialog;
  }, file);
}

test('A. the real backup copy loads, migrates with a backup, and that backup restores', async () => {
  test.skip(!fs.existsSync(REAL), 'private copy of the real backup is not on this machine');
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'myzone-restore-real-'));
  const original = JSON.parse(fs.readFileSync(REAL, 'utf8'));
  fs.copyFileSync(REAL, path.join(userData, 'myzone-data.json'));
  const app = await launch(userData);
  const dash = await dashboard(app);
  const migrated = await getData(dash);
  expect(migrated.schemaVersion).toBe(6);
  expect(migrated.goals.map((g: any) => g.title)).toEqual(original.goals.map((g: any) => g.title));
  expect(migrated.goals[0].id).toBe(original.goals[0].id);
  for (const k of ['title', 'deadline', 'startDate', 'progress']) expect(migrated.goals[0][k]).toEqual(original.goals[0][k]);
  const backups = await dash.evaluate(() => (window as any).api.backup.list());
  const pre = backups.find((b: any) => b.schemaVersion === 1);
  expect(pre).toBeTruthy();
  expect(JSON.parse(fs.readFileSync(path.join(userData, 'backups', pre.file), 'utf8'))).toEqual(original);

  // Change something, then roll back to the pre-migration backup.
  const gid = migrated.goals[0].id;
  await dash.evaluate((id) => (window as any).api.dispatch({ type: 'goal/delete', id, at: new Date().toISOString() }), gid);
  expect((await getData(dash)).goals.find((g: any) => g.id === gid).deletedAt).toBeTruthy();
  const r = await dash.evaluate((f) => (window as any).api.backup.restore(f), pre.file);
  expect(r.ok).toBe(true);
  const restored = await getData(dash);
  expect(restored.goals.find((g: any) => g.id === gid).deletedAt).toBeUndefined();
  expect(restored.goals.map((g: any) => g.title)).toEqual(original.goals.map((g: any) => g.title));
  const integrity = await dash.evaluate(() => (window as any).api.database.check());
  expect(integrity.ok).toBe(true);
  await app.close();
});

test('B. export, import, restart, undo and database copy all restore the same data', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'myzone-restore-rich-'));
  fs.writeFileSync(path.join(userData, 'myzone-data.json'), JSON.stringify(richData(2)));
  let app = await launch(userData);
  let dash = await dashboard(app);
  const s0 = await getData(dash);
  expect(s0.goals.length).toBeGreaterThan(5);
  expect(s0.notes.length).toBeGreaterThan(5);

  // 1. JSON export.
  const exportFile = path.join(userData, 'export.json');
  await stubDialogs(app, exportFile);
  expect((await dash.evaluate(() => (window as any).api.backup.exportData())).ok).toBe(true);
  expect(JSON.parse(fs.readFileSync(exportFile, 'utf8'))).toEqual(s0);

  // 2. Verified database copy.
  const dbCopy = await dash.evaluate(() => (window as any).api.database.backup());
  expect(dbCopy.ok).toBe(true);
  const dbFile = path.isAbsolute(dbCopy.file) ? dbCopy.file : path.join(userData, 'backups', dbCopy.file);
  expect(fs.existsSync(dbFile)).toBe(true);

  // 3. Changes after the backups.
  await dash.evaluate(async (goalId) => {
    const api = (window as any).api; const at = new Date().toISOString();
    await api.dispatch({ type: 'goal/delete', id: goalId, at });
    await api.dispatch({ type: 'task/add', task: { id: 'after-backup-task', title: 'Made after the backup', categoryId: 'cat-other', priority: 'low', completed: false, order: 99999, createdAt: at, updatedAt: at }, at });
  }, s0.goals[0].id);
  const s1 = await getData(dash);
  expect(s1).not.toEqual(s0);

  // 4. Import the JSON export: data is back to s0 (the current data is snapshotted first).
  await stubDialogs(app, exportFile);
  expect((await dash.evaluate(() => (window as any).api.backup.importData())).ok).toBe(true);
  expect(await getData(dash)).toEqual(s0);

  // 5. Restart: the restored data is what was saved (database and JSON mirror agree).
  await app.close();
  app = await launch(userData);
  dash = await dashboard(app);
  expect(await getData(dash)).toEqual(s0);
  expect(JSON.parse(fs.readFileSync(path.join(userData, 'myzone-data.json'), 'utf8')).data ?? JSON.parse(fs.readFileSync(path.join(userData, 'myzone-data.json'), 'utf8'))).toMatchObject({ schemaVersion: 6 });
  expect((await dash.evaluate(() => (window as any).api.database.check())).ok).toBe(true);

  // 6. Undo the import from its automatic "pre-import" snapshot: back to s1.
  const list = await dash.evaluate(() => (window as any).api.backup.list());
  const preImport = list.find((b: any) => /pre-import/.test(b.reason) || /pre-import/.test(b.file));
  expect(preImport).toBeTruthy();
  expect((await dash.evaluate((f) => (window as any).api.backup.restore(f), preImport.file)).ok).toBe(true);
  const undone = await getData(dash);
  expect(undone.tasks.some((t: any) => t.id === 'after-backup-task')).toBe(true);
  expect(counts(undone)).toEqual(counts(s1));

  // 7. Import the verified database copy: back to s0 again.
  await stubDialogs(app, dbFile);
  const imp = await dash.evaluate(() => (window as any).api.database.importCopy());
  expect(imp.ok).toBe(true);
  const fromCopy = await getData(dash);
  expect(counts(fromCopy)).toEqual(counts(s0));
  expect(fromCopy).toEqual(s0);
  expect((await dash.evaluate(() => (window as any).api.database.check())).ok).toBe(true);
  await app.close();
});
