// Zod schemas: the single definition of every data shape.
// Types in types.ts are inferred from these, and the main process uses them
// to validate everything that arrives over IPC.
import { z } from 'zod';
import { isValidTimeZone } from './logic/tz';

/** Myzone starts at 6: 1-5 are the formats of the engine it grew from, kept so an old backup can be imported by hand. */
export const SCHEMA_VERSION = 6;

export const PASTEL_COLORS = ['pink', 'lavender', 'blue', 'mint', 'cream', 'peach'] as const;
export const PRIORITIES = ['low', 'medium', 'high'] as const;
/** Myzone has one design system with two modes: Cosmic Night (dark) and Celestial Daylight (light). */
export const THEME_PALETTES = ['cosmic'] as const;

const id = z.string().min(1).max(64);
const text = (max: number) => z.string().max(max);
export const dateKeySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');
const isoDateTime = z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'Invalid date');
const color = z.enum(PASTEL_COLORS);
export const monthKeySchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Expected YYYY-MM');

// v5. New values are only ever added in NEW optional fields: app versions before
// v2.0 drop (and, when syncing, delete) items whose existing fields hold a value
// they do not know, but they keep unknown fields untouched.
export const GOAL_PERIODS = ['daily', 'weekly', 'monthly', 'quarterly', 'annual', 'custom', 'short-term', 'long-term'] as const;
export const MANUAL_STATUSES = ['not-started', 'on-track', 'behind', 'at-risk'] as const;
/** Days (inclusive) when a goal or habit was paused or archived; no `to` = still paused. */
export const pauseSchema = z.looseObject({ from: dateKeySchema, to: dateKeySchema.optional() });
export const goalTargetSchema = z.looseObject({ value: z.number().positive().max(1e15), unit: z.string().max(40) });
export const planMonthSchema = z.looseObject({ month: monthKeySchema, target: z.number().min(0).max(1e15) });
export const habitLinkSchema = z.looseObject({ habitId: id, perCheckIn: z.number().positive().max(1e12) });

// Persisted objects are "loose": fields this version does not know about are
// kept, so data written by a newer version is never silently stripped.
export const milestoneSchema = z.looseObject({
  id,
  title: text(200),
  done: z.boolean(),
  // v2 (all optional so v1 milestones stay valid as they are)
  description: text(2000).optional(),
  dueDate: dateKeySchema.optional(),
  /** Relative weight in the goal's automatic progress (default 1). */
  weight: z.number().int().min(1).max(10).optional(),
  completedAt: isoDateTime.optional(),
  deletedAt: isoDateTime.optional(),
});

export const goalCategorySchema = z.looseObject({
  id,
  name: text(60).min(1),
  color,
  icon: text(16).optional(),
  order: z.number(),
  createdAt: isoDateTime,
  deletedAt: isoDateTime.optional(),
});

