// Carnation Garden illustrations (theme id "classic"). The pictures are original
// watercolours rendered by scripts/carnation-art into transparent WebP files
// (bundled, so they work offline). All of them are decorative: hidden from
// screen readers, never clickable, and placed clear of text and controls.
import bannerLeft from '../assets/carnation/banner-left.webp';
import bannerRight from '../assets/carnation/banner-right.webp';
import corner from '../assets/carnation/corner.webp';
import emptyCountdown from '../assets/carnation/empty-countdown.webp';
import emptyGoals from '../assets/carnation/empty-goals.webp';
import emptyHabits from '../assets/carnation/empty-habits.webp';
import emptyNotes from '../assets/carnation/empty-notes.webp';
import emptyStats from '../assets/carnation/empty-stats.webp';
import emptyTasks from '../assets/carnation/empty-tasks.webp';
import flower from '../assets/carnation/flower.webp';
import flowerStem from '../assets/carnation/flower-stem.webp';
import reflection from '../assets/carnation/reflection.webp';
import sidebar from '../assets/carnation/sidebar.webp';
import sprig from '../assets/carnation/sprig.webp';
import wreath from '../assets/carnation/wreath.webp';

export const carnationIconUrl = flower;

const Pic = ({ src, className }: { src: string; className: string }) => (
  <img src={src} alt="" aria-hidden="true" draggable={false} className={`car-pic ${className}`} />
);

/** Little carnation used after page titles and in the greeting. */
export const CarnationMark = ({ stem, className = '' }: { stem?: boolean; className?: string }) => <Pic src={stem ? flowerStem : flower} className={`car-mark ${className}`} />;

/** A quiet botanical detail in a card corner (positioned in carnation.css). */
export const CarnationDeco = ({ kind }: { kind: 'corner' | 'sprig' }) => <Pic src={kind === 'corner' ? corner : sprig} className={`car-deco car-${kind}`} />;

export const CarnationBanner = () => (
  <div className="car-banner" aria-hidden="true">
    <Pic src={bannerLeft} className="left" />
    <Pic src={bannerRight} className="right" />
  </div>
);
export const SidebarCarnations = () => <div className="car-garden" aria-hidden="true"><Pic src={sidebar} className="" /></div>;
export const ReflectionArt = () => <Pic src={reflection} className="car-reflection" />;
export const WreathArt = () => <Pic src={wreath} className="car-wreath" />;

// ---------- Empty states ----------
const empty = (src: string) => function CarnationEmptyArt() { return <Pic src={src} className="illustration" />; };
export const CarHabitsArt = empty(emptyHabits);
export const CarGoalsArt = empty(emptyGoals);
export const CarTasksArt = empty(emptyTasks);
export const CarNotesArt = empty(emptyNotes);
export const CarCountdownArt = empty(emptyCountdown);
export const CarStatsArt = empty(emptyStats);
