import type { MonthRow } from '@shared/logic/growth';
import { monthName, shortMonth } from '../../lib/fmt';
import { CH, Lines } from '../charts';

/** Running total against the plan, both on the goal's own scale. */
export default function GoalPlanChart({ rows, unit, target }: { rows: MonthRow[]; unit: string; target: number }) {
  const hasPlan = rows.some((r) => r.cumulativePlanned !== null);
  return (
    <Lines height={220} unit={unit === '%' ? '%' : undefined} max={rows.some((r) => (r.cumulativeActual ?? 0) > target) ? undefined : target}
      data={rows.map((r) => ({ label: shortMonth(r.month), full: monthName(r.month), actual: r.cumulativeActual, planned: r.cumulativePlanned }))}
      series={[{ key: 'actual', name: 'Actual so far', color: CH.goal }, ...(hasPlan ? [{ key: 'planned', name: 'Planned so far', color: CH.plan, dashed: true }] : [])]} />
  );
}
