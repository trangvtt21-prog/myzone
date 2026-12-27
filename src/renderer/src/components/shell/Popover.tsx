import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cx } from '../ui';

/** A button with a small panel under it. Closes on Escape, on a click outside, and when `children` calls close. */
export function Popover({ label, icon, badge, className, children }: { label: string; icon: ReactNode; badge?: number; className?: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); button.current?.focus(); } };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);
  return (
    <div className="popover-wrap" ref={box}>
      <button ref={button} type="button" className={cx('head-btn', open && 'active', className)} title={label} aria-label={badge ? `${label} (${badge})` : label} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {icon}{!!badge && <span className="head-badge" aria-hidden="true">{badge > 99 ? '99+' : badge}</span>}
      </button>
      {open && <div className="popover" role="dialog" aria-label={label}>{children(() => setOpen(false))}</div>}
    </div>
  );
}
