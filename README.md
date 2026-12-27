# Myzone

**Your universe. Your goals. Your progress.**

A private, offline-first dashboard for goals, tasks, habits, countdowns, notes, a calendar and your own files. It runs as a Windows app and as an installable phone app.

Myzone is a separate application. It began as an independent copy of the My Little Progress 2.0 code, and has its own app id (`com.chang.myzone`), folders, database, cloud project and look. The two apps never read each other's data.

## What is in it

| Page | What it does |
|---|---|
| Home | Your day at a glance. Choose which sections show and in which order. |
| Goals | Yearly, quarterly, monthly or custom goals, goals inside goals, milestones, measured progress with recorded history |
| Countdown | Live countdowns to your own dates, goals and events |
| To-do | Today, Upcoming, This week, Overdue views, subtasks, repeats, tags, reminders |
| Habits | Daily or chosen weekdays. A day that was not planned never counts as missed. |
| Notes | Rich text, folders, tags, links to goals |
| Calendar | Month, week, day and agenda. Drag to reschedule. |
| Library | Files you pick, kept on this device |
| Statistics, Growth Analytics | This week's numbers, and long-term growth. Both use recorded history only. |

Themes: **Cosmic Night** (dark), **Celestial Daylight** (light), or match the device.

Shortcuts: `Ctrl+K` search, `Ctrl+N` new task, `Ctrl+Shift+W` floating widget.

## Where your data is

- Windows: `%APPDATA%\Myzone\` (SQLite database, a JSON copy and automatic backups)
- Phone or browser: that browser's own storage
- Cloud: nothing, until you connect your own project. See [docs/CLOUD_SETUP.md](docs/CLOUD_SETUP.md).

## Develop

Needs Node.js 22 or newer.

```bash
npm install
npm run dev                          # app with hot reload
npm run typecheck && npm test        # types and unit tests
npm run build && npm run test:e2e    # drives the real desktop app
npm run build:pwa                    # phone app, in dist-pwa/
node scripts/art/make_lines.mjs      # redraw the line art (star charts, compass, card corners)
npm run dist:win                     # Windows installer, in release/
```

- `src/shared`: data types, the one reducer that changes data, migrations, sync engine
- `src/main`, `src/preload`: Electron. Only the main process touches files and the database.
- `src/renderer`: the React app. `src/renderer/src/theme/global.css` holds all colour tokens; `observatory.css` holds the card frames and star art.
- `supabase`: database setup for sync, with owner-only access rules
- `docs`: [cloud sync](docs/CLOUD_SETUP.md), [Google and Microsoft accounts](docs/ACCOUNTS_SETUP.md)
