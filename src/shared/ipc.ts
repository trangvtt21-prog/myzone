// IPC channel names and the exact API the preload script exposes.
import type { Action, AppData, DocFolder, LibraryDocument, Settings, SettingKey } from './types';

export const IPC = {
  dataGet: 'data:get',
  dataDispatch: 'data:dispatch',
  dataChanged: 'data:changed',
  settingsGet: 'settings:get',
  settingsSet: 'settings:set',
  settingsChanged: 'settings:changed',
  windowMinimize: 'window:minimize',
  windowToggleMaximize: 'window:toggle-maximize',
  windowClose: 'window:close',
  windowState: 'window:state',
  windowGetState: 'window:get-state',
  widgetShow: 'widget:show',
  widgetHide: 'widget:hide',
  widgetToggle: 'widget:toggle',
  dashboardOpen: 'dashboard:open',
  backupExport: 'backup:export',
  backupImport: 'backup:import',
  backupList: 'backup:list',
  backupRestore: 'backup:restore',
  backupOpenFolder: 'backup:open-folder',
  openDataFolder: 'app:open-data-folder',
  appInfo: 'app:info',
  openDocument: 'app:open-document',
  navigate: 'app:navigate',
  // v1.3: document library, note history, knowledge backup
  libInfo: 'library:info',
  libChooseRoot: 'library:choose-root',
  libImportPaths: 'library:import-paths',
  libPickAndImport: 'library:pick-and-import',
  libCreateFolder: 'library:create-folder',
  libRenameFolder: 'library:rename-folder',
  libMoveFolder: 'library:move-folder',
  libDeleteFolder: 'library:delete-folder',
  libRename: 'library:rename',
  libMove: 'library:move',
  libCopy: 'library:copy',
  libExport: 'library:export',
  libTrash: 'library:trash',
  libRestore: 'library:restore',
  libPurge: 'library:purge',
  libVerify: 'library:verify',
  libPreview: 'library:preview',
  libOpen: 'library:open',
  libShowInFolder: 'library:show-in-folder',
  libOpenPdf: 'library:open-pdf',
  libRecover: 'library:recover',
  libAdopt: 'library:adopt',
  libRecovery: 'library:recovery-report',
  noteHistory: 'notes:history',
  noteRestoreVersion: 'notes:restore-version',
  knowledgeExport: 'knowledge:export',
  knowledgeImport: 'knowledge:import',
  dbDetails: 'database:details',
  dbCheck: 'database:check',
  dbBackup: 'database:backup',
  dbExport: 'database:export',
  dbImport: 'database:import',
  syncStatus: 'sync:status',
  syncStatusChanged: 'sync:status-changed',
  syncCall: 'sync:call',
  integrationsStatus: 'integrations:status',
  integrationsStatusChanged: 'integrations:status-changed',
  integrationsCall: 'integrations:call',
  mailStatus: 'mail:status',
  mailStatusChanged: 'mail:status-changed',
  mailCall: 'mail:call',
  reportSave: 'report:save',
} as const;

export type OpResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export interface ImportReport {
  imported: LibraryDocument[];
  /** same content already in that folder: not imported again */
  duplicates: { source: string; existingId: string; existingName: string }[];
  errors: { source: string; error: string }[];
}

export interface RecoveryReport {
  tempFilesRemoved: string[];
  missing: string[];
  reappeared: string[];
  changed: string[];
  orphans: string[];
  foldersRecreated: string[];
}

export type LibraryPreview =
  | { kind: 'image'; dataUrl: string }
  | { kind: 'text'; text: string; truncated: boolean }
  | { kind: 'html'; html: string; warnings: number }
  | { kind: 'table'; sheets: { name: string; rows: string[][]; truncated: boolean }[]; moreSheets: boolean }
  | { kind: 'slides'; slides: { n: number; lines: string[] }[] }
  | { kind: 'pdf' }
  | { kind: 'none'; reason: string };

