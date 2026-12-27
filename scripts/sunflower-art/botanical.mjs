// Drawing kit for the Sunflower Daylight theme: original vintage-botanical
// parts (sunflowers, buds, leaves, sprigs, clouds, petals) built as SVG strings.
// Everything is seeded, so the art is identical every time it is rendered.

let uid = 0;
let defs = [];
export const resetDefs = () => { defs = []; uid = 0; };
export const takeDefs = () => defs.join('');
const def = (make) => { const id = `d${++uid}`; defs.push(make(id)); return id; };

export const rng = (seed) => () => { // mulberry32
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const f = (n) => n.toFixed(2);

export const linear = (stops, [x1, y1, x2, y2] = [0, 0, 0, 1], units) => def((id) =>
  `<linearGradient id="${id}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"${units ? ' gradientUnits="userSpaceOnUse"' : ''}>${stops.map(([o, c, a = 1]) => `<stop offset="${o}" stop-color="${c}" stop-opacity="${a}"/>`).join('')}</linearGradient>`);
export const radial = (stops, attrs = '') => def((id) =>
  `<radialGradient id="${id}" ${attrs}>${stops.map(([o, c, a = 1]) => `<stop offset="${o}" stop-color="${c}" stop-opacity="${a}"/>`).join('')}</radialGradient>`);
export const blur = (n) => def((id) => `<filter id="${id}" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="${n}"/></filter>`);

/** Watercolour paper grain and slightly wavering, hand-inked edges. */
export const paint = (content, { grain = 0.16, wobble = 1.2, seed = 3 } = {}) => {
  const id = def((i) => `<filter id="${i}" x="-5%" y="-5%" width="110%" height="110%" color-interpolation-filters="sRGB">
    <feTurbulence type="fractalNoise" baseFrequency="0.045" numOctaves="2" seed="${seed}" result="w"/>
    <feDisplacementMap in="SourceGraphic" in2="w" scale="${wobble}" xChannelSelector="R" yChannelSelector="G" result="s"/>
    <feTurbulence type="fractalNoise" baseFrequency="0.09 0.13" numOctaves="4" seed="${seed + 5}" result="g"/>
    <feColorMatrix in="g" type="matrix" values="0 0 0 0 1  0 0 0 0 0.98  0 0 0 0 0.86  1.6 0 0 0 -0.72" result="light"/>
    <feComponentTransfer in="light" result="l2"><feFuncA type="linear" slope="${grain * 2.4}"/></feComponentTransfer>
    <feComposite in="l2" in2="s" operator="in" result="lit"/>
    <feMerge><feMergeNode in="s"/><feMergeNode in="lit"/></feMerge></filter>`);
  return `<g filter="url(#${id})">${content}</g>`;
};

// ---------- Leaves ----------
export const GREENS = {
  mid: ['#C6D6A6', '#94AE70', '#64794A'],
  deep: ['#AAC088', '#7A945A', '#52693C'],
  soft: ['#DCE8C8', '#B5CA97', '#84996A'],
  pale: ['#EAF1DD', '#CCDCB8', '#A6B98E'],
};

export function leaf(x, y, len, angle, { width = 0.5, tone = 'mid', bend = 0.12, veins = true } = {}) {
  const [hi, base, line] = GREENS[tone];
  const w = (len * width) / 2, b = len * bend;
  const g = linear([[0, base], [0.55, base], [1, hi]], [0, 0, 1, 0]);
  const top = `M0 0 C ${f(len * 0.12)} ${f(-w * 1.25)} ${f(len * 0.58)} ${f(-w * 1.45 - b)} ${f(len)} ${f(-b)}`;
  const rib = `M0 0 Q ${f(len * 0.5)} ${f(-b * 0.1)} ${f(len)} ${f(-b)}`;
  const bottom = `C ${f(len * 0.68)} ${f(w * 1.05)} ${f(len * 0.2)} ${f(w * 1.35)} 0 0Z`;
  const ribBack = `Q ${f(len * 0.5)} ${f(-b * 0.1)} 0 0Z`;
  const sw = Math.max(0.5, len * 0.018);
  let v = '';
  if (veins) for (const t of [0.24, 0.42, 0.6, 0.76]) {
    const rx = len * t, ry = -b * t * t * 0.8, k = Math.sin(Math.PI * Math.min(1, t * 1.05)) * w * 0.6;
    v += `M${f(rx)} ${f(ry)} q ${f(len * 0.07)} ${f(-k * 0.6)} ${f(len * 0.15)} ${f(-k)} M${f(rx)} ${f(ry)} q ${f(len * 0.07)} ${f(k * 0.5)} ${f(len * 0.14)} ${f(k * 0.78)} `;
  }
  return `<g transform="translate(${f(x)} ${f(y)}) rotate(${f(angle)})">
    <path d="${top} ${bottom}" fill="url(#${g})" stroke="${line}" stroke-width="${f(sw)}" stroke-linejoin="round"/>
    <path d="${top} ${ribBack}" fill="${hi}" opacity="0.42"/>
    ${veins ? `<path d="${v}" fill="none" stroke="${line}" stroke-width="${f(sw * 0.6)}" opacity="0.42" stroke-linecap="round"/>` : ''}
    <path d="${rib}" fill="none" stroke="${line}" stroke-width="${f(sw * 0.9)}" opacity="0.75" stroke-linecap="round"/></g>`;
}

const bez = ([p0, p1, p2, p3], t) => {
  const u = 1 - t;
  const at = (i) => u * u * u * p0[i] + 3 * u * u * t * p1[i] + 3 * u * t * t * p2[i] + t * t * t * p3[i];
  const d = (i) => 3 * u * u * (p1[i] - p0[i]) + 6 * u * t * (p2[i] - p1[i]) + 3 * t * t * (p3[i] - p2[i]);
  return { x: at(0), y: at(1), a: (Math.atan2(d(1), d(0)) * 180) / Math.PI };
};

/** A curved stem with leaves: [{ t: 0..1 along the stem, side: ±1, len, tone, spread }] */
export function stem(points, { w = 3, tone = 'mid', leaves = [] } = {}) {
  const [hi, base, line] = GREENS[tone];
  const d = `M${points[0].join(' ')} C ${points.slice(1).map((p) => p.join(' ')).join(' ')}`;
  const lv = leaves.map((l) => { const p = bez(points, l.t); return leaf(p.x, p.y, l.len, p.a + (l.side ?? 0) * (l.spread ?? 48), { tone, bend: 0.12 * (l.side || 1), ...l }); }).join('');
  return `<g fill="none" stroke-linecap="round"><path d="${d}" stroke="${line}" stroke-width="${f(w * 1.35)}"/><path d="${d}" stroke="${base}" stroke-width="${f(w)}"/><path d="${d}" stroke="${hi}" stroke-width="${f(w * 0.35)}" opacity="0.7" transform="translate(${f(-w * 0.2)} 0)"/></g>${lv}`;
}

/** Slim branch with small paired leaves, for quiet card corners. */
export function sprig(x, y, h, lean = 0.2, { tone = 'soft', n = 4, leafLen = 0.36 } = {}) {
  const pts = [[x, y], [x + h * lean * 0.1, y - h * 0.35], [x + h * lean * 0.6, y - h * 0.7], [x + h * lean, y - h * 0.86]];
  const leaves = [];
  for (let i = 0; i < n; i++) {
    const t = 0.2 + (i / n) * 0.74, len = h * leafLen * (1 - i * 0.11);
    leaves.push({ t, side: 1, len, width: 0.46, spread: 50 }, { t: Math.min(1, t + 0.07), side: -1, len: len * 0.92, width: 0.46, spread: 46 });
  }
  leaves.push({ t: 1, side: 0, len: h * leafLen * 0.62, width: 0.44 });
  return stem(pts, { w: Math.max(1, h * 0.022), tone, leaves });
}

// ---------- Flowers ----------
function petalPath(r0, R, w, skew) {
  const L = R - r0;
  return `M${f(-w * 0.34)} ${f(-r0)} C ${f(-w * 1.05)} ${f(-r0 - L * 0.36)} ${f(-w * 0.86 + skew)} ${f(-r0 - L * 0.74)} ${f(skew)} ${f(-R)} C ${f(w * 0.92 + skew)} ${f(-r0 - L * 0.7)} ${f(w * 1.05)} ${f(-r0 - L * 0.34)} ${f(w * 0.34)} ${f(-r0)}Z`;
}

/** An open sunflower head. squash + rot tilt it toward the light. */
export function sunflower(cx, cy, R, { rot = -18, squash = 0.9, seed = 1, n = 17 } = {}) {
  const rand = rng(seed), r0 = R * 0.34;
  const front = linear([[0, '#FFE999'], [0.42, '#FBD35C'], [0.8, '#F3B63C'], [1, '#D9902B']]);
  const back = linear([[0, '#F9D062'], [0.5, '#EFB03C'], [1, '#CC8427']]);
  const ring = (count, len, wid, fill, offset, line) => {
    let s = '';
    const order = Array.from({ length: count }, (_, i) => (i * 2) % count + (count % 2 ? 0 : i >= count / 2 ? 1 : 0));
    for (const i of order) {
      const a = ((i + offset) / count) * 360 + (rand() - 0.5) * 9;
      const Rk = R * len * (0.92 + rand() * 0.12), w = R * wid * (0.9 + rand() * 0.2), sk = (rand() - 0.5) * R * 0.1;
      const L = Rk - r0;
      s += `<g transform="rotate(${f(a)})"><path d="${petalPath(r0 * 0.86, Rk, w, sk)}" fill="url(#${fill})" stroke="${line}" stroke-width="${f(R * 0.013)}" stroke-linejoin="round"/>
        <path d="M0 ${f(-r0)} Q ${f(sk * 0.2)} ${f(-r0 - L * 0.4)} ${f(sk * 0.8)} ${f(-r0 - L * 0.72)} M${f(-w * 0.3)} ${f(-r0)} Q ${f(-w * 0.5)} ${f(-r0 - L * 0.3)} ${f(-w * 0.28)} ${f(-r0 - L * 0.55)} M${f(w * 0.3)} ${f(-r0)} Q ${f(w * 0.52)} ${f(-r0 - L * 0.28)} ${f(w * 0.3)} ${f(-r0 - L * 0.5)}" fill="none" stroke="#C67F1F" stroke-width="${f(R * 0.011)}" opacity="0.5" stroke-linecap="round"/>
        <path d="M${f(-w * 0.45 + sk * 0.5)} ${f(-r0 - L * 0.5)} Q ${f(-w * 0.42 + sk)} ${f(-r0 - L * 0.76)} ${f(sk * 0.9)} ${f(-r0 - L * 0.92)}" fill="none" stroke="#FFF0B8" stroke-width="${f(R * 0.03)}" opacity="0.55" stroke-linecap="round"/></g>`;
    }
    return s;
  };
  const shade = radial([[0, '#A5651E', 0.6], [0.62, '#C07A25', 0.3], [1, '#D9902B', 0]]);
  const disc = radial([[0, '#75592F'], [0.32, '#85602F'], [0.5, '#A46A33'], [0.78, '#91562A'], [1, '#6C4223']], 'cx="0.45" cy="0.42" r="0.6"');
  const heart = radial([[0, '#77693A'], [0.7, '#5C4D2B'], [1, '#46331D']], 'cx="0.42" cy="0.38" r="0.7"');
  let seeds = '';
  for (let i = 60; i < 330; i++) { // phyllotaxis
    const r = r0 * 0.98 * Math.sqrt(i / 330), a = i * 2.39996;
    const c = ['#C98F48', '#4A2A16', '#A8692F', '#E0AE62'][Math.floor(rand() * 4)];
    seeds += `<circle cx="${f(Math.cos(a) * r)}" cy="${f(Math.sin(a) * r)}" r="${f(R * 0.0105 * (0.8 + rand() * 0.6))}" fill="${c}" opacity="0.72"/>`;
  }
  return `<g transform="translate(${f(cx)} ${f(cy)}) rotate(${rot}) scale(1 ${squash})">
    ${ring(n, 0.97, 0.19, back, 0.5, '#B06C1B')}${ring(n, 1, 0.2, front, 0, '#CE8B2C')}
    <circle r="${f(r0 * 1.5)}" fill="url(#${shade})"/>
    <circle r="${f(r0)}" fill="url(#${disc})" stroke="#4A2A16" stroke-width="${f(R * 0.014)}"/>${seeds}
    <circle cx="${f(-r0 * 0.02)}" cy="${f(-r0 * 0.02)}" r="${f(r0 * 0.45)}" fill="url(#${heart})" stroke="#A8692F" stroke-width="${f(R * 0.018)}" stroke-dasharray="${f(R * 0.03)} ${f(R * 0.014)}"/></g>`;
}

/** A half-open flower bud on its calyx (points up; rotate with rot). */
export function bud(cx, cy, R, { rot = 0, seed = 1 } = {}) {
  const rand = rng(seed);
  const g = linear([[0, '#FFE48C'], [0.6, '#F6C24C'], [1, '#DD9A34']]);
  const [hi, base, line] = GREENS.mid;
  let s = '';
  for (const a of [-58, 58, -36, 36, -16, 17, 0]) s += `<path transform="rotate(${a + (rand() - 0.5) * 8})" d="${petalPath(R * 0.06, R * (0.88 + rand() * 0.16), R * 0.27, (rand() - 0.5) * R * 0.1)}" fill="url(#${g})" stroke="#BF7A1E" stroke-width="${f(R * 0.03)}" stroke-linejoin="round"/>`;
  for (const a of [-70, 70, -36, 36, 0]) s += `<path transform="rotate(${a})" d="${petalPath(-R * 0.1, R * 0.4, R * 0.15, 0)}" fill="${a % 70 ? hi : base}" stroke="${line}" stroke-width="${f(R * 0.03)}"/>`;
  return `<g transform="translate(${f(cx)} ${f(cy)}) rotate(${rot})">${s}<ellipse cy="${f(R * 0.06)}" rx="${f(R * 0.22)}" ry="${f(R * 0.15)}" fill="${base}" stroke="${line}" stroke-width="${f(R * 0.03)}"/></g>`;
}

export function petal(cx, cy, len, rot, op = 1) {
  const g = linear([[0, '#FCE08A'], [0.6, '#F2B53F'], [1, '#D98F28']]);
  return `<g opacity="${op}" transform="translate(${cx} ${cy}) rotate(${rot})"><path d="M0 0 C ${f(len * 0.2)} ${f(-len * 0.34)} ${f(len * 0.72)} ${f(-len * 0.36)} ${f(len)} ${f(-len * 0.12)} C ${f(len * 0.8)} ${f(len * 0.2)} ${f(len * 0.28)} ${f(len * 0.26)} 0 0Z" fill="url(#${g})" stroke="#C98524" stroke-width="${f(len * 0.03)}"/><path d="M${f(len * 0.08)} 0 Q ${f(len * 0.5)} ${f(-len * 0.12)} ${f(len * 0.84)} ${f(-len * 0.1)}" fill="none" stroke="#C98524" stroke-width="${f(len * 0.03)}" opacity="0.6"/></g>`;
}

/** Small five-petal garden bloom for the background. */
export function bloom(cx, cy, r, op = 0.8) {
  let s = '';
  for (let i = 0; i < 6; i++) s += `<ellipse cx="0" cy="${f(-r * 0.6)}" rx="${f(r * 0.32)}" ry="${f(r * 0.55)}" transform="rotate(${i * 60})" fill="#F8D27A" stroke="#E0A640" stroke-width="${f(r * 0.05)}"/>`;
  return `<g opacity="${op}" transform="translate(${cx} ${cy}) rotate(12)">${s}<circle r="${f(r * 0.26)}" fill="#D69A2D"/></g>`;
}

export const twinkle = (x, y, r, fill = '#F4C95D', op = 1) =>
  `<path opacity="${op}" fill="${fill}" d="M${x} ${y - r} Q ${x + r * 0.14} ${y - r * 0.14} ${x + r} ${y} Q ${x + r * 0.14} ${y + r * 0.14} ${x} ${y + r} Q ${x - r * 0.14} ${y + r * 0.14} ${x - r} ${y} Q ${x - r * 0.14} ${y - r * 0.14} ${x} ${y - r}Z"/>`;

/** Soft cumulus: puffs = [[dx, dy, r], …] with a light top and shaded base. */
export function cloud(x, y, puffs, { top = '#FFFBEE', base = '#FBE8C6', op = 1, soft = 0.8 } = {}) {
  const ys = puffs.map(([, dy, r]) => [dy - r, dy + r]);
  const g = linear([[0, top], [0.45, top], [1, base]], [0, Math.min(...ys.map((v) => v[0])), 0, Math.max(...ys.map((v) => v[1]))], true);
  return `<g opacity="${op}" transform="translate(${x} ${y})" filter="url(#${blur(soft)})">${puffs.map(([dx, dy, r]) => `<circle cx="${dx}" cy="${dy}" r="${r}" fill="url(#${g})"/>`).join('')}</g>`;
}
