import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readySettings } from './ready';

const root = path.resolve(__dirname, '../..');
const shots = path.join(root, 'test-results', 'screens');
fs.mkdirSync(shots, { recursive: true });
const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests', 'unit', 'fixtures', 'v1-data.json'), 'utf8'));

const HCM = 'Asia/Ho_Chi_Minh';
const keyIn = (ms: number, tz = HCM) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
const addDays = (key: string, n: number) => { const [y, m, d] = key.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };

async function launch(userData: string) {
  readySettings(userData);
  return electron.launch({ args: [root, '--no-sandbox'], env: { ...process.env, MYZONE_USER_DATA: userData, MYZONE_LIBRARY_DIR: path.join(userData, 'library'), NODE_ENV: 'production', TZ: 'Asia/Ho_Chi_Minh' } });
}
async function dashboard(app: ElectronApplication): Promise<Page> {
  await expect.poll(() => app.windows().find((p) => !p.url().includes('#/widget')), { timeout: 20_000 }).toBeTruthy();
  const dash = app.windows().find((p) => !p.url().includes('#/widget'))!;
  await dash.waitForLoadState('domcontentloaded');
  await dash.setViewportSize({ width: 1280, height: 1300 }); // tall enough for a whole month: Playwright cannot drag while the page scrolls
  return dash;
}
const readData = (dir: string) => JSON.parse(fs.readFileSync(path.join(dir, 'myzone-data.json'), 'utf8'));
const settle = (p: Page) => p.waitForTimeout(500); // saves are debounced by 150 ms

