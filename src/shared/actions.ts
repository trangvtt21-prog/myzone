// The one and only way data changes. Pure function shared by the main
// process (authoritative) and the renderers (optimistic updates).
import { FALLBACK_CATEGORY_ID, FALLBACK_EVENT_CATEGORY_ID, FALLBACK_GOAL_CATEGORY_ID } from './defaults';
import { eventTimesValid, findDuplicate } from './logic/calendar';
import { dayOf, isNumberGoal } from './logic/growth';
import { closePause, habitWithHistory, openPause, withHistory } from './logic/history';
import { nextRepeat } from './logic/repeat';
import { addDaysKey, DEFAULT_TIME_ZONE } from './logic/tz';
import { uuidV5 } from './storage/rows';
import type { Action, AppData, CalendarEvent, Goal, GoalProgress, LibraryDocument, Milestone, Task } from './types';

const byId = <T extends { id: string }>(list: T[], id: string, fn: (item: T) => T): T[] =>
  list.map((item) => (item.id === id ? fn(item) : item));

/** Applies one action, then records the history it caused (see logic/history.ts). `tz`: the configured time zone. */
export function applyAction(data: AppData, action: Action, tz: string = DEFAULT_TIME_ZONE): AppData {
  return withHistory(data, reduce(data, action, tz), action, tz);
}

