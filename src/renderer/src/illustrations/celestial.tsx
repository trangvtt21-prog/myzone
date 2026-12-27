// Original illustrations for the Dreamy Celestial theme. Purely decorative:
// every one is aria-hidden and placed where it never covers text or controls.

const Cloud = ({ x, y, s = 1, fill = '#FFFFFF', shade = '#E6E1F5' }: { x: number; y: number; s?: number; fill?: string; shade?: string }) => (
  <g transform={`translate(${x} ${y}) scale(${s})`}>
    <path d="M10 40 a18 18 0 0 1 8 -34 a24 24 0 0 1 44 -2 a20 20 0 0 1 28 18 a16 16 0 0 1 -4 18z" fill={shade} transform="translate(2 4)" />
    <path d="M10 40 a18 18 0 0 1 8 -34 a24 24 0 0 1 44 -2 a20 20 0 0 1 28 18 a16 16 0 0 1 -4 18z" fill={fill} />
  </g>
);

const Star = ({ x, y, r = 5, fill = '#E7D2A9', className }: { x: number; y: number; r?: number; fill?: string; className?: string }) => (
  <path className={className} fill={fill}
    d={`M${x} ${y - r} L${x + r * 0.3} ${y - r * 0.3} L${x + r} ${y} L${x + r * 0.3} ${y + r * 0.3} L${x} ${y + r} L${x - r * 0.3} ${y + r * 0.3} L${x - r} ${y} L${x - r * 0.3} ${y - r * 0.3}Z`} />
);

// ---------- Empty-state illustrations (same size and role as the classic ones) ----------

/** Tiny planet with a ring (goals). */
export function PlanetArt() {
  return (
    <svg className="illustration celestial-art" viewBox="0 0 180 150" aria-hidden="true">
      <Star x={28} y={30} r={6} className="sparkle" />
      <Star x={152} y={24} r={4} fill="#BDB5DC" className="sparkle d2" />
      <Star x={156} y={110} r={5} className="sparkle d3" />
      <circle cx="90" cy="72" r="34" fill="#DCD5F2" stroke="#BFB3E3" strokeWidth="2.5" />
      <path d="M68 60 q10 -8 22 -4" stroke="#FFFFFF" strokeWidth="4" strokeLinecap="round" fill="none" opacity="0.8" />
      <ellipse cx="90" cy="76" rx="62" ry="14" fill="none" stroke="#E7D2A9" strokeWidth="5" transform="rotate(-14 90 76)" />
      <path d="M58 92 a34 34 0 0 0 64 -8" fill="#DCD5F2" />
      <circle cx="80" cy="74" r="2.4" fill="#525B78" /><circle cx="100" cy="74" r="2.4" fill="#525B78" />
      <path d="M86 80 q4 3 8 0" stroke="#525B78" strokeWidth="1.8" fill="none" strokeLinecap="round" />
      <Cloud x={20} y={108} s={0.8} />
    </svg>
  );
}

/** Crescent moon resting on a cloud (notes, countdowns). */
export function MoonCloudArt() {
  return (
    <svg className="illustration celestial-art" viewBox="0 0 180 150" aria-hidden="true">
      <Star x={30} y={26} r={5} className="sparkle" />
      <Star x={150} y={40} r={4} fill="#BDB5DC" className="sparkle d2" />
      <path d="M100 18 a46 46 0 1 0 40 72 a38 38 0 1 1 -40 -72z" fill="#FFF3D6" stroke="#E7D2A9" strokeWidth="2.5" />
      <path d="M78 64 q4 3 8 0" stroke="#525B78" strokeWidth="2" fill="none" strokeLinecap="round" />
      <ellipse cx="76" cy="72" rx="4" ry="2.4" fill="#F6C9D6" opacity="0.8" />
      <Cloud x={46} y={96} s={1.05} />
    </svg>
  );
}

/** Sunshine and a little flower on a cloud (habits). */
export function FlowerCloudArt() {
  return (
    <svg className="illustration celestial-art" viewBox="0 0 180 150" aria-hidden="true">
      <g stroke="#E7D2A9" strokeWidth="3" strokeLinecap="round">
        {Array.from({ length: 8 }, (_, i) => { const a = (i / 8) * Math.PI * 2; return <line key={i} x1={132 + Math.cos(a) * 20} y1={36 + Math.sin(a) * 20} x2={132 + Math.cos(a) * 26} y2={36 + Math.sin(a) * 26} />; })}
      </g>
      <circle cx="132" cy="36" r="14" fill="#FFF3D6" stroke="#E7D2A9" strokeWidth="2" />
      <path d="M80 104 V70" stroke="#A9D8C2" strokeWidth="4" strokeLinecap="round" />
      <path d="M80 88 q-16 -4 -18 -16 q14 0 18 16z" fill="#A9D8C2" />
      {[0, 72, 144, 216, 288].map((r) => <ellipse key={r} cx="80" cy="52" rx="8" ry="13" fill="#F6E1DA" stroke="#EBC9BE" strokeWidth="1.5" transform={`rotate(${r} 80 64)`} />)}
      <circle cx="80" cy="64" r="7" fill="#E7D2A9" />
      <Star x={30} y={40} r={5} fill="#BDB5DC" className="sparkle d2" />
      <Cloud x={30} y={98} s={1.1} />
    </svg>
  );
}

