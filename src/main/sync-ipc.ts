// IPC for Settings → Private cloud sync. The renderer can only call the
// methods listed here, with plain values; tokens and keys never go back to it.
import { dialog, ipcMain, type IpcMainInvokeEvent } from 'electron';
import { IPC } from '@shared/ipc';
import { redact } from '@shared/sync/config';
import type { WindowManager } from './windows';
import { trusted } from './ipc';
import type { SyncService } from './sync/sync-service';

const s = (v: unknown, max = 500) => (typeof v === 'string' ? v.slice(0, max) : '');

export function registerSyncIpc(sync: SyncService, windows: WindowManager) {
  const methods: Record<string, (e: IpcMainInvokeEvent, args: unknown[]) => unknown> = {
    configure: (_e, [url, key]) => sync.configure(s(url, 300), s(key, 2000)),
    clearConfig: () => sync.clearConfig(),
    signIn: (_e, [email, pw]) => sync.signIn(s(email, 320), s(pw, 200)),
    signUp: (_e, [email, pw]) => sync.signUp(s(email, 320), s(pw, 200)),
    sendPasswordReset: (_e, [email]) => sync.sendPasswordReset(s(email, 320)),
    completePasswordReset: (_e, [email, code, pw]) => sync.completePasswordReset(s(email, 320), s(code, 20), s(pw, 200)),
    enable: () => sync.enable(),
    setAutoSync: (_e, [on]) => sync.setAutoSync(on === true),
    syncNow: () => sync.syncNow('manual'),
    history: () => sync.history(),
    conflicts: () => sync.conflicts(),
    dismissConflict: (_e, [id]) => sync.dismissConflict(Number(id)),
    useConflictVersion: (_e, [id]) => sync.useConflictVersion(Number(id)),
    devices: () => sync.devices(),
    downloadFile: (_e, [id]) => sync.downloadFile(s(id, 64)),
    downloadAllFiles: () => sync.downloadAllFiles(),
    exportAccount: async (e) => {
      const opts = { title: 'Export my cloud data', defaultPath: `Myzone cloud export ${new Date().toISOString().slice(0, 10)}.json`, filters: [{ name: 'JSON', extensions: ['json'] }] };
      const parent = windows.fromWebContents(e.sender.id) ?? undefined;
      const res = parent ? await dialog.showSaveDialog(parent, opts) : await dialog.showSaveDialog(opts);
      if (res.canceled || !res.filePath) return { ok: false, canceled: true };
      return sync.exportAccount(res.filePath);
    },
    disconnect: (_e, [opts]) => sync.disconnect(!!(opts as { deleteCloudData?: boolean } | undefined)?.deleteCloudData),
  };

  ipcMain.handle(IPC.syncStatus, (e) => {
    if (!trusted(e, windows)) throw new Error('Untrusted sender');
    return sync.status();
  });
  ipcMain.handle(IPC.syncCall, async (e, method: unknown, ...args: unknown[]) => {
    if (!trusted(e, windows)) throw new Error('Untrusted sender');
    const fn = typeof method === 'string' && Object.prototype.hasOwnProperty.call(methods, method) ? methods[method] : null;
    if (!fn) return { ok: false, error: 'Unknown sync action' };
    try { return await fn(e, args); } catch (err) { return { ok: false, error: redact((err as Error).message) }; }
  });
  sync.onStatus((st) => windows.all().forEach((w) => w.webContents.send(IPC.syncStatusChanged, st)));
}
