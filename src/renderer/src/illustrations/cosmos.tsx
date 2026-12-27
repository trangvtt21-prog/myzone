// Myzone's own space artwork. The pictures are made by scripts/art/make_art.py; the
// orbits and constellations are drawn here in the theme's line colour. Decorative only.
import type { CountdownArt } from '@shared/types';
import crescentDay from '../assets/cosmos/crescent-day.webp';
import crescentNight from '../assets/cosmos/crescent-night.webp';
import galaxyDay from '../assets/cosmos/galaxy-day.webp';
import galaxyNight from '../assets/cosmos/galaxy-night.webp';
import jupiterDay from '../assets/cosmos/jupiter-day.webp';
import jupiterNight from '../assets/cosmos/jupiter-night.webp';
import logo from '../assets/cosmos/logo.webp';
import moonDay from '../assets/cosmos/moon-day.webp';
import moonNight from '../assets/cosmos/moon-night.webp';
import phases from '../assets/cosmos/moon-phases.webp';
import orbDay from '../assets/cosmos/orb-day.webp';
import orbNight from '../assets/cosmos/orb-night.webp';
import planetDay from '../assets/cosmos/planet-day.webp';
import planetNight from '../assets/cosmos/planet-night.webp';
import saturnDay from '../assets/cosmos/saturn-day.webp';
import saturnNight from '../assets/cosmos/saturn-night.webp';
import { cx } from '../components/ui';
import { useMode } from '../hooks/useTheme';

export { logo as logoUrl };

const BODIES = {
  planet: { dark: planetNight, light: planetDay },
  moon: { dark: moonNight, light: moonDay },
  orb: { dark: orbNight, light: orbDay },
  saturn: { dark: saturnNight, light: saturnDay },
  jupiter: { dark: jupiterNight, light: jupiterDay },
  crescent: { dark: crescentNight, light: crescentDay },
  galaxy: { dark: galaxyNight, light: galaxyDay },
};
export type Body = keyof typeof BODIES;

export function SpaceBody({ body, className }: { body: Body; className?: string }) {
  return <img src={BODIES[body][useMode()]} alt="" aria-hidden="true" draggable={false} className={cx('space-body', `body-${body}`, className)} />;
}

/** One of the eight drawn moon phases, 0 = new moon, 4 = full moon. */
export function MoonPhase({ phase, size = 22 }: { phase: number; size?: number }) {
  return <span className="moon-phase" aria-hidden="true" style={{ width: size, height: size, backgroundImage: `url(${phases})`, backgroundSize: `${size * 8}px ${size}px`, backgroundPosition: `${-size * phase}px 0` }} />;
}

/** Four-pointed star, the one small accent used after titles. */
export function Star({ size = 14, className }: { size?: number; className?: string }) {
  return <svg className={cx('star', className)} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><path d="M12 0c.9 7.6 3.9 11 12 12-8.1 1-11.1 4.4-12 12-.9-7.6-3.9-11-12-12C8.1 11 11.1 7.6 12 0z" /></svg>;
}

/** One-colour line art from assets/sky, tinted by the theme. theme/observatory.css lists the pictures. */
export type LineArt = 'chart' | 'compass' | 'armillary' | 'telescope' | 'saturn' | 'orbits' | 'phases' | 'figures' | 'hill';
export const SkyLine = ({ art, className }: { art: LineArt; className?: string }) => <span className={cx('sky-line', `art-${art}`, className)} aria-hidden="true" />;

