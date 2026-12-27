import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// What Myzone adds: first start, both skies, quick add, search, repeating tasks,
// countdowns, goals inside goals, the agenda and a Home page people can arrange.
const root = path.resolve(__dirname, '../..');
const shots = path.join(root, 'test-results', 'screens');
fs.mkdirSync(shots, { recursive: true });

async function launch(userData: string): Promise<{ app: ElectronApplication; dash: Page }> {
  const app = await electron.launch({ args: [root, '--no-sandbox'], env: { ...process.env, MYZONE_USER_DATA: userData, MYZONE_LIBRARY_DIR: path.join(userData, 'library'), NODE_ENV: 'production' } });
  await expect.poll(() => app.windows().find((p) => !p.url().includes('#/widget')), { timeout: 20_000 }).toBeTruthy();
  const dash = app.windows().find((p) => !p.url().includes('#/widget'))!;
  await dash.waitForLoadState('domcontentloaded');
  await dash.setViewportSize({ width: 1360, height: 900 });
  return { app, dash };
}
const quit = async (app: ElectronApplication) => { await app.evaluate(({ app: a }) => { (a as any).emit('before-quit'); }); await app.close(); };
const readData = (dir: string) => JSON.parse(fs.readFileSync(path.join(dir, 'myzone-data.json'), 'utf8'));
const nav = (dash: Page, name: string) => dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name, exact: true }).click();

test('first start, theme, quick add, search, repeats, countdowns, sub-goals, agenda, and all of it after a restart', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'myzone-e2e-new-'));
  let { app, dash } = await launch(userData);
  const errors: string[] = [];
  dash.on('pageerror', (e) => errors.push(e.message));
  const html = dash.locator('html');

  // First start: a name and a theme, then straight to the first goal.
  const hello = dash.getByRole('dialog', { name: 'Welcome to Myzone' });
  await hello.getByLabel(/What should Myzone call you/).fill('Chang');
  await hello.getByRole('radio', { name: /Celestial Daylight/ }).click();
  await expect(html).toHaveAttribute('data-theme', 'light');
  await dash.screenshot({ path: path.join(shots, 'onboarding.png') });
  await hello.getByRole('button', { name: 'Create my first goal' }).click();
  await dash.getByLabel('Goal name').fill('Read 12 books');
  await dash.getByRole('button', { name: 'Create goal' }).click();
  await expect(dash.getByRole('link', { name: 'Read 12 books' })).toBeVisible();

  // The header switch.
  await dash.getByRole('switch', { name: 'Dark mode' }).click();
  await expect(html).toHaveAttribute('data-theme', 'dark');

  // A smaller goal inside it.
  await dash.getByRole('link', { name: 'Read 12 books' }).click();
  await dash.getByRole('button', { name: 'Add a smaller goal' }).click();
  await expect(dash.getByLabel('Part of a larger goal')).not.toHaveValue('');
  await dash.getByLabel('Goal name').fill('One book this month');
  await dash.getByRole('button', { name: 'Create goal' }).click();
  await expect(dash.locator('.goal-lines').getByText('One book this month')).toBeVisible();

  // Ctrl+N from anywhere: a weekly task with a time and a subtask.
  await dash.keyboard.press('Control+n');
  const form = dash.getByRole('dialog', { name: 'New task' });
  await form.getByLabel('Task', { exact: true }).fill('Water the garden');
  await dash.screenshot({ path: path.join(shots, 'task-form.png') });
  await form.getByLabel(/^Due date/).fill(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date()));
  await form.getByLabel(/^Time/).fill('23:30');
  await form.getByLabel(/^Repeat/).selectOption('weekly');
  await form.getByRole('button', { name: /Create task|Add task/ }).click();
  await nav(dash, 'To-do');
  await dash.getByRole('checkbox', { name: 'Complete “Water the garden”' }).click();
  await expect.poll(() => readData(userData).tasks.map((t: any) => t.completed).sort()).toEqual([false, true]);
  const [a, b] = readData(userData).tasks.map((t: any) => t.dueDate).sort();
  expect((Date.parse(b) - Date.parse(a)) / 86_400_000).toBe(7);

  // Deleting can be undone.
  await dash.getByLabel('New task').fill('Oops');
  await dash.getByLabel('New task').press('Enter');
  const row = dash.getByRole('listitem').filter({ hasText: 'Oops' });
  await row.hover();
  await row.getByRole('button', { name: 'Delete task' }).click();
  await expect(row).toHaveCount(0);
  await dash.getByRole('button', { name: 'Undo' }).last().click();
  await expect(row).toBeVisible();

  // A countdown with its own picture of the sky.
  await nav(dash, 'Countdown');
  await dash.getByRole('button', { name: 'New countdown' }).first().click();
  await dash.getByRole('dialog').getByLabel('Title', { exact: true }).fill('Trip to Đà Lạt');
  await dash.getByRole('radio', { name: /Galaxy/i }).click();
  await dash.screenshot({ path: path.join(shots, 'countdown-form.png') });
  await dash.getByRole('button', { name: 'Start countdown' }).click();
  await expect(dash.getByRole('article', { name: 'Trip to Đà Lạt' })).toContainText(/29|30/);

  // Search without accents, open with Enter.
  await dash.keyboard.press('Control+k');
  await dash.getByRole('combobox', { name: 'Search' }).fill('one book');
  await dash.screenshot({ path: path.join(shots, 'search.png') });
  await dash.keyboard.press('Enter');
  await expect(dash.getByRole('heading', { name: 'One book this month', level: 1 })).toBeVisible();
  await dash.keyboard.press('Control+k');
  await dash.getByRole('combobox', { name: 'Search' }).fill('da lat');
  await expect(dash.getByRole('option', { name: /Trip to Đà Lạt/ })).toBeVisible();
  await dash.keyboard.press('Escape');

  // The agenda lists the same day.
  await nav(dash, 'Calendar');
  await dash.getByRole('tab', { name: 'Agenda' }).click();
  await expect(dash.locator('.agenda-day.today')).toContainText('Water the garden');

  // Home: hide a section and move another.
  await nav(dash, 'Home');
  await expect(dash.getByRole('heading', { name: /Good .*, Chang/ })).toBeVisible();
  await dash.getByRole('button', { name: 'Customize' }).click();
  await dash.getByRole('button', { name: 'Move This week up' }).click();
  await dash.locator('.customize-list li').filter({ hasText: 'Upcoming deadlines' }).locator('.track').click();
  await dash.getByRole('button', { name: 'Done' }).click();
  await expect(dash.getByRole('heading', { name: 'Upcoming deadlines' })).toHaveCount(0);

  await quit(app);
  ({ app, dash } = await launch(userData));
  await expect(dash.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(dash.getByRole('dialog')).toHaveCount(0);
  const titles = await dash.locator('.universe h2').allTextContents();
  expect(titles.map((t) => t.trim())).toEqual(['Next goal', 'Today’s tasks', 'This week', 'Habits today']);
  await nav(dash, 'Countdown');
  await expect(dash.getByRole('article', { name: 'Trip to Đà Lạt' })).toBeVisible();
  const d = readData(userData);
  expect(d.goals.find((g: any) => g.title === 'One book this month').parentId).toBe(d.goals.find((g: any) => g.title === 'Read 12 books').id);
  expect(errors).toEqual([]);
  await quit(app);
});
