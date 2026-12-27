import { Moon, MonitorSmartphone, Sun } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { SpaceBody, Constellation, Orbits } from '../../illustrations/cosmos';
import { useAppStore, useSettings } from '../../store/useAppStore';
import { Button, Field, Modal, cx } from '../ui';

export const THEME_CHOICES = [
  { value: 'dark', label: 'Cosmic Night', hint: 'Deep navy sky', icon: Moon },
  { value: 'light', label: 'Celestial Daylight', hint: 'Soft morning sky', icon: Sun },
  { value: 'system', label: 'Match my device', hint: 'Changes with it', icon: MonitorSmartphone },
] as const;

export function ThemeChoice() {
  const { theme } = useSettings();
  const setSetting = useAppStore((s) => s.setSetting);
  return (
    <div className="theme-choice" role="radiogroup" aria-label="Theme">
      {THEME_CHOICES.map(({ value, label, hint, icon: Icon }) => (
        <button key={value} type="button" role="radio" aria-checked={theme === value} className={cx('theme-card', `for-${value}`, theme === value && 'on')} onClick={() => setSetting('theme', value)}>
          <span className="theme-swatch" aria-hidden="true"><Icon size={18} /></span><strong>{label}</strong><small>{hint}</small>
        </button>
      ))}
    </div>
  );
}

/** First start: a name for the greeting, a theme, and one place to begin. Everything can be skipped and changed later. */
export function Onboarding() {
  const setSetting = useAppStore((s) => s.setSetting);
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const finish = (route?: string) => {
    if (name.trim()) void setSetting('displayName', name.trim().slice(0, 60));
    void setSetting('onboarded', true);
    if (route) navigate(route);
  };
  return (
    <Modal open onClose={() => finish()} title="Welcome to Myzone" footer={<><Button variant="ghost" onClick={() => finish()}>Look around first</Button><Button onClick={() => finish('/goals?new=1')}>Create my first goal</Button></>}>
      <div className="onboard-sky" aria-hidden="true"><Constellation figure="cassiopeia" /><Orbits /><SpaceBody body="planet" /></div>
      <div className="stack" style={{ gap: 16 }}>
        <p className="soft">Goals, tasks, habits, notes and your calendar in one quiet place. Everything is saved on this device. Cloud sync is off until you turn it on in Settings.</p>
        <Field label="What should Myzone call you? (optional)" htmlFor="ob-name"><input id="ob-name" className="input" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" /></Field>
        <div className="field"><span className="field-label">Choose your sky</span><ThemeChoice /></div>
      </div>
    </Modal>
  );
}
