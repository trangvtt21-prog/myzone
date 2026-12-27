// Sunflower Daylight illustrations. The pictures are original drawings rendered
// by scripts/sunflower-art into transparent WebP files (bundled, so they work
// offline). All of them are decorative: hidden from screen readers, never
// clickable, and placed where they don't cover text or controls.
import banner from '../assets/sunflower/banner.webp';
import bannerDark from '../assets/sunflower/banner-dark.webp';
import cornerFlower from '../assets/sunflower/corner-flower.webp';
import cornerLeaves from '../assets/sunflower/corner-leaves.webp';
import edgeBloom from '../assets/sunflower/edge-bloom.webp';
import edgeFlower from '../assets/sunflower/edge-flower.webp';
import emptyCountdown from '../assets/sunflower/empty-countdown.webp';
import emptyGoals from '../assets/sunflower/empty-goals.webp';
import emptyHabits from '../assets/sunflower/empty-habits.webp';
import emptyNotes from '../assets/sunflower/empty-notes.webp';
import emptyStats from '../assets/sunflower/empty-stats.webp';
import emptyTasks from '../assets/sunflower/empty-tasks.webp';
import flower from '../assets/sunflower/flower.webp';
import flowerStem from '../assets/sunflower/flower-stem.webp';
import garden from '../assets/sunflower/sidebar-garden.webp';
import gardenDark from '../assets/sunflower/sidebar-garden-dark.webp';
import logo from '../assets/sunflower/logo.webp';
import petal from '../assets/sunflower/petal.webp';
import sprig from '../assets/sunflower/sprig.webp';
import sprigPair from '../assets/sunflower/sprig-pair.webp';

export const sunflowerIconUrl = flower;

const Pic = ({ src, className }: { src: string; className: string }) => (
  <img src={src} alt="" aria-hidden="true" draggable={false} className={`sun-pic ${className}`} />
);

// ---------- Card decorations ----------
const DECO = {
  'corner-flower': cornerFlower, 'corner-leaves': cornerLeaves, 'edge-flower': edgeFlower,
  'edge-bloom': edgeBloom, sprig, 'sprig-pair': sprigPair,
};
/** A quiet botanical detail in a card corner (positioned in sunflower.css). */
export const SunDeco = ({ kind }: { kind: keyof typeof DECO }) => <Pic src={DECO[kind]} className={`sun-deco sun-${kind}`} />;

/** Little sunflower used after headings and as the brand mark. */
export const SunflowerMark = ({ stem, className = '' }: { stem?: boolean; className?: string }) => <Pic src={stem ? flowerStem : flower} className={`sun-mark ${className}`} />;

// ---------- Large scenes (day and evening versions; CSS shows the right one) ----------
export function SunflowerBanner() {
  return (
    <div className="sun-banner" aria-hidden="true">
      <Pic src={banner} className="sun-scene day" />
      <Pic src={bannerDark} className="sun-scene evening" />
      <Pic src={petal} className="sun-petal p1" />
      <Pic src={petal} className="sun-petal p2" />
      <Pic src={petal} className="sun-petal p3" />
    </div>
  );
}

export const SunflowerLogo = () => <Pic src={logo} className="sun-logo" />;

export function SidebarGarden() {
  return (
    <div className="sun-garden" aria-hidden="true">
      <Pic src={garden} className="day" />
      <Pic src={gardenDark} className="evening" />
    </div>
  );
}

// ---------- Empty states ----------
const empty = (src: string) => function SunflowerEmptyArt() { return <Pic src={src} className="illustration" />; };
export const SunHabitsArt = empty(emptyHabits);
export const SunGoalsArt = empty(emptyGoals);
export const SunTasksArt = empty(emptyTasks);
export const SunNotesArt = empty(emptyNotes);
export const SunCountdownArt = empty(emptyCountdown);
export const SunStatsArt = empty(emptyStats);
