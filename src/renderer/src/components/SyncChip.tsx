// Small status chip in the top bar: offline / changes waiting / syncing / last sync.
// Shown on every device; on the phone app it also
// says "Offline" so it is clear that changes are kept on the phone for now.
// Without cloud sync it says that everything stays on this device.
import { Cloud, CloudOff, HardDrive, RefreshCw, TriangleAlert, WifiOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { SyncStatus } from '@shared/ipc';
import { api, isDesktop } from '../api';
import { useOnline } from '../hooks/useMediaQuery';
import { cx } from './ui';

export function timeAgo(iso: string | null, now = Date.now()): string {
  if (!iso) return 'never';
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function useSyncStatus(): SyncStatus | null {
  const [s, setS] = useState<SyncStatus | null>(null);
  useEffect(() => {
    let alive = true;
    api.sync.status().then((x) => { if (alive) setS(x); }).catch(() => undefined);
    const off = api.sync.onStatus((x) => setS(x));
    const t = setInterval(() => { api.sync.status().then((x) => { if (alive) setS(x); }).catch(() => undefined); }, 30_000);
    return () => { alive = false; off(); clearInterval(t); };
  }, []);
  return s;
}

export function SyncChip() {
  const s = useSyncStatus();
  const online = useOnline();
  const navigate = useNavigate();
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 60_000); return () => clearInterval(t); }, []);

  const offline = !isDesktop && !online;
  let icon = <Cloud size={14} />;
  let label: string;
  let tone = 'ok';
  if (offline) { icon = <WifiOff size={14} />; label = s?.enabled && s.pending ? `Offline · ${s.pending} waiting` : 'Offline'; tone = 'off'; }
  else if (!s?.enabled) { icon = <HardDrive size={14} />; label = 'On this device'; tone = 'local'; }
  else if (s.syncing) { icon = <RefreshCw size={14} className="spin" />; label = 'Syncing…'; tone = 'busy'; }
  else if (s.lastOk === false || s.failing > 0) { icon = <TriangleAlert size={14} />; label = s.pending ? `${s.pending} waiting` : 'Sync problem'; tone = 'warn'; }
  else if (s.pending > 0) { icon = <CloudOff size={14} />; label = `${s.pending} waiting`; tone = 'busy'; }
  else label = `Synced ${timeAgo(s.lastSyncAt)}`;
  const title = offline
    ? 'You are offline. Everything you do is saved on this device and syncs when you are back online.'
    : !s?.enabled ? 'Everything is saved on this device. You can turn on private cloud sync in Settings.'
    : `Cloud sync: ${s.pending} change(s) waiting · last sync ${timeAgo(s.lastSyncAt)}${s.lastError ? ` · ${s.lastError}` : ''}`;
  return (
    <button type="button" className={cx('sync-chip', `tone-${tone}`)} data-testid="sync-chip" title={title} aria-label={title}
      onClick={() => { if (s?.enabled && online && !s.syncing) void api.sync.syncNow(); else navigate('/settings'); }}>
      {icon}<span className="sync-chip-label">{label}</span>
    </button>
  );
}
