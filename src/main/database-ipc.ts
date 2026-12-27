// IPC for the Settings "Database" card.
import { dialog, ipcMain, type IpcMainInvokeEvent } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { IPC } from '@shared/ipc';
import type { DataService } from './data-service';
import type { WindowManager } from './windows';
import { trusted } from './ipc';
import { backupDatabase, checkDatabase, databaseDetails, exportDatabase, readDatabaseCopy } from './db/db-tools';
import { BACKUP_DIR } from './backups';

export function registerDatabaseIpc(data: DataService, windows: WindowManager, libraryRoot: () => string | null) {
  const handle = (channel: string, fn: (e: IpcMainInvokeEvent) => unknown) =>
    ipcMain.handle(channel, async (e) => {
      if (!trusted(e, windows)) throw new Error('Untrusted sender');
      try { return await fn(e); } catch (err) { return { ok: false, error: (err as Error).message }; }
    });
  const parentOf = (e: IpcMainInvokeEvent) => windows.fromWebContents(e.sender.id) ?? undefined;
  const stamp = new Date().toISOString().slice(0, 10);

  handle(IPC.dbDetails, () => databaseDetails(data));
  handle(IPC.dbCheck, () => checkDatabase(data, libraryRoot()));
  handle(IPC.dbBackup, () => ({ ok: true, file: backupDatabase(data) }));
  handle(IPC.dbExport, async (e) => {
    const opts = { title: 'Save a copy of the database', defaultPath: `Myzone ${stamp}.db`, filters: [{ name: 'Database', extensions: ['db'] }] };
    const parent = parentOf(e);
    const res = parent ? await dialog.showSaveDialog(parent, opts) : await dialog.showSaveDialog(opts);
    if (res.canceled || !res.filePath) return { ok: false, canceled: true };
    if (fs.existsSync(res.filePath)) return { ok: false, error: 'Please choose a new file name; existing files are never overwritten.' };
    return { ok: true, path: exportDatabase(data, res.filePath) };
  });
  handle(IPC.dbImport, async (e) => {
    if (data.isReadOnly) return { ok: false, error: 'The app is read-only right now.' };
    const opts = { title: 'Restore from a database copy', properties: ['openFile' as const], filters: [{ name: 'Database', extensions: ['db'] }] };
    const parent = parentOf(e);
    const res = parent ? await dialog.showOpenDialog(parent, opts) : await dialog.showOpenDialog(opts);
    if (res.canceled || !res.filePaths[0]) return { ok: false, canceled: true };
    const { data: incoming, counts } = readDatabaseCopy(res.filePaths[0], path.join(data.dataDir, BACKUP_DIR));
    // DataService backs up the current JSON (pre-import) first; also keep a copy of the current database.
    let backup: string | undefined;
    if (data.database) backup = backupDatabase(data);
    const r = data.dispatch({ type: 'data/restore', data: incoming, at: new Date().toISOString() }, 'main');
    if (!r.ok) return { ok: false, error: r.error ?? 'Restore failed' };
    data.flush();
    return { ok: true, counts, backup };
  });
}
