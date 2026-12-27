import type { LucideIcon } from 'lucide-react';
import { useActivePalette } from '../hooks/useTheme';
import { CarnationMark } from '../illustrations/carnation';
import { SunflowerMark } from '../illustrations/sunflower';

/**
 * A heading/label emoji shown as the theme's own drawing: a small line icon in a
 * soft chip or, when no icon is given (page titles), the theme's accent (a
 * carnation, a cloud and star, or a sunflower). `e` names the emoji it stands
 * for and is no longer drawn. Decorative only.
 */
export function Emo({ icon: Icon, tone = 'lavender' }: { e: string; icon?: LucideIcon; tone?: 'lavender' | 'blue' | 'peach' | 'gold' | 'mint' }) {
  const palette = useActivePalette();
  if (!Icon) {
    if (palette === 'sunflower-daylight') return <SunflowerMark className="title-mark" />;
    return palette === 'celestial' ? <CloudSpark /> : <CarnationMark className="title-mark" />;
  }
  return <span className={`ico-chip ico-${tone}`} aria-hidden="true"><Icon size={15} strokeWidth={2.2} /></span>;
}

/** Tiny cloud with a sparkle, shown after page titles in Dreamy Celestial. */
export function CloudSpark() {
  return (
    <svg className="cloud-spark" viewBox="0 0 44 26" aria-hidden="true">
      <path d="M8 22a6 6 0 0 1 1-12 8 8 0 0 1 15-2 7 7 0 0 1 10 6 5 5 0 0 1-1 8z" fill="#FFFFFF" stroke="#DCD5F2" strokeWidth="1.5" />
      <path d="M38 2l1.2 3 3 1.2-3 1.2-1.2 3-1.2-3-3-1.2 3-1.2z" fill="#E7D2A9" />
    </svg>
  );
}
