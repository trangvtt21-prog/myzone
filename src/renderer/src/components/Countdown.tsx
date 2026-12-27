import { timeLeft } from '@shared/logic/countdowns';
import type { Goal } from '@shared/types';
import { useNow } from '../hooks/useNow';
import { cx, tint } from './ui';

const pad = (n: number) => String(n).padStart(2, '0');

/** Days, hours, minutes and seconds until a moment, ticking every second. */
export function TimeLeft({ target, color, size = 'md', showSeconds = true, past = 'Time is up' }: { target: string; color?: string; size?: 'md' | 'lg' | 'compact'; showSeconds?: boolean; past?: string }) {
  const left = timeLeft(target, useNow());
  if (left.done) return <span className="chip tint-cream">{past}</span>;
  const spoken = `${left.days} days ${left.hours} hours ${left.minutes} minutes left`;
  if (size === 'compact') {
    return <span className={cx('countdown compact', tint(color))} role="timer" aria-label={spoken}>{left.days}d {pad(left.hours)}h {pad(left.minutes)}m{showSeconds && <span className="cd-seconds"> {pad(left.seconds)}s</span>}</span>;
  }
  const units: [string, string][] = [[String(left.days), 'days'], [pad(left.hours), 'hours'], [pad(left.minutes), 'min']];
  if (showSeconds) units.push([pad(left.seconds), 'sec']);
  return (
    <div className={cx('countdown', size === 'lg' && 'lg', tint(color))} role="timer" aria-label={spoken}>
      {units.map(([n, label]) => <div className="cd-unit" key={label}><div className="cd-num">{n}</div><div className="cd-label">{label}</div></div>)}
    </div>
  );
}

export function Countdown({ goal, size = 'md', showSeconds = false }: { goal: Goal; size?: 'md' | 'lg' | 'compact'; showSeconds?: boolean }) {
  if (goal.status === 'completed') return <span className="chip tint-mint">Completed</span>;
  if (Date.parse(goal.deadline) <= Date.now()) return <span className="chip chip-danger">Deadline passed</span>;
  return <TimeLeft target={goal.deadline} color={goal.color} size={size} showSeconds={showSeconds} past="Deadline passed" />;
}
