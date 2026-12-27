// Drawing kit for the Carnation Garden look (theme id "classic"): original
// carnations, buds, leaves and sage sprigs as SVG strings, in a soft storybook
// style: broad scalloped petals, a fine rose outline, veins and a light wash.
// Seeded, so the art is identical every time it is rendered.
import { linear, radial, rng } from '../sunflower-art/botanical.mjs';

const f = (n) => n.toFixed(2);
let uid = 0;

export const PINKS = {
  fresh: { deep: '#E2727C', base: '#F09396', mid: '#F8B5AF', edge: '#FCD2C9', line: '#D56C78' },
  blush: { deep: '#E8868C', base: '#F4ABAB', mid: '#FAC4BC', edge: '#FDDDD4', line: '#DB7F88' },
  rose: { deep: '#DE7580', base: '#EA8C93', mid: '#F3A9AA', edge: '#FAC9C5', line: '#C95F6D' },
  cream: { deep: '#EC9E9B', base: '#F7C2BA', mid: '#FBD6CD', edge: '#FEE9E1', line: '#DE938F' },
};
export const SAGE = {
  leaf: { hi: '#C9CFAE', base: '#A6B189', line: '#75835B' },
  deep: { hi: '#B0BA93', base: '#8B9A70', line: '#64734D' },
  pale: { hi: '#DDE0C8', base: '#C2CAA8', line: '#98A47E' },
};

/** Hand-drawn feel: a slight waver in every line, uneven pigment and light paper grain. */
export function wash(content, { wobble = 1.4, seed = 4, fade = 0.24, op = 1 } = {}) {
  const id = `w${++uid}_${seed}`;
  return `<defs><filter id="${id}" x="-8%" y="-8%" width="116%" height="116%" color-interpolation-filters="sRGB">
    <feTurbulence type="fractalNoise" baseFrequency="0.05" numOctaves="2" seed="${seed}" result="n"/>
    <feDisplacementMap in="SourceGraphic" in2="n" scale="${wobble}" xChannelSelector="R" yChannelSelector="G" result="s"/>
    <feTurbulence type="fractalNoise" baseFrequency="0.02 0.028" numOctaves="3" seed="${seed + 9}" result="big"/>
    <feColorMatrix in="big" type="matrix" values="0 0 0 0 1  0 0 0 0 0.97  0 0 0 0 0.93  2.6 0 0 0 -1.05" result="pale0"/>
    <feComponentTransfer in="pale0" result="pale"><feFuncA type="linear" slope="${fade}"/></feComponentTransfer>
    <feComposite in="pale" in2="s" operator="in" result="bloomed"/>
    <feTurbulence type="fractalNoise" baseFrequency="0.6" numOctaves="2" seed="${seed + 3}" result="g"/>
    <feColorMatrix in="g" type="matrix" values="0 0 0 0 1  0 0 0 0 0.98  0 0 0 0 0.95  0.5 0 0 0 -0.25" result="g1"/>
    <feComposite in="g1" in2="s" operator="in" result="grain"/>
    <feMerge><feMergeNode in="s"/><feMergeNode in="bloomed"/><feMergeNode in="grain"/></feMerge></filter></defs>
    <g filter="url(#${id})" opacity="${op}">${content}</g>`;
}

/** Smooth curve through points (Catmull-Rom). */
function curve(pts) {
  let d = `M${f(pts[0][0])} ${f(pts[0][1])}`;
  const n = pts.length, k = 1 / 6;
  for (let i = 0; i < n - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(n - 1, i + 2)];
    d += ` C ${f(p1[0] + (p2[0] - p0[0]) * k)} ${f(p1[1] + (p2[1] - p0[1]) * k)} ${f(p2[0] - (p3[0] - p1[0]) * k)} ${f(p2[1] - (p3[1] - p1[1]) * k)} ${f(p2[0])} ${f(p2[1])}`;
  }
  return d;
}

/**
 * One broad petal pointing up from (0, 0): slim at the base, round and softly
 * scalloped at the top. `ink` scales the outline;
 * `shade` is the soft shadow it casts on the petals below (0 for the outermost).
 */