function reduce(data: AppData, action: Action, tz: string): AppData {
  const at = action.at;
  switch (action.type) {
    // ----- Goals -----
    case 'goal/add':
      if (data.goals.some((g) => g.id === action.goal.id) || badParent(data.goals, action.goal.id, action.goal.parentId)) return data;
      return { ...data, goals: [...data.goals, action.goal] };
    case 'goal/update':
      if (badParent(data.goals, action.id, action.patch.parentId)) return data;
      return { ...data, goals: byId(data.goals, action.id, (g) => ({ ...g, ...clean(action.patch), updatedAt: at })) };
    case 'goal/setStatus':
      return {
        ...data,
        goals: byId(data.goals, action.id, (g) => ({
          ...g,
          status: action.status,
          completedAt: action.status === 'completed' ? at : undefined,
          ...(g.cancelledAt ? { cancelledAt: undefined } : {}),
          updatedAt: at,
        })),
      };
    case 'goal/toggleMilestone':
      return {
        ...data,
        goals: byId(data.goals, action.id, (g) => ({
          ...g,
          milestones: g.milestones.map((m) => (m.id === action.milestoneId ? { ...m, done: !m.done, completedAt: m.done ? undefined : at } : m)),
          updatedAt: at,
        })),
      };
    // Soft delete: the goal goes to "Recently deleted" and can be restored.
    case 'goal/delete':
      return { ...data, goals: byId(data.goals, action.id, (g) => ({ ...g, deletedAt: at, updatedAt: at })) };
    case 'goal/restore':
      return { ...data, goals: byId(data.goals, action.id, (g) => ({ ...g, deletedAt: undefined, updatedAt: at })) };
    // Permanent delete: linked tasks are kept but unlinked (v1 behaviour).
    case 'goal/purge':
      if (!data.goals.some((g) => g.id === action.id)) return data;
      return {
        ...data,
        goals: data.goals.filter((g) => g.id !== action.id).map((g) => (g.parentId === action.id ? { ...g, parentId: undefined, updatedAt: at } : g)),
        tasks: data.tasks.map((t) => (t.goalId === action.id ? { ...t, goalId: undefined, milestoneId: undefined } : t)),
      };
    case 'goal/setPaused':
      return updateGoal(data, action.id, at, (g) => {
        const today = dayOf(at, tz);
        return { ...g, pauses: action.paused ? openPause(g.pauses, today) : closePause(g.pauses, today) };
      });
    // Stored as archived + cancelledAt so app versions before 2.0 still understand it.
    case 'goal/cancel':
      return updateGoal(data, action.id, at, (g) => ({ ...g, status: 'archived', completedAt: undefined, cancelledAt: at }));
    case 'goal/setManualStatus':
      return updateGoal(data, action.id, at, (g) => ({ ...g, manualStatus: action.status ? { status: action.status, setAt: at } : undefined }));

    // ----- Progress history (append only) -----
    case 'progress/add': {
      const g = data.goals.find((x) => x.id === action.goalId);
      if (!g || !isNumberGoal(g) || data.goalProgress.some((p) => p.id === action.id)) return data;
      if (action.date > addDaysKey(dayOf(at, tz), 1)) return data; // nothing can be achieved in the future
      if (action.replaces && !data.goalProgress.some((p) => p.id === action.replaces && p.kind === 'entry' && p.goalId === g.id)) return data;
      const entry: GoalProgress = {
        id: action.id, goalId: g.id, kind: 'entry', date: action.date, value: action.value,
        ...(action.note?.trim() ? { note: action.note.trim() } : {}), ...(action.replaces ? { replaces: action.replaces } : {}), createdAt: at, updatedAt: at,
      };
      return { ...data, goalProgress: [...data.goalProgress, entry] };
    }
    case 'progress/void': {
      const e = data.goalProgress.find((p) => p.id === action.entryId && p.kind === 'entry');
      if (!e || data.goalProgress.some((p) => p.id === action.id)) return data;
      return { ...data, goalProgress: [...data.goalProgress, { id: action.id, goalId: e.goalId, kind: 'void', date: e.date, value: 0, replaces: e.id, createdAt: at, updatedAt: at }] };
    }
    case 'history/tick':
      return data;
    case 'activity/remove':
      if (!data.activityLog.some((a) => a.id === action.id)) return data;
      return { ...data, activityLog: data.activityLog.filter((a) => a.id !== action.id) };

    // ----- Reflections -----
    case 'review/save': {
      const id = uuidV5(`review:${action.period}:${action.key}`);
      const existing = data.reviews.find((r) => r.id === id);
      if (!existing) {
        if (!Object.values(action.answers).some((v) => v.trim())) return data;
        return { ...data, reviews: [...data.reviews, { id, period: action.period, key: action.key, answers: action.answers, createdAt: at, updatedAt: at }] };
      }
      return { ...data, reviews: byId(data.reviews, id, (r) => ({ ...r, answers: { ...r.answers, ...action.answers }, updatedAt: at })) };
    }
    case 'goal/reorder': {
      const pos = new Map(action.ids.map((id, i) => [id, i]));
      return { ...data, goals: data.goals.map((g) => (pos.has(g.id) ? { ...g, order: pos.get(g.id)! } : g)) };
    }

    // ----- Goal categories -----
    case 'goalCategory/add':
      if (data.goalCategories.some((c) => c.id === action.category.id)) return data;
      return { ...data, goalCategories: [...data.goalCategories, action.category] };
    case 'goalCategory/update':
      return { ...data, goalCategories: byId(data.goalCategories, action.id, (c) => ({ ...c, ...clean(action.patch) })) };
    // Soft delete: goals keep their categoryId, so restoring brings everything back.
    case 'goalCategory/delete':
      if (data.goalCategories.filter((c) => !c.deletedAt).length <= 1) return data; // keep at least one
      return { ...data, goalCategories: byId(data.goalCategories, action.id, (c) => ({ ...c, deletedAt: at })) };
    case 'goalCategory/restore':
      return { ...data, goalCategories: byId(data.goalCategories, action.id, (c) => ({ ...c, deletedAt: undefined })) };
    case 'goalCategory/purge': {
      const cat = data.goalCategories.find((c) => c.id === action.id);
      if (!cat || !cat.deletedAt) return data; // only categories already in the bin
      const rest = data.goalCategories.filter((c) => c.id !== action.id);
      const live = rest.filter((c) => !c.deletedAt).sort((a, b) => a.order - b.order);
      const target = live.find((c) => c.id === FALLBACK_GOAL_CATEGORY_ID)?.id ?? live[0]?.id ?? rest[0]?.id;
      if (!target) return data;
      return {
        ...data,
        goalCategories: rest,
        goals: data.goals.map((g) => (g.categoryId === action.id ? { ...g, categoryId: target, updatedAt: at } : g)),
      };
    }
    case 'goalCategory/reorder': {
      const pos = new Map(action.ids.map((id, i) => [id, i]));
      return { ...data, goalCategories: data.goalCategories.map((c) => (pos.has(c.id) ? { ...c, order: pos.get(c.id)! } : c)) };
    }

    // ----- Milestones (inside a goal) -----
    case 'milestone/add':
      return updateGoal(data, action.goalId, at, (g) =>
        g.milestones.some((m) => m.id === action.milestone.id) ? g : { ...g, milestones: [...g.milestones, action.milestone] });
    case 'milestone/update':
      return updateGoal(data, action.goalId, at, (g) => ({ ...g, milestones: byId(g.milestones, action.id, (m) => ({ ...m, ...clean(action.patch) })) }));
    case 'milestone/delete':
      return updateGoal(data, action.goalId, at, (g) => ({ ...g, milestones: byId(g.milestones, action.id, (m) => ({ ...m, deletedAt: at })) }));
    case 'milestone/restore':
      return updateGoal(data, action.goalId, at, (g) => ({ ...g, milestones: byId(g.milestones, action.id, (m) => ({ ...m, deletedAt: undefined })) }));
    case 'milestone/purge': {
      const next = updateGoal(data, action.goalId, at, (g) => ({ ...g, milestones: g.milestones.filter((m) => m.id !== action.id) }));
      if (next === data) return data;
      // Its tasks stay linked to the goal as general tasks.
      return { ...next, tasks: next.tasks.map((t) => (t.goalId === action.goalId && t.milestoneId === action.id ? { ...t, milestoneId: undefined } : t)) };
    }
    case 'milestone/reorder':
      return updateGoal(data, action.goalId, at, (g) => ({ ...g, milestones: reorder(g.milestones, action.ids) }));

    // ----- Tasks -----
    case 'task/add':
      if (data.tasks.some((t) => t.id === action.task.id)) return data;
      return { ...data, tasks: [...data.tasks, action.task] };
    case 'task/update':
      return followRepeat(data, { ...data, tasks: byId(data.tasks, action.id, (t) => applyTaskPatch(t, action.patch, at)) }, action.id, at, tz);
    case 'task/toggle':
      return followRepeat(data, {
        ...data,
        tasks: byId(data.tasks, action.id, (t) => ({
          ...t,
          completed: !t.completed,
          completedAt: t.completed ? undefined : at,
          updatedAt: at,
        })),
      }, action.id, at, tz);
    case 'task/delete':
      return { ...data, tasks: data.tasks.filter((t) => t.id !== action.id) };
    case 'task/reorder': {
      const pos = new Map(action.ids.map((id, i) => [id, i]));
      return { ...data, tasks: data.tasks.map((t) => (pos.has(t.id) ? { ...t, order: pos.get(t.id)! } : t)) };
    }
    case 'task/clearCompleted':
      return { ...data, tasks: data.tasks.filter((t) => !t.completed) };

    // ----- Categories -----
    case 'category/add':
      if (data.categories.some((c) => c.id === action.category.id)) return data;
      return { ...data, categories: [...data.categories, action.category] };
    case 'category/update':
      return { ...data, categories: byId(data.categories, action.id, (c) => ({ ...c, ...clean(action.patch) })) };
    case 'category/delete':
      if (action.id === FALLBACK_CATEGORY_ID) return data; // "Other" always exists
      return {
        ...data,
        categories: data.categories.filter((c) => c.id !== action.id),
        tasks: data.tasks.map((t) => (t.categoryId === action.id ? { ...t, categoryId: FALLBACK_CATEGORY_ID } : t)),
      };

    // ----- Habits -----
    case 'habit/add':
      if (data.habits.some((h) => h.id === action.habit.id)) return data;
      return { ...data, habits: [...data.habits, action.habit] };
    case 'habit/update':
      return { ...data, habits: byId(data.habits, action.id, (h) => habitWithHistory(h, { ...h, ...clean(action.patch) }, at, tz)) };
    case 'habit/toggleCheckIn':
      return {
        ...data,
        habits: byId(data.habits, action.id, (h) => {
          const set = new Set(h.checkIns);
          if (set.has(action.date)) set.delete(action.date);
          else set.add(action.date);
          return { ...h, checkIns: [...set].sort() };
        }),
      };
    case 'habit/delete':
      return { ...data, habits: data.habits.filter((h) => h.id !== action.id) };

    // ----- Countdowns -----
    case 'countdown/add':
      if (data.countdowns.some((c) => c.id === action.countdown.id)) return data;
      return { ...data, countdowns: [...data.countdowns, action.countdown] };
    case 'countdown/update':
      return { ...data, countdowns: byId(data.countdowns, action.id, (c) => ({ ...c, ...clean(action.patch), updatedAt: at })) };
    case 'countdown/delete':
      return { ...data, countdowns: byId(data.countdowns, action.id, (c) => ({ ...c, deletedAt: at, updatedAt: at })) };
    case 'countdown/restore':
      return { ...data, countdowns: byId(data.countdowns, action.id, (c) => ({ ...c, deletedAt: undefined, updatedAt: at })) };
    case 'countdown/purge':
      if (!data.countdowns.some((c) => c.id === action.id && c.deletedAt)) return data; // only from the bin
      return { ...data, countdowns: data.countdowns.filter((c) => c.id !== action.id) };

    // ----- Notes -----
    case 'note/add':
      if (data.notes.some((n) => n.id === action.note.id)) return data;
      return { ...data, notes: [...data.notes, action.note] };
    case 'note/update':
      return { ...data, notes: byId(data.notes, action.id, (n) => ({ ...n, ...clean(action.patch), updatedAt: at })) };
    // Soft delete (v4): the note goes to "Recently deleted" and can be restored.
    case 'note/delete':
      return { ...data, notes: byId(data.notes, action.id, (n) => ({ ...n, deletedAt: at, updatedAt: at })) };
    case 'note/restore': {
      const folders = new Set(data.noteFolders.filter((f) => !f.deletedAt).map((f) => f.id));
      return { ...data, notes: byId(data.notes, action.id, (n) => ({ ...n, deletedAt: undefined, folderId: n.folderId && folders.has(n.folderId) ? n.folderId : undefined, updatedAt: at })) };
    }
    case 'note/purge':
      if (!data.notes.some((n) => n.id === action.id && n.deletedAt)) return data; // only notes already in the bin
      return { ...data, notes: data.notes.filter((n) => n.id !== action.id) };
    case 'note/setFavorite':
      return { ...data, notes: byId(data.notes, action.id, (n) => ({ ...n, pinned: action.favorite })) };

    // ----- Note folders (nested) -----
    case 'noteFolder/add':
      if (data.noteFolders.some((f) => f.id === action.folder.id)) return data;
      if (action.folder.parentId && !data.noteFolders.some((f) => f.id === action.folder.parentId && !f.deletedAt)) return data;
      return { ...data, noteFolders: [...data.noteFolders, action.folder] };
    case 'noteFolder/update': {
      const p = action.patch;
      if (p.parentId && (p.parentId === action.id || folderDescendants(data.noteFolders, action.id).has(p.parentId))) return data; // no cycles
      if (p.parentId && !data.noteFolders.some((f) => f.id === p.parentId && !f.deletedAt)) return data;
      return { ...data, noteFolders: byId(data.noteFolders, action.id, (f) => ({ ...f, ...clean(p) })) };
    }
    case 'noteFolder/delete': {
      const target = data.noteFolders.find((f) => f.id === action.id && !f.deletedAt);
      if (!target) return data;
      const gone = folderDescendants(data.noteFolders, action.id);
      gone.add(action.id);
      // Notes are never deleted with a folder: they move up to the deleted folder's parent.
      return {
        ...data,
        noteFolders: data.noteFolders.map((f) => (gone.has(f.id) ? { ...f, deletedAt: at } : f)),
        notes: data.notes.map((n) => (n.folderId && gone.has(n.folderId) ? { ...n, folderId: target.parentId, updatedAt: at } : n)),
      };
    }

    // ----- Document library metadata -----
    case 'document/setTags':
      return updateDoc(data, action.id, (d) => ({ ...d, tags: uniqueTags(action.tags), updatedAt: at }));
    case 'document/setGoals':
      return updateDoc(data, action.id, (d) => ({ ...d, goalIds: action.goalIds.length ? [...new Set(action.goalIds)] : undefined, updatedAt: at }));
    case 'document/requestSync':
      // Explicit consent only. Nothing is uploaded in this version; the file is just marked for a future sync.
      return updateDoc(data, action.id, (d) => (d.deletedAt || d.storageStatus !== 'LOCAL_ONLY' ? d : { ...d, storageStatus: 'SYNC_PENDING', syncConsentAt: at, updatedAt: at }));
    case 'document/cancelSync':
      return updateDoc(data, action.id, (d) => (d.storageStatus === 'SYNC_PENDING' ? { ...d, storageStatus: 'LOCAL_ONLY', syncConsentAt: undefined, updatedAt: at } : d));
    case 'document/markSynced':
      return updateDoc(data, action.id, (d) => (d.storageStatus === 'SYNC_PENDING' && d.syncConsentAt
        ? { ...d, storageStatus: 'SYNCED', syncedAt: at, updatedAt: at, ...(action.cloudFile ? { cloudFile: action.cloudFile } : {}) }
        : d));
    case 'document/upsert': {
      const i = data.documents.findIndex((d) => d.id === action.document.id);
      if (i === -1) return { ...data, documents: [...data.documents, action.document] };
      const documents = [...data.documents];
      documents[i] = action.document;
      return { ...data, documents };
    }
    case 'document/remove':
      if (!data.documents.some((d) => d.id === action.id)) return data;
      return { ...data, documents: data.documents.filter((d) => d.id !== action.id) };
    case 'docFolder/upsert': {
      const i = data.docFolders.findIndex((f) => f.id === action.folder.id);
      if (i === -1) return { ...data, docFolders: [...data.docFolders, action.folder] };
      const docFolders = [...data.docFolders];
      docFolders[i] = action.folder;
      return { ...data, docFolders };
    }
    case 'docFolder/remove':
      if (!data.docFolders.some((f) => f.id === action.id)) return data;
      return { ...data, docFolders: data.docFolders.filter((f) => f.id !== action.id) };
    case 'knowledge/restore':
      return { ...data, notes: action.notes, noteFolders: action.noteFolders, docFolders: action.docFolders, documents: action.documents };

    // ----- Event categories -----
    case 'eventCategory/add':
      if (data.eventCategories.some((c) => c.id === action.category.id)) return data;
      return { ...data, eventCategories: [...data.eventCategories, action.category] };
    case 'eventCategory/update':
      return { ...data, eventCategories: byId(data.eventCategories, action.id, (c) => ({ ...c, ...clean(action.patch) })) };
    case 'eventCategory/delete':
      if (data.eventCategories.filter((c) => !c.deletedAt).length <= 1) return data;
      return { ...data, eventCategories: byId(data.eventCategories, action.id, (c) => ({ ...c, deletedAt: at })) };
    case 'eventCategory/restore':
      return { ...data, eventCategories: byId(data.eventCategories, action.id, (c) => ({ ...c, deletedAt: undefined })) };
    case 'eventCategory/reorder': {
      const pos = new Map(action.ids.map((id, i) => [id, i]));
      return { ...data, eventCategories: data.eventCategories.map((c) => (pos.has(c.id) ? { ...c, order: pos.get(c.id)! } : c)) };
    }

    // ----- Internal calendar events -----
    case 'event/add':
      if (data.events.some((e) => e.id === action.event.id)) return data; // same id: already added
      if (!eventTimesValid(action.event) || findDuplicate(data.events, action.event)) return data; // invalid or exact duplicate
      return { ...data, events: [...data.events, action.event] };
    case 'event/update':
      return updateEvent(data, action.id, (e) => ({ ...e, ...clean(action.patch), updatedAt: at }));
    case 'event/move':
      return updateEvent(data, action.id, (e) => ({ ...e, start: action.start, end: action.end, allDay: action.allDay ?? e.allDay, updatedAt: at }));
    case 'event/delete':
      return updateEvent(data, action.id, (e) => ({ ...e, deletedAt: at, updatedAt: at }), false);
    case 'event/restore':
      return updateEvent(data, action.id, (e) => ({ ...e, deletedAt: undefined, updatedAt: at }), false);
    case 'event/purge': {
      if (!data.events.some((e) => e.id === action.id)) return data;
      // Exceptions of a deleted series go with it. Tasks and goals are never touched.
      return { ...data, events: data.events.filter((e) => e.id !== action.id && e.recurringEventId !== action.id) };
    }
    case 'event/skipOccurrence':
      return updateEvent(data, action.id, (e) => (e.recurrence
        ? { ...e, recurrence: { ...e.recurrence, exdates: [...new Set([...(e.recurrence.exdates ?? []), action.date])].sort() }, updatedAt: at }
        : e), false);
    case 'event/unskipOccurrence':
      return updateEvent(data, action.id, (e) => (e.recurrence
        ? { ...e, recurrence: { ...e.recurrence, exdates: (e.recurrence.exdates ?? []).filter((d) => d !== action.date) }, updatedAt: at }
        : e), false);
    case 'event/detachOccurrence': {
      const parent = data.events.find((e) => e.id === action.id);
      if (!parent?.recurrence || !eventTimesValid(action.event)) return data;
      const exception: CalendarEvent = { ...action.event, recurrence: undefined, recurringEventId: parent.id, originalStart: action.date };
      // Changing the same occurrence twice updates the existing exception instead of adding another.
      const existing = data.events.find((e) => e.recurringEventId === parent.id && e.originalStart === action.date && !e.deletedAt);
      const events = data.events.map((e) => (e.id === parent.id
        ? { ...e, recurrence: { ...parent.recurrence!, exdates: [...new Set([...(parent.recurrence!.exdates ?? []), action.date])].sort() }, updatedAt: at }
        : e.id === existing?.id ? { ...exception, id: existing.id, createdAt: existing.createdAt, updatedAt: at } : e));
      return { ...data, events: existing ? events : [...events, exception] };
    }

    // ----- External events (future sync; unique per provider + external id) -----
    case 'externalEvent/upsert': {
      const k = action.event;
      const i = data.externalEvents.findIndex((x) => x.source_provider === k.source_provider && x.external_event_id === k.external_event_id);
      if (i === -1) {
        if (data.externalEvents.some((x) => x.id === k.id)) return data;
        return { ...data, externalEvents: [...data.externalEvents, k] };
      }
      const next = [...data.externalEvents];
      next[i] = { ...k, id: next[i].id };
      return { ...data, externalEvents: next };
    }
    case 'externalEvent/applySync': {
      if (!action.upserts.length && !action.removeIds.length) return data;
      const remove = new Set(action.removeIds);
      const byKey = new Map(action.upserts.map((e) => [`${e.source_provider}|${e.external_event_id}`, e]));
      const next = data.externalEvents.filter((x) => !remove.has(x.id)).map((x) => {
        const k = `${x.source_provider}|${x.external_event_id}`;
        const u = byKey.get(k);
        if (!u) return x;
        byKey.delete(k);
        return { ...u, id: x.id };
      });
      return { ...data, externalEvents: [...next, ...byKey.values()] };
    }
    case 'externalEvent/remove':
      return { ...data, externalEvents: data.externalEvents.filter((x) => !(x.source_provider === action.source_provider && x.external_event_id === action.external_event_id)) };

    case 'data/restore':
      return action.data;

    default: {
      const never: never = action;
      void never;
      return data;
    }
  }
}

