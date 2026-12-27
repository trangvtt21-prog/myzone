import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { allReminders } from '@shared/logic/reminders';
import { isDesktop } from '../api';
import { toast } from '../components/Toast';
import { useAppStore } from '../store/useAppStore';

/** In a browser there is no Windows notification: while the app is open, reminders show as a message in the app. */
export function useBrowserReminders() {
  const navigate = useNavigate();
  const last = useRef(Date.now());
  useEffect(() => {
    if (isDesktop) return;
    const id = setInterval(() => {
      const { data, settings } = useAppStore.getState();
      const now = Date.now();
      const from = Math.max(last.current, now - 5 * 60_000);
      last.current = now;
      if (!settings.calendar.remindersEnabled) return;
      for (const r of allReminders(data, from, now, settings.calendar.timeZone)) toast(`${r.title} (${r.body})`, { actionLabel: 'Open', onAction: () => navigate(r.route), duration: 12_000 });
    }, 20_000);
    return () => clearInterval(id);
  }, [navigate]);
}