export interface LibraryInfo {
  root: string;
  isDefault: boolean;
  exists: boolean;
  /** where files live: 'filesystem' on desktop, 'indexeddb' in a browser */
  backend: 'filesystem' | 'indexeddb';
}

export interface NoteVersion {
  id: string;
  savedAt: string;
  editedAt: string;
  title: string;
  content: string;
  format: 'plain' | 'html';
  reason: 'edit' | 'delete' | 'restore-version' | 'import';
}

export interface KnowledgeSummary { notes: number; noteFolders: number; documents: number; docFolders: number; versions: number }

export interface LibraryApi {
  info(): Promise<LibraryInfo>;
  /** Pick a new library folder; existing files are copied there and verified (the old folder is left as it is). */
  chooseRoot(): Promise<OpResult<{ root: string; copied: number; reused: number }> | { ok: false; canceled: true; error?: undefined }>;
  /** Import File objects from an <input type=file> or a drop. */
  importFiles(files: File[], folderId?: string): Promise<ImportReport>;
  importPaths(paths: string[], folderId?: string): Promise<ImportReport>;
  pickAndImport(folderId?: string): Promise<ImportReport | null>;
  createFolder(name: string, parentId?: string): Promise<OpResult<{ folder: DocFolder }>>;
  renameFolder(id: string, name: string): Promise<OpResult>;
  moveFolder(id: string, parentId: string | null): Promise<OpResult>;
  deleteFolder(id: string): Promise<OpResult>;
  rename(id: string, name: string): Promise<OpResult>;
  move(id: string, folderId: string | null): Promise<OpResult<{ name: string }>>;
  copy(id: string, folderId: string | null): Promise<OpResult<{ document: LibraryDocument }>>;
  exportFile(id: string): Promise<OpResult<{ path: string }> | { ok: false; canceled: true; error?: undefined }>;
  trash(id: string): Promise<OpResult>;
  restore(id: string): Promise<OpResult<{ name: string }>>;
  purge(id: string): Promise<OpResult>;
  verify(id: string): Promise<OpResult<{ matches: boolean; sha256: string }>>;
  preview(id: string): Promise<LibraryPreview>;
  open(id: string): Promise<OpResult>;
  showInFolder(id: string): Promise<OpResult>;
  openPdf(id: string): Promise<OpResult>;
  recover(): Promise<RecoveryReport>;
  /** The report from the check that ran when the app started. */
  lastRecovery(): Promise<RecoveryReport | null>;
  adopt(relPaths: string[]): Promise<ImportReport>;
}

export interface DataStatus {
  readOnly: boolean;
  reason?: string;
  /** File in backups/ made just before this session's schema migration. */
  migrationBackup?: string;
  quarantineFile?: string;
  droppedCount?: number;
  /** Phase 4: the SQLite database (Windows) / IndexedDB tables (browser). */
  database?: DatabaseInfo;
}

export interface IntegrityReport {
  ok: boolean;
  /** damage: the data cannot be trusted as it is */
  errors: string[];
  /** links to things that no longer exist, missing library files, … (the app copes) */
  warnings: string[];
  counts: Record<string, { total: number; deleted: number }>;
  checkedAt: string;
}

export interface DatabaseDetails {
  info: DatabaseInfo;
  /** full path (Windows) or database name (browser) */
  location: string;
  sizeBytes: number | null;
  migrations: { id: number; name: string; applied_at: string }[];
  counts: Record<string, { total: number; deleted: number }>;
  /** the legacy JSON file still written as a mirror (Windows) */
  legacyFile?: string;
}

