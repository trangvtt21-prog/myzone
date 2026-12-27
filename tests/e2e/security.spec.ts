import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readySettings } from './ready';
import { pathToFileURL } from 'node:url';

// Phase 8 security checks against the real app: every window locked down
// (context isolation, sandbox, no Node), strict CSP, navigation limited to the
// app's own page, IPC only from the app's own windows, no browser permissions,
// no programs started from links, and the widget / tray lifecycle.
const root = path.resolve(__dirname, '../..');
const launch = (userData: string) => (readySettings(userData), electron.launch({ args: [root, '--no-sandbox'], env: { ...process.env, MYZONE_USER_DATA: userData, MYZONE_LIBRARY_DIR: path.join(userData, 'library'), NODE_ENV: 'production' } }));

async function windows(app: ElectronApplication) {
  await expect.poll(() => app.windows().length, { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
  const pages = app.windows();
  for (const p of pages) await p.waitForLoadState('domcontentloaded');
  return { dash: pages.find((p) => !p.url().includes('#/widget'))!, widget: pages.find((p) => p.url().includes('#/widget'))! };
}

test('windows are locked down; navigation, IPC and permissions are restricted', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'myzone-sec-'));
  const evil = path.join(userData, 'evil.html');
  fs.writeFileSync(evil, '<!doctype html><title>start</title><script>document.title = "EVIL api=" + typeof window.api;</script>');
  const app = await launch(userData);
  const { dash, widget } = await windows(app);
  const appUrl = dash.url().split('#')[0];

  // 1. Every app window: context isolation, sandbox, no Node, no webview.
  const prefs = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => {
    const p = w.webContents.getLastWebPreferences() ?? {};
    return { contextIsolation: p.contextIsolation, sandbox: p.sandbox, nodeIntegration: p.nodeIntegration, nodeIntegrationInSubFrames: p.nodeIntegrationInSubFrames, nodeIntegrationInWorker: p.nodeIntegrationInWorker, webSecurity: p.webSecurity, webviewTag: p.webviewTag, allowRunningInsecureContent: p.allowRunningInsecureContent };
  }));
  expect(prefs).toHaveLength(2);
  for (const p of prefs) expect(p).toEqual({ contextIsolation: true, sandbox: true, nodeIntegration: false, nodeIntegrationInSubFrames: false, nodeIntegrationInWorker: false, webSecurity: true, webviewTag: false, allowRunningInsecureContent: false });

  for (const page of [dash, widget]) {
    const env = await page.evaluate(() => ({ require: typeof (window as any).require, process: typeof (window as any).process, module: typeof (window as any).module, Buffer: typeof (window as any).Buffer, ipc: typeof (window as any).ipcRenderer, electron: typeof (window as any).electron }));
    expect(env).toEqual({ require: 'undefined', process: 'undefined', module: 'undefined', Buffer: 'undefined', ipc: 'undefined', electron: 'undefined' });
    const csp = await page.evaluate(() => document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content') ?? '');
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).not.toMatch(/script-src[^;]*unsafe-(inline|eval)/);
  }
  // Inline script is blocked by the CSP.
  const inline = await dash.evaluate(() => { const s = document.createElement('script'); s.textContent = 'window.__inlineRan = true'; document.body.appendChild(s); return (window as any).__inlineRan === true; });
  expect(inline).toBe(false);

  // 2. Navigation: a local HTML file, a relative link and a web page never load in an app window.
  await dash.evaluate((u) => { window.location.href = u; }, pathToFileURL(evil).href);
  await dash.waitForTimeout(800);
  await dash.evaluate((rel) => { const a = document.createElement('a'); a.href = rel; document.body.appendChild(a); a.click(); }, path.relative(path.dirname(new URL(appUrl).pathname), evil));
  await dash.waitForTimeout(800);
  await dash.evaluate(() => { window.location.href = 'https://example.com/'; });
  await dash.waitForTimeout(800);
  expect(dash.url().split('#')[0]).toBe(appUrl);
  expect(await dash.title()).not.toMatch(/EVIL/);
  // Pop-ups are refused (web links go to the system browser instead).
  const popup = await dash.evaluate(() => window.open('about:blank') === null);
  expect(popup).toBe(true);
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(2);

  // 3. IPC only from the app's own windows: a window with the same preload but another page is refused.
  await app.evaluate(({ BrowserWindow }, { preload, url }) => {
    const w = new BrowserWindow({ show: false, webPreferences: { preload, sandbox: true, contextIsolation: true } });
    void w.loadURL(url);
  }, { preload: path.join(root, 'out', 'preload', 'index.js'), url: pathToFileURL(evil).href });
  await expect.poll(() => app.windows().length).toBe(3);
  const intruder = app.windows().find((p) => p.url().startsWith(pathToFileURL(evil).href))!;
  await intruder.waitForLoadState('domcontentloaded');
  const attempts = await intruder.evaluate(async () => {
    const api = (window as any).api;
    const out: string[] = [];
    for (const call of [() => api.getData(), () => api.app.info(), () => api.dispatch({ type: 'task/add', task: {}, at: 'x' }), () => api.mail.status(), () => api.sync.status(), () => api.integrations.status()]) {
      try { await call(); out.push('allowed'); } catch (e) { out.push(String((e as Error).message).includes('Untrusted sender') ? 'refused' : `error: ${(e as Error).message}`); }
    }
    return out;
  });
  expect(attempts).toEqual(Array(6).fill('refused'));
  await app.evaluate(({ BrowserWindow }, u) => { BrowserWindow.getAllWindows().filter((w) => w.webContents.getURL().startsWith(u)).forEach((w) => w.destroy()); }, pathToFileURL(evil).href);

  // 4. Browser permissions are denied (the app needs none).
  const perms = await dash.evaluate(async () => ({
    notification: await Notification.requestPermission(),
    geolocation: (await navigator.permissions.query({ name: 'geolocation' as PermissionName })).state,
    camera: await navigator.mediaDevices?.getUserMedia({ video: true }).then(() => 'granted', (e) => (e as Error).name),
  }));
  expect(perms.notification).toBe('denied');
  expect(perms.geolocation).toBe('denied');
  expect(perms.camera).not.toBe('granted');

  // 5. Links to programs or scripts are never started from inside the app.
  const exe = path.join(userData, 'tool.exe');
  fs.writeFileSync(exe, 'MZ');
  const opened = await dash.evaluate((u) => (window as any).api.app.openDocument(u), pathToFileURL(exe).href);
  expect(opened.ok).toBe(false);
  expect(opened.error).toMatch(/programs and scripts are not opened/);
  const odd = await dash.evaluate(() => (window as any).api.app.openDocument('javascript:alert(1)'));
  expect(odd).toEqual({ ok: false, error: 'Unsupported link' });

  // 6. Widget and tray lifecycle: closing the dashboard hides it (the app lives in the tray), the widget stays and can reopen it.
  const before = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => ({ url: w.webContents.getURL().split('#')[1], visible: w.isVisible() })));
  expect(before.find((w) => w.url?.startsWith('/widget'))?.visible).toBe(true);
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('#/widget'))!.close(); });
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => `${w.webContents.getURL().includes('#/widget') ? 'widget' : 'dash'}:${w.isVisible()}`).sort().join(','))).toBe('dash:false,widget:true');
  await widget.evaluate(() => (window as any).api.dashboard.open('/tasks'));
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('#/widget'))?.isVisible())).toBe(true);
  await dash.evaluate(() => (window as any).api.widget.hide());
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('#/widget'))?.isVisible() ?? false)).toBe(false);
  await dash.evaluate(() => (window as any).api.widget.show());
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('#/widget'))?.isVisible() ?? false)).toBe(true);
  await app.close();
});
