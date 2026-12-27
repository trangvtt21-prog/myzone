// A large, varied, valid v4 document for database tests: every collection,
// soft-deleted items, unicode, unknown future fields, dangling-but-legal links.
import { createEmptyData } from '../../../src/shared/defaults';
import type { AppData } from '../../../src/shared/types';

const COLORS = ['pink', 'lavender', 'blue', 'cream', 'mint', 'peach'] as const;
const pick = <T,>(list: readonly T[], i: number) => list[i % list.length];
const iso = (day: number, h = 9) => new Date(Date.UTC(2026, 9, 1 + day, h, 0, 0)).toISOString();
const dateKey = (day: number) => iso(day).slice(0, 10);

export function richData(scale = 1): AppData {
  const d = createEmptyData() as AppData & Record<string, unknown>;
  d.goalCategories.push({ id: 'gcat-custom', name: 'Tiếng Việt & 日本語 🌸', color: 'peach', order: 6, createdAt: iso(0), futureField: { a: 1 } } as never);
  d.goalCategories.push({ id: 'gcat-old', name: 'Old', color: 'cream', order: 7, createdAt: iso(0), deletedAt: iso(3) } as never);
  d.categories.push({ id: 'cat-extra', name: 'Extra "quoted"', color: 'mint' });
  d.eventCategories.push({ id: 'ecat-hex', name: 'Hex colour', color: '#a1b2c3', order: 6, createdAt: iso(0) });

  for (let g = 0; g < 20 * scale; g++) {
    const milestones = Array.from({ length: g % 6 }, (_, m) => ({
      id: `m${m}`, title: `Milestone ${m} of goal ${g}`, done: m % 2 === 0, weight: 1 + (m % 3),
      ...(m % 2 === 0 ? { completedAt: iso(g + m) } : {}),
      ...(m === 3 ? { dueDate: dateKey(40 + g), description: 'Line 1\nLine 2 — “quotes”' } : {}),
      ...(m === 4 ? { deletedAt: iso(20) } : {}),
    }));
    d.goals.push({
      id: `goal-${g}`, title: g === 0 ? 'LH 60 Ngày 🏃‍♀️' : `Goal ${g}`, description: g % 3 ? undefined : 'Some <b>description</b> & more',
      emoji: '🎯', color: pick(COLORS, g), startDate: iso(g), deadline: iso(g + 60, 16),
      progressMode: (['time', 'manual', 'milestones'] as const)[g % 3], manualProgress: (g * 7) % 101, milestones,
      status: (['active', 'completed', 'archived'] as const)[g % 3], pinnedToWidget: g % 4 === 0,
      createdAt: iso(g), updatedAt: iso(g + 1), ...(g % 3 === 1 ? { completedAt: iso(g + 30) } : {}),
      categoryId: g === 5 ? 'gcat-missing' : pick(['gcat-learning', 'gcat-career', 'gcat-custom', 'gcat-health'], g),
      priority: (['low', 'medium', 'high'] as const)[g % 3], order: g,
      ...(g % 7 === 6 ? { deletedAt: iso(50) } : {}),
      ...(g === 2 ? { v9Field: [1, 2, { nested: true }] } : {}),
    } as never);
    if (d.goals.at(-1)!.description === undefined) delete (d.goals.at(-1) as Record<string, unknown>).description;
  }
  for (let t = 0; t < 150 * scale; t++) {
    const g = t % 25; // some goal ids do not exist (goal-20..24): legal dangling links
    d.tasks.push({
      id: `task-${t}`, title: `Task ${t} ✅`, categoryId: pick(['cat-work', 'cat-personal', 'cat-study', 'cat-other', 'cat-extra'], t),
      priority: (['low', 'medium', 'high'] as const)[t % 3], completed: t % 4 === 0, order: t, createdAt: iso(t % 60), updatedAt: iso(t % 60, 12),
      ...(t % 2 ? { goalId: `goal-${g}` } : {}), ...(t % 6 === 1 && g % 6 > 1 ? { milestoneId: 'm1' } : {}),
      ...(t % 3 ? { dueDate: dateKey(t % 90) } : {}), ...(t % 4 === 0 ? { completedAt: iso(t % 60, 18) } : {}),
      ...(t % 10 === 0 ? { notes: 'multi\nline\n\ttabbed' } : {}),
    } as never);
  }
  for (let h = 0; h < 12 * scale; h++) {
    d.habits.push({
      id: `habit-${h}`, name: `Habit ${h}`, emoji: '💧', color: pick(COLORS, h),
      schedule: h % 2 ? { type: 'daily' } : { type: 'weekdays', days: [1, 3, 5] },
      checkIns: Array.from({ length: (h * 13) % 70 }, (_, i) => dateKey(i * 2)), archived: h % 5 === 4, createdAt: iso(h),
    });
  }
  for (let f = 0; f < 8; f++) {
    d.noteFolders.push({ id: `nf-${f}`, name: `Folder ${f}`, order: f, createdAt: iso(f), ...(f > 2 ? { parentId: `nf-${f % 3}` } : {}), ...(f === 7 ? { deletedAt: iso(9) } : {}) });
  }
  for (let n = 0; n < 60 * scale; n++) {
    const html = n % 2 === 0;
    d.notes.push({
      id: `note-${n}`, title: n === 3 ? '' : `Note ${n}`, content: html ? `<h1>Note ${n}</h1><p>Hello <strong>world</strong> 🌷</p><ul data-type="taskList"><li data-checked="true">done</li></ul>` : `Plain note ${n}\nwith lines`,
      color: pick(COLORS, n), pinned: n % 9 === 0, createdAt: iso(n % 60), updatedAt: iso(n % 60, 15),
      ...(html ? { format: 'html', text: `Note ${n} Hello world 🌷 done` } : {}),
      ...(n % 3 === 0 ? { tags: ['ielts', `tag-${n % 5}`] } : {}), ...(n % 4 ? { folderId: `nf-${n % 8}` } : {}),
      ...(n % 5 === 0 ? { links: [{ type: 'goal', id: `goal-${n % 20}` }, { type: 'milestone', id: 'm1', goalId: 'goal-2' }] } : {}),
      ...(n % 11 === 10 ? { deletedAt: iso(55) } : {}),
    } as never);
  }
  d.docFolders.push({ id: 'df-1', name: 'Study', relPath: 'Study', createdAt: iso(1) }, { id: 'df-2', name: 'IELTS', parentId: 'df-1', relPath: 'Study/IELTS', createdAt: iso(2) });
  for (let i = 0; i < 25 * scale; i++) {
    const ext = pick(['pdf', 'docx', 'xlsx', 'txt', 'png'], i);
    d.documents.push({
      id: `doc-${i}`, name: `File ${i}.${ext}`, ...(i % 3 ? { folderId: i % 2 ? 'df-1' : 'df-2' } : {}),
      relPath: `${i % 3 ? (i % 2 ? 'Study/' : 'Study/IELTS/') : ''}File ${i}.${ext}`, ext, mimeType: 'application/octet-stream',
      size: 1000 + i, sha256: i.toString(16).padStart(64, '0'), tags: i % 2 ? ['a'] : [],
      storageStatus: (['LOCAL_ONLY', 'SYNC_PENDING', 'SYNCED'] as const)[i % 3], ...(i % 3 ? { syncConsentAt: iso(i) } : {}),
      originalName: `File ${i}.${ext}`, createdAt: iso(i), updatedAt: iso(i, 11),
      ...(i % 8 === 7 ? { deletedAt: iso(40), trashRelPath: `.trash/doc-${i}/File ${i}.${ext}` } : {}),
    } as never);
  }
  for (let e = 0; e < 40 * scale; e++) {
    const allDay = e % 5 === 0;
    d.events.push({
      id: `event-${e}`, source: 'internal', title: `Event ${e} 📅`, categoryId: pick(['ecat-work', 'ecat-personal', 'ecat-hex'], e),
      allDay, start: allDay ? dateKey(e) : `${dateKey(e)}T09:30`, end: allDay ? dateKey(e + 1) : `${dateKey(e)}T10:30`,
      timeZone: e % 4 === 0 ? 'Europe/London' : 'Asia/Ho_Chi_Minh', status: 'confirmed',
      ...(e % 6 === 0 ? { recurrence: { freq: 'weekly', interval: 1, byWeekday: [1, 3], exdates: [dateKey(e + 7)] } } : {}),
      reminders: e % 2 ? [{ id: `r${e}`, minutesBefore: 15 }] : [], documents: e % 7 === 0 ? [{ id: `ed${e}`, title: 'Agenda', url: 'https://example.com/a' }] : [],
      ...(e % 3 === 0 ? { taskId: `task-${e}` } : {}), ...(e % 4 === 1 ? { goalId: `goal-${e % 20}` } : {}),
      createdAt: iso(e % 60), updatedAt: iso(e % 60, 10), ...(e % 13 === 12 ? { deletedAt: iso(33) } : {}),
    } as never);
  }
  d.events.push({ id: 'event-exc', source: 'internal', title: 'Moved occurrence', categoryId: 'ecat-work', allDay: false, start: `${dateKey(7)}T11:00`, end: `${dateKey(7)}T12:00`, timeZone: 'Asia/Ho_Chi_Minh', status: 'confirmed', recurringEventId: 'event-0', originalStart: dateKey(7), reminders: [], documents: [], createdAt: iso(7), updatedAt: iso(7) } as never);
  d.externalEvents.push({ id: 'ext-1', source_provider: 'google', external_event_id: 'abc@google.com', title: 'External', allDay: false, start: '2026-10-05T09:00:00Z', end: '2026-10-05T10:00:00Z', timeZone: 'UTC', etag: '"1"' });
  d.migrationLog = [
    { from: 1, to: 2, at: iso(0), backupFile: 'myzone-data.pre-migration.v1.json', notes: ['Goal "x" → Learning'] },
    { from: 2, to: 3, at: iso(1), notes: [] },
    { from: 3, to: 4, at: iso(2), notes: [] },
  ];
  d.someFutureTopLevel = { keep: 'me' };
  return d;
}
