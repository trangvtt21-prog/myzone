import { appDataSchema, SCHEMA_VERSION } from './schema';
import { createEmptyData, DEFAULT_CATEGORIES, DEFAULT_EVENT_CATEGORIES, DEFAULT_GOAL_CATEGORIES, FALLBACK_GOAL_CATEGORY_ID } from './defaults';
import type { AppData } from './types';

type Doc = Record<string, unknown>;
interface MigrationContext { at: string; notes: string[] }
type Migration = (data: Doc, ctx: MigrationContext) => Doc;

// ---------- v1 -> v2: goal categories, goal priority/order, milestone tasks ----------

/** Keyword rules used to place existing goals into a default category. First match with the highest score wins. */
const CATEGORY_KEYWORDS: [string, string[]][] = [
  ['gcat-learning', ['learn', 'study', 'studying', 'course', 'class', 'exam', 'exams', 'read', 'reading', 'book', 'books', 'language', 'english', 'ielts', 'toefl', 'skill', 'skills', 'certificate', 'certification', 'degree', 'school', 'university', 'thesis', 'lesson', 'lessons', 'practice', '📚', '🧠', '✍️']],
  ['gcat-career', ['work', 'job', 'career', 'project', 'portfolio', 'promotion', 'client', 'clients', 'business', 'interview', 'resume', 'cv', 'office', 'launch', 'startup', 'meeting', 'boss', 'team', '💼']],
  ['gcat-health', ['health', 'healthy', 'gym', 'run', 'running', 'exercise', 'workout', 'fitness', 'weight', 'diet', 'sleep', 'water', 'yoga', 'meditate', 'meditation', 'walk', 'walking', 'marathon', 'eat', 'eating', 'doctor', 'steps', '💪', '🏃‍♀️', '🧘', '💧', '🍎', '😴']],
  ['gcat-faith', ['faith', 'church', 'pray', 'prayer', 'bible', 'god', 'volunteer', 'volunteering', 'community', 'charity', 'serve', 'ministry', 'temple', 'mosque', 'worship', 'mass']],
  ['gcat-finance', ['money', 'save', 'saving', 'savings', 'budget', 'debt', 'invest', 'investing', 'investment', 'finance', 'finances', 'income', 'salary', 'loan', 'emergency fund', '💰']],
];

export function guessGoalCategory(goal: { title?: unknown; description?: unknown; emoji?: unknown }): { categoryId: string; matched: string[] } {
  const hay = [goal.title, goal.description, goal.emoji].filter((x) => typeof x === 'string').join(' ').toLowerCase();
  let best = { categoryId: FALLBACK_GOAL_CATEGORY_ID, matched: [] as string[] };
  for (const [categoryId, words] of CATEGORY_KEYWORDS) {
    const matched = words.filter((w) => (/^[a-z ]+$/.test(w) ? new RegExp(`(^|[^a-z])${w}([^a-z]|$)`).test(hay) : hay.includes(w)));
    if (matched.length > best.matched.length) best = { categoryId, matched };
  }
  return best;
}

const PRIORITIES = new Set(['low', 'medium', 'high']);

const v1ToV2: Migration = (d, ctx) => {
  const goals = Array.isArray(d.goals) ? (d.goals as unknown[]) : [];
  const hasCategories = Array.isArray(d.goalCategories) && (d.goalCategories as unknown[]).length > 0;
  const goalCategories = hasCategories ? d.goalCategories : DEFAULT_GOAL_CATEGORIES.map((c) => ({ ...c }));
  const known = new Set((goalCategories as { id?: unknown }[]).map((c) => c.id));
  const migratedGoals = goals.map((raw, i) => {
    if (!raw || typeof raw !== 'object') return raw; // left for validation to quarantine
    const g = raw as Doc;
    // Every existing field is kept as is; only missing v2 fields are added.
    const out: Doc = { ...g };
    if (typeof g.categoryId !== 'string' || !known.has(g.categoryId)) {
      const guess = guessGoalCategory(g);
      out.categoryId = guess.categoryId;
      ctx.notes.push(`Goal "${String(g.title ?? g.id)}" → ${guess.categoryId}${guess.matched.length ? ` (matched: ${guess.matched.join(', ')})` : ' (no keyword match, default category)'}`);
    }
    if (typeof g.priority !== 'string' || !PRIORITIES.has(g.priority)) out.priority = 'medium';
    if (typeof g.order !== 'number') out.order = i;
    return out;
  });
  return { ...d, goalCategories, goals: migratedGoals, schemaVersion: 2 };
};

