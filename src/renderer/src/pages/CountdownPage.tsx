import { Emo } from '../components/Emo';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDay } from '@shared/logic/dates';
import { activeGoals, countdown } from '@shared/logic/goals';
import { Countdown } from '../components/Countdown';
import { Button, Card, EmptyState, ProgressBar } from '../components/ui';
import { useNow } from '../hooks/useNow';
import { HourglassArt } from '../illustrations';
import { CarnationDeco } from '../illustrations/carnation';
import { useActivePalette } from '../hooks/useTheme';
import { useData } from '../store/useAppStore';
import { GoalFormModal } from './GoalsPage';

export function CountdownPage() {
  const { goals, tasks } = useData();
  const now = useNow();
  const carnation = useActivePalette() === 'classic';
  const [creating, setCreating] = useState(false);
  const list = activeGoals(goals);
  const [first, ...rest] = list;

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1>Countdown <Emo e="⏳" /></h1>
          <p>Every second counts — gently.</p>
        </div>
        <Button onClick={() => setCreating(true)}><Plus size={16} /> New goal</Button>
      </div>

      {!first ? (
        <Card><EmptyState art={<HourglassArt />} title="Nothing to count down to" text="Create a goal with a deadline to see it here." action={<Button onClick={() => setCreating(true)}><Plus size={16} /> Create a goal</Button>} /></Card>
      ) : (
        <div className="stack" style={{ gap: 18 }}>
          <Card color={first.color} tinted className="focus-card" data-goal-id={first.id}>
            {carnation && <CarnationDeco kind="corner" />}
            <div style={{ fontSize: 44 }}>{first.emoji ?? '🎯'}</div>
            <h2 style={{ fontSize: 24 }}><Link to={`/goals/${first.id}`} className="goal-link">{first.title}</Link></h2>
            <p className="muted">Deadline {formatDay(first.deadline, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })}</p>
            <Countdown goal={first} size="lg" showSeconds />
            <div style={{ width: 'min(480px, 100%)' }}>
              <ProgressBar value={countdown(first, now, tasks).progress} color={first.color} />
              <p className="muted" style={{ marginTop: 6, fontSize: 13 }}>{countdown(first, now, tasks).progress}% there</p>
            </div>
          </Card>
          {rest.length > 0 && (
            <div className="grid grid-auto">
              {rest.map((g) => (
                <Card key={g.id} color={g.color} hoverable className="stack" style={{ alignItems: 'center', textAlign: 'center' }} data-goal-id={g.id}>
                  <div style={{ fontSize: 30 }}>{g.emoji ?? '🎯'}</div>
                  <h3><Link to={`/goals/${g.id}`} className="goal-link">{g.title}</Link></h3>
                  <Countdown goal={g} showSeconds />
                  <div style={{ width: '100%' }}><ProgressBar value={countdown(g, now, tasks).progress} color={g.color} small /></div>
                  <span className="muted" style={{ fontSize: 12.5 }}>{formatDay(g.deadline)}</span>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}
      <GoalFormModal goal={null} open={creating} onClose={() => setCreating(false)} />
    </div>
  );
}
