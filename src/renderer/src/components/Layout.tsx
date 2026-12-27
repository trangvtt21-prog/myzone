import {
  BarChart3, CalendarDays, LibraryBig, CheckSquare, Copy, Home, Hourglass, Maximize2, Minus, Moon, PanelLeftClose, PanelLeftOpen,
  PanelTopOpen, Pin, Settings as SettingsIcon, Sprout, StickyNote, Sun, Target, X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import type { WindowStateInfo } from '@shared/ipc';
import { api, isDesktop } from '../api';
import { useAppStore, useSettings } from '../store/useAppStore';
import { useGrowthCtx } from '../hooks/useNow';
import { useActivePalette, useApplyTheme } from '../hooks/useTheme';
import { carnationIconUrl, SidebarCarnations } from '../illustrations/carnation';
import { SidebarClouds, StarJarLogo } from '../illustrations/celestial';
import { SidebarGarden, SunflowerLogo, sunflowerIconUrl } from '../illustrations/sunflower';
import { Toaster } from './Toast';
import { BottomNav } from './BottomNav';
import { SyncChip } from './SyncChip';
import { cx } from './ui';
import iconUrl from '../../../../resources/icon.png';

export const NAV = [
  { to: '/', label: 'Home', icon: Home, end: true },
  { to: '/goals', label: 'Goals', icon: Target },
  { to: '/countdown', label: 'Countdown', icon: Hourglass },
  { to: '/tasks', label: 'To-do', icon: CheckSquare },
  { to: '/habits', label: 'Habits', icon: Sprout },
  { to: '/notes', label: 'Notes', icon: StickyNote },
  { to: '/stats', label: 'Growth Analytics', icon: BarChart3 },
  // Added in v1.2 at the end so the existing Ctrl+1…7 shortcuts keep their pages.
  { to: '/calendar', label: 'Calendar', icon: CalendarDays },
  // v1.3
  { to: '/library', label: 'Library', icon: LibraryBig },
];

export function TitleBar() {
  const settings = useSettings();
  const setSetting = useAppStore((s) => s.setSetting);
  const resolved = useApplyTheme();
  const palette = useActivePalette();
  const brandIcon = palette === 'sunflower-daylight' ? sunflowerIconUrl : palette === 'classic' ? carnationIconUrl : iconUrl;
  const [state, setState] = useState<WindowStateInfo | null>(null);

  useEffect(() => {
    api.window.getState().then(setState);
    return api.window.onState(setState);
  }, []);

  const pinned = settings.alwaysOnTopDashboard;
  return (
    <header className="titlebar" onDoubleClick={(e) => { if (e.target === e.currentTarget) api.window.toggleMaximize(); }}>
      <div className="brand"><img src={brandIcon} alt="" /> Myzone</div>
      <div className="spacer" />
      <SyncChip />
      <button type="button" className={cx('win-btn')} title={resolved === 'dark' ? 'Light mode' : 'Dark mode'} aria-label="Toggle dark mode"
        onClick={() => setSetting('theme', resolved === 'dark' ? 'light' : 'dark')}>
        {resolved === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
      </button>
      {isDesktop && (
        <>
          <button type="button" className="win-btn" title="Show floating widget" aria-label="Show floating widget" onClick={() => api.widget.toggle()}>
            <PanelTopOpen size={16} />
          </button>
          <button type="button" className={cx('win-btn', pinned && 'active')} title={pinned ? 'Unpin from top' : 'Keep on top'} aria-label="Keep window on top" aria-pressed={pinned}
            onClick={() => setSetting('alwaysOnTopDashboard', !pinned)}>
            <Pin size={16} />
          </button>
          <div className="win-controls">
            <button type="button" className="win-btn" aria-label="Minimize" title="Minimize" onClick={() => api.window.minimize()}><Minus size={16} /></button>
            <button type="button" className="win-btn" aria-label={state?.isMaximized ? 'Restore' : 'Maximize'} title={state?.isMaximized ? 'Restore' : 'Maximize'} onClick={() => api.window.toggleMaximize()}>
              {state?.isMaximized ? <Copy size={14} /> : <Maximize2 size={14} />}
            </button>
            <button type="button" className="win-btn close" aria-label="Close" title="Close (keeps running in the tray)" onClick={() => api.window.close()}><X size={16} /></button>
          </div>
        </>
      )}
    </header>
  );
}

export function Sidebar() {
  const palette = useActivePalette();
  const celestial = palette === 'celestial';
  const sunflower = palette === 'sunflower-daylight';
  const [collapsed, setCollapsed] = useState(() => window.innerWidth < 900);
  useEffect(() => {
    const on = () => { if (window.innerWidth < 900) setCollapsed(true); };
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);

  return (
    <nav className={cx('sidebar', collapsed && 'collapsed')} aria-label="Main">
      {celestial && (
        <div className="sidebar-brand" aria-hidden="true">
          <StarJarLogo />
          {!collapsed && <><div className="sb-title">Myzone ♡</div><div className="sb-sub">Your little space to grow</div></>}
        </div>
      )}
      {sunflower && (
        <div className="sidebar-brand" aria-hidden="true">
          <SunflowerLogo />
          {!collapsed && <><div className="sb-title">Myzone ♡</div><div className="sb-sub">Grow a better you</div></>}
        </div>
      )}
      {NAV.map(({ to, label, icon: Icon, end }) => (
        <NavLink key={to} to={to} end={end} className={({ isActive }) => cx('nav-item', isActive && 'active')} title={label}>
          <span className="nav-icon"><Icon size={18} /></span>
          <span className="nav-label">{label}</span>
        </NavLink>
      ))}
      {/* Flex spacer between the nav and the footer (decorated in the gallery themes; never over controls). */}
      <div className="sky-deco" aria-hidden="true" />
      <div className="sidebar-footer">
        {(celestial || sunflower) && <div className="sb-divider" aria-hidden="true" />}
        <NavLink to="/settings" className={({ isActive }) => cx('nav-item', isActive && 'active')} title="Settings">
          <span className="nav-icon"><SettingsIcon size={18} /></span>
          <span className="nav-label">Settings</span>
        </NavLink>
        <button type="button" className="nav-item" onClick={() => setCollapsed((c) => !c)} title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
          <span className="nav-icon">{collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}</span>
          <span className="nav-label">Collapse</span>
        </button>
      </div>
      {celestial && <SidebarClouds />}
      {sunflower && <SidebarGarden />}
      {palette === 'classic' && <SidebarCarnations />}
    </nav>
  );
}

function DataStatusBanner() {
  const status = useAppStore((s) => s.status);
  const [hidden, setHidden] = useState(false);
  if (status.readOnly) return <div className="banner danger" role="alert">🔒 {status.reason ?? 'Your data is read-only right now.'}</div>;
  if (hidden) return null;
  if (status.droppedCount) {
    return (
      <div className="banner" role="status">
        ⚠️ {status.droppedCount} damaged {status.droppedCount === 1 ? 'item was' : 'items were'} set aside in {status.quarantineFile} (nothing was deleted).
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => api.backup.openDataFolder()}>Open folder</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setHidden(true)}>Dismiss</button>
      </div>
    );
  }
  if (status.migrationBackup) {
    return (
      <div className="banner" role="status">
        ✨ Updated! New: yearly goals with monthly plans, progress history, Growth Analytics and reflections. Your previous data was backed up first (Settings → Backups).
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setHidden(true)}>Dismiss</button>
      </div>
    );
  }
  return null;
}

export function DashboardLayout() {
  const navigate = useNavigate();
  const ready = useAppStore((s) => s.ready && !s.status.readOnly);
  const { today } = useGrowthCtx();
  // Once a day (and at start, after the first sync had a moment): save month-end records and baselines.
  useEffect(() => {
    if (!ready) return;
    const id = setTimeout(() => { void useAppStore.getState().dispatch({ type: 'history/tick' }); }, 4000);
    return () => clearTimeout(id);
  }, [ready, today]);
  useEffect(() => api.onNavigate((route) => navigate(route)), [navigate]);

  // Keyboard shortcuts: Ctrl+1..7 switch pages.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const n = Number(e.key);
      if (n >= 1 && n <= NAV.length) { e.preventDefault(); navigate(NAV[n - 1].to); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate]);

  return (
    <div className={cx('app-shell', !isDesktop && 'is-web')}>
      <TitleBar />
      <div className="app-body">
        <Sidebar />
        <main className="main-scroll" id="main">
          <DataStatusBanner />
          <Outlet />
        </main>
      </div>
      <BottomNav />
      <Toaster />
    </div>
  );
}
