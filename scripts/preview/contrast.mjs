// Checks the text colours of both themes against the surfaces they sit on (WCAG AA, 4.5:1).
//   node scripts/preview/contrast.mjs
import fs from 'node:fs';
const css = fs.readFileSync('src/renderer/src/theme/global.css', 'utf8');
const block = (sel) => { const i = css.indexOf(sel); return Object.fromEntries([...css.slice(i, css.indexOf('\n}', i)).matchAll(/--([\w-]+):\s*(#[0-9a-f]{6}|rgba?\([^)]*\))/g)].map((m) => [m[1], m[2]])); };
const light = block(':root {'), dark = { ...light, ...block(":root[data-theme='dark'] {") };
const rgba = (c) => (c[0] === '#' ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)).concat(1) : c.match(/[\d.]+/g).map(Number));
const over = (c, b) => { const [r, g, bl, a = 1] = rgba(c); const B = Array.isArray(b) ? b : rgba(b); return [r, g, bl].map((v, i) => v * a + B[i] * (1 - a)); };
const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const pairs = [];
for (const t of ['text', 'text-soft', 'muted']) for (const s of ['bg', 'bg-end', 'bg-2', 'surface', 'surface-2', 'surface-3', 'elevated', 'field']) pairs.push([t, s]);
for (const s of ['bg', 'surface', 'primary-soft', 'surface-3']) pairs.push(['primary-ink', s]);
pairs.push(['on-primary', 'primary'], ['on-primary', 'primary-strong'], ['text', 'nav-on'], ['danger', 'surface'], ['danger', 'surface-2'], ['danger', 'danger-soft'], ['on-danger', 'danger']);
for (const c of ['pink', 'lavender', 'blue', 'mint', 'cream', 'peach']) pairs.push([`c-${c}-ink`, `c-${c}-soft`], [`c-${c}-ink`, 'surface']);
let bad = 0;
for (const [name, t] of [['light', light], ['dark', dark]]) {
  let min = [99];
  for (const [f, b] of pairs) {
    const back = over(t[b], t.surface), r = ratio(over(t[f], back), back);
    if (r < min[0]) min = [r, f, b];
    if (r < 4.5) { bad++; console.log(`${name}: ${f} on ${b} is ${r.toFixed(2)}`); }
  }
  console.log(`${name}: ${pairs.length} pairs, lowest ${min[0].toFixed(2)} (${min[1]} on ${min[2]})`);
}
process.exit(bad ? 1 : 0);