export const goalSchema = z.looseObject({
  id,
  title: text(200).min(1),
  description: text(2000).optional(),
  emoji: text(16).optional(),
  color,
  startDate: isoDateTime,
  deadline: isoDateTime,
  progressMode: z.enum(['time', 'manual', 'milestones']),
  manualProgress: z.number().min(0).max(100),
  milestones: z.array(milestoneSchema).max(100),
  status: z.enum(['active', 'completed', 'archived']),
  pinnedToWidget: z.boolean(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  completedAt: isoDateTime.optional(),
  // v2
  categoryId: id,
  priority: z.enum(PRIORITIES),
  order: z.number(),
  deletedAt: isoDateTime.optional(),
  // v5
  period: z.enum(GOAL_PERIODS).optional(),
  /** 'number': progress is the sum of dated entries (and linked check-ins) against `target`; progressMode is ignored. */
  measure: z.literal('number').optional(),
  target: goalTargetSchema.optional(),
  monthlyPlan: z.array(planMonthSchema).max(240).optional(),
  habitLinks: z.array(habitLinkSchema).max(20).optional(),
  pauses: z.array(pauseSchema).max(500).optional(),
  /** set together with status 'archived' */
  cancelledAt: isoDateTime.optional(),
  /** chosen by the user; always stored apart from the calculated status */
  manualStatus: z.looseObject({ status: z.enum(MANUAL_STATUSES), setAt: isoDateTime }).optional(),
  reflection: text(5000).optional(),
  // v6
  /** the larger goal this one belongs to (never a cycle, see actions.ts) */
  parentId: id.optional(),
  /** habits that support this goal without adding to its number (habitLinks do add) */
  habitIds: z.array(id).max(50).optional(),
});

export const categorySchema = z.looseObject({
  id,
  name: text(40).min(1),
  color,
  icon: text(16).optional(),
});

/**
 * v1.8: where a task / note / event was made from an email. Only the provider's ids
 * and a link back are kept; the message itself is not stored.
 */
export const emailSourceSchema = z.looseObject({
  provider: z.enum(['google', 'microsoft']),
  messageId: z.string().min(1).max(500),
  threadId: z.string().max(500).optional(),
  link: z.string().max(2000).regex(/^https:\/\//, 'https links only').optional(),
  importedAt: isoDateTime,
});

/** v6: open tasks can be waiting to start, under way or blocked. `completed` alone says whether a task is done. */
export const TASK_STATUSES = ['todo', 'in-progress', 'waiting'] as const;
export const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Expected HH:mm');
export const subtaskSchema = z.looseObject({ id, title: text(300).min(1), done: z.boolean() });
/** How a task repeats. Each repeat is its own task, so history and rates count every one exactly once. */
export const taskRepeatSchema = z.looseObject({
  freq: z.enum(['daily', 'weekly', 'monthly', 'yearly']),
  interval: z.number().int().min(1).max(99),
  /** weekly: 0 (Sun) – 6 (Sat); defaults to the weekday of the first due date */
  byWeekday: z.array(z.number().int().min(0).max(6)).min(1).max(7).optional(),
  until: dateKeySchema.optional(),
  /** first due date of the series, so "the 31st" stays the 31st after a short month */
  anchor: dateKeySchema.optional(),
});

export const taskSchema = z.looseObject({
  id,
  title: text(300).min(1),
  notes: text(4000).optional(),
  categoryId: id,
  priority: z.enum(PRIORITIES),
  dueDate: dateKeySchema.optional(),
  goalId: id.optional(),
  milestoneId: id.optional(), // v2: task belongs to a milestone of goalId
  sourceEmail: emailSourceSchema.optional(), // v1.8
  // v6
  dueTime: timeSchema.optional(),
  status: z.enum(TASK_STATUSES).optional(),
  subtasks: z.array(subtaskSchema).max(100).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(50).optional(),
  repeat: taskRepeatSchema.optional(),
  /** id of the first task of a repeating series */
  seriesId: id.optional(),
  /** minutes before dueDate + dueTime (09:00 when there is no time) */
  reminderMinutes: z.number().int().min(0).max(40320).optional(),
  completed: z.boolean(),
  completedAt: isoDateTime.optional(),
  order: z.number(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});

export const habitScheduleSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('daily') }),
  z.object({ type: z.literal('weekdays'), days: z.array(z.number().int().min(0).max(6)).min(1).max(7) }),
  // v6: every `every` days, counted from the day `from`
  z.object({ type: z.literal('interval'), every: z.number().int().min(2).max(365), from: dateKeySchema }),
]);

export const habitSchema = z.looseObject({
  id,
  name: text(120).min(1),
  emoji: text(16).optional(),
  color,
  schedule: habitScheduleSchema,
  checkIns: z.array(dateKeySchema),
  // v6
  /** one of the goal categories */
  categoryId: id.optional(),
  /** daily reminder on scheduled days, HH:mm in the configured time zone */
  reminderTime: timeSchema.optional(),
  archived: z.boolean(),
  createdAt: isoDateTime,
  // v5: which schedule applied from which day (oldest first), and paused / archived days
  scheduleHistory: z.array(z.looseObject({ from: dateKeySchema, schedule: habitScheduleSchema })).max(1000).optional(),
  pauses: z.array(pauseSchema).max(500).optional(),
});

