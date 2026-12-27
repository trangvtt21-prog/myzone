import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readySettings } from './ready';

const root = path.resolve(__dirname, '../..');
const shots = path.join(root, 'test-results', 'screens');
fs.mkdirSync(shots, { recursive: true });
const fixture = path.join(root, 'tests', 'unit', 'fixtures', 'v1-data.json');

async function launch(userData: string) {
  readySettings(userData);
  return electron.launch({ args: [root, '--no-sandbox'], env: { ...process.env, MYZONE_USER_DATA: userData, MYZONE_LIBRARY_DIR: path.join(userData, 'library'), NODE_ENV: 'production' } });
}
async function dashboard(app: ElectronApplication): Promise<Page> {
  await expect.poll(() => app.windows().length, { timeout: 20_000 }).toBeGreaterThanOrEqual(1);
  await expect.poll(() => app.windows().find((p) => !p.url().includes('#/widget')), { timeout: 20_000 }).toBeTruthy();
  const dash = app.windows().find((p) => !p.url().includes('#/widget'))!;
  await dash.waitForLoadState('domcontentloaded');
  await dash.setViewportSize({ width: 1240, height: 900 });
  return dash;
}
const quit = async (app: ElectronApplication) => { await app.evaluate(({ app: a }) => { (a as any).emit('before-quit'); }); await app.close(); };