export interface SyncStatus {
  /** sync needs the local database */
  available: boolean;
  reason?: string;
  configured: boolean;
  url: string | null;
  signedIn: boolean;
  email: string | null;
  /** the user agreed to copy this device's data to their cloud account */
  enabled: boolean;
  autoSync: boolean;
  syncing: boolean;
  lastSyncAt: string | null;
  lastOk: boolean | null;
  lastError: string | null;
  nextRetryAt: string | null;
  /** local changes waiting to be uploaded */
  pending: number;
  failing: number;
  conflicts: number;
  filesWaiting: number;
  filesCloudOnly: number;
  deviceId: string | null;
  deviceName: string;
  /** where the login session is kept */
  secureStorage: 'os-encrypted' | 'memory' | 'browser';
  /** false when this device has no network (browser / phone app) */
  online?: boolean;
}

export interface SyncHistoryEntry {
  id: number; startedAt: string; finishedAt: string; ok: boolean; trigger: string | null;
  pulled: number; pushed: number; conflicts: number; filesUp: number; filesDown: number; error: string | null;
}

export interface SyncConflictEntry {
  id: number; detectedAt: string; table: string; key: string; kept: 'local' | 'remote'; reason: string;
  local: Record<string, unknown> | null; remote: Record<string, unknown> | null; title: string;
}

export interface SyncDevice { deviceId: string; name: string | null; platform: string | null; appVersion: string | null; lastSyncAt: string | null; lastError: string | null; thisDevice: boolean }

export interface SyncApi {
  status(): Promise<SyncStatus>;
  onStatus(cb: (s: SyncStatus) => void): Unsubscribe;
  configure(url: string, anonKey: string): Promise<OpResult>;
  clearConfig(): Promise<OpResult>;
  signIn(email: string, password: string): Promise<OpResult>;
  signUp(email: string, password: string): Promise<OpResult<{ needsConfirmation: boolean }>>;
  sendPasswordReset(email: string): Promise<OpResult>;
  completePasswordReset(email: string, code: string, newPassword: string): Promise<OpResult>;
  /** Explicit consent: start copying this device's data to the account. */
  enable(): Promise<OpResult>;
  setAutoSync(on: boolean): Promise<OpResult>;
  syncNow(): Promise<OpResult<{ pulled: number; pushed: number; conflicts: number }>>;
  history(): Promise<SyncHistoryEntry[]>;
  conflicts(): Promise<SyncConflictEntry[]>;
  dismissConflict(id: number): Promise<OpResult>;
  /** Bring back the version that lost a conflict (it becomes a new change). */
  useConflictVersion(id: number): Promise<OpResult>;
  devices(): Promise<SyncDevice[]>;
  downloadFile(docId: string): Promise<OpResult<{ keptBoth: boolean }>>;
  downloadAllFiles(): Promise<OpResult<{ downloaded: number; errors: string[] }>>;
  exportAccount(): Promise<OpResult<{ path: string; rows: number; files: number }> | { ok: false; canceled: true; error?: undefined }>;
  /** Stop syncing on this device (local data stays). Optionally delete everything in the cloud. */
  disconnect(opts: { deleteCloudData: boolean }): Promise<OpResult<{ deletedRows?: number; deletedFiles?: number }>>;
}

// ---------- v1.7: connected calendars (Google / Microsoft) ----------
export type IntegrationProvider = 'google' | 'microsoft';

export interface ConnectedCalendar {
  id: string;
  name: string;
  primary: boolean;
  canEdit: boolean;
  color?: string;
  /** the user chose to show and sync this calendar */
  selected: boolean;
  lastSyncAt?: string;
  lastError?: string;
  events: number;
}

export interface IntegrationConnection {
  id: string;
  provider: IntegrationProvider;
  email: string | null;
  /** the user allowed this app to create / change / delete events there */
  writeAllowed: boolean;
  needsReconnect: boolean;
  connectedAt: string;
  lastSyncAt?: string;
  lastError?: string;
  calendars: ConnectedCalendar[];
}

export interface IntegrationsStatus {
  available: boolean;
  reason?: string;
  providers: Record<IntegrationProvider, { configured: boolean; clientId: string | null; tenant?: string; needsBackend: boolean; backendReady: boolean; backendHint?: string }>;
  connections: IntegrationConnection[];
  syncing: boolean;
  secureStorage: 'os-encrypted' | 'memory' | 'browser';
}