/** A goal may not sit inside itself, one of its own sub-goals, or a goal that does not exist. */
function badParent(goals: Goal[], id: string, parentId?: string | null): boolean {
  if (!parentId) return false;
  if (parentId === id || !goals.some((g) => g.id === parentId)) return true;
  return folderDescendants(goals, id).has(parentId);
}

/**
 * Repeating tasks: finishing one adds the next as a new task; reopening it takes
 * that next task away again, unless it was already changed. The new id comes from
 * the series and the date, so two devices finishing the same task make one repeat.
 */
function followRepeat(before: AppData, next: AppData, id: string, at: string, tz: string): AppData {
  const was = before.tasks.find((t) => t.id === id);
  const now = next.tasks.find((t) => t.id === id);
  if (!was || !now || was.completed === now.completed) return next;
  const src = now.completed ? now : was;
  if (!src.repeat || !src.dueDate) return next;
  const series = src.seriesId ?? src.id;
  if (now.completed) {
    const due = nextRepeat(src.repeat, src.dueDate, dayOf(at, tz));
    if (!due) return next;
    const newId = uuidV5(`task-repeat:${series}:${due}`);
    // An open repeat already exists (or this one was made before): never add a second.
    if (next.tasks.some((t) => t.id === newId || (t.id !== id && !t.completed && (t.seriesId ?? t.id) === series))) return next;
    const { completedAt: _c, status: _s, ...rest } = src;
    const repeat = { ...src.repeat, anchor: src.repeat.anchor ?? src.dueDate };
    const copy: Task = {
      ...rest, id: newId, seriesId: series, repeat, dueDate: due, completed: false, createdAt: at, updatedAt: at,
      ...(src.subtasks ? { subtasks: src.subtasks.map((s) => ({ ...s, done: false })) } : {}),
    };
    return { ...next, tasks: [...next.tasks, copy] };
  }
  const made = next.tasks.find((t) => t.id !== id && !t.completed && t.seriesId === series && t.createdAt === was.completedAt && t.updatedAt === t.createdAt);
  return made ? { ...next, tasks: next.tasks.filter((t) => t !== made) } : next;
}

