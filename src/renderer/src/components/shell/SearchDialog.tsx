import { CalendarDays, CheckSquare, FileText, Hourglass, Repeat2, Search, StickyNote, Target, type LucideIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { searchAll, type SearchKind } from '@shared/logic/search';
import { matches } from '@shared/logic/text';
import { useData } from '../../store/useAppStore';
import { useUi } from '../../store/useUi';
import { cx } from '../ui';
import { NAV, SETTINGS_NAV } from './nav';

const KIND: Record<SearchKind, { icon: LucideIcon; label: string }> = {
  goal: { icon: Target, label: 'Goal' }, task: { icon: CheckSquare, label: 'Task' }, habit: { icon: Repeat2, label: 'Habit' }, note: { icon: StickyNote, label: 'Note' },
  event: { icon: CalendarDays, label: 'Event' }, countdown: { icon: Hourglass, label: 'Countdown' }, document: { icon: FileText, label: 'Document' },
};
interface Row { key: string; icon: LucideIcon; title: string; detail: string; label: string; route: string }

/** Ctrl+K: jump to a page or find anything by name, note text or tag. */
export function SearchDialog() {
  const ui = useUi();
  const data = useData();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const rows = useMemo<Row[]>(() => [
    ...[...NAV, SETTINGS_NAV].filter((n) => matches(n.label, q)).slice(0, q.trim() ? 3 : 11).map((n) => ({ key: n.to, icon: n.icon, title: n.label, detail: '', label: 'Page', route: n.to })),
    ...searchAll(data, q).map((h) => ({ key: `${h.kind}-${h.id}`, icon: KIND[h.kind].icon, title: h.title, detail: h.detail, label: KIND[h.kind].label, route: h.route })),
  ], [data, q]);
  useEffect(() => setAt(0), [q]);
  useEffect(() => { list.current?.children[at]?.scrollIntoView({ block: 'nearest' }); }, [at]);

  const close = () => ui.set({ search: false });
  const go = (r?: Row) => { if (r) { close(); navigate(r.route); } };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowDown') { e.preventDefault(); setAt((i) => Math.min(rows.length - 1, i + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((i) => Math.max(0, i - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); go(rows[at]); }
  };
  return createPortal(
    <div className="modal-backdrop search-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="search-dialog" role="dialog" aria-modal="true" aria-label="Search everything" onKeyDown={onKey}>
        <div className="search-line"><Search size={18} aria-hidden />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search goals, tasks, habits, notes, events and documents" aria-label="Search" role="combobox" aria-expanded="true" aria-controls="search-results" aria-activedescendant={rows[at] ? `sr-${at}` : undefined} />
          <kbd>Esc</kbd></div>
        {rows.length === 0 ? <p className="muted popover-empty">Nothing found for “{q}”.</p> : (
          <ul id="search-results" role="listbox" aria-label="Results" ref={list}>
            {rows.map((r, i) => (
              <li key={r.key} id={`sr-${i}`} role="option" aria-selected={i === at} className={cx('search-row', i === at && 'on')} onMouseMove={() => setAt(i)} onClick={() => go(r)}>
                <r.icon size={16} aria-hidden /><span className="grow truncate"><strong>{r.title}</strong>{r.detail && <small> {r.detail}</small>}</span><span className="muted">{r.label}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>, document.body);
}