type Dot = [x: number, y: number, r?: number];
// Real figures, simplified: Cassiopeia, the Plough, Lyra, Cygnus, Orion.
const FIGURES = {
  cassiopeia: { box: '0 0 200 90', dots: [[12, 26, 2.4], [58, 66, 2], [98, 34, 3], [142, 70, 2.2], [186, 18, 2.6]], lines: [[0, 1], [1, 2], [2, 3], [3, 4]] },
  plough: { box: '0 0 240 120', dots: [[10, 28, 2.4], [56, 22, 2.2], [92, 42, 2.6], [130, 58, 2], [138, 98, 2.4], [206, 104, 2.2], [214, 52, 3]], lines: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 3]] },
  lyra: { box: '0 0 120 150', dots: [[34, 14, 3.4], [62, 40, 1.8], [18, 52, 1.8], [92, 118, 2.2], [48, 136, 2.2]], lines: [[0, 1], [0, 2], [1, 2], [1, 3], [3, 4], [4, 2]] },
  cygnus: { box: '0 0 190 170', dots: [[150, 14, 3.2], [112, 58, 2.6], [40, 24, 2], [176, 104, 2], [70, 106, 1.8], [22, 156, 2.6]], lines: [[0, 1], [1, 4], [4, 5], [2, 1], [1, 3]] },
  orion: { box: '0 0 150 200', dots: [[30, 20, 3], [114, 32, 2.4], [62, 96, 2.2], [76, 90, 2.2], [90, 84, 2.2], [40, 176, 2.4], [128, 164, 3.2]], lines: [[0, 1], [0, 2], [1, 4], [2, 3], [3, 4], [2, 5], [4, 6]] },
} satisfies Record<string, { box: string; dots: Dot[]; lines: [number, number][] }>;
export type Figure = keyof typeof FIGURES;

export function Constellation({ figure, className }: { figure: Figure; className?: string }) {
  const f: { box: string; dots: Dot[]; lines: [number, number][] } = FIGURES[figure];
  return (
    <svg className={cx('constellation', className)} viewBox={f.box} aria-hidden="true">
      {f.lines.map(([a, b]) => <line key={`${a}-${b}`} x1={f.dots[a][0]} y1={f.dots[a][1]} x2={f.dots[b][0]} y2={f.dots[b][1]} />)}
      {f.dots.map(([x, y, r = 2], i) => <circle key={i} cx={x} cy={y} r={r} />)}
    </svg>
  );
}

/** Thin orbits seen at an angle, with one small body travelling along the outer one. */
export function Orbits({ className }: { className?: string }) {
  return (
    <svg className={cx('orbits', className)} viewBox="0 0 320 180" aria-hidden="true">
      <g transform="rotate(-16 160 90)">
        <ellipse cx="160" cy="90" rx="92" ry="30" /><ellipse cx="160" cy="90" rx="124" ry="44" className="dash" /><ellipse cx="160" cy="90" rx="152" ry="58" />
        <circle r="3.6" className="traveller"><animateMotion dur="80s" repeatCount="indefinite" path="M8 90a152 58 0 1 0 304 0a152 58 0 1 0 -304 0" /></circle>
      </g>
    </svg>
  );
}

/** Artwork of an empty state: a body on its orbit next to a constellation. */
export function EmptyArt({ body, figure }: { body: 'planet' | 'moon' | 'orb'; figure: Figure }) {
  return <div className="empty-art" aria-hidden="true"><Orbits /><Constellation figure={figure} /><SpaceBody body={body} /></div>;
}
export const GoalsArt = () => <EmptyArt body="planet" figure="cassiopeia" />;
export const TasksArt = () => <EmptyArt body="moon" figure="plough" />;
export const HabitsArt = () => <EmptyArt body="orb" figure="lyra" />;
export const NotesArt = () => <EmptyArt body="moon" figure="cygnus" />;
export const CountdownEmptyArt = () => <EmptyArt body="planet" figure="orion" />;
export const ChartArt = () => <EmptyArt body="orb" figure="cassiopeia" />;

/** Background picture of a countdown card. */
export function CountdownScene({ art }: { art: CountdownArt }) {
  if (art === 'galaxy') return <SpaceBody body="galaxy" className="scene-galaxy" />;
  return (
    <div className={cx('scene', `scene-${art}`)} aria-hidden="true">
      {art === 'constellation' ? <><Constellation figure="orion" /><Constellation figure="cassiopeia" className="second" /></> : <><Orbits /><SpaceBody body={art === 'orbit' ? 'orb' : art} /></>}
    </div>
  );
}