function petal(r, L, W, pal, { lobes = 5, light = 0, ink = 1, lean = 0, shade: under = 0.2 } = {}) {
  const pts = [[-W * 0.1, 0], [-W * (0.27 + r() * 0.06), -L * 0.26]];
  const dips = [];
  // uneven round lobes run over an ellipse from the left shoulder to the right one
  const cuts = Array.from({ length: lobes + 1 }, (_, i) => (i === 0 || i === lobes ? i : i + (r() - 0.5) * 0.5) / lobes);
  for (let i = 0; i < lobes; i++) {
    const depth = 0.05 + r() * 0.06, puff = 1 + (r() - 0.5) * 0.07;
    for (const q of [0, 0.12, 0.35, 0.65, 0.88]) {
      const t = cuts[i] + (cuts[i + 1] - cuts[i]) * q;
      const a = Math.PI * (1.08 - t * 1.16);
      const k = puff - (q === 0 ? depth * 1.5 : q === 0.12 || q === 0.88 ? depth * 0.45 : 0);
      if (q === 0 && i) dips.push(pts.length);
      pts.push([Math.cos(a) * W * 0.5 * k + lean * W * 0.1, -L * 0.58 - Math.sin(a) * L * 0.42 * k]);
    }
  }
  pts.push([W * (0.27 + r() * 0.06), -L * 0.26], [W * 0.1, 0]);
  const d = curve(pts);
  const shade = linear([[0, pal.deep], [0.4, pal.base], [0.74, light ? pal.edge : pal.mid], [1, pal.edge]], [0, 1, 0, 0]);
  // veins fan out from the base; short nicks run in from the dips of the edge
  let veins = '', nicks = '';
  for (let i = 0; i < 5; i++) {
    const u = (i - 2) / 2 + (r() - 0.5) * 0.2, top = 0.56 + r() * 0.24;
    veins += `M${f(u * W * 0.08)} ${f(-L * 0.08)} Q ${f(u * W * 0.2)} ${f(-L * 0.36)} ${f(u * W * 0.34)} ${f(-L * top)} `;
  }
  for (const i of dips) {
    const [x, y] = pts[i], q = 0.1 + r() * 0.12;
    nicks += `M${f(x)} ${f(y)} Q ${f(x * (1 - q * 0.4))} ${f(y + L * q * 0.6)} ${f(x * (1 - q))} ${f(y + L * q)} `;
  }
  const lw = Math.max(0.5, L * 0.015) * ink;
  const cast = under ? `<path d="${d}" fill="none" stroke="${pal.deep}" stroke-width="${f(L * 0.17)}" stroke-linejoin="round" opacity="${under * 0.6}"/><path d="${d}" fill="none" stroke="${pal.deep}" stroke-width="${f(L * 0.09)}" stroke-linejoin="round" opacity="${under}"/>` : '';
  return `${cast}<path d="${d}Z" fill="url(#${shade})"/>
    <path d="${veins}" fill="none" stroke="${pal.deep}" stroke-width="${f(L * 0.018)}" stroke-linecap="round" opacity="0.42"/>
    <path d="${nicks}" fill="none" stroke="${pal.line}" stroke-width="${f(lw * 0.75)}" stroke-linecap="round" opacity="0.6"/>
    <path d="${d}" fill="none" stroke="${pal.line}" stroke-width="${f(lw)}" stroke-linejoin="round" stroke-linecap="round" opacity="0.85"/>`;
}

const put = (x, y, rot, body, sy = 1) => `<g transform="translate(${f(x)} ${f(y)}) rotate(${f(rot)}) scale(1 ${sy})">${body}</g>`;

/** The folded heart: small petals wrapped around each other, open towards the viewer. */
function heart(r, R, pal) {
  let s = '';
  for (const [x, y, a, L, W] of [[-0.24, 0.04, -34, 0.46, 0.42], [0.26, 0.04, 36, 0.46, 0.42], [0.02, -0.02, 2, 0.52, 0.5], [-0.14, 0.08, -16, 0.42, 0.36], [0.16, 0.08, 20, 0.42, 0.36], [0.02, 0.12, 4, 0.38, 0.32], [-0.08, 0.2, -10, 0.34, 0.26], [0.1, 0.2, 14, 0.34, 0.28]]) {
    s += put(x * R, y * R, a + (r() - 0.5) * 8, petal(r, L * R, W * R, pal, { lobes: 3 + Math.floor(r() * 2), ink: 1.1 }));
  }
  return s;
}

