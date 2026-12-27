import { lazy, Suspense, useEffect } from 'react';
import { createHashRouter, RouterProvider, useRouteError } from 'react-router-dom';
import { Button } from './components/ui';
import { EmptyArt } from './illustrations/cosmos';
import { DashboardLayout } from './components/Layout';
import { useAppStore } from './store/useAppStore';
import { useApplyTheme } from './hooks/useTheme';
import { HomePage } from './pages/HomePage';
import { GoalsPage } from './pages/GoalsPage';
import { AnnualGoalsPage } from './pages/AnnualGoalsPage';
import { MonthlyGoalsPage } from './pages/MonthlyGoalsPage';
import { MilestonesPage } from './pages/MilestonesPage';
import { GoalDetailPage } from './pages/GoalDetailPage';
import { CountdownPage } from './pages/CountdownPage';
import { TasksPage } from './pages/TasksPage';
import { HabitsPage } from './pages/HabitsPage';
import { NotesPage } from './pages/NotesPage';
import { SettingsPage } from './pages/SettingsPage';
import { CalendarPage } from './pages/calendar/CalendarPage';
import { LibraryPage } from './pages/LibraryPage';
import { WidgetApp } from './widget/WidgetApp';

// Charts are the heaviest part; load them only when the page is opened.
const StatisticsPage = lazy(() => import('./pages/StatisticsPage'));
const growth = () => import('./pages/growth');
const GrowthLayout = lazy(() => growth().then((m) => ({ default: m.GrowthLayout })));
const MonthlyReport = lazy(() => growth().then((m) => ({ default: m.MonthlyReport })));
const YearlyReport = lazy(() => growth().then((m) => ({ default: m.YearlyReport })));
const GoalAnalytics = lazy(() => growth().then((m) => ({ default: m.GoalAnalytics })));
const HabitAnalytics = lazy(() => growth().then((m) => ({ default: m.HabitAnalytics })));
const TaskAnalytics = lazy(() => growth().then((m) => ({ default: m.TaskAnalytics })));
const MonthlyReflection = lazy(() => growth().then((m) => ({ default: m.MonthlyReflection })));
const YearInReview = lazy(() => growth().then((m) => ({ default: m.YearInReview })));

/** Shown instead of a page that failed to draw. The data is untouched. */
function ErrorScreen() {
  const error = useRouteError();
  return (
    <div className="error-screen" role="alert">
      <EmptyArt body="moon" figure="lyra" />
      <h1>This page could not be shown</h1>
      <p className="soft">Your data is saved and has not changed. Reload the app, and if it happens again, pass on the message below.</p>
      <pre>{error instanceof Error ? error.message : String(error)}</pre>
      <Button onClick={() => { location.hash = '/'; location.reload(); }}>Reload Myzone</Button>
    </div>
  );
}

const router = createHashRouter([
  { path: '/widget', element: <WidgetApp /> },
  {
    path: '/',
    element: <DashboardLayout />,
    errorElement: <ErrorScreen />,
    children: [
      { index: true, element: <HomePage /> },
      { path: 'goals', element: <GoalsPage /> },
      { path: 'goals/annual', element: <AnnualGoalsPage /> },
      { path: 'goals/monthly', element: <MonthlyGoalsPage /> },
      { path: 'goals/milestones', element: <MilestonesPage /> },
      { path: 'goals/:goalId', element: <GoalDetailPage /> },
      { path: 'countdown', element: <CountdownPage /> },
      { path: 'tasks', element: <TasksPage /> },
      { path: 'habits', element: <HabitsPage /> },
      { path: 'notes', element: <NotesPage /> },
      {
        path: 'growth',
        element: <Suspense fallback={<div className="page" />}><GrowthLayout /></Suspense>,
        children: [
          { index: true, element: <MonthlyReport /> },
          { path: 'yearly', element: <YearlyReport /> },
          { path: 'goals', element: <GoalAnalytics /> },
          { path: 'habits', element: <HabitAnalytics /> },
          { path: 'tasks', element: <TaskAnalytics /> },
          { path: 'reflection', element: <MonthlyReflection /> },
          { path: 'review', element: <YearInReview /> },
        ],
      },
      { path: 'statistics', element: <Suspense fallback={<div className="page" />}><StatisticsPage /></Suspense> },
      { path: 'calendar', element: <CalendarPage /> },
      { path: 'library', element: <LibraryPage /> },
      { path: 'settings', element: <SettingsPage /> },
      { path: '*', element: <HomePage /> },
    ],
  },
]);

export function App() {
  const ready = useAppStore((s) => s.ready);
  const init = useAppStore((s) => s.init);
  useApplyTheme();

  useEffect(() => {
    let cleanup: (() => void) | undefined;
    let cancelled = false;
    init().then((c) => { if (cancelled) c(); else cleanup = c; });
    return () => { cancelled = true; cleanup?.(); };
  }, [init]);

  if (!ready) return null;
  return <RouterProvider router={router} />;
}
