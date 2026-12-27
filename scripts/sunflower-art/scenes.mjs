// Every illustration used by the Sunflower Daylight theme, in CSS pixels.
import { bloom, blur, bud, cloud, leaf, linear, paint, petal, radial, rng, sprig, stem, sunflower, twinkle } from './botanical.mjs';

const rect = (w, h, fill, extra = '') => `<rect width="${w}" height="${h}" fill="${fill}" ${extra}/>`;

/** Leafy undergrowth along the bottom edge. */
function hedge(x0, x1, y, size, seed, tones = ['deep', 'mid', 'soft']) {
  const r = rng(seed);
  let s = '';
  for (let x = x0; x < x1; x += size * 0.42) {
    s += leaf(x + r() * size * 0.3, y + r() * size * 0.25, size * (0.8 + r() * 0.5), -90 + (r() - 0.5) * 110, { tone: tones[Math.floor(r() * tones.length)], width: 0.6 });
  }
  return s;
}

function fence(x, y) {
  const wood = linear([[0, '#FFF3DB'], [1, '#EBCF9F']]);
  const p = (px, py, h, w = 17) => `<rect x="${px}" y="${py}" width="${w}" height="${h}" rx="4" fill="url(#${wood})" stroke="#D8B47E" stroke-width="1"/><path d="M${px + 5} ${py + 8} v${h - 14} M${px + 11} ${py + 14} v${h - 24}" stroke="#CFA36A" stroke-width="0.8" opacity="0.6"/>`;
  const rail = (d) => `<path d="${d}" fill="url(#${wood})" stroke="#D8B47E" stroke-width="1"/>`;
  return `<g transform="translate(${x} ${y})">
    ${rail('M-90 65 L22 42 L22 54 L-90 76Z')}${rail('M20 46 L78 32 L78 44 L20 57Z')}${rail('M78 6 L170 -6 L170 6 L78 19Z')}${rail('M78 36 L170 24 L170 36 L78 48Z')}
    ${p(14, 30, 70)}${p(76, -12, 112, 19)}${p(132, -4, 104)}</g>`;
}

