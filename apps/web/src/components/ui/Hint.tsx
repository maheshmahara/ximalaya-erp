'use client';

/**
 * A guide that stays out of the way: a small ⓘ that shows its text while the mouse is over it,
 * or while a finger presses and holds it (it hides again when the finger lifts). Keyboard focus shows it too.
 */
import { useRef, useState, type ReactNode } from 'react';

export default function Hint({ children, label = 'How this works', align = 'left', className = '' }: { children: ReactNode; label?: string; align?: 'left' | 'right'; className?: string }) {
  const [open, setOpen] = useState(false);
  const timer = useRef<number | null>(null);
  const stop = () => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
  };
  return (
    <span className={`xi-hint relative inline-flex align-middle ${className}`}>
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        onPointerEnter={(e) => e.pointerType === 'mouse' && setOpen(true)}
        onPointerLeave={(e) => {
          stop();
          if (e.pointerType === 'mouse' || open) setOpen(false);
        }}
        onPointerDown={(e) => {
          if (e.pointerType === 'mouse') return;
          stop();
          timer.current = window.setTimeout(() => setOpen(true), 250); // press and hold
        }}
        onPointerUp={(e) => {
          if (e.pointerType === 'mouse') return;
          stop();
          setOpen(false);
        }}
        onPointerCancel={() => {
          stop();
          setOpen(false);
        }}
        onContextMenu={(e) => e.preventDefault()}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        className="grid h-7 w-7 select-none place-items-center rounded-full border border-current/30 text-xs font-semibold opacity-60 [-webkit-touch-callout:none] hover:opacity-100"
        style={{ touchAction: 'none' }}
      >
        i
      </button>
      {open && (
        <span
          role="tooltip"
          className={`absolute top-8 z-50 w-72 max-w-[80vw] rounded-xl bg-[#1e1d21] px-3 py-2 text-left text-xs font-normal leading-relaxed text-white shadow-xl ${align === 'right' ? 'right-0' : 'left-0'}`}
        >
          {children}
        </span>
      )}
    </span>
  );
}