export interface ExternalEventDraft {
  title: string;
  notes?: string;
  location?: string;
  allDay: boolean;
  /** all-day: YYYY-MM-DD (end inclusive); timed: UTC ISO instants */
  start: string;
  end: string;
  timeZone: string;
}

export interface IntegrationsApi {
  status(): Promise<IntegrationsStatus>;
  onStatus(cb: (s: IntegrationsStatus) => void): Unsubscribe;
  configure(provider: IntegrationProvider, clientId: string, tenant?: string): Promise<OpResult>;
  /** opens the provider's sign-in page in the browser; read-only access */
  connect(provider: IntegrationProvider): Promise<OpResult<{ connectionId: string }>>;
  refreshCalendars(connectionId: string): Promise<OpResult>;
  selectCalendar(connectionId: string, calendarId: string, selected: boolean): Promise<OpResult>;
  syncNow(connectionId?: string): Promise<OpResult<{ added: number; updated: number; removed: number }>>;
  /** asks the provider for write access (opens the browser) or turns it off */
  setWriteAccess(connectionId: string, allow: boolean): Promise<OpResult>;
  createEvent(connectionId: string, calendarId: string, draft: ExternalEventDraft): Promise<OpResult<{ id: string }>>;
  updateEvent(externalEventRowId: string, draft: ExternalEventDraft): Promise<OpResult>;
  deleteEvent(externalEventRowId: string): Promise<OpResult>;
  /** revokes access where the provider allows it, deletes tokens; optionally removes the copies */
  disconnect(connectionId: string, removeEvents: boolean): Promise<OpResult<{ revoked: boolean; removed: number; manualRevokeUrl?: string; keptForMail?: boolean }>>;
}

// ---------- v1.8: connected email (read one chosen message; never send or delete) ----------

export interface MailConnection {
  id: string;
  provider: IntegrationProvider;
  email: string | null;
  needsReconnect: boolean;
  connectedAt: string;
}

export interface MailStatus {
  available: boolean;
  reason?: string;
  /** the app registration (shared with Connected calendars) and, for Google, the private cloud */
  providers: Record<IntegrationProvider, { configured: boolean; backendReady: boolean; backendHint?: string }>;
  connections: MailConnection[];
  secureStorage: 'os-encrypted' | 'memory' | 'browser';
}

/** One line of the picker: sender, subject and date only. */
export interface MailListItem { id: string; from: string; subject: string; receivedAt: string }

/** The one message the user picked. Kept in memory only; the user chooses what is copied. */
export interface MailMessage extends MailListItem {
  provider: IntegrationProvider;
  connectionId: string;
  threadId?: string;
  to: string;
  bodyText: string;
  truncated: boolean;
  link?: string;
}

export interface MailApi {
  status(): Promise<MailStatus>;
  onStatus(cb: (s: MailStatus) => void): Unsubscribe;
  /** opens the provider's sign-in page; read-only mail access */
  connect(provider: IntegrationProvider): Promise<OpResult<{ connectionId: string }>>;
  /** revokes where the provider allows it and deletes the tokens; nothing in the mailbox changes */
  disconnect(connectionId: string): Promise<OpResult<{ revoked: boolean; manualRevokeUrl?: string; keptForCalendar?: boolean }>>;
  /** one page of sender / subject / date, only when the user searches */
  search(connectionId: string, query: string, pageToken?: string): Promise<OpResult<{ items: MailListItem[]; nextPageToken?: string }>>;
  /** reads the one message the user picked */
  open(connectionId: string, messageId: string): Promise<OpResult<{ message: MailMessage }>>;
}

