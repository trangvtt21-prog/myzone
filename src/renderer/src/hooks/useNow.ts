import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { dateKey } from '@shared/logic/dates';
import type { Ctx } from '@shared/logic/growth';
import { todayKeyIn } from '@shared/logic/tz';
import { useSettings } from '../store/useAppStore';

// One shared ticker for the whole window, aligned to the wall-clock second.
let now = Date.now();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;

function tick() {
  now = Date.now();
  listeners.forEach((l) => l());
  timer = setTimeout(tick, 1000 - (now % 1000) + 5);
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  if (!timer) timer = setTimeout(tick, 1000 - (Date.now() % 1000) + 5);
  return () => {
    listeners.delete(cb);
    if (!listeners.size && timer) { clearTimeout(timer); timer = null; }
  };
}

// After sleep/hibernate or when the window becomes visible, refresh at once.
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => { now = Date.now(); listeners.forEach((l) => l()); });
}

/** Current time in ms, re-rendering every second. */
export function useNow(): number {
  return useSyncExternalStore(subscribe, () => now);
}

/** Today's date key; re-renders only when the day changes (midnight rollover). */
export function useToday(): string {
  return useSyncExternalStore(subscribe, () => dateKey(now));
}

export function useInterval(fn: () => void, ms: number) {
  useEffect(() => {
    const id = setInterval(fn, ms);
    return () => clearInterval(id);
  }, [fn, ms]);
}

/** Today's date in the time zone chosen in Settings, with that zone: the "as of" for goal and growth calculations. */
export function useGrowthCtx(): Ctx {
  const tz = useSettings().calendar.timeZone;
  const today = useSyncExternalStore(subscribe, () => todayKeyIn(tz, now));
  return useMemo(() => ({ tz, today }), [tz, today]);
}
