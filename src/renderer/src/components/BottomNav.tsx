// Phone navigation: the four most used pages plus "More" for everything else.
// Only visible on narrow screens (see theme/mobile.css); the desktop keeps the sidebar.
import { MoreHorizontal, Settings as SettingsIcon, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { NAV } from './Layout';
import { cx } from './ui';

const PRIMARY = ['/', '/goals', '/tasks', '/calendar'];

export function BottomNav() {
  const [more, setMore] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => setMore(false), [pathname]);
  const main = PRIMARY.map((p) => NAV.find((n) => n.to === p)!);
  const rest = [...NAV.filter((n) => !PRIMARY.includes(n.to)), { to: '/settings', label: 'Settings', icon: SettingsIcon, end: false }];
  const moreActive = rest.some((n) => pathname.startsWith(n.to));

  return (
    <>
      <nav className="bottom-nav" aria-label="Main (mobile)">
        {main.map(({ to, label, icon: Icon, end }) => (
          <NavLink key={to} to={to} end={end} className={({ isActive }) => cx('bn-item', isActive && 'active')}>
            <Icon size={22} /><span>{label}</span>
          </NavLink>
        ))}
        <button type="button" className={cx('bn-item', (more || moreActive) && 'active')} aria-expanded={more} aria-controls="more-sheet" onClick={() => setMore((m) => !m)}>
          <MoreHorizontal size={22} /><span>More</span>
        </button>
      </nav>
      {more && (
        <div className="sheet-backdrop" onClick={() => setMore(false)}>
          <div id="more-sheet" className="sheet" role="dialog" aria-label="More pages" onClick={(e) => e.stopPropagation()}>
            <div className="row-between sheet-head">
              <strong>More</strong>
              <button type="button" className="icon-btn" aria-label="Close" onClick={() => setMore(false)}><X size={18} /></button>
            </div>
            <div className="sheet-grid">
              {rest.map(({ to, label, icon: Icon }) => (
                <NavLink key={to} to={to} className={({ isActive }) => cx('sheet-item', isActive && 'active')}>
                  <span className="sheet-icon"><Icon size={22} /></span><span>{label}</span>
                </NavLink>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
