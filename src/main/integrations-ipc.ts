// IPC for Settings → Connected calendars. Only these methods, with plain values;
// tokens never go back to the screens.
import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import { IPC, type ExternalEventDraft, type IntegrationProvider } from '@shared/ipc';
import { scrub } from '@shared/integrations/http';
import type { WindowManager } from './windows';
import { trusted } from './ipc';
import type { IntegrationService } from './integrations/integration-service';

const s = (v: unknown, max = 500) => (typeof v === 'string' ? v.slice(0, max) : '');
const prov = (v: unknown): IntegrationProvider => (v === 'google' || v === 'microsoft' ? v : (() => { throw new Error('Unknown provider'); })());
function draft(v: unknown): ExternalEventDraft {
  const d = (v ?? {}) as Record<string, unknown>;
  const allDay = d.allDay === true;
  const start = s(d.start, 30);
  const end = s(d.end, 30);
  const ok = allDay ? /^\d{4}-\d{2}-\d{2}$/.test(start) && /^\d{4}-\d{2}-\d{2}$/.test(end) : !Number.isNaN(Date.parse(start)) && !Number.isNaN(Date.parse(end));
  if (!ok || end < start) throw new Error('Check the start and end.');
  const title = s(d.title, 300).trim();
  if (!title) throw new Error('Give the event a title.');
  return { title, notes: s(d.notes, 20000) || undefined, location: s(d.location, 300) || undefined, allDay, start: allDay ? start : new Date(start).toISOString(), end: allDay ? end : new Date(end).toISOString(), timeZone: s(d.timeZone, 64) || 'UTC' };
}

export function registerIntegrationsIpc(svc: IntegrationService, windows: WindowManager) {
  const methods: Record<string, (e: IpcMainInvokeEvent, args: unknown[]) => unknown> = {
    configure: (_e, [p, id, tenant]) => svc.configure(prov(p), s(id, 200), s(tenant, 100) || undefined),
    connect: (_e, [p]) => svc.connect(prov(p)),
    refreshCalendars: (_e, [id]) => svc.refreshCalendars(s(id, 100)),
    selectCalendar: (_e, [id, cal, on]) => svc.selectCalendar(s(id, 100), s(cal, 1024), on === true),
    syncNow: (_e, [id]) => svc.syncNow(id ? s(id, 100) : undefined),
    setWriteAccess: (_e, [id, on]) => svc.setWriteAccess(s(id, 100), on === true),
    createEvent: (_e, [id, cal, d]) => svc.createEvent(s(id, 100), s(cal, 1024), draft(d)),
    updateEvent: (_e, [row, d]) => svc.updateEvent(s(row, 64), draft(d)),
    deleteEvent: (_e, [row]) => svc.deleteEvent(s(row, 64)),
    disconnect: (_e, [id, remove]) => svc.disconnect(s(id, 100), remove === true),
  };
  ipcMain.handle(IPC.integrationsStatus, (e) => {
    if (!trusted(e, windows)) throw new Error('Untrusted sender');
    return svc.status();
  });
  ipcMain.handle(IPC.integrationsCall, async (e, method: unknown, ...args: unknown[]) => {
    if (!trusted(e, windows)) throw new Error('Untrusted sender');
    const fn = typeof method === 'string' && Object.prototype.hasOwnProperty.call(methods, method) ? methods[method] : null;
    if (!fn) return { ok: false, error: 'Unknown action' };
    try { return await fn(e, args); } catch (err) { return { ok: false, error: scrub((err as Error).message) }; }
  });
  svc.onStatus((st) => windows.all().forEach((w) => w.webContents.send(IPC.integrationsStatusChanged, st)));
}
