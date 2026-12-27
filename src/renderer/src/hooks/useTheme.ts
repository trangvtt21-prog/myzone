import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { THEME_PALETTES } from '@shared/schema';
import type { ThemePalette } from '@shared/types';
import { useSettings } from '../store/useAppStore';

/**
 * A palette shown temporarily from the Theme Gallery ("Preview"), without
 * saving it. Cleared on Apply, Cancel, or when leaving Settings.
 */
export const usePalettePreview = create<{ preview: ThemePalette | null; setPreview(p: ThemePalette | null): void }>((set) => ({
  preview: null,
  setPreview: (preview) => set({ preview }),
}));

const validPalette = (p: unknown): ThemePalette => ((THEME_PALETTES as readonly string[]).includes(p as string) ? (p as ThemePalette) : 'classic');

/** The palette on screen right now: the preview if any, else the saved one. */
export function useActivePalette(): ThemePalette {
  const { appearance } = useSettings();
  const preview = usePalettePreview((s) => s.preview);
  return preview ?? validPalette(appearance?.palette);
}

/** Applies light/dark/system mode to <html data-theme> and the palette to <html data-palette>. */
export function useApplyTheme() {
  const { theme } = useSettings();
  const palette = useActivePalette();
  const [systemDark, setSystemDark] = useState(() => window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false);

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!mq) return;
    const on = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);

  const resolved = theme === 'system' ? (systemDark ? 'dark' : 'light') : theme;
  useEffect(() => {
    document.documentElement.dataset.theme = resolved;
  }, [resolved]);
  useEffect(() => {
    document.documentElement.dataset.palette = palette;
    // Keep the mobile browser bar in step with the background.
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
      if (bg) meta.setAttribute('content', bg);
    }
  }, [palette, resolved]);
  return resolved;
}