/** All folders below `id` (not including it). */
export function folderDescendants(folders: { id: string; parentId?: string }[], id: string): Set<string> {
  const out = new Set<string>();
  const queue = [id];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const f of folders) if (f.parentId === cur && !out.has(f.id)) { out.add(f.id); queue.push(f.id); }
  }
  return out;
}

export function uniqueTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of tags.map((x) => x.trim()).filter(Boolean)) {
    const k = t.toLowerCase();
    if (!seen.has(k)) { seen.add(k); out.push(t); }
  }
  return out;
}

function updateDoc(data: AppData, id: string, fn: (d: LibraryDocument) => LibraryDocument): AppData {
  const current = data.documents.find((d) => d.id === id);
  if (!current) return data;
  const next = fn(current);
  if (next === current) return data;
  return { ...data, documents: data.documents.map((d) => (d.id === id ? next : d)) };
}

/** Update one internal event; rejects the change if it would leave invalid times (or, when checked, duplicate another event). */
function updateEvent(data: AppData, id: string, fn: (e: CalendarEvent) => CalendarEvent, check = true): AppData {
  const current = data.events.find((e) => e.id === id);
  if (!current) return data;
  const next = fn(current);
  if (next === current) return data;
  if (check && (!eventTimesValid(next) || findDuplicate(data.events, next))) return data;
  if (!next.categoryId) next.categoryId = FALLBACK_EVENT_CATEGORY_ID;
  return { ...data, events: data.events.map((e) => (e.id === id ? next : e)) };
}

