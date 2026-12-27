import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { Constellation, SkyLine } from '../../illustrations/cosmos';
import { useAppStore, useSettings } from '../../store/useAppStore';
import { cx } from '../ui';
import { NAV, SETTINGS_NAV, type NavEntry } from './nav';

const Item = ({ to, label, icon: Icon, end }: NavEntry) => (
  <NavLink to={to} end={end} className={({ isActive }) => cx('nav-item', isActive && 'active')} title={label}>
    <Icon size={18} strokeWidth={1.8} aria-hidden /><span className="nav-label">{label}</span>
  </NavLink>
);

export function Sidebar() {
  const settings = useSettings();
  const setSetting = useAppStore((s) => s.setSetting);
  const narrow = useMediaQuery('(max-width: 1000px)');
  const collapsed = narrow || settings.sidebarCollapsed;
  const label = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
  return (
    <nav className={cx('sidebar', collapsed && 'collapsed')} aria-label="Main">
      <div className="side-art" aria-hidden="true">
        <SkyLine art="chart" /><SkyLine art="phases" /><SkyLine art="armillary" /><SkyLine art="saturn" /><SkyLine art="compass" />
        <Constellation figure="lyra" /><Constellation figure="cygnus" className="low" />
      </div>
      <div className="side-nav">{NAV.map((n) => <Item key={n.to} {...n} />)}<Item {...SETTINGS_NAV} /></div>
      <div className="side-sky" aria-hidden="true">
        <p>Your universe.<br />Your goals.<br />Your progress.</p>
      </div>
      {!narrow && (
        <button type="button" className="nav-item side-toggle" title={label} aria-label={label} onClick={() => setSetting('sidebarCollapsed', !settings.sidebarCollapsed)}>
          {collapsed ? <PanelLeftOpen size={18} strokeWidth={1.8} /> : <PanelLeftClose size={18} strokeWidth={1.8} />}<span className="nav-label">Collapse</span>
        </button>
      )}
    </nav>
  );
}
