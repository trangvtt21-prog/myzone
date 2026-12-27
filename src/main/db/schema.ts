// Versioned SQL migrations for the SQLite database. Each migration runs once,
// inside a transaction, and is recorded in schema_migrations with a checksum so
// an edited migration is detected instead of silently skipped.
import { createHash } from 'node:crypto';
import type { TableName } from '@shared/storage/rows';

export interface SqlMigration { id: number; name: string; sql: string }

/** Common columns on every entity table. `data` holds the complete original object as JSON. */
const COMMON = `
  id TEXT NOT NULL,
  uuid TEXT NOT NULL UNIQUE,
  position INTEGER NOT NULL,
  created_at TEXT,
  updated_at TEXT,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  row_updated_at TEXT NOT NULL,
  data TEXT NOT NULL CHECK (json_valid(data))`;

export const SQL_MIGRATIONS: SqlMigration[] = [
  {
    id: 1,
    name: 'initial schema',
    sql: `
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE categories (${COMMON},
  kind TEXT NOT NULL CHECK (kind IN ('goal','task','event')),
  name TEXT, sort_order REAL,
  PRIMARY KEY (kind, id));

CREATE TABLE goals (${COMMON},
  category_id TEXT, status TEXT, deadline TEXT, priority TEXT,
  PRIMARY KEY (id));
CREATE INDEX goals_category ON goals(category_id);

CREATE TABLE milestones (${COMMON},
  goal_id TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
  done INTEGER, due_date TEXT,
  PRIMARY KEY (goal_id, id));

CREATE TABLE tasks (${COMMON},
  goal_id TEXT, milestone_id TEXT, category_id TEXT, due_date TEXT, completed INTEGER,
  PRIMARY KEY (id));
CREATE INDEX tasks_goal ON tasks(goal_id);
CREATE INDEX tasks_due ON tasks(due_date);

CREATE TABLE habits (${COMMON},
  archived INTEGER,
  PRIMARY KEY (id));

CREATE TABLE habit_logs (${COMMON},
  habit_id TEXT NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
  date TEXT,
  PRIMARY KEY (habit_id, id));
CREATE INDEX habit_logs_date ON habit_logs(habit_id, date);

CREATE TABLE events (${COMMON},
  category_id TEXT, start TEXT, "end" TEXT, time_zone TEXT, task_id TEXT, goal_id TEXT, recurring_event_id TEXT,
  PRIMARY KEY (id));
CREATE INDEX events_start ON events(start);

CREATE TABLE external_events (${COMMON},
  source_provider TEXT NOT NULL, external_event_id TEXT NOT NULL,
  PRIMARY KEY (id),
  UNIQUE (source_provider, external_event_id));

CREATE TABLE notes (${COMMON},
  folder_id TEXT, format TEXT, pinned INTEGER,
  PRIMARY KEY (id));
CREATE INDEX notes_folder ON notes(folder_id);

CREATE TABLE folders (${COMMON},
  kind TEXT NOT NULL CHECK (kind IN ('note','document')),
  parent_id TEXT, name TEXT, rel_path TEXT,
  PRIMARY KEY (kind, id));

CREATE TABLE documents (${COMMON},
  folder_id TEXT, rel_path TEXT, sha256 TEXT, size INTEGER,
  storage_status TEXT CHECK (storage_status IN ('LOCAL_ONLY','SYNC_PENDING','SYNCED')),
  mime_type TEXT,
  PRIMARY KEY (id));
CREATE INDEX documents_folder ON documents(folder_id);
CREATE INDEX documents_sha ON documents(sha256);

CREATE TABLE migration_log (${COMMON},
  from_version INTEGER, to_version INTEGER,
  PRIMARY KEY (id));

CREATE INDEX goals_deleted ON goals(deleted_at);
CREATE INDEX notes_deleted ON notes(deleted_at);
CREATE INDEX events_deleted ON events(deleted_at);
CREATE INDEX documents_deleted ON documents(deleted_at);
`,
  },
  {
    id: 2,
    name: 'sync bookkeeping',
    sql: `
-- Local changes waiting to be sent to the cloud (one entry per row; a newer change replaces the older one).
CREATE TABLE sync_outbox (
  table_name TEXT NOT NULL,
  row_key TEXT NOT NULL,
  uuid TEXT NOT NULL,
  local_id TEXT NOT NULL,
  scope TEXT,
  op_id TEXT NOT NULL,
  queued_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT,
  last_error TEXT,
  PRIMARY KEY (table_name, row_key));
CREATE INDEX sync_outbox_queued ON sync_outbox(queued_at);

-- What the server last confirmed for each row.
CREATE TABLE sync_state (
  table_name TEXT NOT NULL,
  uuid TEXT NOT NULL,
  row_key TEXT NOT NULL,
  server_version INTEGER NOT NULL,
  synced_at TEXT NOT NULL,
  -- hash of the synced content (without this-device-only fields), to skip no-op uploads
  data_hash TEXT,
  PRIMARY KEY (table_name, uuid));

-- Rows from the cloud whose parent (goal / habit) has not arrived yet.
CREATE TABLE sync_parked (
  table_name TEXT NOT NULL,
  uuid TEXT NOT NULL,
  item TEXT NOT NULL CHECK (json_valid(item)),
  parked_at TEXT NOT NULL,
  PRIMARY KEY (table_name, uuid));

CREATE TABLE sync_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL,
  finished_at TEXT NOT NULL,
  ok INTEGER NOT NULL,
  trigger TEXT,
  pulled INTEGER NOT NULL DEFAULT 0,
  pushed INTEGER NOT NULL DEFAULT 0,
  conflicts INTEGER NOT NULL DEFAULT 0,
  files_up INTEGER NOT NULL DEFAULT 0,
  files_down INTEGER NOT NULL DEFAULT 0,
  error TEXT);

-- Versions that lost a conflict, so they can be looked at or brought back.
CREATE TABLE sync_conflicts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  detected_at TEXT NOT NULL,
  table_name TEXT NOT NULL,
  uuid TEXT NOT NULL,
  row_key TEXT NOT NULL,
  kept TEXT NOT NULL CHECK (kept IN ('local','remote')),
  reason TEXT NOT NULL,
  local_data TEXT,
  remote_data TEXT,
  dismissed_at TEXT);
`,
  },
  {
    id: 3,
    name: 'progress history, deleted-item history, reviews',
    sql: `
CREATE TABLE goal_progress (${COMMON},
  goal_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('entry','void','level','month')), date TEXT NOT NULL, month TEXT, value REAL,
  PRIMARY KEY (id));
CREATE INDEX goal_progress_goal ON goal_progress(goal_id, date);

CREATE TABLE activity_log (${COMMON},
  kind TEXT NOT NULL CHECK (kind IN ('task','habit','goal','milestone')), ref_id TEXT NOT NULL, goal_id TEXT, removed_at TEXT,
  PRIMARY KEY (id));

CREATE TABLE reviews (${COMMON},
  period TEXT NOT NULL CHECK (period IN ('month','year')), key TEXT NOT NULL,
  PRIMARY KEY (id));
`,
  },
  {
    id: 4,
    name: 'countdowns',
    sql: `
CREATE TABLE countdowns (${COMMON},
  target TEXT NOT NULL, event_id TEXT, pinned INTEGER,
  PRIMARY KEY (id));
CREATE INDEX countdowns_target ON countdowns(target);
`,
  },
];