/** A sleeping cat on a cloud, sized for empty lists (tasks). */
export function CatNapArt() {
  return (
    <svg className="illustration celestial-art" viewBox="0 0 220 168" aria-hidden="true">
      <Star x={30} y={26} r={6} className="sparkle" />
      <Star x={196} y={20} r={4} fill="#BDB5DC" className="sparkle d2" />
      <ellipse cx="112" cy="78" rx="46" ry="26" fill="#FFFFFF" stroke="#D3CBEA" strokeWidth="2" />
      <circle cx="84" cy="66" r="22" fill="#FFFFFF" stroke="#D3CBEA" strokeWidth="2" />
      <path d="M66 54 l-2 -16 14 9z" fill="#FFFFFF" stroke="#D3CBEA" strokeWidth="2" strokeLinejoin="round" />
      <path d="M98 50 l6 -15 4 16z" fill="#FFFFFF" stroke="#D3CBEA" strokeWidth="2" strokeLinejoin="round" />
      <path d="M72 66 q5 4 10 0" stroke="#525B78" strokeWidth="2" fill="none" strokeLinecap="round" />
      <path d="M88 66 q5 4 10 0" stroke="#525B78" strokeWidth="2" fill="none" strokeLinecap="round" />
      <ellipse cx="70" cy="74" rx="4" ry="2.4" fill="#F6C9D6" opacity="0.8" />
      <ellipse cx="100" cy="74" rx="4" ry="2.4" fill="#F6C9D6" opacity="0.8" />
      <Cloud x={40} y={100} s={1.5} />
    </svg>
  );
}

/** Three stars rising like little bars (charts). */
export function StarSteps() {
  return (
    <svg className="illustration celestial-art" viewBox="0 0 180 150" aria-hidden="true">
      <rect x="44" y="84" width="22" height="30" rx="8" fill="#C9DDED" />
      <rect x="80" y="64" width="22" height="50" rx="8" fill="#DCD5F2" />
      <rect x="116" y="42" width="22" height="72" rx="8" fill="#A99BD3" />
      <Star x={55} y={70} r={8} />
      <Star x={91} y={50} r={8} />
      <Star x={127} y={28} r={9} className="sparkle" />
      <Cloud x={34} y={106} s={1.1} />
    </svg>
  );
}

// ---------- Dreamy Celestial: banner sky, sidebar logo and clouds ----------
// Colours come from CSS variables (with light defaults) so the night version
// only needs different variable values.

const Puff = ({ d, fill, opacity }: { d: string; fill: string; opacity?: number }) => <path d={d} fill={fill} opacity={opacity} />;
const cloudPath = (x: number, y: number, w: number) => {
  const h = w * 0.42;
  return `M${x} ${y} a${h * 0.5} ${h * 0.5} 0 0 1 ${w * 0.16} ${-h * 0.62} a${h * 0.62} ${h * 0.62} 0 0 1 ${w * 0.3} ${-h * 0.42} a${h * 0.7} ${h * 0.7} 0 0 1 ${w * 0.34} ${h * 0.1} a${h * 0.5} ${h * 0.5} 0 0 1 ${w * 0.2} ${h * 0.94}z`;
};

/** The welcome banner's sky: a periwinkle sky on the right, layered clouds, stars,
 * a shooting star and a cat sitting in the clouds with its face always in view. */