/** Plump green cup with pointed sepals; its top edge sits at (0, 0), stem end at (0, 0.54 R). */
function calyx(R) {
  const G = SAGE.leaf, w = R * 0.235, h = R * 0.54;
  const g = linear([[0, G.hi], [0.45, G.base], [1, SAGE.deep.base]], [0, 0, 1, 0.3]);
  return `<path d="M${f(-w * 1.12)} ${f(-h * 0.34)} Q ${f(-w * 0.7)} ${f(-h * 0.2)} ${f(-w * 0.52)} ${f(-h * 0.02)} Q ${f(-w * 0.3)} ${f(-h * 0.24)} ${f(-w * 0.06)} ${f(-h * 0.4)} Q ${f(w * 0.2)} ${f(-h * 0.2)} ${f(w * 0.46)} ${f(-h * 0.02)} Q ${f(w * 0.74)} ${f(-h * 0.2)} ${f(w * 1.14)} ${f(-h * 0.32)} C ${f(w * 1.02)} ${f(h * 0.1)} ${f(w * 0.98)} ${f(h * 0.5)} ${f(w * 0.6)} ${f(h * 0.82)} Q ${f(w * 0.3)} ${f(h)} 0 ${f(h)} Q ${f(-w * 0.3)} ${f(h)} ${f(-w * 0.6)} ${f(h * 0.82)} C ${f(-w * 0.98)} ${f(h * 0.5)} ${f(-w * 1.02)} ${f(h * 0.1)} ${f(-w * 1.12)} ${f(-h * 0.34)}Z" fill="url(#${g})" stroke="${G.line}" stroke-width="${f(Math.max(0.5, R * 0.02))}" stroke-linejoin="round"/>
    <path d="M${f(-w * 0.5)} ${f(h * 0.06)} Q ${f(-w * 0.44)} ${f(h * 0.4)} ${f(-w * 0.24)} ${f(h * 0.7)} M${f(w * 0.46)} ${f(h * 0.06)} Q ${f(w * 0.44)} ${f(h * 0.4)} ${f(w * 0.22)} ${f(h * 0.7)} M0 ${f(-h * 0.16)} V ${f(h * 0.5)}" fill="none" stroke="${G.line}" stroke-width="${f(R * 0.014)}" opacity="0.5" stroke-linecap="round"/>
    <path d="M${f(-w * 0.6)} ${f(h * 0.8)} Q ${f(-w * 0.3)} ${f(h * 0.62)} 0 ${f(h * 0.8)} Q ${f(w * 0.3)} ${f(h * 0.62)} ${f(w * 0.6)} ${f(h * 0.8)}" fill="none" stroke="${G.line}" stroke-width="${f(R * 0.016)}" opacity="0.7"/>`;
}

/** An open carnation turned towards the viewer; `cup` (degrees) lets the green cup show behind it on that side. */
export function carnation(cx, cy, R, { rot = 0, squash = 0.86, seed = 1, tone = 'fresh', cup } = {}) {
  const r = rng(seed), pal = PINKS[tone];
  let s = cup === undefined ? '' : `<g transform="rotate(${cup - rot}) translate(0 ${f(R * 0.86)})">${calyx(R * 0.92)}</g>`;
  const j = (n) => (r() - 0.5) * n;
  // outer ring, back petals first
  for (const a of [2, -44, 46, -88, 90, -134, 136, 180]) s += put(0, 0, a + j(14), petal(r, R * (0.94 + r() * 0.16), R * (0.8 + r() * 0.16), pal, { lobes: 4 + Math.floor(r() * 2), shade: 0 }));
  for (const a of [22, -26, 74, -76, 116, -122, 164]) s += put(0, -R * 0.03, a + j(14), petal(r, R * (0.7 + r() * 0.1), R * (0.64 + r() * 0.12), pal, { lobes: 3 + Math.floor(r() * 2) }));
  s += put(R * 0.02, -R * 0.12, 0, heart(r, R * 0.86, pal));
  // paler petals folding over the front
  for (const [x, a, L, W] of [[-0.1, -118, 0.68, 0.56], [0.12, 112, 0.7, 0.58], [0, 176, 0.6, 0.56]]) s += put(x * R, R * 0.12, a + j(10), petal(r, L * R, W * R, pal, { lobes: 3 + Math.floor(r() * 2), light: 1 }));
  for (const [x, y, a, L, W] of [[-0.16, 0.3, -36, 0.56, 0.48], [0.22, 0.3, 32, 0.52, 0.46], [0.02, 0.35, -4, 0.54, 0.52]]) s += put(x * R, y * R, a + j(6), petal(r, L * R, W * R, pal, { lobes: 3 + Math.floor(r() * 2), light: 1 }));
  return `<g transform="translate(${f(cx)} ${f(cy)}) rotate(${rot}) scale(1 ${squash})">${s}</g>`;
}

