import type { AppData } from '../types';
import { noteText } from './notes';
import { fold, matches } from './text';

export type SearchKind = 'goal' | 'task' | 'habit' | 'note' | 'event' | 'countdown' | 'document';
export interface SearchHit { kind: SearchKind; id: string; title: string; detail: string; route: string }

/** Finds items by name first, then by their notes, tags or text. Deleted items are left out. */
export function searchAll(data: AppData, query: string, limit = 30): SearchHit[] {
  if (!query.trim()) return [];
  const hits: (SearchHit & { rank: number })[] = [];
  const q = fold(query.trim());
  const add = (hit: SearchHit, more = '') => {
    const title = fold(hit.title);
    const rank = title.startsWith(q) ? 0 : matches(hit.title, query) ? 1 : matches(`${hit.title} ${more}`, query) ? 2 : -1;
    if (rank >= 0) hits.push({ ...hit, rank });
  };
  const e = encodeURIComponent;
  const cats = new Map(data.categories.map((c) => [c.id, c.name]));
  for (const g of data.goals) if (!g.deletedAt) add({ kind: 'goal', id: g.id, title: g.title, detail: `Due ${g.deadline.slice(0, 10)}`, route: `/goals/${e(g.id)}` }, `${g.description ?? ''} ${g.milestones.filter((m) => !m.deletedAt).map((m) => m.title).join(' ')}`);
  for (const t of data.tasks) add({ kind: 'task', id: t.id, title: t.title, detail: [t.completed ? 'Completed' : t.dueDate ? `Due ${t.dueDate}` : 'No due date', cats.get(t.categoryId)].filter(Boolean).join(' · '), route: `/tasks?open=${e(t.id)}` }, `${t.notes ?? ''} ${(t.tags ?? []).join(' ')} ${(t.subtasks ?? []).map((s) => s.title).join(' ')}`);
  for (const h of data.habits) add({ kind: 'habit', id: h.id, title: h.name, detail: h.archived ? 'Archived' : 'Habit', route: `/habits?open=${e(h.id)}` });
  for (const n of data.notes) if (!n.deletedAt) add({ kind: 'note', id: n.id, title: n.title || 'Untitled', detail: noteText(n).trim().slice(0, 80), route: `/notes?note=${e(n.id)}` }, `${noteText(n)} ${(n.tags ?? []).join(' ')}`);
  for (const ev of data.events) if (!ev.deletedAt) add({ kind: 'event', id: ev.id, title: ev.title, detail: ev.start.replace('T', ' ').slice(0, 16), route: `/calendar?date=${ev.start.slice(0, 10)}` }, `${ev.notes ?? ''} ${ev.location ?? ''}`);
  for (const c of data.countdowns) if (!c.deletedAt) add({ kind: 'countdown', id: c.id, title: c.title, detail: `Until ${c.target.slice(0, 10)}`, route: '/countdown' }, c.note);
  for (const d of data.documents) if (!d.deletedAt) add({ kind: 'document', id: d.id, title: d.name, detail: 'Document', route: `/library?doc=${e(d.id)}` }, d.tags.join(' '));
  return hits.sort((a, b) => a.rank - b.rank || a.title.length - b.title.length).slice(0, limit).map(({ rank: _rank, ...hit }) => hit);
}
