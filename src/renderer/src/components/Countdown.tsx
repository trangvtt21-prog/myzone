import type { Goal } from '@shared/types';
import { countdown } from '@shared/logic/goals';
import { useNow } from '../hooks/useNow';
import { cx, tint } from './ui';

const pad = (n: number) => String(n).padStart(2, '0');

/** Live countdown that re-renders every second. */
export function Countdown({ goal, size = 'md', showSeconds = false }: { goal: Goal; size?: 'md' | 'lg' | 'compact'; showSeconds?: boolean }) {
  const now = useNow();
  const cd = countdown(goal, now);

  if (cd.state === 'completed') return <span className="chip tint-lavender">🎉 Completed</span>;
  if (cd.state === 'overdue') return <span className="chip tint-pink" style={{ color: 'var(--danger)' }}>⏰ Deadline passed</span>;

  if (size === 'compact') {
    return (
      <span className={cx('countdown compact', tint(goal.color))} aria-label={`${cd.days} days ${cd.hours} hours ${cd.minutes} minutes left`}>
        {cd.days}d {pad(cd.hours)}h {pad(cd.minutes)}m{showSeconds && <span className="cd-seconds"> {pad(cd.seconds)}s</span>}
      </span>
    );
  }

  const units: [number, string][] = [[cd.days, 'days'], [cd.hours, 'hours'], [cd.minutes, 'mins']];
  if (showSeconds) units.push([cd.seconds, 'secs']);
  return (
    <div className={cx('countdown', size === 'lg' && 'lg', tint(goal.color))} aria-label={`${cd.days} days ${cd.hours} hours ${cd.minutes} minutes left`}>
      {units.map(([n, label]) => (
        <div className="cd-unit" key={label}>
          <div className={cx('cd-num', label === 'secs' && 'cd-seconds')}>{label === 'days' ? n : pad(n)}</div>
          <div className="cd-label">{label}</div>
        </div>
      ))}
    </div>
  );
}
