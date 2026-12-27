import { Check, X } from 'lucide-react';
import {
  useEffect, useId, useRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { PASTEL_COLORS } from '@shared/schema';
import type { PastelColor } from '@shared/types';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');
export const tint = (c?: string) => (c ? `tint-${c}` : '');

// ---------- Buttons ----------
type Variant = 'primary' | 'soft' | 'ghost' | 'outline' | 'danger';
export function Button({ variant = 'primary', size, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'lg' }) {
  return <button type="button" className={cx('btn', `btn-${variant}`, size && `btn-${size}`, className)} {...rest} />;
}

export function IconButton({ label, className, active, danger, small, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean; danger?: boolean; small?: boolean }) {
  return (
    <button type="button" aria-label={label} title={label} className={cx('icon-btn', active && 'active', danger && 'danger', small && 'sm', className)} {...rest}>
      {children}
    </button>
  );
}

// ---------- Card ----------
export function Card({ children, className, color, hoverable, tinted, ...rest }: { children: ReactNode; className?: string; color?: PastelColor; hoverable?: boolean; tinted?: boolean } & React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cx('card', tint(color), hoverable && 'hoverable', tinted && 'tinted', className)} {...rest}>{children}</div>;
}

// ---------- Checkbox ----------
export function CheckButton({ checked, onChange, label, round, large, color }: { checked: boolean; onChange: () => void; label: string; round?: boolean; large?: boolean; color?: PastelColor }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      title={label}
      onClick={onChange}
      className={cx('check', checked && 'checked', round && 'round', large && 'lg', tint(color))}
      style={checked && color ? { background: `var(--c-${color})` } : undefined}
    >
      <Check size={large ? 22 : 15} strokeWidth={3.2} />
    </button>
  );
}

// ---------- Switch ----------
export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="switch" title={label}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-label={label} />
      <span className="track" />
    </label>
  );
}

// ---------- Progress ----------
/** `star` ends the bar in a small glowing star; it follows the same value. */
export function ProgressBar({ value, color, small, star }: { value: number; color?: PastelColor; small?: boolean; star?: boolean }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <div className={cx('progress', small && 'sm', star && 'with-star', tint(color))} role="progressbar" aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={100}>
      <span style={{ width: `${v}%` }} />
    </div>
  );
}

/** `orbit` adds a faint dotted track inside the ring. */
export function ProgressRing({ value, size = 64, stroke = 8, orbit, children }: { value: number; size?: number; stroke?: number; orbit?: boolean; children?: ReactNode }) {
  const id = useId();
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, value));
  return (
    <div className="ring" style={{ width: size, height: size }} role="progressbar" aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={100}>
      <svg width={size} height={size}>
        <defs><linearGradient id={id} x1="1" y1="0" x2="0" y2="1"><stop stopColor="var(--grad-b)" /><stop offset="0.45" stopColor="var(--grad-m)" /><stop offset="1" stopColor="var(--grad-a)" /></linearGradient></defs>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--ring-track)" strokeWidth={stroke} />
        {orbit && <circle className="ring-orbit" cx={size / 2} cy={size / 2} r={r - stroke / 2 - 5} />}
        <circle className="ring-value" cx={size / 2} cy={size / 2} r={r} fill="none" stroke={v > 0 ? `url(#${id})` : 'none'} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c - (v / 100) * c} />
      </svg>
      <div className="ring-label" style={{ fontSize: size / 4.4 }}>{children ?? `${Math.round(v)}%`}</div>
    </div>
  );
}

// ---------- Modal ----------
export function Modal({ open, onClose, title, children, footer, small }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; small?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  // Pages with a live countdown re-render every second and pass a new onClose each time. Keep the
  // latest one here, so focus moves only when the dialog opens or closes, never while someone types.
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current(); };
    document.addEventListener('keydown', onKey);
    const focus = setTimeout(() => {
      if (ref.current?.contains(document.activeElement)) return; // already in a field
      ref.current?.querySelector<HTMLElement>('input, textarea, select, button.btn-primary')?.focus();
    }, 30);
    return () => { clearTimeout(focus); document.removeEventListener('keydown', onKey); prev?.focus?.(); };
  }, [open]);
  if (!open) return null;
  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={cx('modal', small && 'sm')} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined} ref={ref}>
        <div className="modal-header">
          <h2>{title}</h2>
          <IconButton label="Close" onClick={onClose}><X size={18} /></IconButton>
        </div>
        {children}
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function ConfirmDialog({ open, title, message, confirmLabel = 'Delete', onConfirm, onCancel }: { open: boolean; title: string; message: ReactNode; confirmLabel?: string; onConfirm: () => void; onCancel: () => void }) {
  return (
    <Modal open={open} onClose={onCancel} title={title} small footer={<>
      <Button variant="ghost" onClick={onCancel}>Cancel</Button>
      <Button variant="danger" onClick={onConfirm}>{confirmLabel}</Button>
    </>}>
      <p className="soft">{message}</p>
    </Modal>
  );
}

// ---------- Form bits ----------
export function Field({ label, children, className, htmlFor }: { label: string; children: ReactNode; className?: string; htmlFor?: string }) {
  return (
    <div className={cx('field', className)}>
      <label htmlFor={htmlFor}>{label}</label>
      {children}
    </div>
  );
}

export function TextInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input className="input" {...props} />;
}

/** The stored keys are plain; people see these names. */
const COLOR_NAME: Record<PastelColor, string> = { pink: 'Cosmic purple', lavender: 'Moonlight', blue: 'Nebula blue', mint: 'Planet teal', cream: 'Starlight gold', peach: 'Dawn rose' };

export function ColorPicker({ value, onChange }: { value: PastelColor; onChange: (c: PastelColor) => void }) {
  return (
    <div className="color-picker" role="radiogroup" aria-label="Color">
      {PASTEL_COLORS.map((c) => (
        <button key={c} type="button" role="radio" aria-checked={value === c} aria-label={COLOR_NAME[c]} title={COLOR_NAME[c]}
          className={cx('swatch', tint(c), value === c && 'active')} onClick={() => onChange(c)} />
      ))}
    </div>
  );
}

export const EMOJIS = ['🌟', '🌙', '🪐', '🚀', '🌍', '🔭', '✨', '🎯', '📚', '💪', '🧘', '💧', '🏃', '✍️', '🎨', '💼', '💰', '🌱', '🍎', '😴', '🎵', '✈️', '🏠', '❤️', '☕', '🧠', '🙏', '👪', '🗣️', '🎓'];

export function EmojiPicker({ value, onChange }: { value?: string; onChange: (e: string) => void }) {
  return (
    <div className="emoji-picker">
      {EMOJIS.map((e) => (
        <button key={e} type="button" className={cx(value === e && 'active')} onClick={() => onChange(e)} aria-label={`Emoji ${e}`}>{e}</button>
      ))}
    </div>
  );
}

export function Segmented<T extends string>({ options, value, onChange, label }: { options: { value: T; label: ReactNode }[]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div className="segmented" role="tablist" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="tab" aria-selected={value === o.value} className={cx(value === o.value && 'active')} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ---------- Empty state ----------
export function EmptyState({ art, title, text, action, compact }: { art: ReactNode; title: string; text?: string; action?: ReactNode; compact?: boolean }) {
  return (
    <div className={cx('empty', compact && 'compact')}>
      {art}
      <h3>{title}</h3>
      {text && <p>{text}</p>}
      {action}
    </div>
  );
}
