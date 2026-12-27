import { create } from 'zustand';

interface ToastItem { id: number; message: string; actionLabel?: string; onAction?: () => void }
interface ToastState {
  toasts: ToastItem[];
  show(message: string, opts?: { actionLabel?: string; onAction?: () => void; duration?: number }): void;
  dismiss(id: number): void;
}

let next = 1;
export const useToasts = create<ToastState>((set, get) => ({
  toasts: [],
  show(message, opts = {}) {
    const id = next++;
    set({ toasts: [...get().toasts.slice(-2), { id, message, actionLabel: opts.actionLabel, onAction: opts.onAction }] });
    setTimeout(() => get().dismiss(id), opts.duration ?? 4500);
  },
  dismiss(id) {
    set({ toasts: get().toasts.filter((t) => t.id !== id) });
  },
}));

export const toast = (...args: Parameters<ToastState['show']>) => useToasts.getState().show(...args);

export function Toaster() {
  const { toasts, dismiss } = useToasts();
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="toast">
          <span>{t.message}</span>
          {t.actionLabel && (
            <button type="button" onClick={() => { t.onAction?.(); dismiss(t.id); }}>{t.actionLabel}</button>
          )}
        </div>
      ))}
    </div>
  );
}
