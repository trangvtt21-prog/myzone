import { Menu, Tray, nativeImage } from 'electron';
import type { SettingsService } from './settings-service';
import type { WindowManager } from './windows';
import { assetPath } from './paths';

export function createTray(settings: SettingsService, windows: WindowManager, quit: () => void): Tray {
  const icon = nativeImage.createFromPath(assetPath(process.platform === 'win32' ? 'tray.ico' : 'tray.png'));
  const tray = new Tray(icon.isEmpty() ? nativeImage.createFromPath(assetPath('tray.png')) : icon);
  tray.setToolTip('Myzone');

  const build = () => {
    const s = settings.all;
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Open dashboard', click: () => windows.showDashboard() },
      { label: s.showWidget ? 'Hide widget' : 'Show widget', click: () => windows.toggleWidget() },
      { type: 'separator' },
      { label: 'Widget always on top', type: 'checkbox', checked: s.alwaysOnTopWidget, click: (i) => settings.set('alwaysOnTopWidget', i.checked) },
      { label: 'Launch when Windows starts', type: 'checkbox', checked: s.launchAtStartup, click: (i) => settings.set('launchAtStartup', i.checked) },
      { type: 'separator' },
      { label: 'Quit Myzone', click: quit },
    ]));
  };

  build();
  settings.onChange(build);
  tray.on('click', () => windows.showDashboard());
  return tray;
}
