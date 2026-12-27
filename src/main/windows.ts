import { BrowserWindow, screen, shell } from 'electron';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { IPC, type WindowStateInfo } from '@shared/ipc';
import type { WindowState } from '@shared/types';
import type { SettingsService } from './settings-service';
import { assetPath } from './paths';

export type WindowKind = 'dashboard' | 'widget';

const LIMITS = {
  dashboard: { minWidth: 760, minHeight: 560 },
  widget: { minWidth: 280, minHeight: 120, maxWidth: 520, maxHeight: 900 },
};
const MINI_HEIGHT = 128;

/** The app's own page. Windows may only show this page, and only it may call the app. */
export const APP_PAGE_URL = pathToFileURL(path.join(__dirname, '../renderer/index.html')).href;

/** Is this the app's own page (any route after #)? In development also the dev server. */
export function isAppPageUrl(url: string | undefined | null, isDev: boolean): boolean {
  if (!url) return false;
  const devUrl = process.env.ELECTRON_RENDERER_URL;
  if (isDev && devUrl && url.startsWith(devUrl)) return true;
  const base = url.split('#')[0].split('?')[0];
  return base === APP_PAGE_URL;
}

/** Keep a saved position only if it is still on a connected display. */
export function fitToDisplays(state: WindowState, kind: WindowKind): WindowState {
  const { minWidth, minHeight } = LIMITS[kind];
  const s: WindowState = { ...state, width: Math.max(state.width, minWidth), height: Math.max(state.height, minHeight) };
  if (typeof s.x !== 'number' || typeof s.y !== 'number') return placeDefault(s, kind);
  const visible = screen.getAllDisplays().some(({ workArea: w }) =>
    s.x! + 60 > w.x && s.x! < w.x + w.width - 60 && s.y! >= w.y - 8 && s.y! < w.y + w.height - 40);
  return visible ? s : placeDefault(s, kind);
}

function placeDefault(s: WindowState, kind: WindowKind): WindowState {
  const w = screen.getPrimaryDisplay().workArea;
  const width = Math.min(s.width, w.width);
  const height = Math.min(s.height, w.height);
  if (kind === 'widget') return { ...s, width, height, x: w.x + w.width - width - 24, y: w.y + 24 };
  return { ...s, width, height, x: w.x + Math.round((w.width - width) / 2), y: w.y + Math.round((w.height - height) / 2) };
}

export class WindowManager {
  dashboard: BrowserWindow | null = null;
  widget: BrowserWindow | null = null;
  isQuitting = false;

  constructor(private settings: SettingsService, private isDev: boolean) {}

  isAppUrl(url: string | undefined | null) { return isAppPageUrl(url, this.isDev); }

  private load(win: BrowserWindow, route: string) {
    if (this.isDev && process.env.ELECTRON_RENDERER_URL) {
      win.loadURL(`${process.env.ELECTRON_RENDERER_URL}#${route}`);
    } else {
      win.loadFile(path.join(__dirname, '../renderer/index.html'), { hash: route });
    }
  }