/** A carnation from the side: a full ruffled dome above its green cup. (cx, cy) is the top of the cup. */
export function sideCarnation(cx, cy, R, { rot = 0, seed = 1, tone = 'fresh', open = 1 } = {}) {
  const r = rng(seed), pal = PINKS[tone];
  const j = (n) => (r() - 0.5) * n;
  let s = '';
  for (const a of [0, -30, 32, -60, 62, -90, 92]) s += put(0, -R * 0.06, a * open + j(8), petal(r, R * (1.14 - Math.abs(a) * 0.0014 + j(0.08)), R * (0.72 + r() * 0.1), pal, { lobes: 4 + Math.floor(r() * 2), shade: 0 }));
  for (const a of [14, -18, 46, -48, 78, -78]) s += put(0, -R * 0.04, a * open + j(8), petal(r, R * (0.84 + j(0.08)), R * (0.54 + r() * 0.08), pal, { lobes: 3 + Math.floor(r() * 2) }));
  s += put(R * 0.03, -R * 0.46, 0, heart(r, R * 0.8, pal));
  // side petals droop past the cup, front petals close over the heart
  for (const [a, L, W] of [[-104, 0.86, 0.5], [106, 0.84, 0.5], [-66, 0.74, 0.5], [68, 0.74, 0.5]]) s += put(0, -R * 0.06, a * open + j(8), petal(r, L * R, W * R, pal, { lobes: 3 + Math.floor(r() * 2), light: 1, shade: Math.abs(a) > 90 ? 0 : 0.2 }));
  for (const [a, L, W] of [[-32, 0.62, 0.48], [34, 0.6, 0.48], [0, 0.64, 0.54]]) s += put(0, R * 0.03, a * open + j(6), petal(r, L * R, W * R, pal, { lobes: 3 + Math.floor(r() * 2), light: 1 }));
  return `<g transform="translate(${f(cx)} ${f(cy)}) rotate(${rot})">${s}${calyx(R)}</g>`;
}

/** A small half-open bud. (cx, cy) is its base. */
export function bud(cx, cy, h, { rot = 0, seed = 1, tone = 'fresh' } = {}) {
  const r = rng(seed), pal = PINKS[tone], R = h * 0.62;
  let s = '';
  for (const [a, L, W] of [[-20, 0.94, 0.54], [22, 0.94, 0.54], [0, 1, 0.56], [-13, 0.8, 0.44], [15, 0.78, 0.46]]) s += put(0, R * 0.04, a, petal(r, L * R, W * R, pal, { lobes: 2, light: a === 15, shade: Math.abs(a) < 16 ? 0.15 : 0 }));
  return `<g transform="translate(${f(cx)} ${f(cy)}) rotate(${rot})"><g transform="translate(0 ${f(-h * 0.36)})">${s}<g transform="scale(0.94)">${calyx(R)}</g></g></g>`;
}

/** Long pointed carnation leaf with a midrib. */
export function blade(x, y, len, angle, { bend = 0.25, width = 0.13, tone = 'leaf' } = {}) {
  const G = SAGE[tone], w = len * width, b = len * bend;
  const g = linear([[0, SAGE.deep.base], [0.45, G.base], [1, G.hi]], [0, 0, 1, 0]);
  const lw = Math.max(0.45, len * 0.012);
  return `<g transform="translate(${f(x)} ${f(y)}) rotate(${f(angle)})"><path d="M0 0 C ${f(len * 0.22)} ${f(-w * 1.1)} ${f(len * 0.62)} ${f(-w * 1.5 + b * 0.3)} ${f(len)} ${f(b)} C ${f(len * 0.74)} ${f(w * 0.9 + b * 0.62)} ${f(len * 0.32)} ${f(w * 1.35)} 0 0Z" fill="url(#${g})" stroke="${G.line}" stroke-width="${f(lw)}" stroke-linejoin="round" stroke-opacity="0.85"/>
    <path d="M${f(len * 0.03)} 0 C ${f(len * 0.32)} 0 ${f(len * 0.66)} ${f(b * 0.36)} ${f(len * 0.93)} ${f(b * 0.9)}" fill="none" stroke="${G.line}" stroke-width="${f(lw * 0.85)}" opacity="0.6"/></g>`;
}

