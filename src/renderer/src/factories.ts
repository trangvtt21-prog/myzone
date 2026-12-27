// Builders for new items (ids + timestamps are created here so the optimistic
// renderer copy and the main-process copy are identical).
import { nanoid } from 'nanoid';
import { FALLBACK_GOAL_CATEGORY_ID } from '@shared/defaults';
import type { Category, Goal, GoalCategory, Habit, Milestone, Note, Task } from '@shared/types';

const nowIso = () => new Date().toISOString();

export function newGoal(input: Partial<Goal> & Pick<Goal, 'title' | 'startDate' | 'deadline'>): Goal {
  const t = nowIso();
  return {
    id: nanoid(),
    color: 'pink',
    categoryId: FALLBACK_GOAL_CATEGORY_ID,
    priority: 'medium',
    order: Date.now(),
    progressMode: 'milestones',
    manualProgress: 0,
    milestones: [],
    status: 'active',
    pinnedToWidget: true,
    createdAt: t,
    updatedAt: t,
    ...input,
  };
}

export function newTask(input: Partial<Task> & Pick<Task, 'title' | 'categoryId' | 'order'>): Task {
  const t = nowIso();
  return { id: nanoid(), priority: 'medium', completed: false, createdAt: t, updatedAt: t, ...input };
}

export function newHabit(input: Partial<Habit> & Pick<Habit, 'name'>): Habit {
  return { id: nanoid(), color: 'mint', schedule: { type: 'daily' }, checkIns: [], archived: false, createdAt: nowIso(), ...input };
}

export function newNote(input: Partial<Note> = {}): Note {
  const t = nowIso();
  return { id: nanoid(), title: '', content: '', color: 'cream', pinned: false, createdAt: t, updatedAt: t, ...input };
}

export function newCategory(input: Partial<Category> & Pick<Category, 'name'>): Category {
  return { id: nanoid(), color: 'lavender', ...input };
}

export function newGoalCategory(input: Partial<GoalCategory> & Pick<GoalCategory, 'name' | 'order'>): GoalCategory {
  return { id: nanoid(), color: 'lavender', createdAt: nowIso(), ...input };
}

export function newMilestone(input: Partial<Milestone> & Pick<Milestone, 'title'>): Milestone {
  return { id: nanoid(), done: false, weight: 1, ...input };
}

export const newId = () => nanoid();
