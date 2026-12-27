import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readySettings } from './ready';

// Phase 7A UI: connected-calendar settings and synced Google / Outlook events
// in the calendar (labelled, read-only without permission). The provider sync
// itself is covered by tests/unit/calendar-integrations.test.ts with mock APIs.
const root = path.resolve(__dirname, '../..');
const shots = path.join(root, 'test-results', 'screens');
fs.mkdirSync(shots, { recursive: true });
const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests', 'unit', 'fixtures', 'v1-data.json'), 'utf8'));
const keyIn = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));

const launch = (userData: string) => (readySettings(userData), electron.launch({ args: [root, '--no-sandbox'], env: { ...process.env, MYZONE_USER_DATA: userData, MYZONE_LIBRARY_DIR: path.join(userData, 'library'), NODE_ENV: 'production', TZ: 'Asia/Ho_Chi_Minh' } }));
async function dashboard(app: ElectronApplication): Promise<Page> {
  await expect.poll(() => app.windows().find((p) => !p.url().includes('#/widget')), { timeout: 20_000 }).toBeTruthy();
  const dash = app.windows().find((p) => !p.url().includes('#/widget'))!;
  await dash.waitForLoadState('domcontentloaded');
  await dash.setViewportSize({ width: 1280, height: 940 });
  return dash;
}

test('synced Google / Outlook events show with labels; settings validate app ids', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'myzone-e2e-ext-'));
  fs.writeFileSync(path.join(userData, 'myzone-data.json'), JSON.stringify(fixture));
  let app = await launch(userData);
  await dashboard(app);
  await app.close();

  // Copies as calendar sync stores them.
  const today = keyIn(Date.now());
  const doc = JSON.parse(fs.readFileSync(path.join(userData, 'myzone-data.json'), 'utf8'));
  const startMs = Date.parse(`${today}T07:00:00Z`);
  doc.externalEvents = [
    { id: 'x-google-1', source_provider: 'google', external_event_id: 'me@gmail.test::abc', provider_event_id: 'abc', calendar_id: 'me@gmail.test', calendar_name: 'Me', connection_id: 'c1', title: 'Team lunch (Google)', allDay: false, start: new Date(startMs).toISOString(), end: new Date(startMs + 3600_000).toISOString(), timeZone: 'Asia/Ho_Chi_Minh', status: 'confirmed', location: 'Cafe', html_link: 'https://calendar.google.com/event?eid=abc', last_synced_at: new Date().toISOString() },
    { id: 'x-outlook-1', source_provider: 'outlook', external_event_id: 'AAMk::m1', provider_event_id: 'm1', calendar_id: 'AAMk', calendar_name: 'Calendar', connection_id: 'c2', title: 'Holiday (Outlook)', allDay: true, start: today, end: today, timeZone: 'UTC', status: 'confirmed' },
  ];
  fs.writeFileSync(path.join(userData, 'myzone-data.json'), JSON.stringify(doc));

  app = await launch(userData);
  const dash = await dashboard(app);
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Calendar', exact: true }).click();
  const cell = dash.locator(`[data-day="${today}"]`).first();
  await expect(cell.getByText('Team lunch (Google)')).toBeVisible();
  await expect(cell.getByText('Holiday (Outlook)')).toBeVisible();
  await expect(cell.getByLabel('Google Calendar')).toBeVisible();
  await dash.waitForTimeout(600);
  await dash.screenshot({ path: path.join(shots, 'calendar-external.png') });

  await cell.getByText('Team lunch (Google)').click();
  const dlg = dash.getByRole('dialog');
  await expect(dlg.getByText('Google Calendar', { exact: true })).toBeVisible();
  await expect(dlg.getByText(/synced copy/)).toBeVisible();
  // No connection on this computer, so no edit / delete: read-only.
  await expect(dlg.getByRole('button', { name: /Edit|Delete/ })).toHaveCount(0);
  await dlg.getByRole('button', { name: 'Close' }).last().click();

  // The filter can hide them.
  await dash.getByRole('button', { name: /Filters/ }).click();
  await dash.getByLabel('Google & Outlook').uncheck();
  await expect(cell.getByText('Team lunch (Google)')).toHaveCount(0);
  await dash.getByLabel('Google & Outlook').check();

  // Settings: app ids are validated; no secret is ever asked for.
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Settings', exact: true }).click();
  const card = dash.locator('.card', { has: dash.getByRole('heading', { name: 'Connected calendars' }) });
  await card.scrollIntoViewIfNeeded();
  await expect(card.getByText(/read-only/).first()).toBeVisible();
  await expect(card.getByLabel(/secret/i)).toHaveCount(0);
  await card.getByLabel('Outlook / Microsoft 365 client id').fill('not-a-guid');
  await card.getByTestId('provider-microsoft').getByRole('button', { name: 'Save' }).click();
  await expect(dash.getByText(/does not look like a Microsoft application/)).toBeVisible();
  await card.getByLabel('Outlook / Microsoft 365 client id').fill('f2b6a1c0-1111-4222-8333-944455556666');
  await card.getByTestId('provider-microsoft').getByRole('button', { name: 'Save' }).click();
  await expect(card.getByRole('button', { name: 'Connect Outlook / Microsoft 365' })).toBeVisible();
  // Google needs the private cloud (the server keeps the client secret).
  await card.getByLabel('Google Calendar client id').fill('1234-abc.apps.googleusercontent.com');
  await card.getByTestId('provider-google').getByRole('button', { name: 'Save' }).click();
  await expect(card.getByText(/private cloud/).first()).toBeVisible();
  await expect(card.getByRole('button', { name: 'Connect Google Calendar' })).toBeDisabled();
  await card.screenshot({ path: path.join(shots, 'connected-calendars.png') });
  const state = fs.readFileSync(path.join(userData, 'integrations.json'), 'utf8');
  expect(state).not.toMatch(/secret|token/i);

  // Phase 7B: Connected email uses the same app ids, is read-only, and has no send / delete.
  const mail = dash.locator('.card', { has: dash.getByRole('heading', { name: 'Connected email' }) });
  await mail.scrollIntoViewIfNeeded();
  await expect(mail.getByText(/can never send, reply, forward or delete/)).toBeVisible();
  await expect(mail.getByRole('button', { name: 'Connect Outlook / Microsoft 365 mail' })).toBeEnabled();
  await expect(mail.getByRole('button', { name: 'Connect Gmail' })).toBeDisabled();
  await mail.screenshot({ path: path.join(shots, 'connected-email.png') });
  const surface = await dash.evaluate(() => Object.keys((window as unknown as { api: { mail: object } }).api.mail).sort());
  expect(surface).toEqual(['connect', 'disconnect', 'onStatus', 'open', 'search', 'status']);
  // Nothing connected yet: no "From email" button.
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'To-do', exact: true }).click();
  await expect(dash.getByRole('heading', { name: /To-do/ })).toBeVisible();
  await expect(dash.getByTestId('from-email')).toHaveCount(0);
  await app.close();
});
