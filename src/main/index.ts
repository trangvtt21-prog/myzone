import { app, globalShortcut, powerMonitor, safeStorage, screen, session, shell } from 'electron';
import os from 'node:os';
import path from 'node:path';
import { IPC } from '@shared/ipc';
import { DataService } from './data-service';
import { SettingsService } from './settings-service';
import { WindowManager } from './windows';
import { registerIpc } from './ipc';
import { defaultLibraryRoot, registerLibraryIpc } from './library-ipc';
import { registerDatabaseIpc } from './database-ipc';
import { registerSyncIpc } from './sync-ipc';
import { registerIntegrationsIpc } from './integrations-ipc';
import { IntegrationService } from './integrations/integration-service';
import { MailService } from './integrations/mail-service';
import { registerMailIpc } from './mail-ipc';
import { SyncService } from './sync/sync-service';
import { redact } from '@shared/sync/config';
import { createSecretStore } from './sync/secret-store';
import { createTray } from './tray';
import { ReminderService } from './reminder-service';
import { applyLaunchAtStartup, isLaunchAtStartupRegistered, launchedAtStartup } from './auto-launch';

const isDev = !app.isPackaged;

// Tests can point the app at a throwaway data folder.
if (process.env.MYZONE_USER_DATA) app.setPath('userData', process.env.MYZONE_USER_DATA);
if (process.platform === 'win32') app.setAppUserModelId('com.chang.myzone');

