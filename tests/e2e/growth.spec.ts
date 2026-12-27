import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readySettings } from './ready';

// v2.0: goals with numbers and monthly plans, Growth Analytics, reflections, saved reports.
const root = path.resolve(__dirname, '../..');

async function launch(userData: string) {
  readySettings(userData);
  const app = await electron.launch({ args: [root, '--no-sandbox'], env: { ...process.env, MYZONE_USER_DATA: userData, MYZONE_LIBRARY_DIR: path.join(userData, 'library'), NODE_ENV: 'production' } });
  await expect.poll(() => app.windows().find((p) => !p.url().includes('#/widget')), { timeout: 20_000 }).toBeTruthy();
  const dash = app.windows().find((p) => !p.url().includes('#/widget'))!;
  await dash.waitForLoadState('domcontentloaded');
  await dash.setViewportSize({ width: 1240, height: 900 });
  return { app, dash };
}
const quit = async (app: ElectronApplication) => { await app.evaluate(({ app: a }) => { (a as any).emit('before-quit'); }); await app.close(); };
const readData = (dir: string) => JSON.parse(fs.readFileSync(path.join(dir, 'myzone-data.json'), 'utf8'));
const go = (dash: Page, route: string) => dash.evaluate((r) => { location.hash = r; }, route);
const saveTo = (app: ElectronApplication, file: string) => app.evaluate(({ dialog }, f) => { (dialog as any).showSaveDialog = async () => ({ canceled: false, filePath: f }); }, file);

