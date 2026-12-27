import { DASHBOARD_SECTIONS, SCHEMA_VERSION } from './schema';
import type { AppData, Category, EventCategory, GoalCategory, Settings } from './types';
import { DEFAULT_TIME_ZONE } from './logic/tz';

export const DEFAULT_CATEGORIES: Category[] = [
  { id: 'cat-work', name: 'Work', color: 'blue', icon: '🛰️' },
  { id: 'cat-personal', name: 'Personal', color: 'lavender', icon: '🌙' },
  { id: 'cat-study', name: 'Study', color: 'mint', icon: '🔭' },
  { id: 'cat-other', name: 'Other', color: 'cream', icon: '✨' },
];

export const FALLBACK_CATEGORY_ID = 'cat-other';

/** Fixed timestamp so default goal categories are identical everywhere. */
const DEFAULTS_CREATED_AT = '2026-12-14T00:00:00.000Z';

export const DEFAULT_GOAL_CATEGORIES: GoalCategory[] = [
  { id: 'gcat-learning', name: 'Learning', color: 'lavender', icon: '🔭', order: 0, createdAt: DEFAULTS_CREATED_AT },
  { id: 'gcat-career', name: 'Career', color: 'blue', icon: '🚀', order: 1, createdAt: DEFAULTS_CREATED_AT },
  { id: 'gcat-growth', name: 'Personal', color: 'pink', icon: '🌙', order: 2, createdAt: DEFAULTS_CREATED_AT },
  { id: 'gcat-health', name: 'Health & Lifestyle', color: 'mint', icon: '🌿', order: 3, createdAt: DEFAULTS_CREATED_AT },
  { id: 'gcat-faith', name: 'Faith & Community', color: 'peach', icon: '🕊️', order: 4, createdAt: DEFAULTS_CREATED_AT },
  { id: 'gcat-finance', name: 'Finance', color: 'cream', icon: '🪙', order: 5, createdAt: DEFAULTS_CREATED_AT },
];

export const DEFAULT_EVENT_CATEGORIES: EventCategory[] = [
  { id: 'ecat-work', name: 'Work', color: 'blue', icon: '🛰️', order: 0, createdAt: DEFAULTS_CREATED_AT },
  { id: 'ecat-personal', name: 'Personal', color: 'pink', icon: '🌙', order: 1, createdAt: DEFAULTS_CREATED_AT },
  { id: 'ecat-study', name: 'Study', color: 'lavender', icon: '🔭', order: 2, createdAt: DEFAULTS_CREATED_AT },
  { id: 'ecat-health', name: 'Health', color: 'mint', icon: '🌿', order: 3, createdAt: DEFAULTS_CREATED_AT },
  { id: 'ecat-social', name: 'Family & Friends', color: 'peach', icon: '🎉', order: 4, createdAt: DEFAULTS_CREATED_AT },
  { id: 'ecat-faith', name: 'Faith & Community', color: 'cream', icon: '🕊️', order: 5, createdAt: DEFAULTS_CREATED_AT },
];
export const FALLBACK_EVENT_CATEGORY_ID = 'ecat-personal';

/** Where goals go when no better category is known. */
export const FALLBACK_GOAL_CATEGORY_ID = 'gcat-growth';

export function createEmptyData(): AppData {
  return {
    schemaVersion: SCHEMA_VERSION,
    goalCategories: DEFAULT_GOAL_CATEGORIES.map((c) => ({ ...c })),
    goals: [],
    tasks: [],
    categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })),
    habits: [],
    notes: [],
    eventCategories: DEFAULT_EVENT_CATEGORIES.map((c) => ({ ...c })),
    events: [],
    externalEvents: [],
    noteFolders: [],
    docFolders: [],
    documents: [],
    goalProgress: [],
    activityLog: [],
    reviews: [],
    countdowns: [],
  };
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'dark',
  appearance: { palette: 'cosmic', updatedAt: null },
  alwaysOnTopWidget: true,
  alwaysOnTopDashboard: false,
  launchAtStartup: false,
  startWith: 'dashboard',
  closeToTray: true,
  showWidget: false,
  weekStartsOn: 1,
  dashboard: { order: [...DASHBOARD_SECTIONS], hidden: [] },
  sidebarCollapsed: false,
  motion: 'system',
  displayName: '',
  onboarded: false,
  calendar: { timeZone: DEFAULT_TIME_ZONE, defaultView: 'month', defaultReminderMinutes: 15, remindersEnabled: true },
  library: { rootDir: null },
  widget: { opacity: 1, tab: 'today', mini: false },
  windows: {
    dashboard: { width: 1400, height: 900 },
    widget: { width: 340, height: 480 },
  },
};
