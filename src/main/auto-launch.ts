import { app } from 'electron';

export const STARTUP_ARG = '--startup';

/** Register or remove the Windows login item (per-user, HKCU\...\Run). */
export function applyLaunchAtStartup(enabled: boolean) {
  if (!app.isPackaged) return; // never register the dev Electron binary
  try {
    app.setLoginItemSettings({ openAtLogin: enabled, path: process.execPath, args: [STARTUP_ARG] });
  } catch (err) {
    console.error('[auto-launch] failed:', (err as Error).message);
  }
}

export function isLaunchAtStartupRegistered(): boolean | null {
  if (!app.isPackaged) return null;
  try {
    return app.getLoginItemSettings({ path: process.execPath, args: [STARTUP_ARG] }).openAtLogin;
  } catch {
    return null;
  }
}

export function launchedAtStartup(): boolean {
  return process.argv.includes(STARTUP_ARG);
}
