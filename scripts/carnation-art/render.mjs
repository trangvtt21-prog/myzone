// Renders the Carnation Garden illustrations (theme id "classic") to transparent WebP files.
//   node scripts/carnation-art/render.mjs [asset-name ...]
// Output: src/renderer/src/assets/carnation/*.webp (committed, so a normal
// build never needs this script; run it only after changing the drawings).
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { resetDefs, takeDefs } from '../sunflower-art/botanical.mjs';
import { ASSETS } from './scenes.mjs';

const out = path.resolve(import.meta.dirname, '../../src/renderer/src/assets/carnation');
fs.mkdirSync(out, { recursive: true });
const only = process.argv.slice(2);
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
const page = await browser.newPage();
for (const [name, { w, h, scale = 3, q = 0.88, draw }] of Object.entries(ASSETS)) {
  if (only.length && !only.includes(name)) continue;
  resetDefs();
  const body = draw();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w * scale}" height="${h * scale}" viewBox="0 0 ${w} ${h}"><defs>${takeDefs()}</defs>${body}</svg>`;
  const url = await page.evaluate(async ({ svg, W, H, q }) => {
    const img = new Image();
    img.src = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    await img.decode();
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    c.getContext('2d').drawImage(img, 0, 0, W, H);
    return c.toDataURL('image/webp', q);
  }, { svg, W: Math.round(w * scale), H: Math.round(h * scale), q });
  const buf = Buffer.from(url.split(',')[1], 'base64');
  fs.writeFileSync(path.join(out, `${name}.webp`), buf);
  console.log(`${name}.webp`, `${Math.round(buf.length / 1024)} KB`);
}
await browser.close();
