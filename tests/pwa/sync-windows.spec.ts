import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Phase 6: the Windows app (Electron, out/) and the phone app (dist-pwa in a
// phone-sized Chrome) on the same private account, through a local Supabase.
// Changes on Windows must appear on the phone and the other way round,
// including a library file the user chose to sync.
import { readySettings } from '../e2e/ready';

const root = path.resolve(__dirname, '../..');
const shots = path.join(root, 'test-results', 'pwa-screens');
fs.mkdirSync(shots, { recursive: true });

function local(): { url: string; key: string } | null {
  try {
    const out = execFileSync(process.env.SUPABASE_CLI ?? 'supabase', ['status', '-o', 'env'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const get = (k: string) => out.match(new RegExp(`^${k}="?([^"\\n]+)"?`, 'm'))?.[1];
    return get('API_URL') && get('PUBLISHABLE_KEY') ? { url: get('API_URL')!, key: get('PUBLISHABLE_KEY')! } : null;
  } catch { return null; }
}
const sb = local();

async function dashboard(app: ElectronApplication): Promise<Page> {
  await expect.poll(() => app.windows().find((p) => !p.url().includes('#/widget')), { timeout: 20_000 }).toBeTruthy();
  const dash = app.windows().find((p) => !p.url().includes('#/widget'))!;
  await dash.waitForLoadState('domcontentloaded');
  await dash.setViewportSize({ width: 1400, height: 900 });
  return dash;
}

async function connect(page: Page, email: string, password: string, create: boolean) {
  const card = page.locator('.card', { has: page.getByRole('heading', { name: 'Private cloud sync' }) });
  await card.scrollIntoViewIfNeeded();
  await card.getByLabel('Project URL').fill(sb!.url);
  await card.getByLabel('Publishable (anon) key').fill(sb!.key);
  await card.getByRole('button', { name: 'Connect' }).click();
  if (create) await card.getByRole('button', { name: 'Create an account instead' }).click();
  await card.getByLabel('Email').fill(email);
  await card.getByLabel('Password').fill(password);
  await card.getByRole('button', { name: create ? 'Create account' : 'Sign in' }).click();
  await card.getByRole('button', { name: 'Start' }).click();
  await page.getByRole('button', { name: 'Yes, start syncing' }).click();
  await expect(card.getByTestId('sync-status')).toHaveText('On', { timeout: 30_000 });
  return card;
}

const mainNav = (p: Page) => p.getByRole('navigation', { name: 'Main' });

test.skip(!sb, 'local Supabase is not running');

test('Windows and phone stay in step through the private cloud', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'one phone is enough');
  test.setTimeout(240_000);
  const email = `myzone-pwa-${randomUUID().slice(0, 8)}@example.test`;
  const password = `Pwa-Pass-${randomUUID().slice(0, 6)}A1`;
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'myzone-pwa-win-'));
  readySettings(userData);
  const app = await electron.launch({ args: [root, '--no-sandbox'], env: { ...process.env, MYZONE_USER_DATA: userData, MYZONE_LIBRARY_DIR: path.join(userData, 'library'), NODE_ENV: 'production' } });
  try {
    // ---- Windows: a task, then sync on ----
    const win = await dashboard(app);
    await mainNav(win).getByRole('link', { name: 'To-do', exact: true }).click();
    await win.getByLabel('New task', { exact: true }).fill('From Windows 🪟');
    await win.getByLabel('New task', { exact: true }).press('Enter');
    await mainNav(win).getByRole('link', { name: 'Settings', exact: true }).click();
    const winCard = await connect(win, email, password, true);

    // ---- Phone: sign in to the same account ----
    await page.addInitScript(() => localStorage.setItem('myzone:settings', localStorage.getItem('myzone:settings') ?? JSON.stringify({ onboarded: true })));
    await page.goto('./#/settings');
    await expect(page.locator('main#main')).toBeVisible({ timeout: 20_000 });
    const phoneCard = await connect(page, email, password, false);
    await page.screenshot({ path: path.join(shots, 'phone-sync-settings.png'), fullPage: false });
    await page.locator('.bottom-nav').getByRole('link', { name: 'To-do' }).tap();
    await expect(page.getByText('From Windows 🪟')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('sync-chip')).toContainText(/Synced/, { timeout: 20_000 });

    // ---- Phone -> Windows: a task and a library file ----
    await page.getByLabel('New task', { exact: true }).fill('From the phone 📱');
    await page.getByLabel('New task', { exact: true }).press('Enter');
    await page.locator('.bottom-nav').getByRole('button', { name: 'More' }).tap();
    await page.getByRole('dialog', { name: 'More pages' }).getByRole('link', { name: 'Library' }).tap();
    await page.getByTestId('library-file-input').setInputFiles({ name: 'phone-note.txt', mimeType: 'text/plain', buffer: Buffer.from('written on the phone 🌸') });
    const details = page.getByRole('region', { name: 'File details' });
    await details.getByRole('button', { name: 'Mark for sync' }).tap();
    await page.getByRole('button', { name: 'Yes, mark for sync' }).tap();
    await page.getByTestId('sync-chip').tap(); // sync now
    await expect(page.getByTestId('sync-chip')).toContainText(/Synced/, { timeout: 30_000 });
    await expect(details.locator('.sync-badge.s-SYNCED')).toBeVisible({ timeout: 30_000 });

    await mainNav(win).getByRole('link', { name: 'Settings', exact: true }).click();
    await winCard.getByRole('button', { name: 'Sync now' }).click();
    await mainNav(win).getByRole('link', { name: 'To-do', exact: true }).click();
    await expect(win.getByText('From the phone 📱')).toBeVisible({ timeout: 20_000 });
    await mainNav(win).getByRole('link', { name: 'Library', exact: true }).click();
    await win.getByText('phone-note.txt').first().click();
    const winDetails = win.getByRole('region', { name: 'File details' });
    await winDetails.getByRole('button', { name: 'Download from cloud' }).click();
    await expect(winDetails.getByText('written on the phone 🌸')).toBeVisible({ timeout: 20_000 });
    const onDisk = fs.readdirSync(path.join(userData, 'library'), { recursive: true }).map(String).find((f) => f.endsWith('phone-note.txt'));
    expect(onDisk).toBeTruthy();
    expect(fs.readFileSync(path.join(userData, 'library', onDisk!), 'utf8')).toBe('written on the phone 🌸');

    // ---- Windows -> phone: edit and complete ----
    await mainNav(win).getByRole('link', { name: 'To-do', exact: true }).click();
    await win.getByLabel('New task', { exact: true }).fill('Second from Windows ✨');
    await win.getByLabel('New task', { exact: true }).press('Enter');
    await mainNav(win).getByRole('link', { name: 'Settings', exact: true }).click();
    await winCard.getByRole('button', { name: 'Sync now' }).click();
    await expect(winCard.getByText(/Last synced/)).toBeVisible();

    // The phone picks it up when the app comes back to the front (or via realtime / Sync now).
    await page.locator('.bottom-nav').getByRole('link', { name: 'To-do' }).tap();
    await page.getByTestId('sync-chip').tap();
    await expect(page.getByText('Second from Windows ✨')).toBeVisible({ timeout: 30_000 });
    await page.screenshot({ path: path.join(shots, 'phone-synced-tasks.png') });

    // Offline on the phone: the change waits, then goes out when back online.
    await page.context().setOffline(true);
    await page.getByLabel('New task', { exact: true }).fill('Written offline 🌙');
    await page.getByLabel('New task', { exact: true }).press('Enter');
    await expect(page.getByTestId('sync-chip')).toContainText(/Offline · \d+ waiting/, { timeout: 15_000 });
    await page.screenshot({ path: path.join(shots, 'phone-offline-waiting.png') });
    await page.context().setOffline(false);
    await expect(page.getByTestId('sync-chip')).toContainText(/Synced/, { timeout: 30_000 });
    await winCard.getByRole('button', { name: 'Sync now' }).click();
    await mainNav(win).getByRole('link', { name: 'To-do', exact: true }).click();
    await expect(win.getByText('Written offline 🌙')).toBeVisible({ timeout: 20_000 });

    // No tokens in places scripts or logs commonly read.
    const leaked = await page.evaluate(() => JSON.stringify({ ...localStorage }) + document.cookie);
    expect(leaked).not.toMatch(/access_token|refresh_token/);
    void phoneCard;
  } finally {
    await app.evaluate(({ app: a }) => { (a as any).emit('before-quit'); }).catch(() => undefined);
    await app.close().catch(() => undefined);
  }
});
