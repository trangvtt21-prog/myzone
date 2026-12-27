// @vitest-environment node
// Phase 8: the tray menu reopens the dashboard, toggles the widget and quits.
import { describe, expect, it, vi } from 'vitest';

const built: { template: { label?: string; click?: (i: { checked: boolean }) => void; checked?: boolean }[] }[] = [];
const trayEvents: Record<string, () => void> = {};
vi.mock('electron', () => ({
  Menu: { buildFromTemplate: (template: never) => { built.push({ template }); return {}; } },
  nativeImage: { createFromPath: () => ({ isEmpty: () => false }) },
  Tray: class { setToolTip() {} setContextMenu() {} on(ev: string, fn: () => void) { trayEvents[ev] = fn; } },
}));
vi.mock('../../src/main/paths', () => ({ assetPath: (n: string) => n }));

describe('tray', () => {
  it('has the expected menu and actions, and rebuilds when settings change', async () => {
    const { createTray } = await import('../../src/main/tray');
    let listener: () => void = () => undefined;
    const all = { showWidget: true, alwaysOnTopWidget: false, launchAtStartup: false };
    const settings = { get all() { return all; }, onChange: (fn: () => void) => { listener = fn; }, set: vi.fn((k: string, v: boolean) => { (all as Record<string, boolean>)[k] = v; listener(); }) };
    const windows = { showDashboard: vi.fn(), toggleWidget: vi.fn() };
    const quit = vi.fn();
    createTray(settings as never, windows as never, quit);
    const menu = built.at(-1)!.template;
    expect(menu.filter((m) => m.label).map((m) => m.label)).toEqual(['Open dashboard', 'Hide widget', 'Widget always on top', 'Launch when Windows starts', 'Quit Myzone']);
    menu.find((m) => m.label === 'Open dashboard')!.click!({ checked: false });
    menu.find((m) => m.label === 'Hide widget')!.click!({ checked: false });
    menu.find((m) => m.label === 'Widget always on top')!.click!({ checked: true });
    expect(windows.showDashboard).toHaveBeenCalledTimes(1);
    expect(windows.toggleWidget).toHaveBeenCalledTimes(1);
    expect(settings.set).toHaveBeenCalledWith('alwaysOnTopWidget', true);
    expect(built.at(-1)!.template.find((m) => m.label === 'Widget always on top')!.checked).toBe(true);
    trayEvents.click();
    expect(windows.showDashboard).toHaveBeenCalledTimes(2);
    built.at(-1)!.template.find((m) => m.label === 'Quit Myzone')!.click!({ checked: false });
    expect(quit).toHaveBeenCalledTimes(1);
  });
});