  private secure(win: BrowserWindow) {
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('https://')) shell.openExternal(url);
      return { action: 'deny' };
    });
    // Only the app's own page: a link to any other page or local file never loads in an app window.
    win.webContents.on('will-navigate', (e, url) => { if (!this.isAppUrl(url)) e.preventDefault(); });
    win.webContents.on('will-redirect', (e, url) => { if (!this.isAppUrl(url)) e.preventDefault(); });
    win.webContents.on('will-attach-webview', (e) => e.preventDefault());
  }

  private trackBounds(win: BrowserWindow, kind: WindowKind) {
    let timer: NodeJS.Timeout | null = null;
    const save = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (win.isDestroyed() || win.isMinimized()) return;
        const prev = this.settings.get('windows')[kind];
        const maximized = win.isMaximized();
        const b = maximized ? prev : win.getBounds();
        // In widget mini mode keep the full height for when it expands again.
        const height = kind === 'widget' && this.settings.get('widget').mini ? prev.height : b.height;
        this.settings.setWindowState(kind, { x: b.x, y: b.y, width: b.width, height, maximized });
      }, 250);
    };
    win.on('resize', save);
    win.on('move', save);
    win.on('maximize', () => { save(); this.sendState(win, kind); });
    win.on('unmaximize', () => { save(); this.sendState(win, kind); });
    win.on('always-on-top-changed', () => this.sendState(win, kind));
  }

  private sendState(win: BrowserWindow, kind: WindowKind) {
    if (win.isDestroyed()) return;
    const state: WindowStateInfo = { isMaximized: win.isMaximized(), alwaysOnTop: win.isAlwaysOnTop(), kind };
    win.webContents.send(IPC.windowState, state);
  }

  stateOf(win: BrowserWindow): WindowStateInfo {
    return { isMaximized: win.isMaximized(), alwaysOnTop: win.isAlwaysOnTop(), kind: win === this.widget ? 'widget' : 'dashboard' };
  }

  private webPreferences() {
    return {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: true,
    };
  }

  private bg() {
    const theme = this.settings.get('theme');
    const palette = this.settings.get('appearance')?.palette;
    if (palette === 'celestial') return theme === 'dark' ? '#1C1B36' : '#F1ECFA';
    if (palette === 'sunflower-daylight') return theme === 'dark' ? '#23251B' : '#FFFDF7';
    return theme === 'dark' ? '#292121' : '#FEFAF4';
  }

  createDashboard(show = true): BrowserWindow {
    if (this.dashboard && !this.dashboard.isDestroyed()) return this.dashboard;
    const saved = fitToDisplays(this.settings.get('windows').dashboard, 'dashboard');
    const win = new BrowserWindow({
      x: saved.x, y: saved.y, width: saved.width, height: saved.height,
      ...LIMITS.dashboard,
      show: false,
      frame: false,
      title: 'Myzone',
      icon: assetPath('icon.png'),
      backgroundColor: this.bg(),
      alwaysOnTop: this.settings.get('alwaysOnTopDashboard'),
      webPreferences: this.webPreferences(),
    });
    if (this.settings.get('alwaysOnTopDashboard')) win.setAlwaysOnTop(true, 'floating');
    this.dashboard = win;
    this.secure(win);
    this.trackBounds(win, 'dashboard');
    if (saved.maximized) win.maximize();
    win.once('ready-to-show', () => { if (show) { win.show(); win.focus(); } });
    win.on('close', (e) => {
      if (!this.isQuitting && this.settings.get('closeToTray')) {
        e.preventDefault();
        win.hide();
      }
    });
    win.on('closed', () => { this.dashboard = null; });
    this.load(win, '/');
    return win;
  }

  createWidget(show = true): BrowserWindow {
    if (this.widget && !this.widget.isDestroyed()) return this.widget;
    const saved = fitToDisplays(this.settings.get('windows').widget, 'widget');
    const mini = this.settings.get('widget').mini;
    const win = new BrowserWindow({
      x: saved.x, y: saved.y, width: saved.width, height: mini ? MINI_HEIGHT : saved.height,
      ...LIMITS.widget,
      show: false,
      frame: false,
      resizable: true,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      title: 'Myzone widget',
      icon: assetPath('icon.png'),
      backgroundColor: this.bg(),
      alwaysOnTop: this.settings.get('alwaysOnTopWidget'),
      webPreferences: { ...this.webPreferences(), backgroundThrottling: false },
    });
    if (this.settings.get('alwaysOnTopWidget')) win.setAlwaysOnTop(true, 'floating');
    win.setOpacity(this.settings.get('widget').opacity);
    this.widget = win;
    this.secure(win);
    this.trackBounds(win, 'widget');
    win.once('ready-to-show', () => { if (show) win.showInactive(); });
    win.on('close', (e) => {
      if (!this.isQuitting) {
        e.preventDefault();
        win.hide();
        this.settings.set('showWidget', false);
      }
    });
    win.on('closed', () => { this.widget = null; });
    this.load(win, '/widget');
    return win;
  }

  showDashboard(route?: string) {
    const win = this.createDashboard(true);
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    if (route) win.webContents.send(IPC.navigate, route);
  }

  showWidget() {
    const win = this.createWidget(true);
    win.show();
    if (!this.settings.get('showWidget')) this.settings.set('showWidget', true);
  }

  hideWidget() {
    this.widget?.hide();
    if (this.settings.get('showWidget')) this.settings.set('showWidget', false);
  }

  toggleWidget() {
    if (this.widget && this.widget.isVisible()) this.hideWidget();
    else this.showWidget();
  }

  applyAlwaysOnTop() {
    if (this.widget && !this.widget.isDestroyed()) this.widget.setAlwaysOnTop(this.settings.get('alwaysOnTopWidget'), 'floating');
    if (this.dashboard && !this.dashboard.isDestroyed()) this.dashboard.setAlwaysOnTop(this.settings.get('alwaysOnTopDashboard'), 'floating');
  }

  applyWidgetPrefs() {
    const w = this.widget;
    if (!w || w.isDestroyed()) return;
    const prefs = this.settings.get('widget');
    w.setOpacity(prefs.opacity);
    const [width, height] = w.getSize();
    const target = prefs.mini ? MINI_HEIGHT : this.settings.get('windows').widget.height;
    if (height !== target) w.setSize(width, Math.max(target, LIMITS.widget.minHeight));
  }

  /** Called when monitors change so windows never get lost off-screen. */
  rescueOffscreen() {
    for (const [win, kind] of [[this.dashboard, 'dashboard'], [this.widget, 'widget']] as const) {
      if (!win || win.isDestroyed() || win.isMaximized()) continue;
      const b = win.getBounds();
      const fitted = fitToDisplays({ ...b }, kind);
      if (fitted.x !== b.x || fitted.y !== b.y) win.setBounds({ x: fitted.x, y: fitted.y, width: fitted.width, height: b.height });
    }
  }

  all(): BrowserWindow[] {
    return [this.dashboard, this.widget].filter((w): w is BrowserWindow => !!w && !w.isDestroyed());
  }

  fromWebContents(id: number): BrowserWindow | null {
    return this.all().find((w) => w.webContents.id === id) ?? null;
  }
}