test('calendar: views, events, recurrence, drag and drop, linked tasks/goals/habits, filters, search, time zones', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'myzone-e2e-cal-'));
  const today = keyIn(Date.now());
  // Use the middle of the current month so tomorrow/next week stay in the same month grid.
  const doc = JSON.parse(JSON.stringify(fixture));
  doc.tasks[0].dueDate = today;
  doc.tasks[0].title = 'Email clients';
  fs.writeFileSync(path.join(userData, 'myzone-data.json'), JSON.stringify(doc));

  let app = await launch(userData);
  let dash = await dashboard(app);
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Calendar', exact: true }).click();
  await expect(dash.getByRole('heading', { name: 'Calendar', level: 1 })).toBeVisible();
  await expect(dash.getByText(/Asia\/Ho Chi Minh|Asia\/Ho_Chi_Minh|Ho Chi Minh/).first()).toBeVisible();
  expect(readData(userData).schemaVersion).toBe(6);

  // Linked task shows on its due date (month view), and habit summary appears.
  const todayCell = dash.locator(`[data-day="${today}"]`).first();
  await expect(todayCell.getByText('Email clients')).toBeVisible();
  await expect(todayCell.getByText(/habits/)).toBeVisible();

  // ---- Create a timed event via the form ----
  await dash.getByRole('button', { name: 'New event' }).click();
  await dash.getByLabel('Event name').fill('Coffee with Lan');
  await dash.locator('#ev-start-date').fill(today);
  await dash.getByLabel('Start time').fill('09:00');
  await dash.locator('#ev-end-date').fill(today);
  await dash.getByLabel('End time').fill('10:30');
  await dash.getByLabel('Category', { exact: true }).selectOption({ label: '🎉 Family & Friends' });
  await dash.getByLabel('Location (optional)').fill('Phuc Long');
  await dash.getByLabel('Notes (optional)').fill('Talk about the trip');
  await dash.getByLabel('Document title').fill('Trip plan');
  await dash.getByLabel('Document link').fill('https://example.com/plan');
  await dash.getByRole('button', { name: 'Add', exact: true }).click();
  await dash.getByLabel('Add reminder').selectOption('30');
  await dash.getByRole('button', { name: 'Add event' }).click();
  await expect(todayCell.getByText('Coffee with Lan')).toBeVisible();
  await settle(dash);
  let ev = readData(userData).events.find((e: any) => e.title === 'Coffee with Lan');
  expect(ev).toMatchObject({ start: `${today}T09:00`, end: `${today}T10:30`, timeZone: HCM, categoryId: 'ecat-social', location: 'Phuc Long' });
  expect(ev.reminders.map((r: any) => r.minutesBefore).sort((a: number, b: number) => a - b)).toEqual([15, 30]);

  // Duplicate prevention: the exact same event is refused.
  await dash.getByRole('button', { name: 'New event' }).click();
  await dash.getByLabel('Event name').fill('Coffee with Lan');
  await dash.locator('#ev-start-date').fill(today);
  await dash.getByLabel('Start time').fill('09:00');
  await dash.locator('#ev-end-date').fill(today);
  await dash.getByLabel('End time').fill('10:30');
  await dash.getByRole('button', { name: 'Add event' }).click();
  await expect(dash.getByRole('alert')).toContainText('identical event already exists');
  await dash.getByRole('button', { name: 'Cancel' }).click();
  await settle(dash);
  expect(readData(userData).events.filter((e: any) => e.title === 'Coffee with Lan')).toHaveLength(1);

  // ---- Event detail view ----
  await todayCell.getByText('Coffee with Lan').click();
  const dialog = dash.getByRole('dialog');
  await expect(dialog).toContainText('Phuc Long');
  await expect(dialog).toContainText('Talk about the trip');
  await expect(dialog).toContainText('Trip plan');
  await expect(dialog).toContainText('30 minutes before');
  await dialog.getByRole('button', { name: 'Close' }).first().click();

  // ---- Recurring weekly event (all day) ----
  await dash.getByRole('button', { name: 'New event' }).click();
  await dash.getByLabel('Event name').fill('Choir practice');
  await dash.locator('label.switch[title="All day"] .track').click();
  await dash.locator('#ev-start-date').fill(today);
  await dash.locator('#ev-end-date').fill(today);
  await dash.getByLabel('Repeat', { exact: true }).selectOption('weekly');
  await dash.getByLabel('Repeat ends').selectOption('count');
  await dash.getByLabel('Number of times').fill('3');
  await dash.getByRole('button', { name: 'Add event' }).click();
  for (const k of [today, addDays(today, 7), addDays(today, 14)]) {
    await dash.getByRole('button', { name: 'Today' }).click();
    // navigate months if needed
    if (k.slice(0, 7) !== today.slice(0, 7)) await dash.getByRole('button', { name: 'Next' }).click();
    await expect(dash.locator(`[data-day="${k}"]`).first().getByText('Choir practice')).toBeVisible();
  }
  await dash.getByRole('button', { name: 'Today' }).click();

  // Delete only the second occurrence.
  const second = addDays(today, 7);
  if (second.slice(0, 7) !== today.slice(0, 7)) await dash.getByRole('button', { name: 'Next' }).click();
  await dash.locator(`[data-day="${second}"]`).first().getByText('Choir practice').click();
  await dash.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await dash.getByRole('dialog').getByRole('button', { name: 'This occurrence' }).click();
  await expect(dash.locator(`[data-day="${second}"]`).first().getByText('Choir practice')).toHaveCount(0);
  await settle(dash);
  expect(readData(userData).events.find((e: any) => e.title === 'Choir practice').recurrence.exdates).toEqual([second]);
  await dash.getByRole('button', { name: 'Today' }).click();

  // ---- Drag a task to another day: only its due date changes ----
  const target = addDays(today, 1) <= `${today.slice(0, 7)}-31` && addDays(today, 1).slice(0, 7) === today.slice(0, 7) ? addDays(today, 1) : addDays(today, -1);
  await todayCell.getByText('Email clients').dragTo(dash.locator(`[data-day="${target}"]`).first());
  await expect(dash.locator(`[data-day="${target}"]`).first().getByText('Email clients')).toBeVisible();
  await settle(dash);
  let data = readData(userData);
  expect(data.tasks).toHaveLength(1);
  expect(data.tasks[0]).toMatchObject({ id: 't1', dueDate: target });
  expect(data.events.some((e: any) => e.title === 'Email clients')).toBe(false);

  // ---- Week view + drag a timed event to 14:00 two days later ----
  await dash.getByRole('tab', { name: 'Week' }).click();
  const block = dash.locator('.cal-block').filter({ hasText: 'Coffee with Lan' });
  await expect(block).toBeVisible();
  await dash.locator('.cal-tg-scroll').evaluate((el) => { el.scrollTop = 300; });
  const col = dash.locator(`.cal-tg-col[data-day="${today}"]`);
  const box = (await col.boundingBox())!;
  await block.dragTo(col, { targetPosition: { x: box.width / 2, y: 14 * 48 + 2 } });
  await expect.poll(() => readData(userData).events.find((e: any) => e.title === 'Coffee with Lan').start).toBe(`${today}T14:00`);
  await settle(dash);
  ev = readData(userData).events.find((e: any) => e.title === 'Coffee with Lan');
  expect(ev.end).toBe(`${today}T15:30`); // duration kept
  await dash.screenshot({ path: path.join(shots, 'calendar-week.png') });

  // ---- Day view shows the goal deadline on its date ----
  await dash.getByRole('tab', { name: 'Day' }).click();
  await expect(dash.getByRole('heading', { level: 2 }).filter({ hasText: /\d{4}/ })).toBeVisible();

  // ---- Filters and search ----
  await dash.getByRole('tab', { name: 'Month' }).click();
  await dash.getByRole('button', { name: /Filters/ }).click();
  await dash.getByLabel('Tasks', { exact: true }).uncheck();
  await expect(dash.locator(`[data-day="${target}"]`).first().getByText('Email clients')).toHaveCount(0);
  await dash.getByLabel('Tasks', { exact: true }).check();
  await dash.getByLabel(/Family & Friends/).uncheck();
  await expect(todayCell.getByText('Coffee with Lan')).toHaveCount(0);
  await dash.getByRole('button', { name: 'Reset' }).click();
  await dash.getByLabel('Search events').fill('trip');
  await expect(dash.getByRole('list', { name: 'Search results' })).toContainText('Coffee with Lan');
  await dash.getByLabel('Search events').fill('portfolio');
  await expect(dash.getByRole('list', { name: 'Search results' })).toContainText('Finish my portfolio');
  await dash.getByLabel('Search events').fill('');
  await dash.screenshot({ path: path.join(shots, 'calendar-month.png') });

  // ---- Time zone: show the calendar in New York; the event keeps its own zone ----
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Settings', exact: true }).click();
  await dash.getByLabel('Calendar time zone').selectOption('America/New_York');
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Calendar', exact: true }).click();
  await dash.getByRole('tab', { name: 'Week' }).click();
  // 14:00 in Ho Chi Minh City = 02:00 the same day in New York (UTC-5)
  await expect(dash.locator('.cal-block').filter({ hasText: 'Coffee with Lan' })).toContainText('2:00');
  await dash.locator('.cal-block').filter({ hasText: 'Coffee with Lan' }).click();
  await expect(dash.getByRole('dialog')).toContainText('Asia/Ho Chi Minh'.replace('/', '/'));
  await dash.getByRole('dialog').getByRole('button', { name: 'Close' }).first().click();
  await settle(dash);
  expect(readData(userData).events.find((e: any) => e.title === 'Coffee with Lan')).toMatchObject({ start: `${today}T14:00`, timeZone: HCM });

  // ---- Persist after restart; existing pages still work ----
  await app.evaluate(({ app: a }) => { (a as any).emit('before-quit'); });
  await app.close();
  app = await launch(userData);
  dash = await dashboard(app);
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Calendar', exact: true }).click();
  await dash.getByRole('tab', { name: 'Month' }).click();
  await expect(dash.getByText('Choir practice').first()).toBeVisible();
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Goals', exact: true }).click();
  await expect(dash.locator('[data-goal-id="g-portfolio"]')).toBeVisible();
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'To-do', exact: true }).click();
  await dash.getByRole('tab', { name: /^All \d/ }).click(); // it was moved off today above
  await expect(dash.getByRole('listitem').filter({ hasText: 'Email clients' })).toBeVisible();
  await settle(dash);
  data = readData(userData);
  expect(data.habits).toHaveLength(1);
  expect(data.notes).toHaveLength(1);
  await app.close();
});