/** Soft rounded leaf for sage branches. */
export function oval(x, y, len, angle, { width = 0.44, tone = 'pale' } = {}) {
  const G = SAGE[tone], w = len * width * 0.5;
  const g = linear([[0, G.base], [1, G.hi]], [0, 0, 1, 0.3]);
  return `<g transform="translate(${f(x)} ${f(y)}) rotate(${f(angle)})"><path d="M0 0 C ${f(len * 0.2)} ${f(-w * 1.5)} ${f(len * 0.7)} ${f(-w * 1.3)} ${f(len)} 0 C ${f(len * 0.7)} ${f(w * 1.3)} ${f(len * 0.2)} ${f(w * 1.45)} 0 0Z" fill="url(#${g})" stroke="${G.line}" stroke-width="${f(Math.max(0.4, len * 0.024))}" stroke-opacity="0.7"/><path d="M0 0 L${f(len * 0.82)} 0" stroke="${G.line}" stroke-width="${f(Math.max(0.35, len * 0.02))}" opacity="0.5"/></g>`;
}

/** A single fallen petal. */
export const loosePetal = (cx, cy, L, rot, { seed = 1, tone = 'blush' } = {}) => put(cx, cy, rot, petal(rng(seed), L, L * 0.8, PINKS[tone], { lobes: 2, shade: 0 }));

/** Tiny four-point sparkle. */
export const sparkle = (x, y, s, color = '#F3CDB8') => `<path d="M${x} ${y - s} Q ${x + s * 0.16} ${y - s * 0.16} ${x + s} ${y} Q ${x + s * 0.16} ${y + s * 0.16} ${x} ${y + s} Q ${x - s * 0.16} ${y + s * 0.16} ${x - s} ${y} Q ${x - s * 0.16} ${y - s * 0.16} ${x} ${y - s}Z" fill="${color}" opacity="0.8"/>`;

/** Satin ribbon tied round the stems. */
export const bow = (x, y, s, rot = 0) => {
  const p = PINKS.blush, st = `fill="${p.mid}" stroke="${p.line}" stroke-width="${f(Math.max(0.6, s * 0.05))}" stroke-linejoin="round"`;
  return put(x, y, rot, `<path d="M0 0 C ${f(-s * 0.3)} ${f(s * 0.5)} ${f(-s * 0.6)} ${f(s * 0.9)} ${f(-s * 1.1)} ${f(s * 1.15)} L ${f(-s * 0.72)} ${f(s * 1.3)} L ${f(-s * 0.6)} ${f(s * 1.56)} C ${f(-s * 0.2)} ${f(s * 1.1)} ${f(s * 0.02)} ${f(s * 0.6)} ${f(s * 0.12)} 0Z M0 0 C ${f(s * 0.1)} ${f(s * 0.6)} ${f(s * 0.3)} ${f(s)} ${f(s * 0.46)} ${f(s * 1.5)} L ${f(s * 0.66)} ${f(s * 1.24)} L ${f(s * 0.94)} ${f(s * 1.3)} C ${f(s * 0.6)} ${f(s * 0.9)} ${f(s * 0.4)} ${f(s * 0.4)} ${f(s * 0.14)} 0Z" ${st}/>
    <path d="M0 0 C ${f(-s * 0.4)} ${f(-s * 0.7)} ${f(-s * 1.2)} ${f(-s * 0.7)} ${f(-s * 1.1)} ${f(-s * 0.1)} C ${f(-s)} ${f(s * 0.4)} ${f(-s * 0.4)} ${f(s * 0.3)} 0 0Z M0 0 C ${f(s * 0.4)} ${f(-s * 0.7)} ${f(s * 1.2)} ${f(-s * 0.7)} ${f(s * 1.1)} ${f(-s * 0.1)} C ${f(s)} ${f(s * 0.4)} ${f(s * 0.4)} ${f(s * 0.3)} 0 0Z" ${st}/>
    <ellipse cx="0" cy="0" rx="${f(s * 0.2)}" ry="${f(s * 0.23)}" ${st}/>`);
};

