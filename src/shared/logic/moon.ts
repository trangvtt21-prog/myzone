const SYNODIC_DAYS = 29.530588853;
/** A known new moon: 2000-01-06 18:14 UTC. */
const NEW_MOON = Date.UTC(2000, 0, 6, 18, 14);
export const MOON_NAMES = ['New moon', 'Waxing crescent', 'First quarter', 'Waxing gibbous', 'Full moon', 'Waning gibbous', 'Last quarter', 'Waning crescent'];

/** The moon's phase on a date as an index into MOON_NAMES (mean lunar month, right to within a day). */
export function moonPhase(ms: number): number {
  const age = (((ms - NEW_MOON) / 86_400_000) % SYNODIC_DAYS + SYNODIC_DAYS) % SYNODIC_DAYS;
  return Math.round((age / SYNODIC_DAYS) * 8) % 8;
}
