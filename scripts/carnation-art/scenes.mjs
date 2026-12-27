// Every illustration of the Carnation Garden look, in CSS pixels.
import { blade, blot, bow, branch, bud, carnation, grown, loosePetal, SAGE, sideCarnation, sparkle, stem, wash } from './watercolor.mjs';

// Home banner: a big loose bunch on the left, one tall stem on the right.
const bannerLeft = () => `
  ${wash(branch([[62, 240], [74, 200], [84, 170], [78, 138]], { n: 4, len: 26 }) + branch([[176, 90], [172, 66], [166, 46], [168, 26]], { n: 3, len: 26, from: 0.45 }), { seed: 2, op: 0.85 })}
  ${wash(grown([46, 244], 34, 124, 34, { rot: -4, seed: 5, tone: 'blush', w: 3.2, nodes: [[0.3, 48, 30]] }), { seed: 4 })}
  ${wash(grown([118, 244], 222, 78, 42, { rot: 34, seed: 12, w: 3.6, nodes: [[0.62, 40, 44]] }), { seed: 6 })}
  ${wash(stem([[88, 246], [94, 222], [104, 206], [114, 188]], { w: 4.2 }) + stem([[150, 244], [180, 224], [208, 214], [236, 206]], { w: 3 }) + blade(172, 228, 62, -34, { bend: -0.12, width: 0.15 }) + blade(94, 240, 84, -14, { bend: -0.16, width: 0.14 }) + blade(52, 242, 74, -44, { bend: -0.12, width: 0.16, tone: 'deep' }) + blade(40, 244, 52, -150, { bend: 0.2, width: 0.17, tone: 'deep' }), { seed: 9 })}
  ${wash(sideCarnation(252, 202, 40, { rot: 74, seed: 15, tone: 'blush' }), { seed: 14 })}
  ${wash(carnation(146, 122, 65, { rot: 10, seed: 27, cup: 30 }), { seed: 21 })}
  ${wash(loosePetal(286, 92, 18, 58, { seed: 3 }) + loosePetal(74, 40, 13, -30, { seed: 6 }) + loosePetal(322, 200, 12, 110, { seed: 8 }) + sparkle(262, 122, 7) + sparkle(112, 28, 6) + sparkle(312, 46, 8), { seed: 12, wobble: 0.8 })}`;

const bannerRight = () => `
  ${wash(branch([[128, 240], [112, 170], [104, 110], [120, 40]], { n: 5, len: 24, from: 0.4 }), { seed: 3, op: 0.85 })}
  ${wash(grown([150, 244], 104, 120, 46, { rot: -30, seed: 21, tone: 'blush', w: 3.6, nodes: [[0.36, 52, 34], [0.68, 34, 40]] }) + grown([146, 244], 66, 206, 28, { rot: -62, seed: 6, isBud: true, w: 2.4 }) + blade(152, 242, 92, -72, { bend: 0.1, width: 0.13 }) + blade(150, 242, 66, -44, { bend: -0.1, width: 0.16, tone: 'deep' }) + blade(144, 243, 70, -152, { bend: 0.16, width: 0.14, tone: 'deep' }), { seed: 9 })}
  ${wash(loosePetal(24, 60, 17, 70, { seed: 4 }) + loosePetal(30, 172, 12, -50, { seed: 9 }) + loosePetal(140, 26, 12, 24, { seed: 2 }) + sparkle(52, 28, 7) + sparkle(18, 122, 6) + sparkle(166, 66, 6), { seed: 12, wobble: 0.8 })}`;

const sidebar = () => `
  ${wash(branch([[34, 186], [22, 150], [18, 120], [26, 84]], { n: 4, len: 20, from: 0.4 }), { seed: 3, op: 0.8 })}
  ${wash(grown([30, 190], 62, 62, 25, { rot: 30, seed: 12, tone: 'blush', nodes: [[0.66, 24, 40]] }), { seed: 7 })}
  ${wash(stem([[36, 190], [44, 176], [58, 162], [70, 154]], { w: 3 }) + blade(36, 188, 92, -8, { bend: 0.14, width: 0.12 }) + blade(38, 188, 60, -34, { bend: -0.12, width: 0.14 }) + blade(32, 188, 46, -122, { bend: 0.14, width: 0.17, tone: 'deep' }) + carnation(96, 122, 42, { rot: 8, seed: 27, cup: 38 }), { seed: 9 })}
  ${wash(grown([42, 190], 172, 164, 20, { rot: 40, seed: 5, isBud: true, w: 1.8, tone: 'blush' }), { seed: 8 })}
  ${wash(loosePetal(140, 40, 15, 60, { seed: 4 }) + loosePetal(186, 96, 13, 110, { seed: 9 }) + loosePetal(206, 142, 14, 40, { seed: 2 }) + sparkle(166, 66, 5) + sparkle(204, 52, 6) + sparkle(20, 42, 5), { seed: 12, wobble: 0.8 })}`;

