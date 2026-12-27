// Made-up data around "today", recorded through the real reducer. For screenshots and
// design checks only; never shipped with the app.
//   npx rolldown scripts/preview/sample-data.ts -p node -o /tmp/sample.mjs && node /tmp/sample.mjs <today> <out.json>
import fs from 'node:fs';
import { applyAction } from '../../src/shared/actions';
import { createEmptyData } from '../../src/shared/defaults';
import { addDaysKey, weekdayOfKey } from '../../src/shared/logic/tz';
import type { ActionInput, AppData, CalendarEvent, Goal, Habit, Note, Task } from '../../src/shared/types';

const TZ = 'Asia/Ho_Chi_Minh';
const at = (day: string, time = '08:00') => new Date(`${day}T${time}:00+07:00`).toISOString();

export function sampleData(today: string): AppData {
  let d = createEmptyData();
  const start = addDaysKey(today, -84);
  const day = (n: number) => addDaysKey(today, n);
  const go = (k: string, ...actions: ActionInput[]) => { for (const a of actions) d = applyAction(d, { ...a, at: at(k, '07:30') } as never, TZ); };
  let s = 11;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const goal = (p: Partial<Goal> & Pick<Goal, 'id' | 'title' | 'categoryId'>): Goal => ({ color: 'pink', priority: 'medium', order: 0, startDate: at(start, '00:00'), deadline: at(day(60), '23:59'), progressMode: 'manual', manualProgress: 0, milestones: [], status: 'active', pinnedToWidget: true, createdAt: at(start), updatedAt: at(start), ...p });
  const ms = (id: string, title: string, dueDate: string) => ({ id, title, dueDate, done: false, weight: 1 });
  const habit = (p: Partial<Habit> & Pick<Habit, 'id' | 'name'>): Habit => ({ color: 'mint', schedule: { type: 'daily' }, checkIns: [], archived: false, createdAt: at(start), ...p });
  const task = (p: Partial<Task> & Pick<Task, 'id' | 'title'>): Task => ({ categoryId: 'cat-work', priority: 'medium', completed: false, order: 0, createdAt: at(day(-6)), updatedAt: at(day(-6)), ...p });
  const event = (p: Partial<CalendarEvent> & Pick<CalendarEvent, 'id' | 'title' | 'start' | 'end'>): CalendarEvent => ({ categoryId: 'ecat-personal', allDay: false, timeZone: TZ, reminders: [], documents: [], source: 'internal', status: 'confirmed', createdAt: at(day(-9)), updatedAt: at(day(-9)), ...p }) as CalendarEvent;
  const note = (p: Partial<Note> & Pick<Note, 'id' | 'title' | 'content'>): Note => ({ color: 'lavender', pinned: false, createdAt: at(day(-5)), updatedAt: at(day(-2)), ...p });

  go(start,
    { type: 'habit/add', habit: habit({ id: 'read', name: 'Read 10 pages', emoji: '📚', color: 'pink', categoryId: 'gcat-learning', reminderTime: '21:00' }) },
    { type: 'habit/add', habit: habit({ id: 'walk', name: 'Morning walk', emoji: '🌿', color: 'mint', categoryId: 'gcat-health', schedule: { type: 'weekdays', days: [1, 3, 5, 0] } }) },
    { type: 'habit/add', habit: habit({ id: 'journal', name: 'Write three lines', emoji: '✍️', color: 'cream' }) },
    { type: 'habit/add', habit: habit({ id: 'english', name: 'English listening', emoji: '🎧', color: 'blue', categoryId: 'gcat-learning', schedule: { type: 'interval', every: 2, from: start } }) },
    { type: 'goal/add', goal: goal({ id: 'ielts', title: 'Reach IELTS 7.5', emoji: '🎓', color: 'pink', categoryId: 'gcat-learning', priority: 'high', deadline: at(day(23), '09:00'), progressMode: 'milestones', habitIds: ['read', 'english'], milestones: [ms('m1', 'Finish the grammar course', day(-40)), ms('m2', 'Six full practice tests', day(-6)), ms('m3', 'Two speaking mock exams', day(9)), ms('m4', 'Sit the exam', day(23))] }) },
    { type: 'goal/add', goal: goal({ id: 'year', title: 'Read 24 books this year', emoji: '📚', color: 'blue', categoryId: 'gcat-learning', period: 'annual', startDate: `${today.slice(0, 4)}-01-01T00:00:00+07:00`.replace(/.*/, (x) => new Date(x).toISOString()), deadline: at(`${today.slice(0, 4)}-12-31`, '23:59'), measure: 'number', target: { value: 24, unit: 'books' }, monthlyPlan: Array.from({ length: 12 }, (_, i) => ({ month: `${today.slice(0, 4)}-${String(i + 1).padStart(2, '0')}`, target: 2 })) }) },
    { type: 'goal/add', goal: goal({ id: 'save', title: 'Save for the Đà Lạt trip', emoji: '🪙', color: 'cream', categoryId: 'gcat-finance', deadline: at(day(75), '23:59'), measure: 'number', target: { value: 12, unit: 'million VND' } }) },
    { type: 'goal/add', goal: goal({ id: 'site', title: 'Launch my portfolio site', emoji: '🚀', color: 'mint', categoryId: 'gcat-career', deadline: at(day(47), '18:00'), progressMode: 'milestones', milestones: [ms('s1', 'Pick six projects', day(-30)), ms('s2', 'Write the case studies', day(4)), ms('s3', 'Publish', day(47))] }) });

  const chance: Record<string, number> = { read: 0.82, walk: 0.74, journal: 0.6, english: 0.7 };
  const titles = ['Review vocabulary cards', 'Reply to the client', 'Plan the week', 'Edit a case study', 'Pay the electricity bill', 'Practice speaking', 'Tidy the desk'];
  let n = 0;
  for (let k = start; k < today; k = addDaysKey(k, 1)) {
    if (k.endsWith('-01')) go(k, { type: 'history/tick' });
    for (const h of d.habits) {
      const due = h.schedule.type === 'daily' || (h.schedule.type === 'weekdays' ? h.schedule.days.includes(weekdayOfKey(k)) : (Date.parse(k) - Date.parse(start)) / 86_400_000 % h.schedule.every === 0);
      if (due && rnd() < chance[h.id]) go(k, { type: 'habit/toggleCheckIn', id: h.id, date: k });
    }
    const many = 1 + Math.floor(rnd() * 4);
    for (let i = 0; i < many; i++) {
      const id = `h${++n}`;
      go(k, { type: 'task/add', task: task({ id, title: titles[n % titles.length], dueDate: k, categoryId: ['cat-work', 'cat-study', 'cat-personal'][n % 3], order: n, createdAt: at(k), updatedAt: at(k) }) });
      if (rnd() < 0.86 || k > addDaysKey(today, -2)) go(k, { type: 'task/toggle', id });
      else go(k, { type: 'task/delete', id });
    }
    if (['05', '19'].includes(k.slice(8))) go(k, { type: 'progress/add', id: `b${k}`, goalId: 'year', date: k, value: k < addDaysKey(today, -50) ? 6 : 1 }, { type: 'progress/add', id: `m${k}`, goalId: 'save', date: k, value: 1.5 });
  }
  go(day(-38), { type: 'goal/toggleMilestone', id: 'ielts', milestoneId: 'm1' });
  go(day(-28), { type: 'goal/toggleMilestone', id: 'site', milestoneId: 's1' });
  go(day(-2), { type: 'goal/toggleMilestone', id: 'ielts', milestoneId: 'm2' });
  go(day(-1),
    { type: 'goal/add', goal: goal({ id: 'month', title: 'Finish two books this month', emoji: '📖', color: 'lavender', categoryId: 'gcat-learning', parentId: 'year', period: 'monthly', deadline: at(day(4), '23:59'), measure: 'number', target: { value: 2, unit: 'books' } }) },
    { type: 'progress/add', id: 'mb', goalId: 'month', date: day(-1), value: 1 },
    { type: 'task/add', task: task({ id: 't1', title: 'Writing task 2 essay', categoryId: 'cat-study', priority: 'high', dueDate: today, dueTime: '15:30', goalId: 'ielts', order: 1, status: 'in-progress', tags: ['ielts'], subtasks: [{ id: 'a', title: 'Outline', done: true }, { id: 'b', title: 'Draft 250 words', done: false }] }) },
    { type: 'task/add', task: task({ id: 't2', title: 'Send the invoice to Minh', dueDate: today, order: 2 }) },
    { type: 'task/add', task: task({ id: 't3', title: 'Call grandma', categoryId: 'cat-personal', dueDate: today, priority: 'low', order: 3, repeat: { freq: 'weekly', interval: 1 } }) },
    { type: 'task/add', task: task({ id: 't4', title: 'Water the plants', categoryId: 'cat-personal', dueDate: today, priority: 'low', order: 4 }) },
    { type: 'task/add', task: task({ id: 't5', title: 'Renew library card', categoryId: 'cat-other', dueDate: day(-1), order: 5 }) },
    { type: 'task/add', task: task({ id: 't6', title: 'Draft the second case study', dueDate: day(2), priority: 'high', goalId: 'site', milestoneId: 's2', order: 6 }) },
    { type: 'task/add', task: task({ id: 't7', title: 'Book bus tickets', categoryId: 'cat-personal', dueDate: day(6), order: 7 }) },
    { type: 'event/add', event: event({ id: 'e1', title: 'Speaking class', start: `${today}T18:00`, end: `${today}T19:30`, categoryId: 'ecat-study', recurrence: { freq: 'weekly', interval: 1 } }) },
    { type: 'event/add', event: event({ id: 'e2', title: 'Coffee with Linh', start: `${day(1)}T09:00`, end: `${day(1)}T10:30`, categoryId: 'ecat-social', location: 'Tao Đàn' }) },
    { type: 'event/add', event: event({ id: 'e3', title: 'Year-end dinner', start: `${day(3)}T18:30`, end: `${day(3)}T21:00`, categoryId: 'ecat-social' }) },
    { type: 'countdown/add', countdown: { id: 'c1', title: 'Trip to Đà Lạt', emoji: '🏔️', color: 'mint', art: 'moon', start: at(day(-20)), target: at(day(80), '06:00'), pinned: true, note: 'Pine hills, slow mornings, strawberry jam.', createdAt: at(day(-20)), updatedAt: at(day(-20)) } },
    { type: 'countdown/add', countdown: { id: 'c2', title: 'New Year', emoji: '✨', color: 'cream', art: 'galaxy', start: at(day(-30)), target: at(`${Number(today.slice(0, 4)) + 1}-01-01`, '00:00'), pinned: false, createdAt: at(day(-30)), updatedAt: at(day(-30)) } },
    { type: 'countdown/add', countdown: { id: 'c3', title: 'Mai’s birthday', emoji: '🎂', color: 'pink', art: 'constellation', start: at(day(-10)), target: at(day(34), '19:00'), pinned: false, createdAt: at(day(-10)), updatedAt: at(day(-10)) } },
    { type: 'noteFolder/add', folder: { id: 'f1', name: 'Study', order: 0, createdAt: at(day(-20)) } }, { type: 'noteFolder/add', folder: { id: 'f2', name: 'Ideas', order: 1, createdAt: at(day(-20)) } },
    { type: 'note/add', note: note({ id: 'n1', title: 'Essay structures that work', format: 'html', content: '<h2>Opinion essay</h2><p>State the position in the first paragraph, then give <strong>two reasons</strong> with one example each.</p><ul><li><p>Reason, example, consequence</p></li><li><p>Short conclusion, no new idea</p></li></ul><blockquote><p>Clear beats clever.</p></blockquote>', text: 'Opinion essay State the position in the first paragraph, then give two reasons with one example each.', tags: ['ielts', 'writing'], folderId: 'f1', pinned: true, links: [{ type: 'goal', id: 'ielts' }] }) },
    { type: 'note/add', note: note({ id: 'n2', title: 'Portfolio colours', content: 'Navy, warm gold, a lot of quiet space.', color: 'blue', folderId: 'f2', tags: ['design'] }) },
    { type: 'note/add', note: note({ id: 'n3', title: 'Packing list', content: 'Rain jacket, film camera, two books', color: 'mint' }) });
  go(today, { type: 'history/tick' }, { type: 'task/toggle', id: 't4' }, { type: 'habit/toggleCheckIn', id: 'read', date: today }, { type: 'habit/toggleCheckIn', id: 'journal', date: today });
  return d;
}

if (process.argv[3]) fs.writeFileSync(process.argv[3], JSON.stringify(sampleData(process.argv[2])));
