import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import { IPC, type MyzoneApi, type SyncStatus, type IntegrationsStatus, type MailStatus } from '@shared/ipc';

function subscribe<T>(channel: string, cb: (payload: T) => void) {
  const listener = (_e: IpcRendererEvent, payload: T) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => { ipcRenderer.removeListener(channel, listener); };
}

// Named, single-purpose functions only. No raw ipcRenderer is exposed.
const api: MyzoneApi = {
  getData: () => ipcRenderer.invoke(IPC.dataGet),
  dispatch: (action) => ipcRenderer.invoke(IPC.dataDispatch, action),
  onDataChanged: (cb) => subscribe(IPC.dataChanged, cb),
  getSettings: () => ipcRenderer.invoke(IPC.settingsGet),
  setSetting: (key, value) => ipcRenderer.invoke(IPC.settingsSet, key, value),
  onSettingsChanged: (cb) => subscribe(IPC.settingsChanged, cb),
  window: {
    minimize: () => ipcRenderer.send(IPC.windowMinimize),
    toggleMaximize: () => ipcRenderer.send(IPC.windowToggleMaximize),
    close: () => ipcRenderer.send(IPC.windowClose),
    getState: () => ipcRenderer.invoke(IPC.windowGetState),
    onState: (cb) => subscribe(IPC.windowState, cb),
  },
  widget: {
    show: () => ipcRenderer.send(IPC.widgetShow),
    hide: () => ipcRenderer.send(IPC.widgetHide),
    toggle: () => ipcRenderer.send(IPC.widgetToggle),
  },
  dashboard: { open: (route) => ipcRenderer.send(IPC.dashboardOpen, route) },
  onNavigate: (cb) => subscribe(IPC.navigate, cb),
  backup: {
    exportData: () => ipcRenderer.invoke(IPC.backupExport),
    importData: () => ipcRenderer.invoke(IPC.backupImport),
    openDataFolder: () => ipcRenderer.send(IPC.openDataFolder),
    list: () => ipcRenderer.invoke(IPC.backupList),
    restore: (file) => ipcRenderer.invoke(IPC.backupRestore, file),
    openBackupsFolder: () => ipcRenderer.send(IPC.backupOpenFolder),
  },
  app: { info: () => ipcRenderer.invoke(IPC.appInfo), openDocument: (url) => ipcRenderer.invoke(IPC.openDocument, url) },
  saveReport: (r) => ipcRenderer.invoke(IPC.reportSave, r),
  library: {
    info: () => ipcRenderer.invoke(IPC.libInfo),
    chooseRoot: () => ipcRenderer.invoke(IPC.libChooseRoot),
    // Files from a file picker or a drop: only their paths go to the main process, which copies them.
    importFiles: (files, folderId) => ipcRenderer.invoke(IPC.libImportPaths, files.map((f) => webUtils.getPathForFile(f)).filter(Boolean), folderId),
    importPaths: (paths, folderId) => ipcRenderer.invoke(IPC.libImportPaths, paths, folderId),
    pickAndImport: (folderId) => ipcRenderer.invoke(IPC.libPickAndImport, folderId),
    createFolder: (name, parentId) => ipcRenderer.invoke(IPC.libCreateFolder, name, parentId),
    renameFolder: (id, name) => ipcRenderer.invoke(IPC.libRenameFolder, id, name),
    moveFolder: (id, parentId) => ipcRenderer.invoke(IPC.libMoveFolder, id, parentId),
    deleteFolder: (id) => ipcRenderer.invoke(IPC.libDeleteFolder, id),
    rename: (id, name) => ipcRenderer.invoke(IPC.libRename, id, name),
    move: (id, folderId) => ipcRenderer.invoke(IPC.libMove, id, folderId),
    copy: (id, folderId) => ipcRenderer.invoke(IPC.libCopy, id, folderId),
    exportFile: (id) => ipcRenderer.invoke(IPC.libExport, id),
    trash: (id) => ipcRenderer.invoke(IPC.libTrash, id),
    restore: (id) => ipcRenderer.invoke(IPC.libRestore, id),
    purge: (id) => ipcRenderer.invoke(IPC.libPurge, id),
    verify: (id) => ipcRenderer.invoke(IPC.libVerify, id),
    preview: (id) => ipcRenderer.invoke(IPC.libPreview, id),
    open: (id) => ipcRenderer.invoke(IPC.libOpen, id),
    showInFolder: (id) => ipcRenderer.invoke(IPC.libShowInFolder, id),
    openPdf: (id) => ipcRenderer.invoke(IPC.libOpenPdf, id),
    recover: () => ipcRenderer.invoke(IPC.libRecover),
    lastRecovery: () => ipcRenderer.invoke(IPC.libRecovery),
    adopt: (rels) => ipcRenderer.invoke(IPC.libAdopt, rels),
  },
  notes: {
    history: (noteId) => ipcRenderer.invoke(IPC.noteHistory, noteId),
    restoreVersion: (noteId, versionId) => ipcRenderer.invoke(IPC.noteRestoreVersion, noteId, versionId),
  },
  integrations: {
    status: () => ipcRenderer.invoke(IPC.integrationsStatus),
    onStatus: (cb: (s: IntegrationsStatus) => void) => subscribe<IntegrationsStatus>(IPC.integrationsStatusChanged, cb),
    configure: (p: string, id: string, tenant?: string) => ipcRenderer.invoke(IPC.integrationsCall, 'configure', p, id, tenant),
    connect: (p: string) => ipcRenderer.invoke(IPC.integrationsCall, 'connect', p),
    refreshCalendars: (id: string) => ipcRenderer.invoke(IPC.integrationsCall, 'refreshCalendars', id),
    selectCalendar: (id: string, cal: string, on: boolean) => ipcRenderer.invoke(IPC.integrationsCall, 'selectCalendar', id, cal, on),
    syncNow: (id?: string) => ipcRenderer.invoke(IPC.integrationsCall, 'syncNow', id),
    setWriteAccess: (id: string, on: boolean) => ipcRenderer.invoke(IPC.integrationsCall, 'setWriteAccess', id, on),
    createEvent: (id: string, cal: string, d: unknown) => ipcRenderer.invoke(IPC.integrationsCall, 'createEvent', id, cal, d),
    updateEvent: (row: string, d: unknown) => ipcRenderer.invoke(IPC.integrationsCall, 'updateEvent', row, d),
    deleteEvent: (row: string) => ipcRenderer.invoke(IPC.integrationsCall, 'deleteEvent', row),
    disconnect: (id: string, remove: boolean) => ipcRenderer.invoke(IPC.integrationsCall, 'disconnect', id, remove),
  },
  // Connected email: read-only; there is no send, reply, forward or delete.
  mail: {
    status: () => ipcRenderer.invoke(IPC.mailStatus),
    onStatus: (cb: (s: MailStatus) => void) => subscribe<MailStatus>(IPC.mailStatusChanged, cb),
    connect: (p: string) => ipcRenderer.invoke(IPC.mailCall, 'connect', p),
    disconnect: (id: string) => ipcRenderer.invoke(IPC.mailCall, 'disconnect', id),
    search: (id: string, q: string, page?: string) => ipcRenderer.invoke(IPC.mailCall, 'search', id, q, page),
    open: (id: string, msg: string) => ipcRenderer.invoke(IPC.mailCall, 'open', id, msg),
  },
  sync: {
    status: () => ipcRenderer.invoke(IPC.syncStatus),
    onStatus: (cb: (s: SyncStatus) => void) => subscribe<SyncStatus>(IPC.syncStatusChanged, cb),
    configure: (url: string, key: string) => ipcRenderer.invoke(IPC.syncCall, 'configure', url, key),
    clearConfig: () => ipcRenderer.invoke(IPC.syncCall, 'clearConfig'),
    signIn: (email: string, pw: string) => ipcRenderer.invoke(IPC.syncCall, 'signIn', email, pw),
    signUp: (email: string, pw: string) => ipcRenderer.invoke(IPC.syncCall, 'signUp', email, pw),
    sendPasswordReset: (email: string) => ipcRenderer.invoke(IPC.syncCall, 'sendPasswordReset', email),
    completePasswordReset: (email: string, code: string, pw: string) => ipcRenderer.invoke(IPC.syncCall, 'completePasswordReset', email, code, pw),
    enable: () => ipcRenderer.invoke(IPC.syncCall, 'enable'),
    setAutoSync: (on: boolean) => ipcRenderer.invoke(IPC.syncCall, 'setAutoSync', on),
    syncNow: () => ipcRenderer.invoke(IPC.syncCall, 'syncNow'),
    history: () => ipcRenderer.invoke(IPC.syncCall, 'history'),
    conflicts: () => ipcRenderer.invoke(IPC.syncCall, 'conflicts'),
    dismissConflict: (id: number) => ipcRenderer.invoke(IPC.syncCall, 'dismissConflict', id),
    useConflictVersion: (id: number) => ipcRenderer.invoke(IPC.syncCall, 'useConflictVersion', id),
    devices: () => ipcRenderer.invoke(IPC.syncCall, 'devices'),
    downloadFile: (id: string) => ipcRenderer.invoke(IPC.syncCall, 'downloadFile', id),
    downloadAllFiles: () => ipcRenderer.invoke(IPC.syncCall, 'downloadAllFiles'),
    exportAccount: () => ipcRenderer.invoke(IPC.syncCall, 'exportAccount'),
    disconnect: (opts: { deleteCloudData: boolean }) => ipcRenderer.invoke(IPC.syncCall, 'disconnect', opts),
  },
  database: {
    details: () => ipcRenderer.invoke(IPC.dbDetails),
    check: () => ipcRenderer.invoke(IPC.dbCheck),
    backup: () => ipcRenderer.invoke(IPC.dbBackup),
    exportCopy: () => ipcRenderer.invoke(IPC.dbExport),
    importCopy: () => ipcRenderer.invoke(IPC.dbImport),
  },
  knowledge: {
    exportBackup: () => ipcRenderer.invoke(IPC.knowledgeExport),
    importBackup: () => ipcRenderer.invoke(IPC.knowledgeImport),
  },
};

contextBridge.exposeInMainWorld('api', Object.freeze(api));