// "--quit" never starts the app: it only asks an already-running copy to exit (see second-instance).
const quitRequest = process.argv.includes('--quit');
const gotLock = app.requestSingleInstanceLock();
if (quitRequest || !gotLock) {
  app.quit();
} else {
  let windows: WindowManager;
  let data: DataService;

  // The installer runs "Myzone.exe --quit" so a running copy can save and exit cleanly.
  app.on('second-instance', (_e, argv) => {
    if (argv.includes('--quit')) {
      if (windows) windows.isQuitting = true;
      app.quit();
      return;
    }
    windows?.showDashboard();
  });

  // Every web page in the app: no <webview>, no pop-up windows (links open in the browser
  // through each window's own handler), and no browser permissions (camera, microphone,
  // location, notifications…); the app needs none of them.
  app.on('web-contents-created', (_e, contents) => {
    contents.on('will-attach-webview', (ev) => ev.preventDefault());
  });

  app.whenReady().then(() => {
    const allowPermission = (p: string) => p === 'clipboard-sanitized-write';
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => callback(allowPermission(permission)));
    session.defaultSession.setPermissionCheckHandler((_wc, permission) => allowPermission(permission));

    const dir = app.getPath('userData');
    const settings = new SettingsService(dir);
    data = new DataService(dir, { libraryRoot: () => settings.get('library').rootDir ?? defaultLibraryRoot(), timeZone: () => settings.get('calendar').timeZone });
    windows = new WindowManager(settings, isDev);

    // Keep the stored setting honest about what Windows really has registered.
    const registered = isLaunchAtStartupRegistered();
    if (registered !== null && registered !== settings.get('launchAtStartup')) settings.set('launchAtStartup', registered);

    registerIpc(data, settings, windows);
    const { library } = registerLibraryIpc(data, settings, windows);
    registerDatabaseIpc(data, windows, () => settings.get('library').rootDir ?? defaultLibraryRoot());

    // Private cloud sync (off until the user connects a project, signs in and agrees).
    let applyingRemoteAppearance = false; // a theme that arrived from another device is not sent back
    const sync = new SyncService({
      ds: data, dir, secrets: createSecretStore(path.join(dir, 'secure'), safeStorage),
      libraryRoot: () => settings.get('library').rootDir ?? defaultLibraryRoot(),
      appVersion: app.getVersion(), deviceName: os.hostname(), platform: process.platform,
      onFilesMayHaveChanged: () => { library.recover().catch(() => undefined); },
      appearance: {
        get: () => ({ palette: settings.get('appearance').palette, mode: settings.get('theme'), updatedAt: settings.get('appearance').updatedAt }),
        apply: (a) => {
          applyingRemoteAppearance = true;
          try {
            settings.set('theme', a.mode);
            settings.set('appearance', { palette: a.palette, updatedAt: a.updatedAt });
          } finally { applyingRemoteAppearance = false; }
        },
      },
    });
    registerSyncIpc(sync, windows);
    sync.start().catch((err) => console.error('[sync] start failed:', redact((err as Error).message)));
    powerMonitor.on('resume', () => { void sync.syncNow('resume'); });
    app.on('before-quit', () => sync.stop());

    // Connected calendars (Google / Outlook): nothing happens until the user connects an account.
    const integrationSecrets = createSecretStore(path.join(dir, 'secure-integrations'), safeStorage);
    const integrations = new IntegrationService({
      dir, ds: data, secrets: integrationSecrets,
      fetch: (url, init) => fetch(url, init),
      openExternal: (url) => {
        const host = new URL(url).hostname;
        if (!['accounts.google.com', 'login.microsoftonline.com'].includes(host)) throw new Error('Unexpected sign-in address');
        return shell.openExternal(url);
      },
      googleBackend: () => sync.edgeFunction('google-oauth'),
    });
    registerIntegrationsIpc(integrations, windows);
    integrations.start();
    powerMonitor.on('resume', () => { void integrations.syncNow(); });
    app.on('before-quit', () => integrations.stop());

    // Connected email: no timers; the mailbox is read only when the user picks a message.
    const mail = new MailService({ dir, secrets: integrationSecrets, fetch: (url, init) => fetch(url, init), calendars: integrations });
    registerMailIpc(mail, windows);

    // Broadcast every change to every window (dashboard + widget).
    data.onChange((snap) => windows.all().forEach((w) => w.webContents.send(IPC.dataChanged, snap)));
    settings.onChange((s, key) => {
      windows.all().forEach((w) => w.webContents.send(IPC.settingsChanged, s));
      if (key === 'alwaysOnTopWidget' || key === 'alwaysOnTopDashboard') windows.applyAlwaysOnTop();
      if (key === 'launchAtStartup') applyLaunchAtStartup(s.launchAtStartup);
      if (key === 'widget') windows.applyWidgetPrefs();
      if (key === 'appearance' && !applyingRemoteAppearance) sync.appearanceChanged();
      if (key === 'showWidget') {
        if (s.showWidget && !windows.widget?.isVisible()) windows.showWidget();
        if (!s.showWidget && windows.widget?.isVisible()) windows.widget.hide();
      }
    });

    const reminders = new ReminderService(data, settings, windows);
    reminders.start();
    powerMonitor.on('resume', () => reminders.resume());
    app.on('before-quit', () => reminders.stop());

    const quit = () => { windows.isQuitting = true; app.quit(); };
    createTray(settings, windows, quit);

    // Decide what to show on launch.
    const atStartup = launchedAtStartup();
    const startWith = atStartup ? settings.get('startWith') : 'dashboard';
    windows.createDashboard(startWith === 'dashboard');
    if (settings.get('showWidget') || startWith === 'widget') windows.createWidget(startWith !== 'tray');

    globalShortcut.register('CommandOrControl+Shift+W', () => windows.toggleWidget());
    screen.on('display-removed', () => windows.rescueOffscreen());
    screen.on('display-metrics-changed', () => windows.rescueOffscreen());
    // Tell renderers to re-sync clocks after sleep.
    powerMonitor.on('resume', () => windows.all().forEach((w) => w.webContents.send(IPC.dataChanged, data.snapshot())));
  });

  app.on('before-quit', () => {
    if (windows) windows.isQuitting = true;
    data?.dispose();
  });
  app.on('will-quit', () => globalShortcut.unregisterAll());
  // We live in the tray; only quit explicitly.
  app.on('window-all-closed', () => {
    if (windows?.isQuitting) app.quit();
  });
}