export interface DatabaseInfo {
  /** true when data is stored in the database (the JSON file is kept as a mirror) */
  active: boolean;
  engine: 'sqlite' | 'indexeddb' | 'json';
  file?: string;
  schemaVersion?: number;
  /** why the database is not active, or what happened at startup */
  reason?: string;
  migratedNow?: boolean;
  migratedAt?: string;
  reimported?: boolean;
  /** migration report in backups/ */
  reportFile?: string;
  lastSavedAt?: string;
  lastError?: string;
}

export interface DataSnapshot {
  data: AppData;
  revision: number;
  status?: DataStatus;
}

export interface BackupInfo {
  file: string;
  reason: string;
  size: number;
  createdAt: string;
  schemaVersion: number | null;
  counts: { goals: number; tasks: number; habits: number; notes: number } | null;
}

export interface WindowStateInfo {
  isMaximized: boolean;
  alwaysOnTop: boolean;
  kind: 'dashboard' | 'widget';
}

export interface AppInfo {
  version: string;
  platform: string;
  dataPath: string;
}

export type Unsubscribe = () => void;

export interface MyzoneApi {
  getData(): Promise<DataSnapshot>;
  dispatch(action: Action): Promise<{ ok: boolean; revision: number; error?: string }>;
  onDataChanged(cb: (snapshot: DataSnapshot) => void): Unsubscribe;
  getSettings(): Promise<Settings>;
  setSetting<K extends SettingKey>(key: K, value: Settings[K]): Promise<{ ok: boolean; error?: string }>;
  onSettingsChanged(cb: (settings: Settings) => void): Unsubscribe;
  window: {
    minimize(): void;
    toggleMaximize(): void;
    close(): void;
    getState(): Promise<WindowStateInfo>;
    onState(cb: (state: WindowStateInfo) => void): Unsubscribe;
  };
  widget: { show(): void; hide(): void; toggle(): void };
  dashboard: { open(route?: string): void };
  onNavigate(cb: (route: string) => void): Unsubscribe;
  backup: {
    exportData(): Promise<{ ok: boolean; path?: string; error?: string }>;
    importData(): Promise<{ ok: boolean; error?: string }>;
    openDataFolder(): void;
    list(): Promise<BackupInfo[]>;
    restore(file: string): Promise<{ ok: boolean; error?: string; backup?: string }>;
    openBackupsFolder(): void;
  };
  app: { info(): Promise<AppInfo>; openDocument(url: string): Promise<{ ok: boolean; error?: string }> };
  /** Save a report the user asked for, as CSV text or as a PDF of the page on screen. They choose where. */
  saveReport(r: { kind: 'csv'; name: string; text: string } | { kind: 'pdf'; name: string }): Promise<{ ok: boolean; canceled?: boolean; error?: string; path?: string }>;
  library: LibraryApi;
  notes: {
    history(noteId: string): Promise<NoteVersion[]>;
    /** Bring back an earlier version. The current text is kept as a version first. */
    restoreVersion(noteId: string, versionId: string): Promise<OpResult>;
  };
  sync: SyncApi;
  integrations: IntegrationsApi;
  mail: MailApi;
  database: {
    details(): Promise<DatabaseDetails>;
    check(): Promise<IntegrityReport>;
    /** Verified copy of the database in the backups folder (Windows) / a download (browser). */
    backup(): Promise<OpResult<{ file: string }>>;
    /** Save a copy of the database somewhere the user chooses. */
    exportCopy(): Promise<OpResult<{ path: string }> | { ok: false; canceled: true; error?: undefined }>;
    /** Replace the current data with the data in a database copy (current data is backed up first). */
    importCopy(): Promise<OpResult<{ counts: Record<string, number>; backup?: string }> | { ok: false; canceled: true; error?: undefined }>;
  };
  knowledge: {
    exportBackup(): Promise<OpResult<{ path: string; summary: KnowledgeSummary }> | { ok: false; canceled: true; error?: undefined }>;
    importBackup(): Promise<OpResult<{ summary: KnowledgeSummary; missingFiles: number; backup?: string }> | { ok: false; canceled: true; error?: undefined }>;
  };
}
