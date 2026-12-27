// Screenshots of the phone app (dist-pwa, served by `npm run preview:pwa`) with the sample data.
//   node scripts/preview/phone-shots.mjs <sample.json> <out dir> [light|dark|both] [name,name]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const [sample, out, modes = 'both', only = ''] = process.argv.slice(2);
const PAGES = { home: '/', goals: '/goals', goal: '/goals/ielts', countdown: '/countdown', tasks: '/tasks', habits: '/habits', notes: '/notes', statistics: '/statistics', calendar: '/calendar', library: '/library', growth: '/growth', settings: '/settings' };
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
await Promise.all((modes === 'both' ? ['dark', 'light'] : [modes]).map(async (theme) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, serviceWorkers: 'block' });
  await ctx.addInitScript(([data, t]) => { if (!localStorage.getItem('myzone:settings')) { localStorage.setItem('myzone:data', data); localStorage.setItem('myzone:settings', JSON.stringify({ theme: t, onboarded: true, displayName: 'Chang' })); } }, [fs.readFileSync(sample, 'utf8'), theme]);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('ERROR', e.message));
  await page.goto('http://127.0.0.1:4173/');
  for (const [name, route] of Object.entries(PAGES).filter(([n]) => !only || only.split(',').includes(n))) {
    await page.evaluate((r) => { location.hash = r; }, route);
    await page.waitForTimeout(700);
    const wide = await page.evaluate(() => [...document.querySelectorAll('main#main *')].filter((el) => { const b = el.getBoundingClientRect(); return b.width > 0 && b.right > innerWidth + 1 && !el.closest('.sync-table, .cal-scroll, [data-scroll-x], [aria-hidden=true]'); }).slice(0, 3).map((el) => `${el.tagName}.${el.className}`));
    if (wide.length) console.log(name, 'too wide:', wide.join(' | '));
    await page.screenshot({ path: path.join(out, `${name}-${theme}.png`) });
  }
}));
await browser.close();
