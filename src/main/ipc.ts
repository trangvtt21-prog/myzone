import { app, dialog, ipcMain, shell, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { IPC } from '@shared/ipc';
import { migrateAndValidate } from '@shared/migrations';
import { settingKeySchema } from '@shared/schema';
import type { DataService } from './data-service';
import { BACKUP_DIR, listBackups } from './backups';
import type { SettingsService } from './settings-service';
import type { WindowManager } from './windows';

/** Only our own windows may call the API. */
/** Programs, scripts and shortcuts are never started from a link inside the app. */
const RUNNABLE = /\.(exe|com|bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|msi|msp|scr|pif|hta|cpl|lnk|url|reg|jar|appref-ms|application|msc|gadget|inf|scf|sh|ps1xml|vb|ws)$/i;
export const RUNNABLE_MESSAGE = 'For your safety, programs and scripts are not opened from inside the app. Use “Show in folder” and open it from File Explorer if you trust it.';
export function isRunnable(file: string): boolean { return RUNNABLE.test(file.trim().replace(/[.\s]+$/, '')); }

export function trusted(e: IpcMainEvent | IpcMainInvokeEvent, windows: WindowManager): boolean {
  // The main frame of one of the app's own windows, showing the app's own page.
  const frame = e.senderFrame;
  if (!frame || frame.parent) return false;
  return windows.isAppUrl(frame.url) && !!windows.fromWebContents(e.sender.id);
}

export function registerIpc(data: DataService, settings: SettingsService, windows: WindowManager) {
  const handle = (channel: string, fn: (e: IpcMainInvokeEvent, ...args: unknown[]) => unknown) =>
    ipcMain.handle(channel, (e, ...args) => {
      if (!trusted(e, windows)) throw new Error('Untrusted sender');
      return fn(e, ...args);
    });
  const on = (channel: string, fn: (e: IpcMainEvent, ...args: unknown[]) => void) =>
    ipcMain.on(channel, (e, ...args) => {
      if (trusted(e, windows)) fn(e, ...args);
    });

  // ----- data -----
  handle(IPC.dataGet, () => data.snapshot());
  handle(IPC.dataDispatch, (_e, action) => data.dispatch(action, 'renderer'));

  // ----- settings -----
  handle(IPC.settingsGet, () => settings.all);
  handle(IPC.settingsSet, (_e, key, value) => {
    const k = settingKeySchema.safeParse(key);
    if (!k.success) return { ok: false, error: 'Unknown setting' };
    return settings.set(k.data, value);
  });

  // ----- window controls (act on the sender's own window) -----
  const senderWin = (e: IpcMainEvent | IpcMainInvokeEvent) => windows.fromWebContents(e.sender.id);
  on(IPC.windowMinimize, (e) => senderWin(e)?.minimize());
  on(IPC.windowToggleMaximize, (e) => {
    const w = senderWin(e);
    if (!w || w === windows.widget) return;
    if (w.isMaximized()) w.unmaximize(); else w.maximize();
  });
  on(IPC.windowClose, (e) => senderWin(e)?.close());
  handle(IPC.windowGetState, (e) => {
    const w = senderWin(e);
    return w ? windows.stateOf(w) : null;
  });

  on(IPC.widgetShow, () => windows.showWidget());
  on(IPC.widgetHide, () => windows.hideWidget());
  on(IPC.widgetToggle, () => windows.toggleWidget());
  on(IPC.dashboardOpen, (_e, route) => {
    const r = typeof route === 'string' && /^\/[a-z-]*(\/[A-Za-z0-9_-]{1,64})?$/.test(route) ? route : undefined;
    windows.showDashboard(r);
  });

  // ----- backup -----
  handle(IPC.backupExport, async (e) => {
    const parent = senderWin(e) ?? undefined;
    const stamp = new Date().toISOString().slice(0, 10);
    const opts = {
      title: 'Export backup',
      defaultPath: path.join(app.getPath('documents'), `myzone-backup-${stamp}.json`),
      filters: [{ name: 'Backup', extensions: ['json'] }],
    };
    const res = parent ? await dialog.showSaveDialog(parent, opts) : await dialog.showSaveDialog(opts);
    if (res.canceled || !res.filePath) return { ok: false };
    fs.writeFileSync(res.filePath, JSON.stringify(data.snapshot().data, null, 2), 'utf8');
    return { ok: true, path: res.filePath };
  });

  handle(IPC.reportSave, async (e, arg) => {
    const r = z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('csv'), name: z.string().min(1).max(120), text: z.string().max(20_000_000) }),
      z.object({ kind: z.literal('pdf'), name: z.string().min(1).max(120) }),
    ]).safeParse(arg);
    const win = senderWin(e);
    if (!r.success || !win) return { ok: false, error: 'That report cannot be saved.' };
    const base = path.basename(r.data.name).replace(/\.(csv|pdf)$/i, '').replace(/[<>:"/\\|?*]/g, '-');
    const ext = r.data.kind;
    const res = await dialog.showSaveDialog(win, {
      title: 'Save report', defaultPath: path.join(app.getPath('documents'), `${base}.${ext}`), filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
    });
    if (res.canceled || !res.filePath) return { ok: false, canceled: true };
    try {
      if (r.data.kind === 'csv') fs.writeFileSync(res.filePath, r.data.text, 'utf8');
      else fs.writeFileSync(res.filePath, await win.webContents.printToPDF({ printBackground: true, pageSize: 'A4', margins: { top: 0.4, bottom: 0.4, left: 0.35, right: 0.35 }, scale: 0.8 }));
      return { ok: true, path: res.filePath };
    } catch (err) {
      return { ok: false, error: `The report could not be saved: ${(err as Error).message}` };
    }
  });

  handle(IPC.backupImport, async (e) => {
    const parent = senderWin(e) ?? undefined;
    const opts = { title: 'Import backup', properties: ['openFile' as const], filters: [{ name: 'Backup', extensions: ['json'] }] };
    const res = parent ? await dialog.showOpenDialog(parent, opts) : await dialog.showOpenDialog(opts);
    if (res.canceled || !res.filePaths[0]) return { ok: false };
    try {
      const raw = JSON.parse(fs.readFileSync(res.filePaths[0], 'utf8'));
      const { data: restored } = migrateAndValidate(raw);
      return data.dispatch({ type: 'data/restore', data: restored, at: new Date().toISOString() });
    } catch (err) {
      return { ok: false, error: `Could not read that file: ${(err as Error).message}` };
    }
  });

  on(IPC.openDataFolder, () => { shell.openPath(path.dirname(data.filePath)); });
  handle(IPC.backupList, () => listBackups(data.dataDir));
  handle(IPC.backupRestore, (_e, file) => (typeof file === 'string' ? data.restoreBackup(file) : { ok: false, error: 'Invalid backup' }));
  on(IPC.backupOpenFolder, () => {
    const dir = path.join(data.dataDir, BACKUP_DIR);
    fs.mkdirSync(dir, { recursive: true });
    shell.openPath(dir);
  });
  // Related documents on calendar events: web/mail links open in the default app, file:/// links open the file.
  handle(IPC.openDocument, async (_e, url) => {
    if (typeof url !== 'string' || url.length > 2000) return { ok: false, error: 'Invalid link' };
    if (/^(https?:\/\/|mailto:)/i.test(url)) { await shell.openExternal(url); return { ok: true }; }
    if (/^file:\/\/\//i.test(url)) {
      try {
        const p = fileURLToPath(url);
        if (!fs.existsSync(p)) return { ok: false, error: 'That file no longer exists' };
        if (isRunnable(p)) return { ok: false, error: RUNNABLE_MESSAGE };
        const err = await shell.openPath(p);
        return err ? { ok: false, error: err } : { ok: true };
      } catch { return { ok: false, error: 'Invalid file link' }; }
    }
    return { ok: false, error: 'Unsupported link' };
  });
  handle(IPC.appInfo, () => ({ version: app.getVersion(), platform: process.platform, dataPath: data.filePath }));
}
