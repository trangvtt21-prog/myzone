import { Bell, CalendarPlus, Copy, FilePlus2, Hourglass, ListPlus, Maximize2, Minus, Moon, PanelTopOpen, Pin, Plus, Repeat2, Search, Sun, Target, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { attention } from '@shared/logic/attention';
import type { WindowStateInfo } from '@shared/ipc';
import { api, isDesktop } from '../../api';
import { useGrowthCtx, useNow } from '../../hooks/useNow';
import { useMode } from '../../hooks/useTheme';
import { logoUrl } from '../../illustrations/cosmos';
import { useAppStore, useData, useSettings } from '../../store/useAppStore';
import { useUi } from '../../store/useUi';
import { SyncChip } from '../SyncChip';
import { cx } from '../ui';
import { Popover } from './Popover';

function ThemeToggle() {
  const mode = useMode();
  const { theme } = useSettings();
  const setSetting = useAppStore((s) => s.setSetting);
  const next = mode === 'dark' ? 'light' : 'dark';
  return (
    <button type="button" role="switch" aria-checked={mode === 'dark'} aria-label="Dark mode" className="theme-toggle"
      title={`${mode === 'dark' ? 'Cosmic Night' : 'Celestial Daylight'}${theme === 'system' ? ' (follows your device)' : ''}. Switch to ${next === 'dark' ? 'Cosmic Night' : 'Celestial Daylight'}.`}
      onClick={() => setSetting('theme', next)}>
      <Sun size={14} aria-hidden /><Moon size={14} aria-hidden /><span className="thumb" />
    </button>
  );
}

function QuickAddMenu() {
  const navigate = useNavigate();
  const ui = useUi();
  const items = [
    { label: 'Task', hint: 'Ctrl N', icon: ListPlus, go: () => ui.set({ quickTask: {} }) },
    { label: 'Calendar event', icon: CalendarPlus, go: () => navigate('/calendar?new=1') },
    { label: 'Note', icon: FilePlus2, go: () => navigate('/notes?new=1') },
    { label: 'Goal', icon: Target, go: () => navigate('/goals?new=1') },
    { label: 'Habit', icon: Repeat2, go: () => navigate('/habits?new=1') },
    { label: 'Countdown', icon: Hourglass, go: () => navigate('/countdown?new=1') },
  ];
  return (
    <Popover label="Quick add" icon={<Plus size={17} />}>
      {(close) => <div className="menu">{items.map(({ label, hint, icon: Icon, go }) => (
        <button key={label} type="button" className="menu-item" onClick={() => { close(); go(); }}><Icon size={16} aria-hidden /><span className="grow">{label}</span>{hint && <kbd>{hint}</kbd>}</button>
      ))}</div>}
    </Popover>
  );
}

function Notifications() {
  const data = useData();
  const ctx = useGrowthCtx();
  const navigate = useNavigate();
  const minute = Math.floor(useNow() / 60_000) * 60_000;
  const list = useMemo(() => attention(data, ctx, minute), [data, ctx, minute]);
  const late = list.filter((x) => x.tone === 'late').length;
  return (
    <Popover label="Notifications" icon={<Bell size={17} />} badge={late}>
      {(close) => (
        <>
          <h3 className="popover-title">Needs a look</h3>
          {list.length === 0 ? <p className="muted popover-empty">Nothing is waiting for you right now.</p> : (
            <ul className="notice-list">
              {list.slice(0, 12).map((n) => (
                <li key={n.id}><button type="button" className="menu-item" onClick={() => { close(); navigate(n.route); }}>
                  <span className={cx('notice-dot', n.tone)} aria-hidden /><span className="grow"><strong className="truncate">{n.title}</strong><small className={cx(n.tone === 'late' && 'overdue')}>{n.detail}</small></span>
                </button></li>
              ))}
            </ul>
          )}
          {list.length > 12 && <p className="muted popover-empty">and {list.length - 12} more in To-do and Goals</p>}
        </>
      )}
    </Popover>
  );
}

function WindowControls() {
  const settings = useSettings();
  const setSetting = useAppStore((s) => s.setSetting);
  const [state, setState] = useState<WindowStateInfo | null>(null);
  useEffect(() => {
    api.window.getState().then(setState);
    return api.window.onState(setState);
  }, []);
  const pinned = settings.alwaysOnTopDashboard;
  return (
    <>
      <button type="button" className="head-btn desk-only" title="Show floating widget" aria-label="Show floating widget" onClick={() => api.widget.toggle()}><PanelTopOpen size={16} /></button>
      <button type="button" className={cx('head-btn desk-only', pinned && 'active')} title={pinned ? 'Unpin from top' : 'Keep on top'} aria-label="Keep window on top" aria-pressed={pinned} onClick={() => setSetting('alwaysOnTopDashboard', !pinned)}><Pin size={16} /></button>
      <div className="win-controls">
        <button type="button" className="win-btn" aria-label="Minimize" title="Minimize" onClick={() => api.window.minimize()}><Minus size={16} /></button>
        <button type="button" className="win-btn" aria-label={state?.isMaximized ? 'Restore' : 'Maximize'} title={state?.isMaximized ? 'Restore' : 'Maximize'} onClick={() => api.window.toggleMaximize()}>{state?.isMaximized ? <Copy size={14} /> : <Maximize2 size={14} />}</button>
        <button type="button" className="win-btn close" aria-label="Close" title="Close (keeps running in the tray)" onClick={() => api.window.close()}><X size={16} /></button>
      </div>
    </>
  );
}

export function Header() {
  const ui = useUi();
  return (
    <header className="titlebar" onDoubleClick={(e) => { if (e.target === e.currentTarget && isDesktop) api.window.toggleMaximize(); }}>
      <div className="brand"><img src={logoUrl} alt="" /><span>Myzone</span></div>
      <button type="button" className="search-trigger" onClick={() => ui.set({ search: true })} aria-label="Search everything"><Search size={15} aria-hidden /><span>Search everything</span><kbd>Ctrl K</kbd></button>
      <div className="spacer" />
      <SyncChip />
      <QuickAddMenu />
      <Notifications />
      <ThemeToggle />
      {isDesktop && <WindowControls />}
    </header>
  );
}