const bez = ([p0, p1, p2, p3], t) => {
  const u = 1 - t;
  const at = (i) => u * u * u * p0[i] + 3 * u * u * t * p1[i] + 3 * u * t * t * p2[i] + t * t * t * p3[i];
  const d = (i) => 3 * u * u * (p1[i] - p0[i]) + 6 * u * t * (p2[i] - p1[i]) + 3 * t * t * (p3[i] - p2[i]);
  return { x: at(0), y: at(1), a: (Math.atan2(d(1), d(0)) * 180) / Math.PI };
};
const path = (p) => `M${p[0].join(' ')} C ${p.slice(1).map((q) => q.join(' ')).join(' ')}`;

/** Flower stem; nodes: [t, leaf length] puts a pair of narrow leaves at t. */
export function stem(p, { w = 2.6, nodes = [], tone = 'leaf' } = {}) {
  const G = SAGE[tone];
  let s = '';
  for (const [t, len, spread = 38] of nodes) {
    const q = bez(p, t);
    s += blade(q.x, q.y, len, q.a - spread, { bend: -0.22, tone }) + blade(q.x, q.y, len * 0.9, q.a + spread, { bend: 0.24, tone });
  }
  s += `<path d="${path(p)}" fill="none" stroke="${G.line}" stroke-width="${f(w * 1.35)}" stroke-linecap="round"/><path d="${path(p)}" fill="none" stroke="${G.base}" stroke-width="${f(w * 0.85)}" stroke-linecap="round"/>`;
  for (const [t] of nodes) { const q = bez(p, t); s += `<circle cx="${f(q.x)}" cy="${f(q.y)}" r="${f(w * 0.62)}" fill="${G.base}"/>`; }
  return s;
}

/**
 * A side-view carnation (or bud) already standing on its stem, which grows from
 * `from`. (x, y) is the top of the green cup, `rot` the tilt of the flower.
 */
export function grown(from, x, y, R, { rot = 0, w = Math.max(1.6, R * 0.09), nodes = [], isBud, ...opts } = {}) {
  const a = (rot * Math.PI) / 180, h = isBud ? 0 : R * 0.5;
  const end = [x - Math.sin(a) * h, y + Math.cos(a) * h];
  const reach = Math.hypot(end[0] - from[0], end[1] - from[1]) * 0.38;
  const p = [from, [from[0] + (end[0] - from[0]) * 0.12, from[1] - reach], [end[0] - Math.sin(a) * reach, end[1] + Math.cos(a) * reach], end].map((q) => q.map((v) => +v.toFixed(2)));
  return stem(p, { w, nodes }) + (isBud ? bud(x, y, R, { rot, ...opts }) : sideCarnation(x, y, R, { rot, ...opts }));
}

/** Sage branch with paired rounded leaves. */
export function branch(p, { n = 6, len = 20, w = 1.4, tone = 'pale', width = 0.44, from = 0.2 } = {}) {
  const G = SAGE[tone];
  let s = `<path d="${path(p)}" fill="none" stroke="${G.line}" stroke-width="${w}" stroke-linecap="round" opacity="0.75"/>`;
  for (let i = 0; i < n; i++) {
    const t = from + (i / n) * (0.97 - from), k = len * (1 - (i / n) * 0.45);
    const a = bez(p, t), b = bez(p, Math.min(1, t + 0.05));
    s += oval(a.x, a.y, k, a.a - 50, { tone, width }) + oval(b.x, b.y, k * 0.94, b.a + 48, { tone, width });
  }
  const e = bez(p, 1);
  return s + oval(e.x, e.y, len * 0.52, e.a, { tone, width });
}

/** Transparent blot of colour behind a group. */
export const blot = (cx, cy, rx, ry, color, op = 0.5) => {
  const g = radial([[0, color, op], [0.55, color, op * 0.55], [1, color, 0]]);
  return `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="url(#${g})"/>`;
};
