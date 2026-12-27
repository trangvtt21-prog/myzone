// Empty-state art follows the active palette (each theme has its own set).
import { useActivePalette } from '../hooks/useTheme';
import { CarCountdownArt, CarGoalsArt, CarHabitsArt, CarNotesArt, CarStatsArt, CarTasksArt } from './carnation';
import { CatNapArt, FlowerCloudArt, MoonCloudArt, PlanetArt, StarSteps } from './celestial';
import { SunCountdownArt, SunGoalsArt, SunHabitsArt, SunNotesArt, SunStatsArt, SunTasksArt } from './sunflower';

type Art = () => React.ReactElement;
const pick = (Classic: Art, Celestial: Art, Sunflower: Art) => function Art() {
  const palette = useActivePalette();
  if (palette === 'celestial') return <Celestial />;
  if (palette === 'sunflower-daylight') return <Sunflower />;
  return <Classic />;
};
export const PlantArt = pick(CarHabitsArt, FlowerCloudArt, SunHabitsArt);
export const CloudStarArt = pick(CarGoalsArt, PlanetArt, SunGoalsArt);
export const ClipboardArt = pick(CarTasksArt, CatNapArt, SunTasksArt);
export const NotesArt = pick(CarNotesArt, MoonCloudArt, SunNotesArt);
export const HourglassArt = pick(CarCountdownArt, MoonCloudArt, SunCountdownArt);
export const ChartArt = pick(CarStatsArt, StarSteps, SunStatsArt);
