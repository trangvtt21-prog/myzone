# Myzone 🌸

A cute, calm, offline-first productivity app for Windows, with a full **dashboard** and a small **floating widget** that stays on top of your other windows.

- 🎯 **Goals**: multiple goals with emoji, color, start date and deadline. Progress can be measured by time elapsed, a manual %, or milestones.
- ⏳ **Countdown**: live days, hours, minutes (and seconds) to every deadline.
- ✅ **To-do**: add, edit, delete, drag to reorder, complete. Categories (Work, Personal, Study, Other, plus your own), priorities, due dates, filters, daily stats.
- 🌱 **Habits**: daily or chosen weekdays, one-tap check-in, streaks, best streak, weekly and monthly progress, 16-week history heatmap.
- 📝 **Quick Notes**: colorful sticky notes that save as you type, with pin, search and delete with undo.
- 📊 **Weekly Statistics**: tasks per day, habit consistency, goal progress, category breakdown and a week-over-week comparison.
- 🪟 **Floating widget**: today's tasks, habits, pinned countdowns and quick notes. You can drag it anywhere, keep it always on top, adjust its opacity and shrink it to a mini bar. Ctrl+Shift+W shows or hides it.
- 🌙 Light, dark and system themes. Quicksand and Nunito fonts are bundled, so everything works offline.
- 🖥️ The app lives in the system tray, can launch when Windows starts, and remembers window positions.
- 💾 Your data stays on your PC in `%APPDATA%\Myzone\`. You can export or import backups from Settings, and the app keeps an automatic rolling backup.

## Install

Run `Myzone-Setup-1.0.0.exe`. The installer needs no administrator rights. It installs to `%LOCALAPPDATA%\Programs\Myzone` and adds Start Menu and desktop shortcuts.

> Windows SmartScreen may say "Windows protected your PC" because the installer isn't code-signed. Click **More info**, then **Run anyway**.

Uninstall it from **Settings → Apps**. Your data is kept, so if you reinstall later, everything is still there.

## Build it yourself

You need Node.js 22 or newer.

```bash
npm install
npm run dev          # run with hot reload
npm test             # unit tests (Vitest)
npm run build && npm run test:e2e   # end-to-end test that drives the real Electron app (Playwright)
npm run dist:win     # build release/Myzone-Setup-<version>.exe
```

`dist:win` packages the app with electron-builder (`release/win-unpacked`) and then builds the installer with NSIS from `installer/installer.nsi`. This works on Windows, macOS or Linux, and doesn't need Wine.

## Architecture

```
src/
  shared/     zod schemas and types, the pure action reducer, migrations, logic (countdown, streaks, stats)
  main/       Electron main process: DataService (electron-store), settings, windows, tray, auto-launch, IPC
  preload/    contextBridge: exposes one frozen window.api with named functions only
  renderer/   React app: dashboard pages (#/...) and the widget (#/widget) share one bundle
```

- **One source of truth.** Only the main process reads or writes data. Windows send typed *actions*. The main process validates each one with zod, applies the shared reducer, saves it, and sends the new state to every window. That keeps the dashboard and the widget in sync.
- **Security.** The app uses `contextIsolation`, `sandbox`, no `nodeIntegration`, a strict Content-Security-Policy, and IPC that checks the sender. It blocks navigation and new windows. Electron fuses are hardened, with no `RunAsNode`, no inspector flags, and ASAR integrity checks.
- **Countdowns** are recalculated from the deadline every second, so they stay correct after sleep or hibernate.

See `PROJECT_PLAN.md` for the full design.
