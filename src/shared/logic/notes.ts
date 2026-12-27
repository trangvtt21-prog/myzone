// Pure helpers for notes: search, folders, tags and links to goals/tasks/milestones/events.
import type { AppData, LibraryDocument, Note, NoteFolder, NoteLink } from '../types';

/** Searchable plain text of a note, whatever its format. */
export function noteText(n: Note): string {
  if (n.format === 'html') return n.text ?? n.content.replace(/<[^>]+>/g, ' ');
  return n.content;
}

export function noteSnippet(n: Note, max = 160): string {
  const t = noteText(n).replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

export type NoteScope =
  | { kind: 'all' }
  | { kind: 'favorites' }
  | { kind: 'unfiled' }
  | { kind: 'folder'; id: string; includeSubfolders?: boolean }
  | { kind: 'deleted' };

export function folderDescendantIds(folders: NoteFolder[], id: string): Set<string> {
  const out = new Set<string>([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of folders) if (f.parentId && out.has(f.parentId) && !out.has(f.id)) { out.add(f.id); grew = true; }
  }
  return out;
}

/** Notes in a scope, matching every word of `query` (title, text and tags) and all `tags`. Favorites first, then newest. */
export function searchNotes(data: Pick<AppData, 'notes' | 'noteFolders'>, scope: NoteScope, query = '', tags: string[] = []): Note[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const wanted = tags.map((t) => t.toLowerCase());
  const inFolder = scope.kind === 'folder'
    ? (scope.includeSubfolders === false ? new Set([scope.id]) : folderDescendantIds(data.noteFolders.filter((f) => !f.deletedAt), scope.id))
    : null;
  return data.notes
    .filter((n) => (scope.kind === 'deleted' ? !!n.deletedAt : !n.deletedAt))
    .filter((n) => scope.kind !== 'favorites' || n.pinned)
    .filter((n) => scope.kind !== 'unfiled' || !n.folderId)
    .filter((n) => !inFolder || (!!n.folderId && inFolder.has(n.folderId)))
    .filter((n) => {
      const noteTags = (n.tags ?? []).map((t) => t.toLowerCase());
      if (!wanted.every((t) => noteTags.includes(t))) return false;
      if (!words.length) return true;
      const hay = `${n.title}\n${noteText(n)}\n${noteTags.map((t) => `#${t}`).join(' ')}`.toLowerCase();
      return words.every((w) => hay.includes(w.replace(/^#/, '')));
    })
    .sort((a, b) => (a.pinned !== b.pinned ? (a.pinned ? -1 : 1) : b.updatedAt.localeCompare(a.updatedAt)));
}

/** Every tag in use, most used first. */
export function allTags(items: { tags?: string[]; deletedAt?: string }[]): { tag: string; count: number }[] {
  const counts = new Map<string, { tag: string; count: number }>();
  for (const it of items) {
    if (it.deletedAt) continue;
    for (const t of it.tags ?? []) {
      const k = t.toLowerCase();
      const e = counts.get(k);
      if (e) e.count++; else counts.set(k, { tag: t, count: 1 });
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

export const sameLink = (a: NoteLink, b: NoteLink) => a.type === b.type && a.id === b.id;

/** Live notes linked to one item. */
export function notesLinkedTo(notes: Note[], type: NoteLink['type'], id: string): Note[] {
  return notes.filter((n) => !n.deletedAt && (n.links ?? []).some((l) => l.type === type && l.id === id))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export interface LinkInfo { label: string; route: string; exists: boolean; icon: string }

/** Human label and in-app route for a link (works even if the linked item was deleted). */
export function describeLink(data: AppData, link: NoteLink): LinkInfo {
  switch (link.type) {
    case 'goal': {
      const g = data.goals.find((x) => x.id === link.id);
      return { label: g ? g.title : 'Deleted goal', route: `/goals/${link.id}`, exists: !!g && !g.deletedAt, icon: 'Goal:' };
    }
    case 'milestone': {
      const g = data.goals.find((x) => x.id === link.goalId) ?? data.goals.find((x) => x.milestones.some((m) => m.id === link.id));
      const m = g?.milestones.find((x) => x.id === link.id);
      return { label: m ? `${m.title} (${g!.title})` : 'Deleted milestone', route: g ? `/goals/${g.id}` : '/goals', exists: !!m && !m.deletedAt && !g?.deletedAt, icon: 'Milestone:' };
    }
    case 'task': {
      const t = data.tasks.find((x) => x.id === link.id);
      return { label: t ? t.title : 'Deleted task', route: '/tasks', exists: !!t, icon: 'Task:' };
    }
    case 'event': {
      const e = data.events.find((x) => x.id === link.id);
      return { label: e ? e.title : 'Deleted event', route: '/calendar', exists: !!e && !e.deletedAt, icon: 'Event:' };
    }
  }
}

/**
 * Documents to list. Without a search: the files directly in `folderId` (null = top level,
 * undefined = everywhere). With a query or tags: matches anywhere in the library.
 */
export function searchDocuments(docs: LibraryDocument[], opts: { folderId?: string | null; bin?: boolean; query?: string; tags?: string[] }): LibraryDocument[] {
  const words = (opts.query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const wanted = (opts.tags ?? []).map((t) => t.toLowerCase());
  const searching = words.length > 0 || wanted.length > 0;
  return docs
    .filter((d) => (opts.bin ? !!d.deletedAt : !d.deletedAt))
    .filter((d) => opts.bin || searching || opts.folderId === undefined || (d.folderId ?? null) === opts.folderId)
    .filter((d) => {
      const dt = d.tags.map((t) => t.toLowerCase());
      if (!wanted.every((t) => dt.includes(t))) return false;
      const hay = `${d.name}\n${d.originalName}\n${dt.map((t) => `#${t}`).join(' ')}`.toLowerCase();
      return words.every((w) => hay.includes(w.replace(/^#/, '')));
    })
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
}
