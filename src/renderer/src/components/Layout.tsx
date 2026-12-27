import { useEffect, useState } from 'react';
import { Outlet, useNavigate } from 'react-router-dom';
import { api, isDesktop } from '../api';
import { useBrowserReminders } from '../hooks/useBrowserReminders';
import { useGrowthCtx } from '../hooks/useNow';
import { useAppStore, useSettings } from '../store/useAppStore';
import { useUi } from '../store/useUi';
import { BottomNav } from './BottomNav';
import { Header } from './shell/Header';
import { NAV } from './shell/nav';
import { Onboarding } from './shell/Onboarding';
import { SearchDialog } from './shell/SearchDialog';
import { Sidebar } from './shell/Sidebar';
import { TaskForm } from './tasks/TaskForm';
import { Toaster } from './Toast';
import { cx } from './ui';

function DataStatusBanner() {
  const status = useAppStore((s) => s.status);
  const [hidden, setHidden] = useState(false);
  if (status.readOnly) return <div className="banner danger" role="alert">{status.reason ?? 'Your data is read-only right now.'}</div>;
  if (hidden) return null;
  if (status.droppedCount) {
    return (
      <div className="banner" role="status">
        {status.droppedCount} damaged {status.droppedCount === 1 ? 'item was' : 'items were'} set aside in {status.quarantineFile} (nothing was deleted).
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => api.backup.openDataFolder()}>Open folder</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setHidden(true)}>Dismiss</button>
      </div>
    );
  }
  if (status.migrationBackup) {
    return (
      <div className="banner" role="status">
        Myzone was updated. Your data was backed up first (Settings → Backups).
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
  const { search, quickTask, set } = useUi();
  const { onboarded } = useSettings();
  // Once a day (and at start, after the first sync had a moment): save month-end records and baselines.
  useEffect(() => {
    if (!ready) return;
    const id = setTimeout(() => { void useAppStore.getState().dispatch({ type: 'history/tick' }); }, 4000);
    return () => clearTimeout(id);
  }, [ready, today]);
  useEffect(() => api.onNavigate((route) => navigate(route)), [navigate]);

  useBrowserReminders();

  // Ctrl+K search, Ctrl+N new task, Ctrl+1 to 9 pages.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      const key = e.key.toLowerCase();
      const n = Number(e.key);
      if (key === 'k') { e.preventDefault(); set({ search: !useUi.getState().search }); }
      else if (key === 'n') { e.preventDefault(); set({ quickTask: {} }); }
      else if (n >= 1 && n <= 9 && NAV[n - 1]) { e.preventDefault(); navigate(NAV[n - 1].to); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate, set]);

  return (
    <div className={cx('app-shell', !isDesktop && 'is-web')}>
      <Header />
      <div className="app-body">
        <Sidebar />
        <main className="main-scroll" id="main">
          <DataStatusBanner />
          <Outlet />
        </main>
      </div>
      <BottomNav />
      {search && <SearchDialog />}
      {quickTask && <TaskForm task={null} preset={quickTask} onClose={() => set({ quickTask: null })} />}
      {ready && !onboarded && <Onboarding />}
      <Toaster />
    </div>
  );
}
