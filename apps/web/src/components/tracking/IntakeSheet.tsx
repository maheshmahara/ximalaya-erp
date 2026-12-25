'use client';

/**
 * Farmer intake as a full-screen sheet over the Process roadmap.
 * It grows out of the row that opened it and goes back into it when closed (same path both ways).
 * Inside runs the real field intake (offline outbox, scale, signature), in its light "apple" look.
 */
import Link from 'next/link';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

type Mode = 'store' | 'point';
const EASE = 'cubic-bezier(0.32, 0.72, 0, 1)'; // close to a critically damped spring, no overshoot

export function IntakeSheet({ mode: first, from, onClose, onSaved }: { mode: Mode; from: DOMRect | null; onClose: () => void; onSaved: () => void }) {
  const [mode, setMode] = useState<Mode>(first);
  const [toast, setToast] = useState<{ lot: string; direct: boolean } | null>(null);
  const [count, setCount] = useState(0);
  const sheet = useRef<HTMLDivElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const closing = useRef(false);
  const reduce = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // the transform that puts the sheet exactly over the row it came from
  const fromTransform = useCallback(() => {
    const el = sheet.current;
    if (!el || !from) return 'translateY(24px) scale(0.98)';
    const r = el.getBoundingClientRect();
    const sx = Math.max(from.width / r.width, 0.05);
    const sy = Math.max(from.height / r.height, 0.02);
    return `translate(${from.left - r.left}px, ${from.top - r.top}px) scale(${sx}, ${sy})`;
  }, [from]);

  useLayoutEffect(() => {
    const el = sheet.current;
    if (!el) return;
    if (reduce) {
      el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' });
    } else {
      el.animate(
        [
          { transform: fromTransform(), borderRadius: '14px', opacity: 0.6 },
          { transform: 'none', borderRadius: '28px', opacity: 1 },
        ],
        { duration: 480, easing: EASE },
      );
    }
    scrim.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: reduce ? 180 : 360, easing: 'ease-out', fill: 'both' });
  }, [fromTransform, reduce]);

  const close = useCallback(() => {
    const el = sheet.current;
    if (!el || closing.current) return;
    closing.current = true;
    scrim.current?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: reduce ? 160 : 320, easing: 'ease-in', fill: 'both' });
    const a = reduce
      ? el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, fill: 'both' })
      : el.animate(
          [
            { transform: 'none', borderRadius: '28px', opacity: 1 },
            { transform: fromTransform(), borderRadius: '14px', opacity: 0 },
          ],
          { duration: 380, easing: EASE, fill: 'both' },
        );
    a.onfinish = onClose;
  }, [fromTransform, onClose, reduce]);

  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.data?.type !== 'xi:intake-saved') return;
      setCount((n) => n + 1);
      setToast({ lot: e.data.lot, direct: e.data.mode === 'FARMER_TO_STORE' });
      onSaved();
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('message', on);
    window.addEventListener('keydown', esc);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('message', on);
      window.removeEventListener('keydown', esc);
      document.body.style.overflow = prev;
    };
  }, [close, onSaved]);

  return (
    <div className="fixed inset-0 z-[70]" role="dialog" aria-modal="true" aria-label="Farmer intake">
      <div ref={scrim} className="absolute inset-0 bg-black/30 backdrop-blur-[6px]" onClick={close} />
      <div ref={sheet} className="apple-sheet absolute inset-2 flex flex-col overflow-hidden rounded-[28px] sm:inset-4 lg:inset-x-[max(1rem,calc((100vw-1100px)/2))] lg:inset-y-4">
        {/* translucent bar: where am I, change where, get out */}
        <header className="apple-bar relative z-10 flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
          <button type="button" onClick={close} aria-label="Close" className="apple-press grid h-9 w-9 place-items-center rounded-full bg-black/[0.06] text-[17px] text-[#1d1d1f]">
            ✕
          </button>
          <div className="min-w-0 flex-1">
            <div className="text-[12px] font-medium text-[#6e6e73]">Step 01 · Process roadmap</div>
            <h2 className="truncate text-[22px] font-semibold leading-tight tracking-[-0.02em] text-[#1d1d1f]">Farmer intake{count ? ` · ${count} saved` : ''}</h2>
          </div>
          <div role="tablist" aria-label="Where the farmer hands over the coffee" className="apple-seg relative flex rounded-[10px] bg-black/[0.06] p-[3px]">
            <span aria-hidden className="apple-seg-thumb absolute bottom-[3px] top-[3px] rounded-[8px] bg-white shadow-sm" style={{ left: mode === 'store' ? 3 : '50%', width: 'calc(50% - 3px)' }} />
            {(
              [
                ['store', 'Store desk'],
                ['point', 'Collection point'],
              ] as const
            ).map(([k, l]) => (
              <button key={k} type="button" role="tab" aria-selected={mode === k} onClick={() => setMode(k)} className={`relative z-10 min-h-9 min-w-[124px] rounded-[8px] px-3 text-[13px] font-medium transition-colors ${mode === k ? 'text-[#1d1d1f]' : 'text-[#6e6e73]'}`}>
                {l}
              </button>
            ))}
          </div>
          <Link href={`/intake/mobile`} className="hidden text-[13px] font-medium text-[#0a66c2] sm:block">
            Open full page
          </Link>
        </header>
        <iframe key={mode} title="Field intake" src={`/intake/embed?mode=${mode}&theme=apple`} className="min-h-0 w-full flex-1 border-0 bg-[#f2f2f7]" allow="serial; geolocation; camera" />
        {toast && (
          <div role="status" className="apple-toast absolute inset-x-3 bottom-3 z-20 mx-auto flex max-w-xl flex-wrap items-center gap-3 rounded-[18px] px-4 py-3 sm:bottom-5">
            <span className="grid h-8 w-8 place-items-center rounded-full bg-[#34c759] text-white" aria-hidden>
              ✓
            </span>
            <span className="min-w-0 flex-1 text-[14px] text-[#1d1d1f]">
              <b className="font-semibold">{toast.lot}</b> saved.{' '}
              <span className="text-[#6e6e73]">{toast.direct ? 'Next: weigh it in and put it in a box.' : 'It waits for the truck on the delivery schedule.'}</span>
            </span>
            <Link href={toast.direct ? '/workspace?stage=transit' : '/workspace?stage=intake'} className="apple-press rounded-full bg-[#1d1d1f] px-4 py-2 text-[13px] font-semibold text-white">
              {toast.direct ? 'Put in a box' : 'Plan the truck'}
            </Link>
            <button type="button" onClick={() => setToast(null)} aria-label="Hide" className="text-[13px] text-[#6e6e73]">
              Later
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
