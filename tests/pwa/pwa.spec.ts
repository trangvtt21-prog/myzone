import { chromium, expect, test, type Page } from '@playwright/test';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

// Phase 6: installable app, phone / tablet layouts, offline use, local data.
const shots = path.resolve(__dirname, '../../test-results/pwa-screens');
fs.mkdirSync(shots, { recursive: true });

const ROUTES = ['/', '/goals', '/goals/annual', '/goals/monthly', '/goals/milestones', '/tasks', '/calendar', '/habits', '/notes', '/library', '/countdown',
  '/statistics', '/statistics?p=day', '/statistics?p=month', '/growth', '/growth/yearly', '/growth/goals', '/growth/habits', '/growth/tasks', '/growth/reflection', '/growth/review', '/settings'];

async function open(page: Page, route = '/') {
  await page.goto(`./#${route}`);
  await expect(page.locator('main#main')).toBeVisible({ timeout: 20_000 });
  const skip = page.getByRole('button', { name: 'Look around first' }); // first start only
  if (await skip.isVisible().catch(() => false)) await skip.click();
}

async function noSideScroll(page: Page, where = '') {
  await page.waitForTimeout(250);
  const r = await page.evaluate(() => {
    const main = document.querySelector('main#main') as HTMLElement;
    const wide = [...document.querySelectorAll('main#main *')].filter((el) => {
      const b = el.getBoundingClientRect();
      return b.width > 0 && b.right > window.innerWidth + 1 && getComputedStyle(el).position !== 'fixed' && !el.closest('.sync-table, .cal-scroll, [data-scroll-x]');
    }).slice(0, 3).map((el) => `${el.tagName}.${(el as HTMLElement).className}`.slice(0, 80));
    return { doc: document.documentElement.scrollWidth - window.innerWidth, main: main.scrollWidth - main.clientWidth, wide };
  });
  expect(r.doc, `${where} page wider than the screen: ${r.wide.join(', ')}`).toBeLessThanOrEqual(1);
  expect(r.main, `${where} content wider than the screen: ${r.wide.join(', ')}`).toBeLessThanOrEqual(1);
}

test('manifest, icons and service worker make it installable', async ({ page, request }, info) => {
  test.skip(info.project.name !== 'phone', 'once is enough');
  const res = await request.get('./manifest.webmanifest');
  expect(res.ok()).toBe(true);
  const m = await res.json();
  expect(m.name).toBe('Myzone');
  expect(m.display).toBe('standalone');
  expect(m.start_url).toBeTruthy();
  const sizes = m.icons.map((i: { sizes: string; purpose?: string }) => `${i.sizes}:${i.purpose ?? 'any'}`);
  expect(sizes).toEqual(expect.arrayContaining(['192x192:any', '512x512:any', '512x512:maskable']));
  for (const i of m.icons) expect((await request.get(`./${i.src}`)).ok()).toBe(true);
  expect((await request.get('./icons/apple-touch-icon.png')).ok()).toBe(true);

  await open(page);
  await expect.poll(() => page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.active), { timeout: 20_000 }).toBe(true);

  // Chrome's own installability check (the one behind "Install app"). It needs a
  // normal (non-incognito) profile, so this part uses a persistent profile.
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'myzone-pwa-profile-'));
  const ctx = await chromium.launchPersistentContext(profile, { executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--no-sandbox'], viewport: { width: 412, height: 915 } });
  try {
    const p2 = ctx.pages()[0] ?? await ctx.newPage();
    await p2.goto(info.project.use.baseURL ?? 'http://127.0.0.1:4173/');
    await expect(p2.locator('main#main')).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => p2.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.active), { timeout: 20_000 }).toBe(true);
    const cdp = await ctx.newCDPSession(p2);
    await p2.reload();
    await expect.poll(async () => (await cdp.send('Page.getInstallabilityErrors')).installabilityErrors, { timeout: 20_000 }).toEqual([]);
    const manifest = await cdp.send('Page.getAppManifest');
    expect(manifest.errors).toEqual([]);
  } finally {
    await ctx.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
  const head = await page.evaluate(() => ({
    viewport: document.querySelector('meta[name=viewport]')?.getAttribute('content'),
    apple: !!document.querySelector('meta[name=apple-mobile-web-app-capable]'),
    csp: document.querySelector('meta[http-equiv=Content-Security-Policy]')?.getAttribute('content') ?? '',
    electron: typeof (window as { api?: unknown }).api,
  }));
  expect(head.viewport).toContain('viewport-fit=cover');
  expect(head.apple).toBe(true);
  expect(head.csp).toContain("script-src 'self'");
  expect(head.electron).toBe('undefined');
});

