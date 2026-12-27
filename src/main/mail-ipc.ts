// IPC for connected email. Only these four actions exist: connect, disconnect,
// search (sender / subject / date) and open one message. There is deliberately
// no send, reply, forward, move or delete. Tokens never go back to the screens.
import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import { IPC, type IntegrationProvider } from '@shared/ipc';
import { scrub } from '@shared/integrations/http';
import type { WindowManager } from './windows';
import { trusted } from './ipc';
import type { MailService } from './integrations/mail-service';

const s = (v: unknown, max = 500) => (typeof v === 'string' ? v.slice(0, max) : '');
const prov = (v: unknown): IntegrationProvider => (v === 'google' || v === 'microsoft' ? v : (() => { throw new Error('Unknown provider'); })());

export const MAIL_METHODS = ['connect', 'disconnect', 'search', 'open'] as const;

export function registerMailIpc(svc: MailService, windows: WindowManager) {
  const methods: Record<(typeof MAIL_METHODS)[number], (e: IpcMainInvokeEvent, args: unknown[]) => unknown> = {
    connect: (_e, [p]) => svc.connect(prov(p)),
    disconnect: (_e, [id]) => svc.disconnect(s(id, 100)),
    search: (_e, [id, q, page]) => svc.search(s(id, 100), s(q, 200), page ? s(page, 2000) : undefined),
    open: (_e, [id, msg]) => svc.open(s(id, 100), s(msg, 500)),
  };
  ipcMain.handle(IPC.mailStatus, (e) => {
    if (!trusted(e, windows)) throw new Error('Untrusted sender');
    return svc.status();
  });
  ipcMain.handle(IPC.mailCall, async (e, method: unknown, ...args: unknown[]) => {
    if (!trusted(e, windows)) throw new Error('Untrusted sender');
    const fn = typeof method === 'string' && Object.prototype.hasOwnProperty.call(methods, method) ? methods[method as keyof typeof methods] : null;
    if (!fn) return { ok: false, error: 'Unknown action' };
    try { return await fn(e, args); } catch (err) { return { ok: false, error: scrub((err as Error).message) }; }
  });
  svc.onStatus((st) => windows.all().forEach((w) => w.webContents.send(IPC.mailStatusChanged, st)));
}
