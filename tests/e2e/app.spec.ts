import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readySettings } from './ready';

const root = path.resolve(__dirname, '../..');
const shots = path.join(root, 'test-results', 'screens');
fs.mkdirSync(shots, { recursive: true });

async function launch(userData: string) {
  readySettings(userData);
  const app = await electron.launch({
    args: [root, '--no-sandbox'],
    env: { ...process.env, MYZONE_USER_DATA: userData, MYZONE_LIBRARY_DIR: path.join(userData, 'library'), NODE_ENV: 'production' },
  });
  return app;
}

async function windows(app: ElectronApplication): Promise<{ dash: Page; widget: Page }> {
  await expect.poll(() => app.windows().length, { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
  const pages = app.windows();
  for (const p of pages) await p.waitForLoadState('domcontentloaded');
  const widget = pages.find((p) => p.url().includes('#/widget'))!;
  const dash = pages.find((p) => !p.url().includes('#/widget'))!;
  return { dash, widget };
}

test('dashboard and widget share data, and it survives a restart', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'myzone-e2e-'));
  let app = await launch(userData);
  let { dash, widget } = await windows(app);

  // Security: no Node in renderers, only the narrow API.
  const sec = await dash.evaluate(() => ({ require: typeof (window as any).require, process: typeof (window as any).process, api: typeof (window as any).api, dispatch: typeof (window as any).api?.dispatch }));
  expect(sec).toEqual({ require: 'undefined', process: 'undefined', api: 'object', dispatch: 'function' });

  // Invalid actions are rejected by the main process.
  const bad = await dash.evaluate(() => (window as any).api.dispatch({ type: 'task/add', task: { title: '' }, at: 'x' }));
  expect(bad.ok).toBe(false);

  // Add a task in the dashboard -> appears in widget.
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'To-do', exact: true }).click();
  await dash.getByLabel('New task').fill('Buy flowers');
  await dash.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dash.getByText('Buy flowers')).toBeVisible();
  await expect(widget.getByText('Buy flowers')).toBeVisible();

  // Complete it in the widget -> dashboard updates.
  await widget.getByRole('checkbox', { name: 'Toggle Buy flowers' }).click();
  await expect(dash.getByRole('checkbox', { name: /Mark “Buy flowers” as not done/ })).toBeVisible();

  // Quick add from widget -> dashboard.
  await widget.getByLabel('Quick add task').fill('Call mom');
  await widget.getByLabel('Quick add task').press('Enter');
  await expect(dash.getByText('Call mom')).toBeVisible();

  // Create a goal.
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Goals', exact: true }).click();
  await dash.getByRole('button', { name: 'New goal' }).first().click();
  await dash.getByLabel('Goal name').fill('Finish portfolio');
  await dash.getByRole('button', { name: 'Create goal' }).click();
  await expect(dash.getByRole('heading', { name: 'Finish portfolio' })).toBeVisible();
  await expect(widget.getByText('Finish portfolio')).toBeVisible();
  // Countdown ticks (29 days left by default).
  await expect(dash.getByText('days', { exact: true }).first()).toBeVisible();

  // Habit with check-in.
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Habits', exact: true }).click();
  await dash.getByRole('button', { name: 'New habit' }).first().click();
  await dash.getByLabel('Habit', { exact: true }).fill('Drink water');
  await dash.getByRole('button', { name: 'Create habit' }).click();
  await dash.getByRole('checkbox', { name: /Check in Drink water for today/ }).click();
  await expect(dash.locator('.habit-facts').first()).toContainText('1');

  // Note.
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Notes', exact: true }).click();
  await dash.getByRole('button', { name: 'New note' }).first().click();
  await dash.getByLabel('Note title').fill('Ideas');
  await dash.getByLabel('Note text').fill('Pastel stickers');
  await dash.getByRole('button', { name: 'Done' }).click();
  await expect(dash.getByText('Pastel stickers')).toBeVisible();

  // Stats page renders charts.
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Growth Analytics', exact: true }).click();
  await expect(dash.getByRole('heading', { name: 'Growth Analytics' })).toBeVisible();
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Statistics', exact: true }).click();
  await expect(dash.getByText('Tasks completed per day')).toBeVisible();
  await expect(dash.locator('.recharts-surface').first()).toBeVisible();

  // Always-on-top setting reaches the real window.
  const onTop = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => ({ title: w.getTitle(), top: w.isAlwaysOnTop() })));
  expect(onTop.find((w) => w.title.includes('widget'))?.top).toBe(true);

  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Home', exact: true }).click();
  await dash.waitForTimeout(800);
  await dash.screenshot({ path: path.join(shots, 'home.png') });
  await widget.screenshot({ path: path.join(shots, 'widget.png') });

  await app.evaluate(({ app: a }) => { (a as any).emit('before-quit'); });
  await app.close();

  // Restart: everything is still there.
  app = await launch(userData);
  ({ dash, widget } = await windows(app));
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'To-do', exact: true }).click();
  await expect(dash.getByRole('heading', { name: /To-do/ })).toBeVisible();
  await expect(dash.getByRole('listitem').filter({ hasText: 'Buy flowers' })).toBeVisible();
  await expect(dash.getByRole('listitem').filter({ hasText: 'Call mom' })).toBeVisible();
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Goals', exact: true }).click();
  await expect(dash.getByRole('heading', { name: 'Finish portfolio' })).toBeVisible();
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Notes', exact: true }).click();
  await expect(dash.getByText('Pastel stickers')).toBeVisible();
  await app.close();

  const files = fs.readdirSync(userData);
  expect(files).toContain('myzone-data.json');
});