test('layout fits the screen on every page', async ({ page }, info) => {
  const phone = info.project.name !== 'tablet';
  await open(page);
  if (phone) {
    await expect(page.locator('.bottom-nav')).toBeVisible();
    await expect(page.locator('.sidebar')).toBeHidden();
    for (const b of await page.locator('.bn-item').all()) {
      const box = (await b.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.width).toBeGreaterThanOrEqual(44);
    }
  } else {
    await expect(page.locator('.bottom-nav')).toBeHidden();
    await expect(page.locator('.sidebar')).toBeVisible();
  }
  for (const r of ROUTES) {
    await open(page, r);
    await noSideScroll(page, r);
    if (r === '/' || r === '/calendar' || r === '/tasks') await page.screenshot({ path: path.join(shots, `${info.project.name}${r === '/' ? '-home' : r.replace('/', '-')}.png`) });
  }
});

test('bottom navigation and the More sheet reach every page', async ({ page }, info) => {
  test.skip(info.project.name === 'tablet', 'phones only');
  await open(page);
  await page.locator('.bottom-nav').getByRole('link', { name: 'To-do' }).tap();
  await expect(page).toHaveURL(/#\/tasks/);
  await page.locator('.bottom-nav').getByRole('link', { name: 'Calendar' }).tap();
  await expect(page).toHaveURL(/#\/calendar/);
  for (const name of ['Habits', 'Notes', 'Library', 'Countdown', 'Statistics', 'Growth Analytics', 'Settings']) {
    await page.locator('.bottom-nav').getByRole('button', { name: 'More' }).tap();
    const sheet = page.getByRole('dialog', { name: 'More pages' });
    await expect(sheet).toBeVisible();
    if (name === 'Habits' && info.project.name === 'phone') await page.waitForTimeout(400), await page.screenshot({ path: path.join(shots, 'phone-more.png') });
    await sheet.getByRole('link', { name }).tap();
    await expect(sheet).toBeHidden();
    await expect(page.locator('.bottom-nav .bn-item.active')).toHaveText(/More/);
  }
});

test('works offline: opens, saves and keeps changes after reload', async ({ page, context }, info) => {
  test.skip(info.project.name !== 'phone', 'once is enough');
  await open(page);
  await expect.poll(() => page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.active), { timeout: 20_000 }).toBe(true);
  await page.reload(); // now controlled by the service worker
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('main#main')).toBeVisible();
  await expect(page.getByTestId('sync-chip')).toContainText('Offline');
  await open(page, '/tasks');
  await page.getByLabel('New task', { exact: true }).fill('Buy flowers 🌷 (offline)');
  await page.getByLabel('New task', { exact: true }).press('Enter');
  await expect(page.getByText('Buy flowers 🌷 (offline)')).toBeVisible();
  await page.screenshot({ path: path.join(shots, 'phone-offline.png') });
  await page.reload();
  await expect(page.getByText('Buy flowers 🌷 (offline)')).toBeVisible({ timeout: 15_000 });
  await context.setOffline(false);
  await expect(page.getByTestId('sync-chip')).toContainText('On this device'); // cloud sync is not set up
});

test('notes: list, then the note full screen with a way back', async ({ page }, info) => {
  test.skip(info.project.name === 'tablet', 'phones only');
  await open(page, '/notes');
  await page.getByRole('button', { name: 'New note' }).first().tap();
  const editor = page.getByRole('region', { name: 'Note editor' });
  await expect(editor).toBeVisible();
  await expect(page.getByRole('region', { name: /All notes|Folder|Pinned/ }).first()).toBeHidden();
  await page.getByRole('button', { name: 'All notes' }).last().tap();
  await expect(editor).toBeHidden();
  await noSideScroll(page);
});

test('library: import a file from the phone and save a copy back', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'once is enough');
  await open(page, '/library');
  await page.getByTestId('library-file-input').setInputFiles({ name: 'recipe.txt', mimeType: 'text/plain', buffer: Buffer.from('pancakes 🥞') });
  // The new file opens full screen (details + preview); "All files" goes back to the list.
  const details = page.getByRole('region', { name: 'File details' });
  await expect(details.getByText('pancakes 🥞')).toBeVisible({ timeout: 15_000 });
  await noSideScroll(page);
  await page.getByRole('button', { name: 'All files' }).tap();
  await expect(page.getByRole('row', { name: /recipe\.txt/ })).toBeVisible();
  await page.getByRole('row', { name: /recipe\.txt/ }).tap();
  await expect(details).toBeVisible();
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export' }).tap();
  const d = await dl;
  expect(d.suggestedFilename()).toBe('recipe.txt');
  expect(fs.readFileSync(await d.path(), 'utf8')).toBe('pancakes 🥞');
  await page.screenshot({ path: path.join(shots, 'phone-library.png') });
});