// ---------- v5: progress history, deleted-item history, reflections ----------
export const PROGRESS_KINDS = ['entry', 'void', 'level', 'month'] as const;
/**
 * Append-only goal history.
 *  entry – an amount the user recorded for a day (may be negative)
 *  void  – cancels the entry in `replaces`; a corrected entry also names the one it replaces
 *  level – percentage of a milestone / manual goal at the end of a day it changed
 *  month – what was planned and achieved when a month ended; a later correction adds a new `version`
 */
export const goalProgressSchema = z.looseObject({
  id,
  goalId: id,
  kind: z.enum(PROGRESS_KINDS),
  date: dateKeySchema,
  value: z.number().min(-1e15).max(1e15),
  note: text(1000).optional(),
  replaces: id.optional(),
  month: monthKeySchema.optional(),
  planned: z.number().optional(),
  cumulativePlanned: z.number().optional(),
  cumulativeActual: z.number().optional(),
  percent: z.number().optional(),
  version: z.number().int().min(1).optional(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});

export const ACTIVITY_KINDS = ['task', 'habit', 'goal', 'milestone'] as const;
/** What is kept of an item that was deleted for good, so earlier reports stay correct. */
export const activityLogSchema = z.looseObject({
  id,
  kind: z.enum(ACTIVITY_KINDS),
  refId: id,
  goalId: id.optional(),
  removedAt: isoDateTime,
  item: z.record(z.string(), z.unknown()),
});

export const reviewSchema = z.looseObject({
  id,
  period: z.enum(['month', 'year']),
  key: z.string().regex(/^\d{4}(-(0[1-9]|1[0-2]))?$/),
  answers: z.record(z.string().max(40), text(5000)),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});

// ---------- v6: stand-alone countdowns ----------
export const COUNTDOWN_ART = ['galaxy', 'planet', 'moon', 'orbit', 'constellation'] as const;
export const countdownSchema = z.looseObject({
  id,
  title: text(200).min(1),
  note: text(2000).optional(),
  emoji: text(16).optional(),
  color,
  /** progress runs from start to target */
  start: isoDateTime,
  target: isoDateTime,
  art: z.enum(COUNTDOWN_ART),
  /** a small picture the user chose, stored with the countdown (resized to at most ~300 KB) */
  cover: z.string().max(420_000).regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/, 'Pictures only').optional(),
  eventId: id.optional(),
  pinned: z.boolean(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  deletedAt: isoDateTime.optional(),
});

// ---------- v4: notes knowledge base + document library ----------
export const NOTE_LINK_TYPES = ['goal', 'task', 'milestone', 'event'] as const;
export const STORAGE_STATUSES = ['LOCAL_ONLY', 'SYNC_PENDING', 'SYNCED'] as const;
export const tagSchema = z.string().trim().min(1).max(40);
const tags = z.array(tagSchema).max(50);

export const noteLinkSchema = z.looseObject({
  type: z.enum(NOTE_LINK_TYPES),
  id,
  /** milestones live inside goals, so a milestone link also names its goal */
  goalId: id.optional(),
});

export const noteSchema = z.looseObject({
  id,
  title: text(200),
  /** plain text (v1–v3 notes, widget quick notes) or sanitized HTML when format = 'html' */
  content: text(500_000),
  color,
  /** shown as "favorite" from v1.3 */
  pinned: z.boolean(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  // v4 (all optional so older notes stay valid as they are)
  format: z.enum(['plain', 'html']).optional(),
  /** plain-text copy of an HTML note, used for search and previews */
  text: text(200_000).optional(),
  tags: tags.optional(),
  folderId: id.optional(),
  links: z.array(noteLinkSchema).max(200).optional(),
  deletedAt: isoDateTime.optional(),
});

export const noteFolderSchema = z.looseObject({
  id,
  name: text(80).min(1),
  parentId: id.optional(),
  order: z.number(),
  createdAt: isoDateTime,
  deletedAt: isoDateTime.optional(),
});

export const cloudFileSchema = z.object({
  path: z.string().min(1).max(500),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  size: z.number().int().min(0),
});

/** Folders inside the document library. Each one is a real folder on disk at relPath (relative to the library root). */
export const docFolderSchema = z.looseObject({
  id,
  name: text(200).min(1),
  parentId: id.optional(),
  relPath: z.string().min(1).max(1000),
  createdAt: isoDateTime,
});

/**
 * Metadata for one file in the document library. The file itself stays on disk
 * (relPath, relative to the library root); the database never holds file contents.
 */
export const documentSchema = z.looseObject({
  id,
  name: z.string().min(1).max(255),
  folderId: id.optional(),
  relPath: z.string().min(1).max(1000),
  ext: z.string().max(10),
  mimeType: z.string().max(200),
  size: z.number().int().min(0),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  tags,
  storageStatus: z.enum(STORAGE_STATUSES),
  /** when the user explicitly agreed to sync this file (required for SYNC_PENDING) */
  syncConsentAt: isoDateTime.optional(),
  syncedAt: isoDateTime.optional(),
  originalName: z.string().max(255),
  importedFrom: z.string().max(2000).optional(),
  fileModifiedAt: isoDateTime.optional(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  /** in the library's .trash folder (trashRelPath) and can be restored */
  deletedAt: isoDateTime.optional(),
  trashRelPath: z.string().max(1000).optional(),
  /** set by the startup check when the file is not where it should be */
  missingSince: isoDateTime.optional(),
  lastVerifiedAt: isoDateTime.optional(),
  /** v1.5: the copy in the user's private cloud storage (only after explicit consent) */
  cloudFile: z.lazy(() => cloudFileSchema).optional(),
  /** v6: goals or projects this file belongs to */
  goalIds: z.array(id).max(50).optional(),
});

// ---------- v3: internal calendar ----------
export const wallDateTimeSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'Expected YYYY-MM-DDTHH:mm');
export const timeZoneSchema = z.string().min(1).max(64).refine(isValidTimeZone, 'Unknown time zone');
export const EVENT_STATUSES = ['confirmed', 'tentative', 'cancelled'] as const;
export const RECURRENCE_FREQS = ['daily', 'weekly', 'monthly', 'yearly'] as const;
export const EXTERNAL_PROVIDERS = ['google', 'outlook'] as const;
/** A pastel name or a custom hex color. */
export const eventColorSchema = z.union([color, z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Expected #RRGGBB')]);

export const eventCategorySchema = z.looseObject({
  id,
  name: text(60).min(1),
  color: eventColorSchema,
  icon: text(16).optional(),
  order: z.number(),
  createdAt: isoDateTime,
  deletedAt: isoDateTime.optional(),
});

export const recurrenceSchema = z.looseObject({
  freq: z.enum(RECURRENCE_FREQS),
  interval: z.number().int().min(1).max(99),
  /** weekly: days of week 0 (Sun) – 6 (Sat) in the event's time zone. Defaults to the start day. */
  byWeekday: z.array(z.number().int().min(0).max(6)).min(1).max(7).optional(),
  /** last day (inclusive) an occurrence may start, in the event's time zone */
  until: dateKeySchema.optional(),
  count: z.number().int().min(1).max(1000).optional(),
  /** occurrence start dates (event time zone) that were deleted or moved */
  exdates: z.array(dateKeySchema).max(2000).optional(),
});

export const reminderSchema = z.looseObject({
  id,
  /** minutes before the start (0 = at start). All-day events: before 09:00 on the day. */
  minutesBefore: z.number().int().min(0).max(40320),
});

export const eventDocumentSchema = z.looseObject({
  id,
  title: text(200).min(1),
  url: z.string().max(2000).regex(/^(https?:\/\/|file:\/\/\/|mailto:)/i, 'Use a link starting with https://, file:/// or mailto:').optional(),
  note: text(2000).optional(),
  sourceEmail: emailSourceSchema.optional(), // v1.8
});

/** Internal events only. External calendars live in externalEvents, never here. */
export const eventSchema = z.looseObject({
  id,
  source: z.literal('internal'),
  title: text(300).min(1),
  notes: text(20000).optional(),
  location: text(300).optional(),
  categoryId: id,
  color: eventColorSchema.optional(),
  allDay: z.boolean(),
  /** all-day: YYYY-MM-DD (end inclusive); timed: YYYY-MM-DDTHH:mm wall clock in timeZone (end exclusive) */
  start: z.string().max(16),
  end: z.string().max(16),
  timeZone: timeZoneSchema,
  status: z.enum(EVENT_STATUSES),
  recurrence: recurrenceSchema.optional(),
  /** set on a single changed occurrence of a recurring event */
  recurringEventId: id.optional(),
  originalStart: dateKeySchema.optional(),
  reminders: z.array(reminderSchema).max(10),
  documents: z.array(eventDocumentSchema).max(50),
  taskId: id.optional(),
  goalId: id.optional(),
  sourceEmail: emailSourceSchema.optional(), // v1.8
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  deletedAt: isoDateTime.optional(),
});

/**
 * Mirrors of Google / Outlook events (v1.7: filled by calendar sync). Unique by
 * (source_provider, external_event_id); external_event_id = "<calendar id>::<provider event id>"
 * so the same event in two calendars stays two rows. Changed only by sync or by an
 * explicit user action that is sent to the provider first.
 */
export const externalEventSchema = z.looseObject({
  id,
  source_provider: z.enum(EXTERNAL_PROVIDERS),
  external_event_id: z.string().min(1).max(2100),
  calendar_id: z.string().max(1024).optional(),
  /** the provider's own event id (preserved as-is) */
  provider_event_id: z.string().max(1024).optional(),
  connection_id: z.string().max(100).optional(),
  calendar_name: z.string().max(300).optional(),
  location: text(300).optional(),
  status: z.enum(EVENT_STATUSES).optional(),
  html_link: z.string().max(2000).regex(/^https:\/\//).optional(),
  recurring_event_id: z.string().max(1024).optional(),
  color: z.string().max(20).optional(),
  title: text(300),
  notes: text(20000).optional(),
  allDay: z.boolean(),
  start: z.string().max(25),
  end: z.string().max(25),
  timeZone: timeZoneSchema,
  etag: z.string().max(500).optional(),
  updated_at: isoDateTime.optional(),
  last_synced_at: isoDateTime.optional(),
  deletedAt: isoDateTime.optional(),
});

export const migrationLogEntrySchema = z.looseObject({
  from: z.number().int(),
  to: z.number().int(),
  at: isoDateTime,
  backupFile: z.string().max(500).optional(),
  notes: z.array(z.string().max(500)).max(1000),
});

export const appDataSchema = z.looseObject({
  schemaVersion: z.number().int(),
  goalCategories: z.array(goalCategorySchema),
  goals: z.array(goalSchema),
  tasks: z.array(taskSchema),
  categories: z.array(categorySchema),
  habits: z.array(habitSchema),
  notes: z.array(noteSchema),
  migrationLog: z.array(migrationLogEntrySchema).optional(),
  // v3
  eventCategories: z.array(eventCategorySchema),
  events: z.array(eventSchema),
  externalEvents: z.array(externalEventSchema),
  // v4
  noteFolders: z.array(noteFolderSchema),
  docFolders: z.array(docFolderSchema),
  documents: z.array(documentSchema),
  // v5
  goalProgress: z.array(goalProgressSchema),
  activityLog: z.array(activityLogSchema),
  reviews: z.array(reviewSchema),
  // v6
  countdowns: z.array(countdownSchema),
});

const windowStateSchema = z.object({
  x: z.number().optional(),
  y: z.number().optional(),
  width: z.number().min(200).max(10000),
  height: z.number().min(150).max(10000),
  maximized: z.boolean().optional(),
});

export const appearanceSchema = z.object({
  palette: z.enum(THEME_PALETTES),
  /** when the palette or light/dark mode last changed (ISO); newest wins across devices */
  updatedAt: z.string().max(40).nullable(),
});

/** Home sections, in their default order. */
export const DASHBOARD_SECTIONS = ['stats', 'next-goal', 'deadlines', 'tasks', 'habits', 'week'] as const;

export const settingsSchema = z.object({
  theme: z.enum(['light', 'dark', 'system']),
  appearance: appearanceSchema,
  alwaysOnTopWidget: z.boolean(),
  alwaysOnTopDashboard: z.boolean(),
  launchAtStartup: z.boolean(),
  startWith: z.enum(['dashboard', 'widget', 'tray']),
  closeToTray: z.boolean(),
  showWidget: z.boolean(),
  weekStartsOn: z.union([z.literal(0), z.literal(1)]),
  dashboard: z.object({
    order: z.array(z.enum(DASHBOARD_SECTIONS)).max(20),
    hidden: z.array(z.enum(DASHBOARD_SECTIONS)).max(20),
  }),
  sidebarCollapsed: z.boolean(),
  /** 'system' follows the device's reduced-motion preference */
  motion: z.enum(['system', 'full', 'reduced']),
  displayName: text(60),
  onboarded: z.boolean(),
  calendar: z.object({
    timeZone: timeZoneSchema,
    defaultView: z.enum(['month', 'week', 'day', 'agenda']),
    /** minutes before, applied to new events; null = no reminder */
    defaultReminderMinutes: z.number().int().min(0).max(40320).nullable(),
    remindersEnabled: z.boolean(),
  }),
  library: z.object({
    /** absolute folder for library files; null = Documents\\Myzone Library */
    rootDir: z.string().min(1).max(1000).nullable(),
  }),
  widget: z.object({
    opacity: z.number().min(0.4).max(1),
    tab: z.enum(['today', 'goals', 'habits', 'notes']),
    mini: z.boolean(),
  }),
  windows: z.object({
    dashboard: windowStateSchema,
    widget: windowStateSchema,
  }),
});

// A patch: every field optional; fields that are optional on the entity may
// also be `null`, which means "clear this field" (JSON cannot carry undefined).
function patchOf<S extends z.ZodRawShape>(shape: S) {
  const out: Record<string, z.ZodTypeAny> = {};
  for (const [key, field] of Object.entries(shape)) {
    const f = field as z.ZodTypeAny;
    out[key] = f instanceof z.ZodOptional ? f.nullable() : f.optional();
  }
  return z.object(out) as unknown as z.ZodObject<{
    [K in keyof S]: S[K] extends z.ZodOptional<infer I> ? z.ZodOptional<z.ZodNullable<I>> : z.ZodOptional<S[K]>;
  }>;
}

// ---------- Actions ----------
// Every change to data is one of these. They are validated in the main process.
const meta = { at: isoDateTime };

export const actionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('goal/add'), goal: goalSchema, ...meta }),
  z.object({ type: z.literal('goal/update'), id, patch: patchOf(goalSchema.omit({ id: true, createdAt: true, deletedAt: true, pauses: true, cancelledAt: true, manualStatus: true }).shape), ...meta }),
  z.object({ type: z.literal('goal/setStatus'), id, status: goalSchema.shape.status, ...meta }),
  z.object({ type: z.literal('goal/toggleMilestone'), id, milestoneId: id, ...meta }),
  z.object({ type: z.literal('goal/delete'), id, ...meta }), // soft delete
  z.object({ type: z.literal('goal/restore'), id, ...meta }),
  z.object({ type: z.literal('goal/purge'), id, ...meta }),
  z.object({ type: z.literal('goal/setPaused'), id, paused: z.boolean(), ...meta }),
  z.object({ type: z.literal('goal/cancel'), id, ...meta }),
  z.object({ type: z.literal('goal/setManualStatus'), id, status: z.enum(MANUAL_STATUSES).nullable(), ...meta }),
  /** record an amount; with `replaces` it corrects an earlier entry (both are kept) */
  z.object({ type: z.literal('progress/add'), id, goalId: id, date: dateKeySchema, value: z.number().min(-1e15).max(1e15), note: text(1000).optional(), replaces: id.optional(), ...meta }),
  z.object({ type: z.literal('progress/void'), id, entryId: id, ...meta }),
  /** baseline percentages and records of months that have ended; does nothing when up to date */
  z.object({ type: z.literal('history/tick'), ...meta }),
  z.object({ type: z.literal('activity/remove'), id, ...meta }),
  z.object({ type: z.literal('review/save'), period: z.enum(['month', 'year']), key: reviewSchema.shape.key, answers: reviewSchema.shape.answers, ...meta }),
  z.object({ type: z.literal('goal/reorder'), ids: z.array(id).max(10000), ...meta }),

  z.object({ type: z.literal('goalCategory/add'), category: goalCategorySchema, ...meta }),
  z.object({ type: z.literal('goalCategory/update'), id, patch: patchOf(goalCategorySchema.omit({ id: true, createdAt: true, deletedAt: true }).shape), ...meta }),
  z.object({ type: z.literal('goalCategory/delete'), id, ...meta }),
  z.object({ type: z.literal('goalCategory/restore'), id, ...meta }),
  z.object({ type: z.literal('goalCategory/purge'), id, ...meta }),
  z.object({ type: z.literal('goalCategory/reorder'), ids: z.array(id).max(1000), ...meta }),

  z.object({ type: z.literal('milestone/add'), goalId: id, milestone: milestoneSchema, ...meta }),
  z.object({ type: z.literal('milestone/update'), goalId: id, id, patch: patchOf(milestoneSchema.omit({ id: true, done: true, completedAt: true, deletedAt: true }).shape), ...meta }),
  z.object({ type: z.literal('milestone/delete'), goalId: id, id, ...meta }),
  z.object({ type: z.literal('milestone/restore'), goalId: id, id, ...meta }),
  z.object({ type: z.literal('milestone/purge'), goalId: id, id, ...meta }),
  z.object({ type: z.literal('milestone/reorder'), goalId: id, ids: z.array(id).max(1000), ...meta }),

  z.object({ type: z.literal('task/add'), task: taskSchema, ...meta }),
  z.object({ type: z.literal('task/update'), id, patch: patchOf(taskSchema.omit({ id: true, createdAt: true }).shape), ...meta }),
  z.object({ type: z.literal('task/toggle'), id, ...meta }),
  z.object({ type: z.literal('task/delete'), id, ...meta }),
  z.object({ type: z.literal('task/reorder'), ids: z.array(id).max(10000), ...meta }),
  z.object({ type: z.literal('task/clearCompleted'), ...meta }),

  z.object({ type: z.literal('category/add'), category: categorySchema, ...meta }),
  z.object({ type: z.literal('category/update'), id, patch: patchOf(categorySchema.omit({ id: true }).shape), ...meta }),
  z.object({ type: z.literal('category/delete'), id, ...meta }),

  z.object({ type: z.literal('habit/add'), habit: habitSchema, ...meta }),
  z.object({ type: z.literal('habit/update'), id, patch: patchOf(habitSchema.omit({ id: true, createdAt: true, checkIns: true, scheduleHistory: true, pauses: true }).shape), ...meta }),
  z.object({ type: z.literal('habit/toggleCheckIn'), id, date: dateKeySchema, ...meta }),
  z.object({ type: z.literal('habit/delete'), id, ...meta }),

  z.object({ type: z.literal('countdown/add'), countdown: countdownSchema, ...meta }),
  z.object({ type: z.literal('countdown/update'), id, patch: patchOf(countdownSchema.omit({ id: true, createdAt: true, deletedAt: true }).shape), ...meta }),
  z.object({ type: z.literal('countdown/delete'), id, ...meta }), // soft delete
  z.object({ type: z.literal('countdown/restore'), id, ...meta }),
  z.object({ type: z.literal('countdown/purge'), id, ...meta }),

  z.object({ type: z.literal('note/add'), note: noteSchema, ...meta }),
  z.object({ type: z.literal('note/update'), id, patch: patchOf(noteSchema.omit({ id: true, createdAt: true }).shape), ...meta }),
  z.object({ type: z.literal('note/delete'), id, ...meta }), // soft delete since v4
  z.object({ type: z.literal('note/restore'), id, ...meta }),
  z.object({ type: z.literal('note/purge'), id, ...meta }),
  z.object({ type: z.literal('note/setFavorite'), id, favorite: z.boolean(), ...meta }),

  z.object({ type: z.literal('noteFolder/add'), folder: noteFolderSchema, ...meta }),
  z.object({ type: z.literal('noteFolder/update'), id, patch: z.object({ name: text(80).min(1).optional(), parentId: id.nullable().optional(), order: z.number().optional() }), ...meta }),
  /** deletes the folder and its sub-folders; their notes move to the deleted folder's parent */
  z.object({ type: z.literal('noteFolder/delete'), id, ...meta }),

  // Document library: renderer may only change tags and the sync request.
  z.object({ type: z.literal('document/setTags'), id, tags, ...meta }),
  z.object({ type: z.literal('document/setGoals'), id, goalIds: z.array(id).max(50), ...meta }),
  /** Mark a file for future sync. `consent: true` records the user's explicit yes; nothing is uploaded. */
  z.object({ type: z.literal('document/requestSync'), id, consent: z.literal(true), ...meta }),
  z.object({ type: z.literal('document/cancelSync'), id, ...meta }),
  // Main-process only (the library service owns the files these describe).
  z.object({ type: z.literal('document/upsert'), document: documentSchema, ...meta }),
  z.object({ type: z.literal('document/remove'), id, ...meta }),
  z.object({ type: z.literal('document/markSynced'), id, cloudFile: cloudFileSchema.optional(), ...meta }),
  z.object({ type: z.literal('docFolder/upsert'), folder: docFolderSchema, ...meta }),
  z.object({ type: z.literal('docFolder/remove'), id, ...meta }),
  /** replace notes, note folders and document metadata from a knowledge backup */
  z.object({
    type: z.literal('knowledge/restore'),
    notes: z.array(noteSchema), noteFolders: z.array(noteFolderSchema), docFolders: z.array(docFolderSchema), documents: z.array(documentSchema),
    ...meta,
  }),

  z.object({ type: z.literal('eventCategory/add'), category: eventCategorySchema, ...meta }),
  z.object({ type: z.literal('eventCategory/update'), id, patch: patchOf(eventCategorySchema.omit({ id: true, createdAt: true, deletedAt: true }).shape), ...meta }),
  z.object({ type: z.literal('eventCategory/delete'), id, ...meta }),
  z.object({ type: z.literal('eventCategory/restore'), id, ...meta }),
  z.object({ type: z.literal('eventCategory/reorder'), ids: z.array(id).max(1000), ...meta }),

  z.object({ type: z.literal('event/add'), event: eventSchema, ...meta }),
  z.object({ type: z.literal('event/update'), id, patch: patchOf(eventSchema.omit({ id: true, source: true, createdAt: true, deletedAt: true }).shape), ...meta }),
  z.object({ type: z.literal('event/move'), id, start: z.string().max(16), end: z.string().max(16), allDay: z.boolean().optional(), ...meta }),
  z.object({ type: z.literal('event/delete'), id, ...meta }),
  z.object({ type: z.literal('event/restore'), id, ...meta }),
  z.object({ type: z.literal('event/purge'), id, ...meta }),
  z.object({ type: z.literal('event/skipOccurrence'), id, date: dateKeySchema, ...meta }),
  z.object({ type: z.literal('event/unskipOccurrence'), id, date: dateKeySchema, ...meta }),
  /** Change one occurrence: the series skips that date and a separate event replaces it. */
  z.object({ type: z.literal('event/detachOccurrence'), id, date: dateKeySchema, event: eventSchema, ...meta }),

  z.object({ type: z.literal('externalEvent/upsert'), event: externalEventSchema, ...meta }),
  z.object({ type: z.literal('externalEvent/remove'), source_provider: z.enum(EXTERNAL_PROVIDERS), external_event_id: z.string().min(1).max(2100), ...meta }),
  /** one calendar sync round, applied at once */
  z.object({ type: z.literal('externalEvent/applySync'), upserts: z.array(externalEventSchema).max(20000), removeIds: z.array(id).max(20000), ...meta }),

  z.object({ type: z.literal('data/restore'), data: appDataSchema, ...meta }),
]);

export const settingKeySchema = z.enum([
  'theme', 'alwaysOnTopWidget', 'alwaysOnTopDashboard', 'launchAtStartup', 'startWith',
  'closeToTray', 'showWidget', 'weekStartsOn', 'widget', 'calendar', 'appearance',
  'dashboard', 'sidebarCollapsed', 'motion', 'displayName', 'onboarded',
]);

/** Actions that only the main process may apply (they describe files it manages). */
export const MAIN_ONLY_ACTIONS = new Set<string>([
  'document/upsert', 'document/remove', 'document/markSynced', 'docFolder/upsert', 'docFolder/remove', 'knowledge/restore',
]);
