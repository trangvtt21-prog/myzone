import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readySettings } from './ready';

// Phase 4: the packaged-style app moves data into SQLite on first start, keeps
// the JSON mirror current, survives restarts, and shows the Database card.
const root = path.resolve(__dirname, '../..');
const shots = path.join(root, 'test-results', 'screens');
fs.mkdirSync(shots, { recursive: true });
const real = path.join(root, 'tests', 'private', 'real-backup-2026-12-14_150916.json');
const fixture = fs.existsSync(real) ? real : path.join(root, 'tests', 'unit', 'fixtures', 'v1-data.json');

const launch = (userData: string) => (readySettings(userData), electron.launch({ args: [root, '--no-sandbox'], env: { ...process.env, MYZONE_USER_DATA: userData, MYZONE_LIBRARY_DIR: path.join(userData, 'library'), NODE_ENV: 'production' } }));
async function dashboard(app: ElectronApplication): Promise<Page> {
  await expect.poll(() => app.windows().find((p) => !p.url().includes('#/widget')), { timeout: 20_000 }).toBeTruthy();
  const dash = app.windows().find((p) => !p.url().includes('#/widget'))!;
  await dash.waitForLoadState('domcontentloaded');
  await dash.setViewportSize({ width: 1400, height: 900 });
  return dash;
}
const quit = async (app: ElectronApplication) => { await app.evaluate(({ app: a }) => { (a as any).emit('before-quit'); }); await app.close(); };
const sha = (p: string) => createHash('sha256').update(fs.readFileSync(p)).digest('hex');
type Sqlite = typeof import('node:sqlite');
const sqlite = () => process.getBuiltinModule('node:sqlite') as Sqlite;

test('data moves into SQLite safely and stays there across restarts', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'myzone-e2e-db-'));
  const dataFile = path.join(userData, 'myzone-data.json');
  fs.copyFileSync(fixture, dataFile);
  const originalSha = sha(fixture);

  let app = await launch(userData);
  let dash = await dashboard(app);
  await expect(dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Settings', exact: true })).toBeVisible();
  const dbFile = path.join(userData, 'myzone.db');
  await expect.poll(() => fs.existsSync(dbFile)).toBe(true);
  const backups = fs.readdirSync(path.join(userData, 'backups'));
  const pre = backups.find((f) => f.includes('pre-migration.v1'))!;
  expect(sha(path.join(userData, 'backups', pre))).toBe(originalSha); // untouched original kept
  const report = JSON.parse(fs.readFileSync(path.join(userData, 'backups', backups.find((f) => f.startsWith('database-migration.'))!), 'utf8'));
  expect(report.ok).toBe(true);

  // Add a task through the app.
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'To-do', exact: true }).click();
  const input = dash.getByLabel("New task", { exact: true });
  await input.fill('Stored in SQLite 🗄️');
  await input.press('Enter');
  await expect(dash.getByText('Stored in SQLite 🗄️')).toBeVisible();

  // Settings → Database card.
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Settings', exact: true }).click();
  await expect(dash.getByTestId('db-status')).toHaveText('SQLite active');
  await dash.getByRole('button', { name: 'Check' }).click();
  await expect(dash.getByTestId('db-report')).toContainText('No problems found');
  await dash.getByRole('button', { name: 'Back up', exact: true }).last().click();
  await expect.poll(() => fs.readdirSync(path.join(userData, 'backups')).some((f) => f.startsWith('myzone.db.manual.'))).toBe(true);
  await dash.getByTestId('db-report').scrollIntoViewIfNeeded();
  await dash.screenshot({ path: path.join(shots, 'database.png') });
  await quit(app);

  // On disk: the task is a row in SQLite, and the JSON mirror has it too.
  const db = new (sqlite().DatabaseSync)(dbFile, { readOnly: true });
  const row = db.prepare("SELECT id, uuid, version, json_extract(data, '$.title') AS title FROM tasks").all() as { title: string; uuid: string }[];
  db.close();
  expect(row.map((r) => r.title)).toContain('Stored in SQLite 🗄️');
  expect(JSON.parse(fs.readFileSync(dataFile, 'utf8')).tasks.map((t: { title: string }) => t.title)).toContain('Stored in SQLite 🗄️');

  // Restart: loads from the database (no new migration).
  app = await launch(userData);
  dash = await dashboard(app);
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'To-do', exact: true }).click();
  await expect(dash.getByText('Stored in SQLite 🗄️')).toBeVisible();
  const migrations = fs.readdirSync(path.join(userData, 'backups')).filter((f) => f.startsWith('database-migration.'));
  expect(migrations).toHaveLength(1);
  await quit(app);
  expect(sha(fixture)).toBe(originalSha);
});