const flowerStem = () => wash(grown([22, 78], 25, 36, 20, { rot: 5, seed: 7, w: 2, nodes: [[0.35, 20]] }), { seed: 3, wobble: 0.6 });
const flower = () => wash(grown([30, 64], 32, 39, 27, { rot: 6, seed: 7, w: 3, nodes: [[0.2, 24, 62]] }), { seed: 5, wobble: 0.6 });
const sprig = () => wash(grown([26, 78], 21, 32, 15, { rot: -8, seed: 9, w: 1.8, tone: 'blush', nodes: [[0.35, 20, 34]] }) + grown([27, 78], 37, 48, 12, { rot: 22, seed: 4, isBud: true, w: 1.4 }), { seed: 5, wobble: 0.6 });
// One stem leaning in from the lower right corner of a card.
const corner = () => `${wash(grown([112, 108], 74, 52, 27, { rot: -24, seed: 13, tone: 'blush', w: 2.4, nodes: [[0.45, 26, 40]] }) + grown([110, 108], 46, 92, 17, { rot: -58, seed: 4, isBud: true, w: 1.7 }) + blade(114, 106, 58, -82, { bend: 0.08, width: 0.15 }) + blade(110, 107, 40, -150, { bend: 0.14, width: 0.16, tone: 'deep' }), { seed: 4, wobble: 0.9 })}
  ${wash(loosePetal(16, 66, 11, 60, { seed: 4 }) + sparkle(30, 34, 5), { seed: 6, wobble: 0.6 })}`;

