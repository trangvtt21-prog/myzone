import { Flag } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { dayOf } from '@shared/logic/growth';
import type { Goal, Milestone } from '@shared/types';
import { Emo } from '../components/Emo';
import { GoalsNav } from '../components/goals/GoalBits';
import { Card, CheckButton, EmptyState, Segmented, cx } from '../components/ui';
import { useGrowthCtx } from '../hooks/useNow';
import { CloudStarArt } from '../illustrations';
import { dayName } from '../lib/fmt';
import { useData, useDispatch } from '../store/useAppStore';

type Item = { g: Goal; m: Milestone };
type View = 'open' | 'done';

export function MilestonesPage() {
  const { goals, tasks } = useData();
  const dispatch = useDispatch();
  const ctx = useGrowthCtx();
  const [view, setView] = useState<View>('open');
  const all: Item[] = goals.filter((g) => !g.deletedAt && g.status !== 'archived').flatMap((g) => g.milestones.filter((m) => !m.deletedAt).map((m) => ({ g, m })));
  const open = all.filter((x) => !x.m.done).sort((a, b) => (a.m.dueDate ?? '9999').localeCompare(b.m.dueDate ?? '9999'));
  const done = all.filter((x) => x.m.done).sort((a, b) => (b.m.completedAt ?? '').localeCompare(a.m.completedAt ?? ''));
  const groups = view === 'done' ? [{ title: 'Reached', items: done }] : [
    { title: 'Past their date', items: open.filter((x) => x.m.dueDate && x.m.dueDate < ctx.today) },
    { title: 'Coming up', items: open.filter((x) => x.m.dueDate && x.m.dueDate >= ctx.today) },
    { title: 'Without a date', items: open.filter((x) => !x.m.dueDate) },
  ];
  return (
    <div className="page">
      <div className="page-header"><div><h1>Milestones <Emo e="🌼" /></h1><p>The steps along the way, from all of your goals.</p></div>
        <Segmented label="Milestones shown" value={view} onChange={setView} options={[{ value: 'open', label: `To reach (${open.length})` }, { value: 'done', label: `Reached (${done.length})` }]} /></div>
      <GoalsNav />
      {groups.every((x) => !x.items.length) ? <Card><EmptyState art={<CloudStarArt />} title={view === 'open' ? 'No open milestones' : 'No milestones reached yet'} text="Add milestones on a goal’s page to break it into steps." /></Card>
        : groups.filter((x) => x.items.length).map((gr) => (
          <Card key={gr.title}>
            <div className="card-title"><h2><Emo e="🚩" icon={Flag} tone="gold" />{' '}{gr.title}</h2><span className="muted">{gr.items.length}</span></div>
            <div className="list">
              {gr.items.map(({ g, m }) => {
                const own = tasks.filter((t) => t.goalId === g.id && t.milestoneId === m.id);
                return (
                  <div key={`${g.id}-${m.id}`} className={cx('list-item', m.done && 'done')}>
                    <CheckButton checked={m.done} color={g.color} label={m.done ? `Mark ${m.title} as not reached` : `Reach milestone ${m.title}`} onChange={() => dispatch({ type: 'goal/toggleMilestone', id: g.id, milestoneId: m.id })} />
                    <div className="grow"><div className="item-title">{m.title}</div><div className="item-meta"><Link to={`/goals/${g.id}`} className="goal-link">{g.title}</Link>{own.length > 0 && <span>· {own.filter((t) => t.completed).length}/{own.length} tasks</span>}{m.description && <span className="truncate" style={{ maxWidth: 260 }}>· {m.description}</span>}</div></div>
                    <span className={cx('muted', !m.done && m.dueDate && m.dueDate < ctx.today && 'overdue')} style={{ fontSize: 13 }}>{m.done ? (m.completedAt ? `Reached ${dayName(dayOf(m.completedAt, ctx.tz))}` : 'Date not recorded') : m.dueDate ? dayName(m.dueDate) : ''}</span>
                  </div>
                );
              })}
            </div>
          </Card>
        ))}
    </div>
  );
}
