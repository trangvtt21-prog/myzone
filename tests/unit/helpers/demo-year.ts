// A made-up year of goals, habits and tasks, recorded through the real reducer
// day by day. Used by tests and for screenshots; never shipped with the app.
import { applyAction } from '../../../src/shared/actions';
import { createEmptyData } from '../../../src/shared/defaults';
import { addDaysKey, weekdayOfKey } from '../../../src/shared/logic/tz';
import type { ActionInput, AppData, Goal, Habit, Task } from '../../../src/shared/types';

export const TZ = 'Asia/Ho_Chi_Minh';
export const at = (day: string, time = '12:00') => new Date(`${day}T${time}:00+07:00`).toISOString();
const months = (t: number[]) => t.map((target, i) => ({ month: `2027-${String(i + 1).padStart(2, '0')}`, target }));

export function demoYear(until = '2027-09-15'): AppData {
  let d: AppData = createEmptyData();
  const go = (day: string, ...actions: ActionInput[]) => { for (const a of actions) d = applyAction(d, { ...a, at: at(day, '20:00') } as never, TZ); };
  let s = 7;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const goal = (p: Partial<Goal> & Pick<Goal, 'id' | 'title'>): Goal => ({
    color: 'mint', categoryId: 'gcat-learning', priority: 'medium', order: 0, startDate: at('2027-01-01', '00:00'), deadline: at('2027-12-31', '23:59'), progressMode: 'manual', manualProgress: 0,
    milestones: [], status: 'active', pinnedToWidget: true, createdAt: at('2027-01-01', '08:00'), updatedAt: at('2027-01-01', '08:00'), period: 'annual', ...p,
  });
  const ms = (id: string, title: string, dueDate: string, weight = 1) => ({ id, title, dueDate, done: false, weight });
  const habit = (id: string, name: string, emoji: string, days?: number[]): Habit => ({ id, name, emoji, color: 'mint', schedule: days ? { type: 'weekdays', days } : { type: 'daily' }, checkIns: [], archived: false, createdAt: at('2027-01-01', '08:00') });
  const chance: Record<string, number> = { water: 0.9, read: 0.72, walk: 0.78 };

  go('2027-01-01',
    { type: 'habit/add', habit: habit('water', 'Drink water', '💧') }, { type: 'habit/add', habit: habit('read', 'Read before bed', '📚') }, { type: 'habit/add', habit: habit('walk', 'Morning walk', '🌿', [1, 3, 5]) },
    { type: 'goal/add', goal: goal({ id: 'books', title: 'Read 24 books', emoji: '📚', color: 'cream', priority: 'high', measure: 'number', target: { value: 24, unit: 'books' }, monthlyPlan: months([2, 2, 2, 1, 2, 2, 3, 3, 2, 2, 1, 2]) }) },
    { type: 'goal/add', goal: goal({ id: 'savings', title: 'Save for a garden cottage trip', emoji: '🏡', color: 'peach', categoryId: 'gcat-finance', measure: 'number', target: { value: 2400, unit: 'USD' }, monthlyPlan: months([100, 100, 200, 200, 200, 200, 300, 300, 200, 200, 200, 200]) }) },
    { type: 'goal/add', goal: goal({ id: 'walks', title: 'Walk 120 mornings', emoji: '🌿', color: 'mint', categoryId: 'gcat-health', measure: 'number', target: { value: 120, unit: 'walks' }, habitLinks: [{ habitId: 'walk', perCheckIn: 1 }] }) },
    { type: 'goal/add', goal: goal({ id: 'portfolio', title: 'Publish my design portfolio', emoji: '🎨', color: 'lavender', categoryId: 'gcat-career', priority: 'high', progressMode: 'milestones', milestones: [
      ms('p1', 'Choose eight projects', '2027-02-28'), ms('p2', 'Write the case studies', '2027-06-30', 3), ms('p3', 'Build the website', '2027-10-15', 3), ms('p4', 'Share it with five people', '2027-11-20')] }) },
    { type: 'goal/add', goal: goal({ id: 'calm', title: 'Feel calmer at work', emoji: '🧘', color: 'blue', categoryId: 'gcat-growth', priority: 'low', progressMode: 'manual' }) });

  go('2027-05-20', { type: 'goal/add', goal: goal({ id: 'course', title: 'Complete a 30-hour watercolour course', emoji: '🎨', color: 'pink', startDate: at('2027-06-01', '00:00'), createdAt: at('2027-05-20'), measure: 'number', target: { value: 30, unit: 'hours' } }) });

  let books = 0;
  let task = 0;
  for (let day = '2027-01-01'; day <= until; day = addDaysKey(day, 1)) {
    const dom = Number(day.slice(8));
    const month = Number(day.slice(5, 7));
    if (dom === 1) go(day, { type: 'history/tick' });
    for (const h of d.habits) {
      const due = h.schedule.type !== 'weekdays' || h.schedule.days.includes(weekdayOfKey(day));
      if (due && rnd() < chance[h.id] + month * 0.012) go(day, { type: 'habit/toggleCheckIn', id: h.id, date: day });
    }
    if (dom % 3 === 1) {
      const id = `t${++task}`;
      const cat = ['cat-work', 'cat-study', 'cat-personal', 'cat-other'][task % 4];
      const t: Task = { id, title: `${['Prepare weekly review', 'Finish a course lesson', 'Water the plants', 'Book a check-up', 'Edit a case study', 'Plan next week'][task % 6]}`, categoryId: cat, priority: 'medium', completed: false, order: task, dueDate: addDaysKey(day, 2), createdAt: at(day), updatedAt: at(day), ...(task % 6 === 4 ? { goalId: 'portfolio', milestoneId: 'p2' } : {}) };
      go(day, { type: 'task/add', task: t });
      if (rnd() < 0.8 + month * 0.02) go(addDaysKey(day, 1), { type: 'task/toggle', id });
    }
    if ([9, 24].includes(dom) && !(month === 2 && dom === 24) && books < 24) go(day, { type: 'progress/add', id: `b${++books}`, goalId: 'books', date: day, value: 1, note: ['The Secret Garden', 'Anne of Green Gables', 'The Little Prince'][books % 3] });
    if ([12, 28].includes(dom) && month > 5) go(day, { type: 'progress/add', id: `c${month}-${dom}`, goalId: 'course', date: day, value: 5 });
    if (dom === 5) go(day, { type: 'progress/add', id: `s${month}`, goalId: 'savings', date: day, value: [100, 60, 150, 100, 90, 120, 160, 150, 80][month - 1] ?? 100 });
    if (day === '2027-02-20') go(day, { type: 'goal/toggleMilestone', id: 'portfolio', milestoneId: 'p1' });
    if (day === '2027-07-12') go(day, { type: 'goal/toggleMilestone', id: 'portfolio', milestoneId: 'p2' });
    if (['2027-02-14', '2027-05-03', '2027-08-20'].includes(day)) go(day, { type: 'goal/update', id: 'calm', patch: { manualProgress: { '02': 20, '05': 45, '08': 65 }[day.slice(5, 7)] } });
    if (day === '2027-08-31') go(day, { type: 'review/save', period: 'month', key: '2027-08', answers: { well: 'I read every evening on the balcony.', learned: 'Small steps in the morning change the whole day.', priorities: 'Finish the website draft.' } });
  }
  go(until, { type: 'goal/add', goal: goal({ id: 'sept', title: 'Finish the website draft', emoji: '🖥️', color: 'lavender', period: 'monthly', startDate: at('2027-09-01', '00:00'), deadline: at('2027-09-30', '23:59'), createdAt: at('2027-09-01'), measure: 'number', target: { value: 6, unit: 'pages' } }) },
    { type: 'progress/add', id: 'w1', goalId: 'sept', date: until, value: 3 });
  return d;
}
