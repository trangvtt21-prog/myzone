import type { z } from 'zod';
import type {
  actionSchema, appDataSchema, categorySchema, goalSchema, habitScheduleSchema, habitSchema,
  milestoneSchema, noteSchema, goalCategorySchema, migrationLogEntrySchema,
  eventCategorySchema, eventSchema, externalEventSchema, recurrenceSchema, reminderSchema, eventDocumentSchema, settingsSchema, noteLinkSchema, noteFolderSchema, docFolderSchema, documentSchema, STORAGE_STATUSES, taskSchema, PASTEL_COLORS, PRIORITIES, THEME_PALETTES, appearanceSchema,
  goalProgressSchema, activityLogSchema, reviewSchema, GOAL_PERIODS, MANUAL_STATUSES,
  countdownSchema, COUNTDOWN_ART, subtaskSchema, taskRepeatSchema, TASK_STATUSES, DASHBOARD_SECTIONS,
} from './schema';

export type ID = string;
/** Local calendar day, "YYYY-MM-DD". */
export type DateKey = string;
export type PastelColor = (typeof PASTEL_COLORS)[number];
export type Priority = (typeof PRIORITIES)[number];
export type ThemePalette = (typeof THEME_PALETTES)[number];
export type Appearance = z.infer<typeof appearanceSchema>;

export type Milestone = z.infer<typeof milestoneSchema>;
export type Goal = z.infer<typeof goalSchema>;
export type GoalPeriod = (typeof GOAL_PERIODS)[number];
export type ManualStatus = (typeof MANUAL_STATUSES)[number];
/** One row of a goal's progress history. */
export type GoalProgress = z.infer<typeof goalProgressSchema>;
export type ActivityRecord = z.infer<typeof activityLogSchema>;
export type Review = z.infer<typeof reviewSchema>;
/** Calendar month, "YYYY-MM". */
export type MonthKey = string;
export type Category = z.infer<typeof categorySchema>;
export type GoalCategory = z.infer<typeof goalCategorySchema>;
export type EventCategory = z.infer<typeof eventCategorySchema>;
export type CalendarEvent = z.infer<typeof eventSchema>;
export type ExternalEvent = z.infer<typeof externalEventSchema>;
export type Recurrence = z.infer<typeof recurrenceSchema>;
export type Reminder = z.infer<typeof reminderSchema>;
export type EventDocument = z.infer<typeof eventDocumentSchema>;
export type MigrationLogEntry = z.infer<typeof migrationLogEntrySchema>;
export type Task = z.infer<typeof taskSchema>;
export type HabitSchedule = z.infer<typeof habitScheduleSchema>;
export type Habit = z.infer<typeof habitSchema>;
export type Note = z.infer<typeof noteSchema>;
export type NoteLink = z.infer<typeof noteLinkSchema>;
export type NoteFolder = z.infer<typeof noteFolderSchema>;
export type DocFolder = z.infer<typeof docFolderSchema>;
export type LibraryDocument = z.infer<typeof documentSchema>;
export type StorageStatus = (typeof STORAGE_STATUSES)[number];
export type Countdown = z.infer<typeof countdownSchema>;
export type CountdownArt = (typeof COUNTDOWN_ART)[number];
export type Subtask = z.infer<typeof subtaskSchema>;
export type TaskRepeat = z.infer<typeof taskRepeatSchema>;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export type DashboardSection = (typeof DASHBOARD_SECTIONS)[number];
export type AppData = z.infer<typeof appDataSchema>;
export type Settings = z.infer<typeof settingsSchema>;
export type WindowState = Settings['windows']['dashboard'];

export type Action = z.infer<typeof actionSchema>;
/** An action before the dispatcher stamps it with a timestamp. */
export type ActionInput = Action extends infer A ? (A extends Action ? Omit<A, 'at'> : never) : never;

export type SettingKey = Exclude<keyof Settings, 'windows'>;
