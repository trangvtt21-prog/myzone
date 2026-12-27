import {
  CalendarDays, ChartColumn, CheckSquare, House, Hourglass, LibraryBig, Orbit, Repeat2, Settings, StickyNote, Target, type LucideIcon,
} from 'lucide-react';

export interface NavEntry { to: string; label: string; icon: LucideIcon; end?: boolean }
/** Main sections in sidebar order; Ctrl+1 to Ctrl+9 open the first nine. */
export const NAV: NavEntry[] = [
  { to: '/', label: 'Home', icon: House, end: true },
  { to: '/goals', label: 'Goals', icon: Target },
  { to: '/countdown', label: 'Countdown', icon: Hourglass },
  { to: '/tasks', label: 'To-do', icon: CheckSquare },
  { to: '/habits', label: 'Habits', icon: Repeat2 },
  { to: '/notes', label: 'Notes', icon: StickyNote },
  { to: '/statistics', label: 'Statistics', icon: ChartColumn },
  { to: '/calendar', label: 'Calendar', icon: CalendarDays },
  { to: '/library', label: 'Library', icon: LibraryBig },
  { to: '/growth', label: 'Growth Analytics', icon: Orbit },
];
export const SETTINGS_NAV: NavEntry = { to: '/settings', label: 'Settings', icon: Settings };
