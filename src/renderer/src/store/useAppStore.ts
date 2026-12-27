import { create } from 'zustand';
import { applyAction } from '@shared/actions';
import { createEmptyData, DEFAULT_SETTINGS } from '@shared/defaults';
import type { Action, ActionInput, AppData, Settings, SettingKey } from '@shared/types';
import { withGoalProgress } from '@shared/logic/growth';
import type { DataStatus } from '@shared/ipc';
import { api } from '../api';

interface AppState {
  ready: boolean;
  data: AppData;
  revision: number;
  status: DataStatus;
  settings: Settings;
  lastError: string | null;
  init(): Promise<() => void>;
  dispatch(action: ActionInput): Promise<boolean>;
  setSetting<K extends SettingKey>(key: K, value: Settings[K]): Promise<void>;
}

export const useAppStore = create<AppState>((set, get) => ({
  ready: false,
  data: createEmptyData(),
  revision: -1,
  status: { readOnly: false },
  settings: DEFAULT_SETTINGS,
  lastError: null,

  async init() {
    const offData = api.onDataChanged((snap) => {
      // The main process is authoritative: accept any newer revision.
      if (snap.revision >= get().revision) set({ data: snap.data, revision: snap.revision, status: snap.status ?? { readOnly: false } });
    });
    const offSettings = api.onSettingsChanged((settings) => set({ settings }));
    const [snap, settings] = await Promise.all([api.getData(), api.getSettings()]);
    set({ data: snap.data, revision: snap.revision, status: snap.status ?? { readOnly: false }, settings, ready: true });
    return () => { offData(); offSettings(); };
  },

  async dispatch(input) {
    const action = { ...input, at: new Date().toISOString() } as Action;
    const before = get().data;
    // Optimistic: same reducer as the main process, so the UI updates instantly.
    set({ data: applyAction(before, action, get().settings.calendar.timeZone) });
    const res = await api.dispatch(action);
    if (!res.ok) {
      console.error('Action rejected:', res.error);
      set({ lastError: res.error ?? 'Something went wrong', data: before });
      const snap = await api.getData();
      set({ data: snap.data, revision: snap.revision });
      return false;
    }
    return true;
  },

  async setSetting(key, value) {
    const modeChanged = key === 'theme' && value !== get().settings.theme;
    set({ settings: { ...get().settings, [key]: value } });
    const res = await api.setSetting(key, value);
    if (!res.ok) {
      set({ lastError: res.error ?? 'Could not save setting', settings: await api.getSettings() });
      return;
    }
    // Light/dark mode is part of the synced appearance: stamp the change time
    // (after saving the mode) so the newest choice wins across Windows and phone.
    if (modeChanged) await get().setSetting('appearance', { ...get().settings.appearance, updatedAt: new Date().toISOString() });
  },
}));

/** The data every screen shows; number goals carry the percentage worked out from their entries. */
export const useData = () => useAppStore((s) => withGoalProgress(s.data, s.settings.calendar.timeZone));
export const useSettings = () => useAppStore((s) => s.settings);
export const useDispatch = () => useAppStore((s) => s.dispatch);