export const checksum = (m: SqlMigration) => createHash('sha256').update(m.sql).digest('hex');

/** Primary key columns and extra typed columns of each table. */
export const TABLE_SPEC: Record<TableName, { pk: string[]; cols: string[] }> = {
  categories: { pk: ['kind', 'id'], cols: ['kind', 'name', 'sort_order'] },
  goals: { pk: ['id'], cols: ['category_id', 'status', 'deadline', 'priority'] },
  milestones: { pk: ['goal_id', 'id'], cols: ['goal_id', 'done', 'due_date'] },
  tasks: { pk: ['id'], cols: ['goal_id', 'milestone_id', 'category_id', 'due_date', 'completed'] },
  habits: { pk: ['id'], cols: ['archived'] },
  habit_logs: { pk: ['habit_id', 'id'], cols: ['habit_id', 'date'] },
  events: { pk: ['id'], cols: ['category_id', 'start', 'end', 'time_zone', 'task_id', 'goal_id', 'recurring_event_id'] },
  external_events: { pk: ['id'], cols: ['source_provider', 'external_event_id'] },
  notes: { pk: ['id'], cols: ['folder_id', 'format', 'pinned'] },
  folders: { pk: ['kind', 'id'], cols: ['kind', 'parent_id', 'name', 'rel_path'] },
  documents: { pk: ['id'], cols: ['folder_id', 'rel_path', 'sha256', 'size', 'storage_status', 'mime_type'] },
  goal_progress: { pk: ['id'], cols: ['goal_id', 'kind', 'date', 'month', 'value'] },
  activity_log: { pk: ['id'], cols: ['kind', 'ref_id', 'goal_id', 'removed_at'] },
  reviews: { pk: ['id'], cols: ['period', 'key'] },
  countdowns: { pk: ['id'], cols: ['target', 'event_id', 'pinned'] },
  migration_log: { pk: ['id'], cols: ['from_version', 'to_version'] },
};
