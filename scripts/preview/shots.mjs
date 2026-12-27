// Screenshots of the built desktop app with the sample data.
//   xvfb-run -a node scripts/preview/shots.mjs <sample.json> <out dir> [light|dark|both] [name,name] [width] [height] [scale]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const { _electron: electron } = createRequire(import.meta.url)('@playwright/test');

const [sample, out, modes = 'both', only = '', w = '1440', h = '900', scale = '1'] = process.argv.slice(2);
const PAGES = { home: '/', goals: '/goals', goal: '/goals/ielts', annual: '/goals/annual', countdown: '/countdown', tasks: '/tasks', habits: '/habits', notes: '/notes', statistics: '/statistics', calendar: '/calendar', library: '/library', growth: '/growth', yearly: '/growth/yearly', review: '/growth/review', reflection: '/growth/reflection', monthly: '/goals/monthly', milestones: '/goals/milestones', settings: '/settings' };
fs.mkdirSync(out, { recursive: true });
for (const theme of modes === 'both' ? ['dark', 'light'] : [modes]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'myzone-shots-'));
  if (sample !== '-') fs.copyFileSync(sample, path.join(dir, 'myzone-data.json'));
  fs.writeFileSync(path.join(dir, 'myzone-settings.json'), JSON.stringify({ theme, onboarded: sample !== '-', displayName: sample === '-' ? '' : 'Chang' }));
  const app = await electron.launch({ args: [path.resolve('.'), '--no-sandbox', `--force-device-scale-factor=${scale}`], env: { ...process.env, MYZONE_USER_DATA: dir, MYZONE_LIBRARY_DIR: path.join(dir, 'library'), NODE_ENV: 'production' } });
  let page;
  for (let i = 0; i < 80 && !page; i++) { page = app.windows().find((p) => !p.url().includes('#/widget')); if (!page) await new Promise((r) => setTimeout(r, 250)); }
  page.on('pageerror', (e) => console.log('ERROR', e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.log('console', m.text()); });
  await page.setViewportSize({ width: +w, height: +h });
  for (const [name, route] of Object.entries(PAGES).filter(([n]) => !only || only.split(',').includes(n))) {
    await page.evaluate((r) => { location.hash = r; }, route);
    await page.waitForTimeout(name === 'home' ? 1400 : 600);
    await page.screenshot({ path: path.join(out, `${name}-${theme}.png`) });
  }
  await app.evaluate(({ app: a }) => { a.emit('before-quit'); });
  await app.close();
}
