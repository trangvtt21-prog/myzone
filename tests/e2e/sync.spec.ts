import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readySettings } from './ready';

// Phase 5 UI: connect a (local) Supabase project, create an account, agree,
// and see data sync. Skipped when no local Supabase stack is running.
const root = path.resolve(__dirname, '../..');
const shots = path.join(root, 'test-results', 'screens');
fs.mkdirSync(shots, { recursive: true });

function local(): { url: string; key: string } | null {
  try {
    const out = execFileSync(process.env.SUPABASE_CLI ?? 'supabase', ['status', '-o', 'env'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const get = (k: string) => out.match(new RegExp(`^${k}="?([^"\\n]+)"?`, 'm'))?.[1];
    return get('API_URL') && get('PUBLISHABLE_KEY') ? { url: get('API_URL')!, key: get('PUBLISHABLE_KEY')! } : null;
  } catch { return null; }
}
const sb = local();

const launch = (userData: string) => (readySettings(userData), electron.launch({ args: [root, '--no-sandbox'], env: { ...process.env, MYZONE_USER_DATA: userData, MYZONE_LIBRARY_DIR: path.join(userData, 'library'), NODE_ENV: 'production' } }));
async function dashboard(app: ElectronApplication): Promise<Page> {
  await expect.poll(() => app.windows().find((p) => !p.url().includes('#/widget')), { timeout: 20_000 }).toBeTruthy();
  const dash = app.windows().find((p) => !p.url().includes('#/widget'))!;
  await dash.waitForLoadState('domcontentloaded');
  await dash.setViewportSize({ width: 1400, height: 900 });
  return dash;
}
const quit = async (app: ElectronApplication) => { await app.evaluate(({ app: a }) => { (a as any).emit('before-quit'); }); await app.close(); };

test.skip(!sb, 'local Supabase is not running');

test('connect, create an account, agree, and sync between two app installs', async () => {
  const email = `myzone-e2e-${randomUUID().slice(0, 8)}@example.test`;
  const password = `E2e-Pass-${randomUUID().slice(0, 6)}A1`;
  const a = fs.mkdtempSync(path.join(os.tmpdir(), 'myzone-e2e-sync-a-'));
  const b = fs.mkdtempSync(path.join(os.tmpdir(), 'myzone-e2e-sync-b-'));

  // ---- Device A ----
  let app = await launch(a);
  let dash = await dashboard(app);
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'To-do', exact: true }).click();
  await dash.getByLabel('New task', { exact: true }).fill('Task from device A ☁️');
  await dash.getByLabel('New task', { exact: true }).press('Enter');
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Countdown', exact: true }).click();
  await dash.getByRole('button', { name: 'New countdown' }).first().click();
  await dash.getByRole('dialog').getByLabel('Title', { exact: true }).fill('Countdown from device A');
  await dash.getByRole('button', { name: 'Start countdown' }).click();
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Settings', exact: true }).click();
  const card = dash.locator('.card', { has: dash.getByRole('heading', { name: 'Private cloud sync' }) });
  await card.scrollIntoViewIfNeeded();
  // The service_role key is refused.
  await card.getByLabel('Project URL').fill(sb!.url);
  await card.getByLabel('Publishable (anon) key').fill('sb_secret_abcdefghijklmnopqrstu');
  await card.getByRole('button', { name: 'Connect' }).click();
  await expect(dash.getByText(/secret key/).first()).toBeVisible();
  await card.getByLabel('Publishable (anon) key').fill(sb!.key);
  await card.getByRole('button', { name: 'Connect' }).click();
  await card.getByRole('button', { name: 'Create an account instead' }).click();
  await card.getByLabel('Email').fill(email);
  await card.getByLabel('Password').fill(password);
  await card.getByRole('button', { name: 'Create account' }).click();
  await expect(card.getByText('Start syncing')).toBeVisible();
  await card.getByRole('button', { name: 'Start' }).click();
  await dash.getByRole('button', { name: 'Yes, start syncing' }).click();
  await expect(card.getByTestId('sync-status')).toHaveText('On', { timeout: 20_000 });
  await expect(card.getByText(/Last synced/)).toBeVisible();
  await card.screenshot({ path: path.join(shots, 'sync.png') });
  await quit(app);

  // ---- Device B (fresh install) ----
  app = await launch(b);
  dash = await dashboard(app);
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Settings', exact: true }).click();
  const cardB = dash.locator('.card', { has: dash.getByRole('heading', { name: 'Private cloud sync' }) });
  await cardB.getByLabel('Project URL').fill(sb!.url);
  await cardB.getByLabel('Publishable (anon) key').fill(sb!.key);
  await cardB.getByRole('button', { name: 'Connect' }).click();
  await cardB.getByLabel('Email').fill(email);
  await cardB.getByLabel('Password').fill(password);
  await cardB.getByRole('button', { name: 'Sign in' }).click();
  await cardB.getByRole('button', { name: 'Start' }).click();
  await dash.getByRole('button', { name: 'Yes, start syncing' }).click();
  await expect(cardB.getByTestId('sync-status')).toHaveText('On', { timeout: 20_000 });
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'To-do', exact: true }).click();
  await expect(dash.getByText('Task from device A ☁️')).toBeVisible();

  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Countdown', exact: true }).click();
  await expect(dash.getByRole('article', { name: 'Countdown from device A' })).toBeVisible();

  // History and devices are shown.
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Settings', exact: true }).click();
  await cardB.getByRole('button', { name: 'Devices' }).click();
  await expect(dash.getByRole('dialog').getByText(/this device/)).toBeVisible();
  await dash.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  // Disconnect keeps local data.
  await cardB.getByRole('button', { name: 'Disconnect this device' }).click();
  await dash.getByRole('dialog').getByRole('button', { name: 'Disconnect' }).click();
  await expect(cardB.getByRole('button', { name: 'Sign in' })).toBeVisible();
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'To-do', exact: true }).click();
  await expect(dash.getByText('Task from device A ☁️')).toBeVisible();
  await quit(app);
  // No plain-text tokens on disk.
  for (const dir of [a, b]) {
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
    for (const f of walk(dir).filter((f) => !/\.db(-wal|-shm)?$/.test(f) && !f.includes('Cache') && fs.statSync(f).size < 5_000_000)) {
      expect(fs.readFileSync(f, 'latin1'), f).not.toMatch(/refresh_token/);
    }
  }
});