// ---------- v2 -> v3: internal calendar (purely additive) ----------
const v2ToV3: Migration = (d, ctx) => {
  const has = (k: string) => Array.isArray(d[k]) && (d[k] as unknown[]).length > 0;
  ctx.notes.push('Added the calendar: 6 event categories, no events yet. Tasks, goals and habits show on the calendar from their own data (nothing copied).');
  return {
    ...d,
    eventCategories: has('eventCategories') ? d.eventCategories : DEFAULT_EVENT_CATEGORIES.map((c) => ({ ...c })),
    events: Array.isArray(d.events) ? d.events : [],
    externalEvents: Array.isArray(d.externalEvents) ? d.externalEvents : [],
    schemaVersion: 3,
  };
};

// ---------- v3 -> v4: notes knowledge base + document library (purely additive) ----------
// Existing notes are left exactly as they are: no format field means plain text.
const v3ToV4: Migration = (d, ctx) => {
  const notes = Array.isArray(d.notes) ? d.notes.length : 0;
  ctx.notes.push(`Added note folders, tags, links and the document library. ${notes} existing note(s) kept unchanged as plain text.`);
  return {
    ...d,
    noteFolders: Array.isArray(d.noteFolders) ? d.noteFolders : [],
    docFolders: Array.isArray(d.docFolders) ? d.docFolders : [],
    documents: Array.isArray(d.documents) ? d.documents : [],
    schemaVersion: 4,
  };
};

// ---------- v4 -> v5: progress history, deleted-item history, reflections (purely additive) ----------
// No existing goal, habit or task is changed, and no past progress is made up:
// history starts with the first thing recorded after the upgrade.
const v4ToV5: Migration = (d, ctx) => {
  ctx.notes.push('Added goal progress history, history of deleted items, and reflections. Existing goals, tasks and habits are unchanged; no past progress was created.');
  const list = (k: string) => (Array.isArray(d[k]) ? d[k] : []);
  return { ...d, goalProgress: list('goalProgress'), activityLog: list('activityLog'), reviews: list('reviews'), schemaVersion: 5 };
};

// ---------- v5 -> v6: first Myzone version (purely additive) ----------
// Only runs when a backup from the older engine is imported by hand.
const v5ToV6: Migration = (d, ctx) => {
  ctx.notes.push('Added countdowns, sub-goals, task times, subtasks, repeats and tags. Existing items are unchanged.');
  return { ...d, countdowns: Array.isArray(d.countdowns) ? d.countdowns : [], schemaVersion: 6 };
};

/** migrations[n] upgrades a document from version n to n + 1. */
const migrations: Record<number, Migration> = {
  0: (d) => ({ ...createEmptyData(), ...d, goalCategories: [], eventCategories: [], events: [], externalEvents: [], noteFolders: [], docFolders: [], documents: [], schemaVersion: 1 }),
  1: v1ToV2,
  2: v2ToV3,
  3: v3ToV4,
  4: v4ToV5,
  5: v5ToV6,
};

export interface DroppedItem { collection: string; item: unknown; error: string }

export interface LoadResult {
  data: AppData;
  migrated: boolean;
  repaired: boolean;
  /** The stored document is from a newer version of the app than this one. */
  newerVersion: boolean;
  fromVersion: number;
  /** Items that failed validation and were removed. Callers must keep them (quarantine). */
  dropped: DroppedItem[];
}