function updateGoal(data: AppData, id: string, at: string, fn: (g: Goal) => Goal): AppData {
  let changed = false;
  const goals = data.goals.map((g) => {
    if (g.id !== id) return g;
    const next = fn(g);
    if (next === g) return g;
    changed = true;
    return { ...next, updatedAt: at };
  });
  return changed ? { ...data, goals } : data;
}

/** Put the listed milestones first, in that order; any others keep their relative order after them. */
function reorder(list: Milestone[], ids: string[]): Milestone[] {
  const pos = new Map(ids.map((id, i) => [id, i]));
  const listed = list.filter((m) => pos.has(m.id)).sort((a, b) => pos.get(a.id)! - pos.get(b.id)!);
  return [...listed, ...list.filter((m) => !pos.has(m.id))];
}

function applyTaskPatch<T extends { completed: boolean; completedAt?: string }>(
  task: T, patch: object, at: string,
): T {
  const p = patch as Partial<T>;
  const next = { ...task, ...clean(patch), updatedAt: at } as T;
  if (p.completed === true && !task.completed) next.completedAt = at;
  if (p.completed === false) next.completedAt = undefined;
  return next;
}

/** Drop keys that are absent and turn `null` ("clear this field") into undefined. */
function clean<T extends object>(patch: T): { [K in keyof T]: Exclude<T[K], null> } {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    out[k] = v === null ? undefined : v;
  }
  return out as { [K in keyof T]: Exclude<T[K], null> };
}
