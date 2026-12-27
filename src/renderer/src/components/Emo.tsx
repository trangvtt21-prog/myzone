import type { LucideIcon } from 'lucide-react';
import { Star } from '../illustrations/cosmos';

/** Heading mark: a line icon in a soft chip, or the small gold star after a page title. Decorative only. */
export function Emo({ icon: Icon, tone = 'lavender' }: { icon?: LucideIcon; tone?: 'lavender' | 'blue' | 'peach' | 'gold' | 'mint' | 'purple' }) {
  if (!Icon) return <Star className="title-mark" />;
  return <span className={`ico-chip ico-${tone}`} aria-hidden="true"><Icon size={15} strokeWidth={2} /></span>;
}
