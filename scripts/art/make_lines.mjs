// Draws Myzone's fine line art (star charts, compass, armillary sphere...) as one-colour
// SVG files. The stylesheet uses them as masks, so each theme tints them with its own token.
// Run: node scripts/art/make_lines.mjs   Outputs to src/renderer/src/assets/sky.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src/renderer/src/assets/sky');
fs.mkdirSync(out, { recursive: true });
const n = (v) => String(Math.round(v * 10) / 10);
const at = (cx, cy, r, deg) => { const a = (deg * Math.PI) / 180; return `${n(cx + r * Math.cos(a))} ${n(cy + r * Math.sin(a))}`; };
const circle = (cx, cy, r, extra = '') => `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}"${extra}/>`;
const dot = (cx, cy, r) => circle(cx, cy, r, ' fill="#000" stroke="none"');
const star = (x, y, r) => `<path fill="#000" stroke="none" d="M${n(x)} ${n(y - r)}Q${n(x + r * 0.12)} ${n(y - r * 0.12)} ${n(x + r)} ${n(y)}Q${n(x + r * 0.12)} ${n(y + r * 0.12)} ${n(x)} ${n(y + r)}Q${n(x - r * 0.12)} ${n(y + r * 0.12)} ${n(x - r)} ${n(y)}Q${n(x - r * 0.12)} ${n(y - r * 0.12)} ${n(x)} ${n(y - r)}z"/>`;
const ticks = (cx, cy, r, len, count, big = 0) => `<path d="${Array.from({ length: count }, (_, i) => `M${at(cx, cy, r, (i * 360) / count)}L${at(cx, cy, r + (big && i % big === 0 ? len * 2 : len), (i * 360) / count)}`).join('')}"/>`;
const rays = (cx, cy, r0, r1, count) => `<path d="${Array.from({ length: count }, (_, i) => `M${at(cx, cy, r0, (i * 360) / count)}L${at(cx, cy, r1, (i * 360) / count)}`).join('')}"/>`;
const save = (name, w, h, body, width = 1) => fs.writeFileSync(path.join(out, `${name}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" fill="none" stroke="#000" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round">${/^(chart|figures|compass)$/.test(name) ? '<style>*{vector-effect:non-scaling-stroke}</style>' : ''}${body}</svg>\n`);

// Card corner: the frame turns inwards around a small four-point star. Other corners are mirrored.
const corner = (sx, sy) => `<g transform="translate(${sx < 0 ? 26 : 0} ${sy < 0 ? 26 : 0}) scale(${sx} ${sy})"><path d="M.5 26v-8A17.500 17.500 0 0 0 18 .5h8"/>${star(5.5, 5.5, 5)}</g>`;
for (const [name, sx, sy] of [['corner-tl', 1, 1], ['corner-tr', -1, 1], ['corner-bl', 1, -1], ['corner-br', -1, -1]]) save(name, 26, 26, corner(sx, sy));

// Star chart seen from its pole.
save('chart', 400, 400, [40, 80, 124, 168].map((r) => circle(200, 200, r)).join('') + circle(200, 200, 190) + rays(200, 200, 40, 190, 12)
  + ticks(200, 200, 190, 4, 72, 6) + circle(232, 176, 104, ' stroke-dasharray="1 5"'), 0.9);

// Compass rose.
const rose = [0, 90, 180, 270].map((d) => `<path d="M${at(150, 150, 82, d - 90)}L${at(150, 150, 15, d - 45)}L150 150z"/><path fill="#000" fill-opacity=".45" d="M${at(150, 150, 82, d - 90)}L${at(150, 150, 15, d - 135)}L150 150z"/>`).join('')
  + [45, 135, 225, 315].map((d) => `<path d="M${at(150, 150, 50, d)}L${at(150, 150, 13, d + 45)}M${at(150, 150, 50, d)}L${at(150, 150, 13, d - 45)}"/>`).join('');
const letters = '<path d="M145.500 53v-12l9 12v-12M253 143h-8v13h8M245 149.500h6M154.500 246q-9-4-9 1t9 5q0 6-9 2M42 143l3.500 13l4-10l4 10l3.500-13" stroke-width="1.500"/>';
save('compass', 300, 300, rose + letters + circle(150, 150, 60) + circle(150, 150, 88) + circle(150, 150, 120) + circle(150, 150, 128) + ticks(150, 150, 120, 4, 72, 6) + circle(150, 150, 146, ' stroke-dasharray="1 6"'), 1);

// Armillary sphere on its stand.
save('armillary', 120, 150, `${circle(60, 54, 44)}${circle(60, 54, 40)}<ellipse cx="60" cy="54" rx="42" ry="13" transform="rotate(-24 60 54)"/><ellipse cx="60" cy="54" rx="42" ry="17" transform="rotate(-24 60 54)"/><ellipse cx="60" cy="54" rx="14" ry="42" transform="rotate(24 60 54)"/><ellipse cx="60" cy="54" rx="26" ry="42" transform="rotate(24 60 54)"/><path d="M38 7l44 94"/>${circle(60, 54, 7, ' fill="#000" fill-opacity=".55"')}<path d="M24 82a46 46 0 0 0 72 0M60 100v18M53 118h14M50 124h20l5 12H45zM38 143h44M42 136l-4 7M78 136l4 7"/>${star(98, 12, 7)}`, 1.7);

// Telescope on a tripod, as an outline.
save('telescope', 140, 130, `<g transform="rotate(-28 70 52)"><rect x="34" y="42" width="58" height="20" rx="2"/><rect x="92" y="38" width="26" height="28" rx="3"/><path d="M34 46h-14v12h14M20 48h-7v8h7M98 38v28M50 42v20"/></g><path d="M70 64v10M62 74h16M66 74l-24 48M74 74l24 48M70 74v44M52 102h36"/>${star(22, 20, 8)}${star(120, 88, 5)}`, 1.8);

// Ringed planet.
save('saturn', 180, 120, `<g transform="rotate(-18 90 60)">${circle(90, 60, 34)}<path d="M57 52q33 9 66 0M58 70q32 8 64 0"/><path d="M57 50C28 54 12 62 14 68c3 9 40 11 76 6s78-19 76-28c-1-6-18-8-44-5"/><path d="M58 58c-20 3-31 7-30 10 2 5 32 5 62 1s63-13 62-19c-1-3-12-4-29-2"/></g>${star(158, 100, 7)}${star(24, 22, 6)}`, 1.5);

// Planets on nested orbits, entering from the top right corner.
save('orbits', 200, 160, `${[50, 88, 126].map((r) => circle(200, 0, r)).join('')}${circle(200, 0, 146, ' stroke-dasharray="1 5"')}${circle(155, 22, 7, ' fill="#000" fill-opacity=".45"')}${circle(142, 66, 11, ' fill="#000" fill-opacity=".35"')}<path d="M124 72q18 2 36-12"/>${circle(80, 40, 6, ' fill="#000" fill-opacity=".6"')}${circle(170, 122, 8, ' fill="#000" fill-opacity=".3"')}${star(96, 96, 6)}`, 1.3);

// Lunar phases on an arc.
const lit = (x, y, r, side) => circle(x, y, r) + `<path fill="#000" fill-opacity=".55" stroke="none" d="M${x} ${y - r}A${r} ${r} 0 0 ${side} ${x} ${y + r}A${n(r * 1.3)} ${n(r * 1.3)} 0 0 ${1 - side} ${x} ${y - r}z"/>`;
save('phases', 200, 100, `<path d="M14 92A110 110 0 0 1 186 92" stroke-dasharray="1 5"/>${lit(20, 82, 8, 1)}${lit(52, 52, 10, 1)}${circle(100, 40, 14, ' fill="#000" fill-opacity=".5"')}${lit(148, 52, 10, 0)}${lit(180, 82, 8, 0)}`, 1.4);

// A few linked stars for wide empty spaces: Leo, Orion and the Swan.
const figure = (dots, lines) => `<path d="${lines.map(([a, b]) => `M${dots[a].slice(0, 2).join(' ')}L${dots[b].slice(0, 2).join(' ')}`).join('')}" stroke-opacity=".7"/>${dots.map(([x, y, r = 2.2]) => dot(x, y, r)).join('')}`;
save('figures', 320, 170, figure([[8, 72], [44, 58, 3], [92, 48], [128, 20, 3], [136, 46], [104, 74, 3.2], [58, 80], [40, 104], [90, 110], [122, 122]], [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 1], [6, 7], [5, 8], [8, 9]])
  + figure([[196, 18], [236, 30, 3], [204, 62], [226, 70, 3], [246, 78], [200, 118], [248, 134, 3.4], [280, 42], [306, 24]], [[0, 2], [1, 4], [2, 3], [3, 4], [2, 5], [4, 6], [5, 6], [0, 1], [1, 7], [7, 8]]) + star(296, 110, 9) + star(160, 146, 5), 1.1);

// Telescope and hill, one solid shape for the greeting banner.
fs.writeFileSync(path.join(out, 'hill.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 170"><path d="M0 170q46-6 84-24 40-19 88-21 60-3 110-20 60-20 138-24v89z"/><g transform="translate(108 4)"><g transform="rotate(-32 52 52)"><path d="M22 44h52v17H22zM76 40h30v25H76zM8 47h12v11H8zM0 49h6v7H0z"/><path d="M40 38h18v4H40z"/></g><path d="M49 60h9v14h-9zM46 72h15v6H46zM48 78l-24 50 4 2 26-50zM54 78l27 46 4-2-25-46zM51.500 78h4v48h-4zM36 104h34v2.500H36z"/></g></svg>\n`);
console.log(fs.readdirSync(out).map((f) => `${f} ${fs.statSync(path.join(out, f)).size}`).join('\n'));