export function WelcomeSky() {
  return (
    <svg className="welcome-sky" viewBox="0 0 700 220" preserveAspectRatio="xMaxYMax meet" aria-hidden="true">
      <defs>
        <linearGradient id="ws-sky" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="var(--sky-1, #D9D2F4)" stopOpacity="0" />
          <stop offset="0.32" stopColor="var(--sky-1, #D9D2F4)" stopOpacity="0.55" />
          <stop offset="0.7" stopColor="var(--sky-2, #C7C3EE)" stopOpacity="0.95" />
          <stop offset="1" stopColor="var(--sky-3, #BFC6EF)" stopOpacity="1" />
        </linearGradient>
        <linearGradient id="ws-sky-v" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FFFFFF" stopOpacity="0" />
          <stop offset="1" stopColor="var(--sky-low, #F6EAF6)" stopOpacity="0.55" />
        </linearGradient>
        <radialGradient id="ws-glow" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="var(--sky-glow, #FFF1DC)" stopOpacity="0.95" />
          <stop offset="1" stopColor="var(--sky-glow, #FFF1DC)" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="ws-trail" x1="1" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FFFFFF" stopOpacity="0" />
          <stop offset="1" stopColor="var(--sky-star, #F3DC9F)" stopOpacity="0.95" />
        </linearGradient>
      </defs>
      <circle cx="540" cy="110" r="120" fill="url(#ws-glow)" />
      {/* shooting star */}
      <path d="M478 18 L352 74" stroke="url(#ws-trail)" strokeWidth="3" strokeLinecap="round" />
      <Star x={348} y={76} r={11} fill="var(--sky-star, #F3DC9F)" />
      {/* stars */}
      <Star x={262} y={52} r={7} fill="var(--sky-star-2, #FFFFFF)" className="sparkle" />
      <Star x={640} y={34} r={9} fill="var(--sky-star-2, #FFFFFF)" className="sparkle d2" />
      <Star x={668} y={128} r={7} fill="var(--sky-star, #F3DC9F)" className="sparkle d3" />
      <Star x={440} y={128} r={6} fill="var(--sky-star, #F3DC9F)" />
      <Star x={612} y={182} r={8} fill="var(--sky-star, #F3DC9F)" />
      <circle cx="420" cy="30" r="2" fill="var(--sky-star-2, #FFFFFF)" /><circle cx="560" cy="22" r="1.8" fill="var(--sky-star-2, #FFFFFF)" />
      <circle cx="300" cy="120" r="1.6" fill="var(--sky-star-2, #FFFFFF)" /><circle cx="690" cy="80" r="1.8" fill="var(--sky-star-2, #FFFFFF)" />
      {/* back clouds */}
      <Puff d={cloudPath(540, 150, 170)} fill="var(--sky-cloud-back, #D2CBF1)" />
      <Puff d={cloudPath(390, 178, 200)} fill="var(--sky-cloud-back, #D2CBF1)" opacity={0.9} />
      <Puff d={cloudPath(620, 196, 120)} fill="var(--sky-cloud-back, #D2CBF1)" opacity={0.9} />
      {/* cat */}
      <g transform="translate(492 60)">
        <ellipse cx="0" cy="92" rx="62" ry="44" fill="var(--cat, #FFFFFF)" stroke="var(--cat-line, #DCD3F0)" strokeWidth="2" />
        <path d="M-50 22 l-6 -42 34 22z" fill="var(--cat, #FFFFFF)" stroke="var(--cat-line, #DCD3F0)" strokeWidth="2" strokeLinejoin="round" />
        <path d="M50 22 l6 -42 -34 22z" fill="var(--cat, #FFFFFF)" stroke="var(--cat-line, #DCD3F0)" strokeWidth="2" strokeLinejoin="round" />
        <ellipse cx="0" cy="38" rx="60" ry="47" fill="var(--cat, #FFFFFF)" stroke="var(--cat-line, #DCD3F0)" strokeWidth="2" />
        <path d="M-45 -6 l-2.5 -16 13 9z" fill="#F7D3E5" />
        <path d="M45 -6 l2.5 -16 -13 9z" fill="#F7D3E5" />
        <circle cx="-18" cy="36" r="5" fill="#39365F" /><circle cx="18" cy="36" r="5" fill="#39365F" />
        <circle cx="-16.4" cy="34.4" r="1.6" fill="#FFFFFF" /><circle cx="19.6" cy="34.4" r="1.6" fill="#FFFFFF" />
        <path d="M-6 48 q3 4 6 0 q3 4 6 0" stroke="#39365F" strokeWidth="2" fill="none" strokeLinecap="round" />
        <ellipse cx="-34" cy="50" rx="9" ry="5" fill="#F7C9DE" opacity="0.9" />
        <ellipse cx="34" cy="50" rx="9" ry="5" fill="#F7C9DE" opacity="0.9" />
      </g>
      {/* middle and front clouds: they wrap the cat's body, never its face */}
      <Puff d={cloudPath(330, 214, 210)} fill="var(--sky-cloud-mid, #ECE7FB)" />
      <Puff d={cloudPath(590, 214, 150)} fill="var(--sky-cloud-mid, #ECE7FB)" />
      <Puff d={cloudPath(398, 226, 196)} fill="var(--sky-cloud-front, #FFFFFF)" />
      <Puff d={cloudPath(250, 232, 170)} fill="var(--sky-cloud-pink, #FCF1F6)" />
      <Puff d={cloudPath(560, 232, 160)} fill="var(--sky-cloud-front, #FFFFFF)" />
    </svg>
  );
}

