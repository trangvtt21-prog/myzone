import { DEFAULT_SETTINGS } from '@shared/defaults';
import { settingsSchema } from '@shared/schema';
import type { Settings, SettingKey, WindowState } from '@shared/types';
import type Store from 'electron-store';
import { openStore } from './persistence';

export class SettingsService {
  private store: Store<Settings>;
  private settings: Settings;
  private listeners = new Set<(s: Settings, key: keyof Settings) => void>();

  constructor(dir: string) {
    this.store = openStore<Settings>('myzone-settings', dir, DEFAULT_SETTINGS);
    const merged = {
      ...DEFAULT_SETTINGS,
      ...this.store.store,
      appearance: { ...DEFAULT_SETTINGS.appearance, ...(this.store.store.appearance ?? {}) },
      widget: { ...DEFAULT_SETTINGS.widget, ...(this.store.store.widget ?? {}) },
      dashboard: { ...DEFAULT_SETTINGS.dashboard, ...(this.store.store.dashboard ?? {}) },
      calendar: { ...DEFAULT_SETTINGS.calendar, ...(this.store.store.calendar ?? {}) },
      library: { ...DEFAULT_SETTINGS.library, ...(this.store.store.library ?? {}) },
      windows: { ...DEFAULT_SETTINGS.windows, ...(this.store.store.windows ?? {}) },
    };
    const parsed = settingsSchema.safeParse(merged);
    this.settings = parsed.success ? parsed.data : { ...DEFAULT_SETTINGS };
    if (!parsed.success) this.store.store = this.settings;
  }

  get all(): Settings {
    return this.settings;
  }

  get<K extends keyof Settings>(key: K): Settings[K] {
    return this.settings[key];
  }

  /** Validated update of a user-facing setting. */
  set(key: SettingKey, value: unknown): { ok: boolean; error?: string } {
    const field = settingsSchema.shape[key];
    if (!field) return { ok: false, error: `Unknown setting ${String(key)}` };
    const parsed = field.safeParse(value);
    if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message };
    this.settings = { ...this.settings, [key]: parsed.data };
    this.store.set(key, parsed.data as never);
    this.listeners.forEach((l) => l(this.settings, key));
    return { ok: true };
  }

  /** Window geometry is internal and not broadcast. */
  setWindowState(kind: 'dashboard' | 'widget', state: WindowState) {
    this.settings = { ...this.settings, windows: { ...this.settings.windows, [kind]: state } };
    this.store.set('windows', this.settings.windows);
  }

  onChange(listener: (s: Settings, key: keyof Settings) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