function banner(night) {
  const W = 860, H = 250;
  const sky = night
    ? linear([[0, '#38433F'], [0.55, '#4B5544'], [1, '#6E6546']])
    : linear([[0, '#C9E0F1'], [0.45, '#E4EFF2'], [0.8, '#FFF6DE'], [1, '#FFF3CF']]);
  const c = night ? { top: '#77775A', base: '#575C45' } : { top: '#FFFFFF', base: '#FFF3D9' };
  const c2 = night ? { top: '#666B52', base: '#4F5642' } : { top: '#FFFDF6', base: '#FFF0CF' };
  const glow = radial(night ? [[0, '#F4DFA0', 0.55], [1, '#F4DFA0', 0]] : [[0, '#FFF9DC', 1], [0.35, '#FFEFB8', 0.8], [1, '#FFEFB8', 0]]);
  const bow = (r, col) => `<circle cx="610" cy="345" r="${r}" fill="none" stroke="${col}" stroke-width="9" opacity="0.62"/>`;
  const flowers = `
    ${stem([[688, 260], [684, 210], [672, 170], [668, 120]], { w: 8, leaves: [{ t: 0.3, side: 1, len: 78, width: 0.66, tone: 'deep', spread: 62 }, { t: 0.42, side: -1, len: 62, width: 0.62, spread: 54 }] })}
    ${stem([[610, 262], [604, 235], [588, 215], [574, 190]], { w: 7, leaves: [{ t: 0.35, side: 1, len: 60, width: 0.66, tone: 'mid', spread: 44 }] })}
    ${stem([[712, 262], [735, 200], [752, 150], [782, 60]], { w: 4, leaves: [{ t: 0.3, side: 1, len: 92, width: 0.62, tone: 'deep', spread: 44 }, { t: 0.5, side: 1, len: 78, width: 0.52, spread: 40 }, { t: 0.62, side: -1, len: 34, tone: 'soft' }, { t: 0.72, side: 1, len: 54, tone: 'soft', width: 0.5 }, { t: 0.84, side: -1, len: 28, tone: 'soft' }, { t: 0.88, side: 1, len: 22, tone: 'soft' }, { t: 1, side: 0, len: 32, tone: 'soft' }] })}
    ${stem([[556, 262], [545, 215], [532, 175], [512, 118]], { w: 3.6, leaves: [{ t: 0.3, side: -1, len: 64, width: 0.52, spread: 58 }, { t: 0.55, side: -1, len: 60, width: 0.5, tone: 'soft', spread: 62 }, { t: 0.78, side: 1, len: 28, tone: 'soft' }] })}
    ${stem([[482, 262], [470, 232], [456, 205], [440, 186]], { w: 2.6, leaves: [{ t: 0.4, side: 1, len: 32, tone: 'mid' }, { t: 0.2, side: -1, len: 46, tone: 'deep', width: 0.56 }] })}
    ${bud(511, 114, 29, { rot: -8, seed: 4 })}${bud(438, 186, 17, { rot: -22, seed: 9 })}
    ${hedge(430, 780, 258, 50, 8)}
    ${leaf(640, 250, 66, -58, { width: 0.66, tone: 'soft' })}${leaf(742, 236, 84, -14, { width: 0.6, tone: 'deep' })}
    ${sunflower(574, 176, 62, { rot: -24, squash: 0.92, seed: 12 })}
    ${sunflower(664, 84, 74, { rot: -20, squash: 0.88, seed: 7, n: 19 })}`;
  const fade = linear([[0, '#fff', 0], [0.34, '#fff', 1], [1, '#fff', 1]], [0, 0, 1, 0]);
  return `<mask id="fade">${rect(W, H, `url(#${fade})`)}</mask><g mask="url(#fade)">${rect(W, H, `url(#${sky})`)}
    <circle cx="560" cy="60" r="230" fill="url(#${glow})" opacity="${night ? 0.55 : 0.85}"/>
    ${night ? twinkle(260, 46, 5, '#F3DC9A') + twinkle(330, 90, 3, '#F3DC9A') + twinkle(410, 34, 4, '#F3DC9A') + twinkle(210, 110, 3, '#F3DC9A') : `<g filter="url(#${blur(5)})">${bow(322, '#F6C9B4')}${bow(314, '#FBE6A8')}${bow(306, '#CFE0C0')}${bow(298, '#C2D3EA')}</g>${twinkle(236, 34, 4, '#FFFFFF')}${twinkle(350, 100, 3, '#FFFFFF', 0.8)}`}
    ${cloud(120, 70, [[0, 6, 9], [16, 0, 13], [34, 4, 10], [50, 8, 6]], { ...c, op: 0.7, soft: 1.6 })}
    ${cloud(220, 210, [[0, 20, 30], [34, -14, 32], [70, -36, 34], [104, -18, 30], [138, 8, 30], [170, 28, 30], [80, 24, 46]], { ...c, op: 0.94, soft: 1 })}
    ${cloud(420, 186, [[0, 34, 36], [44, -6, 34], [84, -46, 36], [120, -100, 46], [168, -78, 40], [212, -96, 36], [262, -60, 50], [320, -110, 60], [380, -70, 80], [140, -10, 70], [250, 20, 80], [350, 20, 90]], { ...c2, op: 0.92, soft: 1 })}
    ${cloud(30, 252, [[0, 0, 30], [44, -12, 32], [90, 0, 28], [130, 6, 24], [180, 8, 26]], { ...c, op: 0.75, soft: 1.6 })}
    <g opacity="0.75" filter="url(#${blur(1)})">${hedge(236, 460, 262, 30, 21, ['pale', 'soft'])}${hedge(690, 870, 240, 44, 5, ['pale', 'soft'])}</g>
    ${paint(fence(330, 172), { grain: 0.2 })}
    ${paint(hedge(232, 330, 258, 26, 33, ['pale', 'soft']), { seed: 8 })}${bloom(400, 232, 17, 0.9)}${bloom(818, 156, 20, 0.75)}${bloom(842, 186, 15, 0.65)}${bloom(300, 240, 9, 0.6)}
    ${paint(flowers, { seed: 6 })}
    ${cloud(792, 238, [[-10, 24, 30], [18, 0, 28], [54, -14, 34], [84, 6, 40]], { ...c, soft: 0.7 })}
    ${paint(leaf(768, 205, 62, 28, { width: 0.5, tone: 'soft' }))}
    ${night ? rect(W, H, '#2B3326', 'opacity="0.3" style="mix-blend-mode:multiply"') : ''}</g>`;
}

function sidebarGarden(night) {
  const c = night ? { top: '#5E6A4C', base: '#4E5A40' } : { top: '#FFFBEC', base: '#FBEBC0' };
  return `${cloud(150, 118, [[0, 46, 26], [26, 22, 24], [54, 8, 24], [78, -20, 26], [108, -38, 30], [120, 10, 50], [70, 50, 50]], { ...c, op: 0.85 })}
    ${cloud(0, 170, [[0, 0, 22], [24, 10, 20], [-6, 26, 30]], { ...c, op: 0.6 })}
    ${bloom(24, 152, 9, 0.55)}${bloom(206, 176, 10, 0.75)}
    ${twinkle(214, 60, 4, '#F6E3A6', 0.9)}${twinkle(40, 74, 3, '#F6E3A6', 0.7)}
    ${paint(`${stem([[50, 222], [44, 180], [34, 140], [18, 102]], { w: 3, tone: 'mid', leaves: [{ t: 0.25, side: -1, len: 46, spread: 44, width: 0.56 }, { t: 0.42, side: 1, len: 34, tone: 'soft' }, { t: 0.6, side: -1, len: 34, tone: 'soft' }, { t: 0.78, side: 1, len: 32, tone: 'soft' }, { t: 1, side: 0, len: 28, tone: 'soft' }] })}
      ${stem([[186, 222], [200, 186], [212, 156], [218, 122]], { w: 3, tone: 'mid', leaves: [{ t: 0.25, side: 1, len: 44, spread: 46 }, { t: 0.45, side: -1, len: 36, tone: 'soft' }, { t: 0.66, side: 1, len: 32, tone: 'soft' }, { t: 0.8, side: -1, len: 28, tone: 'soft' }, { t: 1, side: 0, len: 26, tone: 'soft' }] })}
      ${stem([[112, 224], [112, 200], [110, 180], [110, 150]], { w: 7 })}
      ${leaf(108, 208, 62, 202, { width: 0.6, tone: 'deep' })}${leaf(114, 206, 62, -24, { width: 0.6, tone: 'deep' })}${leaf(110, 216, 56, 224, { width: 0.6 })}${leaf(118, 218, 54, -48, { width: 0.6 })}
      ${hedge(-4, 250, 224, 38, 14)}${bud(172, 178, 15, { rot: 22, seed: 5 })}
      ${sunflower(110, 138, 54, { rot: -14, squash: 0.92, seed: 3 })}`)}`;
}

const logo = () => `${twinkle(16, 30, 5, '#F6DF9B')}${twinkle(6, 54, 3, '#F6DF9B')}${twinkle(26, 12, 3, '#F6DF9B')}${twinkle(140, 24, 4, '#F6DF9B')}${twinkle(150, 48, 5, '#F6DF9B')}${twinkle(133, 8, 2.5, '#F6DF9B')}
  ${paint(`${stem([[80, 98], [80, 84], [79, 72], [79, 60]], { w: 4 })}${stem([[78, 96], [64, 90], [54, 82], [46, 70]], { w: 2.4, leaves: [{ t: 0.4, side: 1, len: 24 }] })}${stem([[82, 96], [98, 88], [108, 78], [116, 66]], { w: 2.2, tone: 'soft', leaves: [{ t: 0.4, side: -1, len: 24 }, { t: 0.7, side: 1, len: 26, tone: 'mid' }, { t: 1, side: 0, len: 22 }] })}
  ${leaf(74, 92, 36, 190, { tone: 'mid', width: 0.6 })}${leaf(86, 92, 36, -4, { tone: 'deep', width: 0.6 })}${leaf(78, 97, 26, 214, { tone: 'deep', width: 0.6 })}${leaf(84, 97, 26, -34, { tone: 'mid', width: 0.6 })}
  ${leaf(44, 72, 24, 196, { tone: 'soft' })}${bud(46, 70, 15, { rot: -26, seed: 2 })}
  ${sunflower(80, 42, 36, { rot: -12, squash: 0.94, seed: 5 })}`, { wobble: 0.7 })}`;

const empty = (draw) => ({ w: 180, h: 150, scale: 2.5, draw: () => `<ellipse cx="90" cy="138" rx="56" ry="7" fill="#B7C5A4" opacity="0.38"/>${paint(draw(), { wobble: 0.8 })}${twinkle(24, 32, 6)}${twinkle(158, 26, 4)}` });
const paper = (x, y, w, h, extra = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="9" fill="#FFFBEF" stroke="#D9BF8A" stroke-width="2" ${extra}/>`;

const pot = (x, y) => { const g = linear([[0, '#E3A574'], [1, '#BE7A4C']]); return `<path d="M${x - 24} ${y} h48 l-6 34 h-36z" fill="url(#${g})" stroke="#9A5E38" stroke-width="1.6"/><rect x="${x - 28}" y="${y - 9}" width="56" height="12" rx="4" fill="url(#${g})" stroke="#9A5E38" stroke-width="1.6"/>`; };
function wateringCan(x, y) {
  const g = linear([[0, '#B9C8A6'], [1, '#7F9168']]), l = '#55684A';
  return `<g transform="translate(${x} ${y})" stroke="${l}" stroke-width="1.8" stroke-linejoin="round"><path d="M48 14 C 76 2 78 44 48 42" fill="none" stroke-width="5"/><path d="M48 14 C 76 2 78 44 48 42" fill="none" stroke="#A7B892" stroke-width="2.4"/>
    <path d="M4 34 L-26 6 L-20 1 L6 18Z" fill="url(#${g})"/><path d="M-32 8 L-20 -5 L-15 0 L-26 13Z" fill="url(#${g})"/><path d="M4 4 h44 l4 48 h-52z" fill="url(#${g})"/><ellipse cx="26" cy="4" rx="22" ry="5" fill="#8FA077"/><path d="M3 20 h47" stroke="#E8AC35" stroke-width="3" opacity="0.85"/></g>
    <g fill="#A9C6DE"><path d="M${x - 36} ${y + 20} q4 7 0 9 q-4 -2 0 -9z"/><path d="M${x - 28} ${y + 28} q4 7 0 9 q-4 -2 0 -9z"/><path d="M${x - 42} ${y + 34} q4 7 0 9 q-4 -2 0 -9z"/></g>`;
}

export const ASSETS = {
  banner: { w: 860, h: 250, scale: 2.4, q: 0.86, draw: () => banner(false) },
  'banner-dark': { w: 860, h: 250, scale: 2.4, q: 0.84, draw: () => banner(true) },
  'sidebar-garden': { w: 244, h: 222, draw: () => sidebarGarden(false) },
  'sidebar-garden-dark': { w: 244, h: 222, draw: () => sidebarGarden(true) },
  logo: { w: 158, h: 102, draw: logo },
  flower: { w: 40, h: 40, scale: 4, draw: () => sunflower(20, 20, 18.5, { rot: -10, squash: 0.96, seed: 5, n: 15 }) },
  'flower-stem': { w: 40, h: 50, scale: 4, draw: () => `${stem([[20, 49], [20, 42], [20, 36], [20, 28]], { w: 2.4 })}${leaf(20, 46, 15, 206, { width: 0.6 })}${leaf(20, 46, 15, -26, { width: 0.6 })}${sunflower(20, 19, 17.5, { rot: -10, squash: 0.95, seed: 5, n: 15 })}` },
  petal: { w: 40, h: 28, scale: 3, draw: () => petal(4, 20, 32, -22) },
  // quiet card corners
  sprig: { w: 48, h: 70, draw: () => paint(sprig(24, 70, 66, 0.12, { tone: 'soft' }), { wobble: 0.6 }) },
  'sprig-pair': { w: 80, h: 70, draw: () => paint(`${sprig(26, 74, 44, -0.35, { tone: 'pale', n: 3 })}${sprig(48, 74, 70, 0.32, { tone: 'soft' })}`, { wobble: 0.6 }) },
  'corner-leaves': { w: 130, h: 80, draw: () => paint(`${sprig(24, 84, 40, -0.3, { tone: 'pale', n: 3 })}${sprig(58, 84, 52, 0.1, { tone: 'pale', n: 3 })}${stem([[84, 86], [92, 66], [100, 48], [114, 28]], { w: 2.6, leaves: [{ t: 0.2, side: 1, len: 44, tone: 'mid', width: 0.54 }, { t: 0.35, side: -1, len: 36, tone: 'soft' }, { t: 0.6, side: 1, len: 32, tone: 'soft' }, { t: 0.72, side: -1, len: 28, tone: 'soft' }, { t: 1, side: 0, len: 16, tone: 'soft' }] })}${leaf(76, 84, 40, -28, { tone: 'mid', width: 0.6 })}${leaf(98, 86, 38, -20, { tone: 'deep', width: 0.6 })}`) },
  'corner-flower': { w: 124, h: 118, draw: () => `${twinkle(104, 8, 4)}${paint(`${stem([[84, 122], [86, 100], [84, 80], [82, 60]], { w: 5 })}${stem([[60, 122], [50, 100], [40, 88], [32, 74]], { w: 2.4, leaves: [{ t: 0.45, side: 1, len: 26 }, { t: 0.3, side: -1, len: 28, tone: 'soft' }] })}${bud(31, 72, 14, { rot: -18, seed: 6 })}
    ${leaf(84, 108, 46, 200, { width: 0.6, tone: 'mid' })}${leaf(86, 104, 46, -24, { width: 0.6, tone: 'deep' })}${leaf(40, 119, 24, 200, { tone: 'soft', width: 0.6 })}${hedge(42, 124, 122, 24, 31, ['mid', 'soft', 'deep'])}${sunflower(80, 48, 38, { rot: -16, squash: 0.92, seed: 11 })}`)}` },
  'edge-flower': { w: 76, h: 176, draw: () => paint(`${stem([[10, 180], [14, 140], [12, 110], [16, 72]], { w: 4, leaves: [{ t: 0.3, side: 1, len: 40, width: 0.56, tone: 'mid' }, { t: 0.55, side: 1, len: 36, tone: 'soft' }] })}${stem([[22, 180], [34, 150], [38, 130], [46, 108]], { w: 2, tone: 'soft', leaves: [{ t: 0.3, side: 1, len: 28 }, { t: 0.6, side: -1, len: 24 }, { t: 0.75, side: 1, len: 24 }, { t: 1, side: 0, len: 20 }] })}${sprig(14, 60, 56, 0.12, { tone: 'soft', n: 3 })}${hedge(-6, 56, 180, 26, 17, ['mid', 'soft'])}${sunflower(12, 82, 34, { rot: 12, squash: 0.94, seed: 9 })}`) },
  'edge-bloom': { w: 46, h: 104, draw: () => paint(`${stem([[40, 104], [36, 84], [38, 60], [34, 34]], { w: 2.4, tone: 'mid', leaves: [{ t: 0.2, side: -1, len: 28, tone: 'soft' }, { t: 0.5, side: -1, len: 24 }] })}${sunflower(36, 36, 25, { rot: 14, squash: 0.94, seed: 13, n: 15 })}`, { wobble: 0.7 }) },
  // empty states
  'empty-habits': empty(() => `${stem([[56, 102], [56, 88], [54, 76], [55, 62]], { w: 3.4, leaves: [{ t: 0.5, side: -1, len: 24 }, { t: 0.6, side: 1, len: 24, tone: 'soft' }] })}${bud(55, 60, 18, { seed: 3 })}${pot(56, 104)}${wateringCan(106, 46)}`),
  'empty-goals': empty(() => `${stem([[90, 138], [92, 118], [88, 100], [90, 76]], { w: 6 })}${leaf(90, 126, 44, 206, { width: 0.6 })}${leaf(91, 122, 44, -28, { width: 0.6, tone: 'deep' })}${leaf(90, 136, 32, 192, { width: 0.6, tone: 'soft' })}${leaf(91, 136, 32, -12, { width: 0.6, tone: 'soft' })}${sunflower(90, 58, 46, { rot: -12, squash: 0.94, seed: 8 })}`),
  'empty-tasks': empty(() => `${paper(50, 26, 78, 108)}<rect x="70" y="18" width="38" height="16" rx="6" fill="#B7C5A4" stroke="#788765" stroke-width="1.6"/><g fill="none" stroke-width="3.4" stroke-linecap="round"><path d="M62 56l5 5 9-10M62 80l5 5 9-10" stroke="#788765"/><path d="M86 57h28M86 81h22M86 104h26" stroke="#EADDBD"/><rect x="62" y="98" width="12" height="12" rx="3" stroke="#D69A2D" stroke-width="2.2"/></g>${stem([[142, 138], [140, 120], [136, 108], [134, 98]], { w: 3 })}${leaf(140, 128, 24, -28, { width: 0.6 })}${leaf(140, 130, 22, 206, { width: 0.6, tone: 'soft' })}${sunflower(132, 92, 24, { seed: 4, n: 15 })}`),
  'empty-notes': empty(() => `${paper(40, 42, 74, 88, 'transform="rotate(-8 77 86)"')}${paper(62, 34, 76, 96)}<g stroke="#EADDBD" stroke-width="3.4" stroke-linecap="round"><path d="M76 102h48M76 114h34"/></g>${sprig(100, 92, 48, 0.12, { tone: 'mid', n: 3 })}<rect x="84" y="28" width="32" height="11" rx="2" fill="#F4C95D" opacity="0.75" transform="rotate(-4 100 33)"/>${petal(134, 126, 20, -30)}`),
  'empty-countdown': empty(() => `<rect x="58" y="18" width="64" height="11" rx="5" fill="#B7C5A4" stroke="#788765" stroke-width="1.6"/><rect x="58" y="124" width="64" height="11" rx="5" fill="#B7C5A4" stroke="#788765" stroke-width="1.6"/><path d="M66 29h48c0 30-20 36-20 47c0 11 20 18 20 48h-48c0-30 20-37 20-48c0-11-20-17-20-47z" fill="#FFFDF8" stroke="#D9BF8A" stroke-width="2"/><path d="M74 42h32c-3 14-12 20-16 27c-4-7-13-13-16-27z" fill="#F4C95D"/><path d="M70 122c4-17 15-21 20-26c5 5 16 9 20 26z" fill="#E8AC35"/><path d="M90 70v24" stroke="#E8AC35" stroke-width="2.6" stroke-dasharray="3 4"/>${leaf(120, 132, 34, -52, { width: 0.56 })}${leaf(118, 134, 28, -14, { tone: 'soft', width: 0.56 })}${petal(38, 118, 20, -24)}`),
  'empty-stats': empty(() => `${stem([[46, 136], [46, 124], [45, 118], [46, 108]], { w: 3, leaves: [{ t: 1, side: -1, len: 20, spread: 40 }, { t: 1, side: 1, len: 20, spread: 40, tone: 'soft' }] })}${stem([[88, 136], [88, 114], [86, 100], [88, 82]], { w: 4, leaves: [{ t: 0.35, side: -1, len: 24 }, { t: 0.45, side: 1, len: 24, tone: 'soft' }] })}${bud(88, 80, 18, { seed: 7 })}${stem([[134, 136], [134, 104], [132, 84], [134, 62]], { w: 5, leaves: [{ t: 0.3, side: -1, len: 28 }, { t: 0.4, side: 1, len: 28, tone: 'deep' }] })}${sunflower(134, 48, 32, { seed: 2, rot: -10 })}`),
};