test('v1 data migrates with a backup, Phase 1 features work, and rollback restores v1 data', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'myzone-e2e-v2-'));
  const v1Text = fs.readFileSync(fixture, 'utf8');
  fs.writeFileSync(path.join(userData, 'myzone-data.json'), v1Text);

  let app = await launch(userData);
  let dash = await dashboard(app);

  // ---- Migration: banner, pre-migration backup equals the v1 file, nothing lost ----
  await expect(dash.getByText(/Your data was backed up first/)).toBeVisible();
  const backups = fs.readdirSync(path.join(userData, 'backups'));
  const pre = backups.find((f) => f.includes('pre-migration'))!;
  expect(pre).toBeTruthy();
  expect(fs.readFileSync(path.join(userData, 'backups', pre), 'utf8')).toBe(v1Text);
  const migrated = JSON.parse(fs.readFileSync(path.join(userData, 'myzone-data.json'), 'utf8'));
  expect(migrated.schemaVersion).toBeGreaterThanOrEqual(2);
  expect(migrated.goals.find((g: any) => g.id === 'g-ielts').someFutureField).toEqual({ keep: 'me' });

  // ---- Goals page: categories, grouping, filters, search, sort ----
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Goals', exact: true }).click();
  await expect(dash.getByRole('tab', { name: /Career/ })).toBeVisible();
  const portfolio = dash.locator('[data-goal-id="g-portfolio"]');
  await expect(portfolio).toContainText('Career');
  await expect(dash.locator('[data-goal-id="g-ielts"]')).toContainText('Learning');
  await expect(portfolio).toContainText('33%'); // 1 of 2 milestones + 1 open general task
  await dash.getByRole('tab', { name: /Learning/ }).click();
  await expect(dash.locator('[data-goal-id="g-portfolio"]')).toHaveCount(0);
  await expect(dash.locator('[data-goal-id="g-ielts"]')).toBeVisible();
  await dash.getByRole('tablist', { name: 'Goal category' }).getByRole('tab', { name: /^All/ }).click();
  await dash.getByLabel('Search goals').fill('case studies'); // milestone title
  await expect(dash.locator('[data-goal-id]')).toHaveCount(1);
  await dash.getByLabel('Search goals').fill('');
  await dash.getByRole('tablist', { name: 'Goal status' }).getByRole('tab', { name: 'Completed' }).click();
  await expect(dash.locator('[data-goal-id="g-misc"]')).toBeVisible();
  await dash.getByRole('tablist', { name: 'Goal status' }).getByRole('tab', { name: 'Active' }).click();
  await dash.getByLabel('Priority filter').selectOption('high');
  await expect(dash.locator('[data-goal-id]')).toHaveCount(0);
  await dash.getByLabel('Priority filter').selectOption('all');

  // ---- Category CRUD: add, rename, reorder, delete + undo ----
  await dash.getByRole('button', { name: 'Categories' }).click();
  await dash.getByLabel('New category name').fill('Travel');
  await dash.getByRole('button', { name: 'Add', exact: true }).click();
  await dash.getByRole('button', { name: 'Edit Travel' }).click();
  await dash.getByLabel('Category name', { exact: true }).fill('Adventures');
  await dash.getByRole('button', { name: 'Save', exact: true }).click();
  await dash.getByRole('button', { name: 'Move Adventures up' }).click();
  const names = await dash.getByRole('list', { name: 'Categories' }).locator('.item-title').allTextContents();
  expect(names.slice(-2)).toEqual(['Adventures', 'Finance']);
  await dash.getByRole('button', { name: 'Delete Adventures' }).click();
  await expect(dash.getByRole('list', { name: 'Categories' }).getByText('Adventures')).toHaveCount(0);
  await dash.getByRole('button', { name: 'Undo' }).click();
  await expect(dash.getByRole('list', { name: 'Categories' }).getByText('Adventures')).toBeVisible();
  await dash.getByRole('button', { name: 'Done' }).click();

  // ---- New goal in a category, with priority ----
  await dash.getByRole('button', { name: 'New goal' }).first().click();
  await dash.getByLabel('Goal name').fill('Run a half marathon');
  await dash.getByLabel('Category', { exact: true }).selectOption({ label: '🌿 Health & Lifestyle' });
  await dash.getByLabel('Priority', { exact: true }).selectOption('high');
  await dash.getByRole('button', { name: 'Create goal' }).click();
  await dash.getByRole('link', { name: 'Run a half marathon' }).click();

  // ---- Detail page: milestones with tasks, weighted progress ----
  await expect(dash.getByRole('heading', { name: 'Run a half marathon', level: 1 })).toBeVisible();
  await dash.getByLabel('New milestone').fill('Run 10 km');
  await dash.getByRole('button', { name: 'Add milestone' }).click();
  await dash.getByLabel('New milestone').fill('Race day');
  await dash.getByRole('button', { name: 'Add milestone' }).click();
  await dash.getByLabel('Add task to Run 10 km').fill('Buy shoes');
  await dash.getByLabel('Add task to Run 10 km').press('Enter');
  await dash.getByLabel('Add task to Run 10 km').fill('Three runs a week');
  await dash.getByLabel('Add task to Run 10 km').press('Enter');
  await dash.getByRole('checkbox', { name: 'Complete “Buy shoes”' }).click();
  // 10 km: 1/2 tasks = 0.5 (w1), race day 0 (w1) → 25%
  await expect(dash.getByLabel('Progress breakdown')).toContainText('25.0%');
  await dash.getByRole('button', { name: 'Edit milestone Run 10 km' }).click();
  await dash.getByLabel('Weight in goal progress').selectOption('3');
  await dash.getByRole('button', { name: 'Save', exact: true }).click();
  // 3×0.5 / 4 = 37.5%
  await expect(dash.getByLabel('Progress breakdown')).toContainText('37.5%');
  await expect(dash.locator('.goal-hero')).toContainText('38%');
  await dash.getByRole('checkbox', { name: 'Complete milestone Race day' }).click();
  // (1.5 + 1) / 4 = 62.5%
  await expect(dash.locator('.goal-hero')).toContainText('63%');
  await dash.getByRole('button', { name: 'Move Race day up' }).click();
  await expect(dash.locator('.milestone-card').first()).toContainText('Race day');
  await dash.screenshot({ path: path.join(shots, 'goal-detail.png') });

  // Milestone soft delete + undo
  await dash.getByRole('button', { name: 'Delete milestone Run 10 km' }).click();
  await expect(dash.locator('.milestone-card')).toHaveCount(1);
  await expect(dash.locator('.goal-hero')).toContainText('100%');
  await dash.getByRole('button', { name: 'Undo' }).click();
  await expect(dash.locator('.milestone-card')).toHaveCount(2);

  // Milestone tasks are real tasks in the to-do list, linked back to the goal
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'To-do', exact: true }).click();
  await dash.getByRole('tab', { name: /^All/ }).click(); // it has no due date, so it is not in Today
  await expect(dash.getByRole('listitem').filter({ hasText: 'Three runs a week' })).toContainText('Run a half marathon · Run 10 km');

  // ---- Countdown stays connected to the right goal ----
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Countdown', exact: true }).click();
  const card = dash.locator('[data-goal-id]').filter({ hasText: 'Run a half marathon' });
  await card.getByRole('link', { name: 'Run a half marathon' }).click();
  await expect(dash).toHaveURL(/#\/goals\/[\w-]+$/);
  await expect(dash.getByRole('heading', { name: 'Run a half marathon', level: 1 })).toBeVisible();

  // ---- Goal soft delete, undo, then delete and restore from Recently deleted ----
  await dash.getByRole('button', { name: 'Delete goal' }).click();
  await expect(dash.getByRole('heading', { name: 'Goals', level: 1 })).toBeVisible();
  await expect(dash.getByRole('link', { name: 'Run a half marathon' })).toHaveCount(0);
  await dash.getByRole('button', { name: 'Undo' }).click();
  await expect(dash.getByRole('link', { name: 'Run a half marathon' })).toBeVisible();
  await dash.locator('[data-goal-id]').filter({ hasText: 'Run a half marathon' }).getByRole('button', { name: 'Delete goal' }).click();
  await dash.getByRole('button', { name: 'Move to Recently deleted' }).click();
  await dash.getByRole('button', { name: /Recently deleted \(1\)/ }).click();
  await dash.getByRole('button', { name: 'Restore' }).click();
  await dash.getByRole('button', { name: 'Done' }).click();
  await expect(dash.getByRole('link', { name: 'Run a half marathon' })).toBeVisible();
  await dash.screenshot({ path: path.join(shots, 'goals-v2.png') });

  // ---- Restart: everything persisted, no second migration backup ----
  await quit(app);
  app = await launch(userData);
  dash = await dashboard(app);
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Goals', exact: true }).click();
  await expect(dash.getByRole('link', { name: 'Run a half marathon' })).toBeVisible();
  await expect(dash.getByRole('tab', { name: /Adventures/ })).toBeVisible();
  expect(fs.readdirSync(path.join(userData, 'backups')).filter((f) => f.includes('pre-migration'))).toHaveLength(1);

  // ---- Rollback to the pre-migration backup from Settings ----
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Settings', exact: true }).click();
  await dash.getByRole('list', { name: 'Backups' }).getByRole('listitem').filter({ hasText: 'Before the app upgraded your data' }).getByRole('button', { name: 'Restore' }).click();
  await dash.getByRole('button', { name: 'Restore', exact: true }).last().click();
  await expect(dash.getByText(/Backup restored/)).toBeVisible();
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Goals', exact: true }).click();
  await expect(dash.getByRole('link', { name: 'Run a half marathon' })).toHaveCount(0);
  await expect(dash.getByRole('tab', { name: /Adventures/ })).toHaveCount(0);
  await expect(dash.locator('[data-goal-id="g-portfolio"]')).toBeVisible();
  // The rollback kept a copy of the v2 data
  const after = fs.readdirSync(path.join(userData, 'backups'));
  const preRestore = after.find((f) => f.includes('pre-restore'))!;
  expect(JSON.parse(fs.readFileSync(path.join(userData, 'backups', preRestore), 'utf8')).goals.some((g: any) => g.title === 'Run a half marathon')).toBe(true);
  await quit(app);
});