/** Sidebar logo: a little jar holding a star. */
export function StarJarLogo() {
  return (
    <svg className="star-jar" viewBox="0 0 64 72" aria-hidden="true">
      <rect x="22" y="4" width="20" height="10" rx="3" fill="#E8C987" stroke="#D9B66C" strokeWidth="1.5" />
      <path d="M24 14 h16 v8 c10 4 16 12 16 22 a24 24 0 0 1 -48 0 c0 -10 6 -18 16 -22z" fill="rgba(255,255,255,0.88)" stroke="#E7DDF5" strokeWidth="2" />
      <path d="M14 48 a18 18 0 0 0 36 0z" fill="#E7DDF5" opacity="0.7" />
      <Star x={32} y={44} r={11} fill="#E8C987" />
      <path d="M20 34 q2 -6 8 -8" stroke="#FFFFFF" strokeWidth="3" strokeLinecap="round" fill="none" />
    </svg>
  );
}

/** Fluffy glowing clouds for the bottom of the sidebar (below every control). */
export function SidebarClouds() {
  return (
    <svg className="sidebar-clouds" viewBox="0 0 250 130" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <defs>
        <radialGradient id="sb-glow" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="var(--sb-glow, #FFE6D2)" stopOpacity="0.85" />
          <stop offset="1" stopColor="var(--sb-glow, #FFE6D2)" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse cx="120" cy="100" rx="120" ry="52" fill="url(#sb-glow)" />
      <Star x={36} y={30} r={5} fill="#F3DC9F" className="sparkle" />
      <Star x={206} y={22} r={4} fill="#FFFFFF" className="sparkle d2" />
      <Star x={150} y={52} r={3} fill="#F3DC9F" />
      <Puff d={cloudPath(-20, 112, 140)} fill="var(--sb-cloud-back, #B5AEE4)" />
      <Puff d={cloudPath(120, 104, 150)} fill="var(--sb-cloud-back, #B5AEE4)" />
      <Puff d={cloudPath(30, 124, 150)} fill="var(--sb-cloud-mid, #D8D1F6)" />
      <Puff d={cloudPath(150, 126, 120)} fill="var(--sb-cloud-mid, #D8D1F6)" />
      <Puff d={cloudPath(-10, 136, 130)} fill="var(--sb-cloud-front, #FFF4F2)" />
      <Puff d={cloudPath(90, 140, 160)} fill="var(--sb-cloud-front, #FFF4F2)" />
    </svg>
  );
}

/** Flower sprig for a card corner. */
export function FlowerSprig() {
  return (
    <svg className="deco-flower" viewBox="0 0 44 60" aria-hidden="true">
      <path d="M22 60 C22 44 24 30 30 16" stroke="#A9CDB8" strokeWidth="2" fill="none" strokeLinecap="round" />
      <path d="M23 44 q-12 -2 -14 -12 q12 1 14 12z" fill="#BFDDCB" />
      <path d="M25 34 q10 -4 11 -13 q-10 3 -11 13z" fill="#BFDDCB" />
      <circle cx="30" cy="12" r="5" fill="#E9D6F2" /><circle cx="36" cy="16" r="4.5" fill="#E9D6F2" /><circle cx="25" cy="17" r="4.5" fill="#E9D6F2" />
      <circle cx="30" cy="15" r="2.6" fill="#F3DC9F" />
    </svg>
  );
}

/** A sprout on a soft cloud, for the bottom of a card. */
export function SproutCloud() {
  return (
    <svg className="deco-sprout" viewBox="-6 -4 132 66" aria-hidden="true">
      <Puff d={cloudPath(0, 60, 120)} fill="var(--surface-3, #EFE9FA)" opacity={0.8} />
      <path d="M62 50 C62 40 62 32 62 26" stroke="#8FC2A6" strokeWidth="2.4" fill="none" strokeLinecap="round" />
      <path d="M62 34 q-14 -2 -18 -14 q14 0 18 14z" fill="#B7DEC9" />
      <path d="M62 30 q12 -4 16 -16 q-13 2 -16 16z" fill="#A6D4BB" />
    </svg>
  );
}

/** Tiny leafy sprig for card corners. */
export function Sprig() {
  return (
    <svg className="deco-sprig" viewBox="0 0 24 40" aria-hidden="true">
      <path d="M12 40 C12 28 14 18 20 6" stroke="#9CCDB4" strokeWidth="2" fill="none" strokeLinecap="round" />
      <path d="M13 26 q-9 -2 -10 -10 q9 1 10 10z" fill="#B7DEC9" />
      <path d="M15 16 q8 -3 8 -11 q-8 2 -8 11z" fill="#B7DEC9" />
    </svg>
  );
}

/** A small gold star used as a corner accent. */
export function GoldStar({ className = 'deco-star' }: { className?: string }) {
  return <svg className={className} viewBox="0 0 20 20" aria-hidden="true"><Star x={10} y={10} r={9} fill="#E8C987" /></svg>;
}
