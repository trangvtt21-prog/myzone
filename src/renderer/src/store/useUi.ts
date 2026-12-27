import { create } from 'zustand';
import type { Task } from '@shared/types';

/** Windows of the shell that can be opened from anywhere. */
interface UiState {
  search: boolean;
  /** new task form with these values filled in */
  quickTask: Partial<Task> | null;
  set(patch: Partial<Pick<UiState, 'search' | 'quickTask'>>): void;
}
export const useUi = create<UiState>((set) => ({ search: false, quickTask: null, set: (patch) => set(patch) }));