test('annual goal: form, progress, corrections, status, report, reflection and exports', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'myzone-e2e-growth-'));
  let { app, dash } = await launch(userData);
  const errors: string[] = [];
  dash.on('pageerror', (e) => errors.push(e.message));

  // A habit that does not count for any goal until it is linked.
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Habits', exact: true }).click();
  await dash.getByRole('button', { name: 'New habit' }).first().click();
  await dash.getByLabel('Habit', { exact: true }).fill('Read before bed');
  await dash.getByRole('button', { name: 'Create habit' }).click();

  // Create the goal with an even plan, then make one month different.
  await go(dash, '/goals/annual');
  await dash.getByRole('button', { name: 'New annual goal' }).first().click();
  await dash.getByLabel('Goal name').fill('Read 24 books');
  await dash.locator('.segmented').getByText(/A number/).click();
  await dash.locator('#goal-target').fill('24');
  await dash.locator('#goal-unit').fill('books');
  await dash.getByRole('button', { name: 'Split evenly' }).click();
  await expect(dash.getByText('Planned: 24 books of 24 books')).toBeVisible();
  const months = dash.locator('.plan-grid input');
  await expect(months).toHaveCount(12);
  await months.nth(0).fill('4');
  await expect(dash.getByText(/2 more than the target/)).toBeVisible();
  await months.nth(1).fill('0');
  await expect(dash.getByText('Planned: 24 books of 24 books')).toBeVisible();
  await dash.getByRole('button', { name: 'Create goal' }).click();
  await expect(dash.locator('.annual-card').getByText('Read 24 books')).toBeVisible();

  let goal = readData(userData).goals?.[0];
  await expect.poll(() => { goal = readData(userData).goals[0]; return goal?.title; }).toBe('Read 24 books');
  expect(goal).toMatchObject({ period: 'annual', measure: 'number', target: { value: 24, unit: 'books' } });
  expect(goal.monthlyPlan.map((p: any) => p.target)).toEqual([4, 0, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2]);

  // Checking in the unlinked habit does not move the goal.
  await go(dash, '/habits');
  await dash.getByRole('checkbox', { name: /Check in Read before bed for today/ }).click();
  await go(dash, `/goals/${goal.id}`);
  await expect(dash.locator('.big-number').first()).toHaveText('0');

  // Quick +1 with undo, then a new total, then a correction: history is kept.
  await dash.getByRole('button', { name: 'Add 1 to Read 24 books' }).click();
  await expect(dash.locator('.big-number').first()).toHaveText('1');
  await dash.getByRole('button', { name: 'Undo' }).click();
  await expect(dash.locator('.big-number').first()).toHaveText('0');
  await dash.getByRole('button', { name: 'Update progress of Read 24 books' }).click();
  await dash.getByText('Set the new total').click();
  await dash.locator('#pr-value').fill('6');
  await dash.locator('#pr-note').fill('Six so far');
  await dash.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dash.locator('.big-number').first()).toHaveText('6');
  await dash.getByRole('button', { name: /^Correct entry/ }).click();
  await dash.locator('#pr-value').fill('5');
  await dash.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dash.locator('.big-number').first()).toHaveText('5');
  await expect(dash.getByText('of 24 books · 20.8%')).toBeVisible();
  await expect(dash.getByRole('button', { name: /corrected entries \(2\)/ })).toBeVisible();

  // Setting the status by hand never changes the calculation.
  await dash.getByLabel('Status shown').selectOption('at-risk');
  await go(dash, '/goals/annual');
  await expect(dash.locator('.annual-card .gs')).toContainText('(yours)');
  await go(dash, `/goals/${goal.id}`);
  await dash.getByLabel('Status shown').selectOption('');
  await dash.getByRole('button', { name: 'Pause' }).click();
  await expect(dash.getByRole('button', { name: 'Resume' })).toBeVisible();
  await dash.getByRole('button', { name: 'Resume' }).click();

  // Monthly report, drill-down to the goal, saved as CSV and PDF.
  await go(dash, '/growth');
  const row = dash.locator('.goal-table tbody tr').filter({ hasText: 'Read 24 books' });
  await expect(row).toContainText('20.8%');
  const csv = path.join(userData, 'month.csv');
  await saveTo(app, csv);
  await dash.getByRole('button', { name: 'CSV' }).click();
  await expect.poll(() => fs.existsSync(csv) && fs.readFileSync(csv, 'utf8')).toContain('Read 24 books');
  const pdf = path.join(userData, 'month.pdf');
  await saveTo(app, pdf);
  await dash.getByRole('button', { name: 'PDF' }).click();
  await expect.poll(() => (fs.existsSync(pdf) ? fs.statSync(pdf).size : 0), { timeout: 20_000 }).toBeGreaterThan(20_000);
  expect(fs.readFileSync(pdf).subarray(0, 5).toString()).toBe('%PDF-');
  await row.click();
  await expect(dash.getByRole('heading', { name: 'Read 24 books' })).toBeVisible();

  // Every Growth Analytics page opens; a month in the year opens its report.
  for (const p of ['yearly', 'goals', 'habits', 'tasks', 'review']) {
    await go(dash, `/growth/${p}`);
    await expect(dash.locator('.sub-tab.active')).toBeVisible();
    await expect(dash.getByText(/Something went wrong|NaN|undefined|Infinity/)).toHaveCount(0);
  }
  await go(dash, '/growth/yearly');
  await dash.locator('.month-buttons a, .month-buttons button').first().click();
  await expect(dash.locator('.page-header.sub h2')).toContainText('January');

  // Optional monthly reflection.
  await go(dash, '/growth/reflection');
  await dash.locator('.journal textarea').first().fill('I read every evening.');
  await dash.getByRole('button', { name: 'Save reflection' }).click();
  await expect(dash.getByText(/^Saved /)).toBeVisible();

  await quit(app);
  ({ app, dash } = await launch(userData));
  await go(dash, '/growth/reflection');
  await expect(dash.locator('.journal textarea').first()).toHaveValue('I read every evening.');
  await go(dash, `/goals/${goal.id}`);
  await expect(dash.locator('.big-number').first()).toHaveText('5');
  const d = readData(userData);
  expect(d.schemaVersion).toBe(6);
  expect(d.goalProgress.filter((p: any) => p.kind === 'entry')).toHaveLength(3); // nothing was overwritten
  expect(errors).toEqual([]);
  await quit(app);
});
