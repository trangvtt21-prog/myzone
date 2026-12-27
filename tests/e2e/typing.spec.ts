import { _electron as electron, expect, test } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readySettings } from './ready';

const root = path.resolve(__dirname, '../..');

test('typing a goal description for several seconds loses no letters', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'myzone-typing-'));
  readySettings(userData);
  const app = await electron.launch({
    args: [root, '--no-sandbox'],
    env: { ...process.env, MYZONE_USER_DATA: userData, MYZONE_LIBRARY_DIR: path.join(userData, 'library'), NODE_ENV: 'production' },
  });
  await expect.poll(() => app.windows().length, { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
  for (const p of app.windows()) await p.waitForLoadState('domcontentloaded');
  const dash = app.windows().find((p) => !p.url().includes('#/widget'))!;

  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Goals', exact: true }).click();
  await dash.getByRole('button', { name: 'New goal' }).first().click();
  await dash.getByLabel('Goal name').fill('Read more');
  const text = 'Twenty four books this year, a little every evening';
  await dash.getByLabel('Description (optional)').click();
  await dash.keyboard.type(text, { delay: 80 }); // about 4 seconds: the page behind ticks every second
  await expect(dash.getByLabel('Description (optional)')).toHaveValue(text);
  await expect(dash.getByLabel('Goal name')).toHaveValue('Read more');
  await app.close();
});