const COLLECTIONS = ['goalCategories', 'goals', 'tasks', 'categories', 'habits', 'notes', 'eventCategories', 'events', 'externalEvents', 'noteFolders', 'docFolders', 'documents', 'goalProgress', 'activityLog', 'reviews', 'countdowns'] as const;

/**
 * Bring any stored document up to the current schema. Unknown fields are kept.
 * Invalid items are removed from the result but returned in `dropped` so they
 * can be written to a quarantine file instead of being lost.
 */
export function migrateAndValidate(raw: unknown, now: string = new Date().toISOString()): LoadResult {
  const empty = (repaired: boolean): LoadResult => ({ data: createEmptyData(), migrated: false, repaired, newerVersion: false, fromVersion: SCHEMA_VERSION, dropped: [] });
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return empty(true);
  let doc = raw as Doc;
  const fromVersion = typeof doc.schemaVersion === 'number' ? doc.schemaVersion : 0;
  let version = fromVersion;
  const newerVersion = fromVersion > SCHEMA_VERSION;
  const migrated = version < SCHEMA_VERSION;
  const ctx: MigrationContext = { at: now, notes: [] };
  while (version < SCHEMA_VERSION) {
    const step = migrations[version];
    if (!step) break;
    doc = step(doc, ctx);
    version++;
  }
  if (migrated && fromVersion >= 1) {
    const log = Array.isArray(doc.migrationLog) ? (doc.migrationLog as unknown[]) : [];
    doc = { ...doc, migrationLog: [...log, { from: fromVersion, to: SCHEMA_VERSION, at: now, notes: ctx.notes.slice(0, 1000) }] };
  }

  const finish = (data: AppData, repaired: boolean, dropped: DroppedItem[]): LoadResult => {
    if (!data.categories.length) data.categories = DEFAULT_CATEGORIES.map((c) => ({ ...c }));
    if (!data.goalCategories.length) data.goalCategories = DEFAULT_GOAL_CATEGORIES.map((c) => ({ ...c }));
    if (!data.eventCategories.length) data.eventCategories = DEFAULT_EVENT_CATEGORIES.map((c) => ({ ...c }));
    return { data, migrated, repaired, newerVersion, fromVersion, dropped };
  };

  const parsed = appDataSchema.safeParse(doc);
  if (parsed.success) return finish(parsed.data, false, []);

  // Salvage: keep every item that is individually valid, report the rest.
  const shape = appDataSchema.shape;
  const dropped: DroppedItem[] = [];
  const pick = <K extends (typeof COLLECTIONS)[number]>(key: K): AppData[K] => {
    const value = doc[key];
    if (value !== undefined && !Array.isArray(value)) dropped.push({ collection: key, item: value, error: 'not a list' });
    const list = Array.isArray(value) ? (value as unknown[]) : [];
    const item = shape[key].element;
    return list.flatMap((x) => {
      const r = item.safeParse(x);
      if (r.success) return [r.data];
      dropped.push({ collection: key, item: x, error: r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
      return [];
    }) as AppData[K];
  };
  const extras: Doc = {};
  for (const [k, v] of Object.entries(doc)) if (!(k in shape)) extras[k] = v; // unknown top-level keys are kept
  const log = shape.migrationLog.safeParse(doc.migrationLog);
  const data = {
    ...extras,
    schemaVersion: newerVersion ? fromVersion : SCHEMA_VERSION,
    goalCategories: pick('goalCategories'),
    goals: pick('goals'),
    tasks: pick('tasks'),
    categories: pick('categories'),
    habits: pick('habits'),
    notes: pick('notes'),
    eventCategories: pick('eventCategories'),
    events: pick('events'),
    externalEvents: pick('externalEvents'),
    noteFolders: pick('noteFolders'),
    docFolders: pick('docFolders'),
    documents: pick('documents'),
    goalProgress: pick('goalProgress'),
    activityLog: pick('activityLog'),
    reviews: pick('reviews'),
    countdowns: pick('countdowns'),
    ...(log.success && log.data ? { migrationLog: log.data } : {}),
  } as AppData;
  return finish(data, true, dropped);
}
