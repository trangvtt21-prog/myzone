import { useEffect } from 'react';
import { useSettings } from '../store/useAppStore';
import { useMediaQuery } from './useMediaQuery';

export type Mode = 'light' | 'dark';

/** The mode on screen: the saved choice, or the device's when it is set to "system". */
export function useMode(): Mode {
  const { theme } = useSettings();
  const systemDark = useMediaQuery('(prefers-color-scheme: dark)');
  return theme === 'system' ? (systemDark ? 'dark' : 'light') : theme;
}

/** Applies the mode and the motion setting to <html>. Used once per window; everything else is CSS tokens. */
export function useApplyTheme() {
  const { theme, motion } = useSettings();
  const mode = useMode();
  const systemCalm = useMediaQuery('(prefers-reduced-motion: reduce)');
  const calm = motion === 'reduced' || (motion !== 'full' && systemCalm);

  useEffect(() => {
    const root = document.documentElement;
    // Every colour changes in the same frame: transitions wait until the new theme is on screen.
    root.dataset.switching = '';
    root.dataset.theme = mode;
    root.dataset.motion = calm ? 'reduced' : 'full';
    // From here on the stylesheet colours the page, not build/theme-boot.mjs.
    root.style.backgroundColor = '';
    // Keep the mobile browser bar in step with the background.
    const bg = getComputedStyle(root).getPropertyValue('--bg').trim();
    if (bg) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg);
    delete root.dataset.switching;
  }, [mode, calm]);
  useEffect(() => {
    try { localStorage.setItem('myzone:boot', JSON.stringify({ theme, motion })); } catch { /* private window: only the first paint is affected */ }
  }, [theme, motion]);
  return mode;
}