// ---------- Empty states ----------
const ground = (w = 58) => blot(90, 138, w, 9, '#EADBCF', 0.55);
const paper = (x, y, w, h, rot = 0) => `<g transform="rotate(${rot} ${x + w / 2} ${y + h / 2})"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="7" fill="#FFFCF8" stroke="#E4D2C6" stroke-width="1.6"/></g>`;
const line = (d, c = '#E3D3C8', w = 2.4) => `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
const tick = (x, y) => line(`M${x} ${y} l4.5 5 l9 -11`, SAGE.deep.base, 3);
const pot = (cx, y, w = 50, h = 40) => `<path d="M${cx - w / 2} ${y} h${w} l${-w * 0.13} ${h} q${-w * 0.02} 4 ${-w * 0.1} 4 h${-w * 0.54} q${-w * 0.08} 0 ${-w * 0.1} -4z" fill="#FBF0E8" stroke="#E2CDBF" stroke-width="1.5"/><rect x="${cx - w / 2 - 4}" y="${y - 7}" width="${w + 8}" height="11" rx="5" fill="#FFF8F2" stroke="#E2CDBF" stroke-width="1.5"/><path d="M${cx - w * 0.26} ${y + 14} q${w * 0.26} 9 ${w * 0.52} 0" fill="none" stroke="#F0BFC7" stroke-width="2.4" opacity="0.8" stroke-linecap="round"/>`;

const emptyGoals = () => ground() + wash(stem([[90, 96], [90, 76], [86, 56], [88, 42]], { w: 2.6, nodes: [[0.35, 34]] }) + stem([[92, 96], [106, 80], [118, 70], [124, 58]], { w: 2, nodes: [[0.5, 22]] }) + stem([[88, 96], [74, 84], [62, 74], [56, 62]], { w: 2, nodes: [[0.5, 22]] }) + bud(124, 60, 22, { rot: 22, seed: 5, tone: 'blush' }) + bud(56, 64, 20, { rot: -26, seed: 8 }), { seed: 4 }) + wash(sideCarnation(88, 43, 32, { seed: 9 }), { seed: 6 }) + wash(pot(90, 96), { seed: 8, wobble: 1, fade: 0.2 });
const emptyTasks = () => ground() + wash(branch([[128, 132], [150, 106], [152, 76], [144, 48]], { n: 6, len: 18 }), { seed: 3, op: 0.85 }) + wash(paper(48, 26, 76, 106) + `<rect x="68" y="18" width="36" height="14" rx="6" fill="#E8EFE3" stroke="#B9CCAF" stroke-width="1.6"/>${tick(59, 52)}${line('M82 52 h28')}${tick(59, 74)}${line('M82 74 h22')}<circle cx="66" cy="96" r="5" fill="none" stroke="#F0BFC7" stroke-width="2.2"/>${line('M82 96 h26')}`, { seed: 5, wobble: 1, fade: 0.1 }) + wash(carnation(128, 112, 25, { seed: 14 }), { seed: 7 });
const emptyHabits = () => ground(70) + [[38, 0.7], [90, 0.85], [142, 1]].map(([x, k], i) => wash([
  blade(x, 106, 20, -60, { bend: 0.2, width: 0.2 }) + blade(x, 106, 20, -120, { bend: -0.2, width: 0.2 }),
  stem([[x, 104], [x, 88], [x - 2, 78], [x, 66]], { w: 2, nodes: [[0.4, 24]] }) + bud(x, 68, 24, { seed: 3 }),
  stem([[x, 104], [x + 2, 84], [x - 2, 66], [x, 50]], { w: 2.2, nodes: [[0.25, 28], [0.6, 20]] }) + sideCarnation(x, 50, 25, { seed: 6 }),
][i] + pot(x, 106, 32 + k * 4, 26), { seed: 4 + i, wobble: 1 })).join('');
const emptyNotes = () => ground(66) + wash(`<path d="M90 56 C 70 42 40 42 22 50 V 126 C 42 118 70 120 90 132 C 110 120 138 118 158 126 V 50 C 140 42 110 42 90 56Z" fill="#FFFCF8" stroke="#E2CDBF" stroke-width="1.8"/><path d="M90 56 V132" stroke="#E2CDBF" stroke-width="1.4"/>${line('M36 66 q20 -5 40 3 M36 80 q20 -5 40 3 M36 94 q16 -4 28 1')}${line('M106 108 q18 -8 38 -5')}`, { seed: 5, wobble: 1, fade: 0.1 }) + wash(stem([[106, 116], [116, 100], [124, 88], [130, 72]], { w: 2, nodes: [[0.4, 24]] }) + sideCarnation(130, 72, 25, { rot: 16, seed: 11 }), { seed: 9 }) + wash(bud(70, 118, 22, { rot: -60, seed: 4, tone: 'blush' }), { seed: 3 });
const emptyCountdown = () => ground(50) + wash(`<rect x="56" y="18" width="68" height="11" rx="5.5" fill="#F1DFD3" stroke="#DCC3B4" stroke-width="1.4"/><rect x="56" y="123" width="68" height="11" rx="5.5" fill="#F1DFD3" stroke="#DCC3B4" stroke-width="1.4"/><path d="M66 29 h48 c0 28 -19 34 -19 47 s19 19 19 47 h-48 c0 -28 19 -34 19 -47 s-19 -19 -19 -47z" fill="#FFFDFB" stroke="#E2CDBF" stroke-width="1.8"/><path d="M71 45 q19 -6 38 0 c-3 12 -13 18 -19 28 c-6 -10 -16 -16 -19 -28z" fill="#F7CFD5"/><path d="M69 121 c2 -12 13 -17 21 -23 c8 6 19 11 21 23z" fill="#F0BFC7"/>${line('M90 74 v20', '#EBA7B2', 1.8)}`, { seed: 5, wobble: 1, fade: 0.2 }) + wash(branch([[128, 134], [146, 116], [152, 94], [148, 72]], { n: 5, len: 17 }), { seed: 3, op: 0.85 }) + wash(carnation(130, 118, 21, { seed: 19, tone: 'blush' }) + loosePetal(44, 130, 15, -70, { seed: 4 }) + loosePetal(58, 136, 11, 30, { seed: 7, tone: 'fresh' }), { seed: 7 });
const emptyStats = () => ground(72) + [[34, 104, 17], [66, 86, 19], [102, 64, 22], [142, 42, 26]].map(([x, y, R], i) => wash(stem([[x, 138], [x + 2, 138 - (138 - y) * 0.4], [x - 2, y + 16], [x, y + 2]], { w: 2.2, nodes: [[0.35, 16 + i * 5]] }) + sideCarnation(x, y, R, { seed: 4 + i * 5, tone: ['cream', 'blush', 'blush', 'fresh'][i] }), { seed: 4 + i })).join('') + wash(line('M14 139 H166', '#D9C6B9', 2), { seed: 3 });

// ---------- Growth pages ----------
/** A letter with a carnation tucked in: Monthly Reflection. */
const reflection = () => `${wash(branch([[150, 128], [176, 100], [184, 70], [176, 34]], { n: 7, len: 20 }), { seed: 2, op: 0.85 })}
  ${wash(paper(30, 34, 96, 96, -7) + `<g transform="rotate(-7 78 82)">${line('M46 58 h60 M46 73 h54 M46 88 h60 M46 103 h36')}</g>`, { seed: 4, wobble: 1, fade: 0.1 })}
  ${wash(stem([[104, 138], [122, 112], [136, 92], [142, 72]], { w: 2.4, nodes: [[0.35, 38], [0.7, 22]] }) + stem([[100, 138], [92, 120], [86, 108], [78, 98]], { w: 1.8 }) + bud(79, 100, 22, { rot: -30, seed: 5, tone: 'blush' }) + sideCarnation(142, 72, 34, { rot: 10, seed: 22 }), { seed: 6 })}
  ${wash(carnation(112, 118, 25, { seed: 33, tone: 'blush' }), { seed: 8 })}`;
/** An open wreath: My Year in Review. */
const wreath = () => {
  let s = '';
  const at = (a, r = 62) => [90 + Math.cos((a * Math.PI) / 180) * r, 90 + Math.sin((a * Math.PI) / 180) * r];
  const arc = (a, b) => { const k = ((b - a) * Math.PI) / 180, h = (4 / 3) * Math.tan(k / 4) * 62; const [x0, y0] = at(a), [x3, y3] = at(b); const ra = (a * Math.PI) / 180, rb = (b * Math.PI) / 180; return [[x0, y0], [x0 - Math.sin(ra) * h, y0 + Math.cos(ra) * h], [x3 + Math.sin(rb) * h, y3 - Math.cos(rb) * h], [x3, y3]].map((p) => p.map((v) => +v.toFixed(2))); };
  s += wash(branch(arc(95, 185), { n: 9, len: 21, from: 0.05 }) + branch(arc(185, 268), { n: 9, len: 19, from: 0.05 }) + branch(arc(85, -5), { n: 9, len: 21, from: 0.05 }) + branch(arc(-5, -80), { n: 8, len: 19, from: 0.05 }), { seed: 3, op: 0.9 });
  const [bx, by] = at(200), [dx, dy] = at(-22);
  s += wash(bud(bx, by, 20, { rot: -10, seed: 4 }) + bud(dx, dy, 20, { rot: 14, seed: 9, tone: 'blush' }), { seed: 5 });
  s += wash(blade(90, 150, 46, -14, { bend: -0.2 }) + blade(90, 150, 46, -166, { bend: 0.2 }), { seed: 6 });
  s += wash(carnation(52, 142, 22, { seed: 12, tone: 'blush' }) + carnation(130, 141, 21, { seed: 17, tone: 'cream' }), { seed: 7 }) + wash(carnation(91, 148, 29, { seed: 27 }), { seed: 8 });
  return s;
};

const E = { w: 180, h: 150, scale: 2.4 };
export const ASSETS = {
  'banner-right': { w: 180, h: 236, scale: 2.6, draw: bannerRight },
  'banner-left': { w: 340, h: 236, scale: 2.6, draw: bannerLeft },
  sidebar: { w: 232, h: 188, scale: 2.4, draw: sidebar },
  flower: { w: 64, h: 64, scale: 3, draw: flower },
  'flower-stem': { w: 48, h: 80, scale: 3, draw: flowerStem },
  sprig: { w: 48, h: 78, scale: 3, draw: sprig },
  corner: { w: 124, h: 104, scale: 2.6, draw: corner },
  'empty-goals': { ...E, draw: emptyGoals },
  'empty-tasks': { ...E, draw: emptyTasks },
  'empty-habits': { ...E, draw: emptyHabits },
  'empty-notes': { ...E, draw: emptyNotes },
  'empty-countdown': { ...E, draw: emptyCountdown },
  'empty-stats': { ...E, draw: emptyStats },
  reflection: { w: 210, h: 146, scale: 2.4, draw: reflection },
  wreath: { w: 180, h: 180, scale: 2.4, draw: wreath },
};
