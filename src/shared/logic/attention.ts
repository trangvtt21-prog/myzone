import type { AppData } from '../types';
import { eventOccurrences } from './calendar';
import { goalStanding, habitEligibleOn, STATUS_LABEL, type Ctx } from './growth';
import { instantToWall } from './tz';

export interface Attention { id: string; tone: 'late' | 'today' | 'soon'; title: string; detail: string; route: string }

/** What the bell shows: things that are late, due today, or need a look. Worked out from the data, nothing is stored. */
export function attention(data: AppData, ctx: Ctx, nowMs: number): Attention[] {
  const w = instantToWall(nowMs, ctx.tz);
  const time = `${String(w.hour).padStart(2, '0')}:${String(w.minute).padStart(2, '0')}`;
  const out: Attention[] = [];
  for (const t of data.tasks) {
    if (t.completed || !t.dueDate || t.dueDate > ctx.today) continue;
    const late = t.dueDate < ctx.today || (!!t.dueTime && t.dueTime < time);
    out.push({ id: `task-${t.id}`, tone: late ? 'late' : 'today', title: t.title, detail: t.dueDate < ctx.today ? `Task overdue since ${t.dueDate}` : t.dueTime ? `Task due today at ${t.dueTime}` : 'Task due today', route: `/tasks?open=${encodeURIComponent(t.id)}` });
  }
  for (const e of eventOccurrences(data.events, ctx.today, ctx.today, ctx.tz)) {
    if (e.status === 'cancelled') continue;
    out.push({ id: `event-${e.key}`, tone: 'today', title: e.title, detail: 'On the calendar today', route: `/calendar?date=${ctx.today}` });
  }
  for (const g of data.goals) {
    if (g.deletedAt || g.status !== 'active') continue;
    const { status } = goalStanding(g, data, ctx);
    const past = Date.parse(g.deadline) < nowMs;
    if (past || status === 'behind' || status === 'at-risk') out.push({ id: `goal-${g.id}`, tone: past ? 'late' : 'soon', title: g.title, detail: past ? 'Goal deadline has passed' : `Goal: ${STATUS_LABEL[status].toLowerCase()}`, route: `/goals/${encodeURIComponent(g.id)}` });
  }
  const habits = data.habits.filter((h) => !h.archived && habitEligibleOn(h, ctx.today, ctx) && !h.checkIns.includes(ctx.today));
  if (habits.length) out.push({ id: 'habits', tone: 'today', title: habits.length === 1 ? habits[0].name : `${habits.length} habits to check in`, detail: 'Habits today', route: '/habits' });
  const rank = { late: 0, today: 1, soon: 2 };
  return out.sort((a, b) => rank[a.tone] - rank[b.tone]);
}
