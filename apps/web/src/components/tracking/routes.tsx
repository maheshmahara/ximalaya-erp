'use client';

/**
 * Where coffee can go from each station of the Process roadmap, by the process rules.
 * Hover (or focus, or tap on a tablet) a station: a glass popover grows out of it with the jobs you
 * can do there and the next station. A job either opens its own screen right here (intake for now,
 * the other steps follow one by one) or the page where that step is done today.
 */
import Link from 'next/link';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

export type StageKey = 'intake' | 'transit' | 'store' | 'raw' | 'wet' | 'dry' | 'green' | 'rest' | 'cupping' | 'ready' | 'packed';

export interface Route {
  key: string;
  label: string;
  sub: string;
  icon: ReactNode;
  /** a screen that opens over the roadmap */
  screen?: 'intake-store' | 'intake-point';
  /** or the page where the step is done */
  href?: string;
}
export interface StationRule {
  routes: Route[];
  next: StageKey[];
  rule: string;
}

const I = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
);
const ICON = {
  plus: <I d="M12 5v14M5 12h14" />,
  scale: <I d="M4 20h16M7 20l2-9h6l2 9M12 11V5M9 5h6" />,
  truck: <I d="M3 7h11v9H3zM14 10h4l3 3v3h-7M7 19a1.5 1.5 0 1 0 0-.01M17 19a1.5 1.5 0 1 0 0-.01" />,
  box: <I d="M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8" />,
  drop: <I d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z" />,
  mill: <I d="M12 3v18M5 8l7 4 7-4M5 16l7-4 7 4" />,
  flame: <I d="M12 3c1 4 5 5 5 10a5 5 0 0 1-10 0c0-3 2-4 2-6 1 1 2 2 3 2 0-2-1-4 0-6z" />,
  cup: <I d="M4 9h12v4a6 6 0 0 1-12 0zM16 10h2a2 2 0 0 1 0 4h-2M7 3v3M11 3v3" />,
  bag: <I d="M6 8h12l-1 12H7zM9 8V6a3 3 0 0 1 6 0v2" />,
  tag: <I d="M3 12V4h8l10 10-8 8zM7.5 7.5h.01" />,
};

export const RULES: Record<StageKey, StationRule> = {
  intake: {
    routes: [
      { key: 'desk', label: 'Farmer at the store desk', sub: 'Weigh, check, agree the rate, pay, then straight into a box', icon: ICON.scale, screen: 'intake-store' },
      { key: 'point', label: 'At a collection point', sub: 'Plot, signature, then it waits for the truck', icon: ICON.plus, screen: 'intake-point' },
      { key: 'truck', label: 'Plan the truck', sub: 'Send what waits at the points to the store', icon: ICON.truck, href: '/workspace?stage=intake' },
    ],
    next: ['transit', 'store'],
    rule: 'Every lot is weighed, checked for moisture and paid or owed before it moves.',
  },
  transit: {
    routes: [{ key: 'receive', label: 'Receive at the store', sub: 'Weigh each lot in and put it in a box', icon: ICON.scale, href: '/store/room' }],
    next: ['store'],
    rule: 'Arrival weight is checked against what left; a loss over 2 % goes to a manager.',
  },
  store: {
    routes: [{ key: 'place', label: 'Put in a box', sub: 'Best free place suggested', icon: ICON.box, href: '/store/room' }],
    next: ['raw'],
    rule: 'Nothing moves on until it is in a store place.',
  },
  raw: {
    routes: [
      { key: 'wet', label: 'Start wet processing', sub: 'Red cherry: wash or honey, then dry', icon: ICON.drop, href: '/workspace?stage=raw' },
      { key: 'dry', label: 'Start dry milling', sub: 'Dry cherry and parchment', icon: ICON.mill, href: '/workspace?stage=raw' },
    ],
    next: ['wet', 'dry'],
    rule: 'Only from a store place. Red cherry goes to wet processing; dry cherry and parchment to milling.',
  },
  wet: {
    routes: [{ key: 'check', label: 'Record a drying check', sub: 'Moisture until it is dry enough to mill', icon: ICON.drop, href: '/workspace?stage=wet' }],
    next: ['dry'],
    rule: 'It goes to milling once the moisture reading is in range.',
  },
  dry: {
    routes: [{ key: 'finish', label: 'Finish milling', sub: 'Weigh screens 17 · 16 · 15, rejects and husk', icon: ICON.mill, href: '/workspace?stage=dry' }],
    next: ['green'],
    rule: 'A yield more than 8 points off the expected goes to a manager.',
  },
  green: {
    routes: [
      { key: 'roast', label: 'Roast', sub: 'From a store place, moisture fine', icon: ICON.flame, href: '/workspace?stage=green' },
      { key: 'place', label: 'Put away', sub: 'New green coffee into a box', icon: ICON.box, href: '/store/room' },
    ],
    next: ['rest'],
    rule: 'Coffee marked re-dry is locked until a new reading is fine.',
  },
  rest: {
    routes: [{ key: 'sample', label: 'Take a cupping sample', sub: 'After the roast has rested', icon: ICON.cup, href: '/workspace?stage=rest' }],
    next: ['cupping'],
    rule: 'Roast loss more than 2.5 points off the usual goes to a manager.',
  },
  cupping: {
    routes: [{ key: 'score', label: 'Score the cups', sub: 'Fragrance to aftertaste, final score', icon: ICON.cup, href: '/roasting/cupping' }],
    next: ['ready'],
    rule: 'A manager signs off the cupping result before it can be packed.',
  },
  ready: {
    routes: [{ key: 'pack', label: 'Grind and pack', sub: 'Bags and drip boxes, labels', icon: ICON.bag, href: '/workspace?stage=ready' }],
    next: ['packed'],
    rule: 'Drip bags are filter ground first; the grind is ticked before packing.',
  },
  packed: {
    routes: [{ key: 'sales', label: 'Ready for sales', sub: 'Packs in stock by size and grind', icon: ICON.tag, href: '/dashboard' }],
    next: [],
    rule: 'Sales takes the oldest best-before first.',
  },
};

/** Opens on hover after a short pause, stays while the pointer is on the station or the popover. */
export function useHoverPopover() {
  const [open, setOpen] = useState<StageKey | null>(null);
  const t = useRef<number | null>(null);
  const clear = () => {
    if (t.current) window.clearTimeout(t.current);
    t.current = null;
  };
  return {
    open,
    show: (k: StageKey, delay = 120) => {
      clear();
      t.current = window.setTimeout(() => setOpen(k), delay);
    },
    hide: (delay = 180) => {
      clear();
      t.current = window.setTimeout(() => setOpen(null), delay);
    },
    keep: clear,
    close: () => {
      clear();
      setOpen(null);
    },
  };
}

export function RoutePopover({
  k,
  title,
  titles,
  anchor,
  onScreen,
  onEnter,
  onLeave,
}: {
  k: StageKey;
  title: string;
  titles: Record<string, string>;
  anchor: DOMRect;
  onScreen: (s: NonNullable<Route['screen']>, from: DOMRect) => void;
  onEnter: () => void;
  onLeave: () => void;
}) {
  const r = RULES[k];
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; origin: string } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = anchor.left + anchor.width / 2 - w / 2;
    left = Math.max(12, Math.min(vw - w - 12, left));
    const below = anchor.bottom + 8;
    const top = below + h > vh - 12 ? Math.max(12, anchor.top - h - 8) : below;
    const ox = anchor.left + anchor.width / 2 - left;
    setPos({ left, top, origin: `${ox}px ${top < anchor.top ? h : 0}px` });
  }, [anchor]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onLeave();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onLeave]);
  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={`Where to go from ${title}`}
      onPointerEnter={onEnter}
      onPointerLeave={onLeave}
      className="apple-pop fixed z-50 w-[340px] rounded-[22px] p-2"
      style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999, transformOrigin: pos?.origin }}
    >
      <div className="px-3 pb-1.5 pt-2">
        <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#6e6e73]">Where to go</div>
        <div className="text-[17px] font-semibold tracking-[-0.01em] text-[#1d1d1f]">{title}</div>
      </div>
      <ul className="space-y-0.5">
        {r.routes.map((x) => {
          const body = (
            <>
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#1d1d1f] text-white">{x.icon}</span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-medium leading-tight text-[#1d1d1f]">{x.label}</span>
                <span className="block truncate text-[12px] leading-snug text-[#6e6e73]">{x.sub}</span>
              </span>
              <span className="text-[#c7c7cc]" aria-hidden>
                ›
              </span>
            </>
          );
          const cls = 'apple-row flex min-h-[52px] w-full items-center gap-3 rounded-[14px] px-2.5 py-2 text-left';
          return (
            <li key={x.key}>
              {x.screen ? (
                <button type="button" className={cls} onClick={(e) => onScreen(x.screen!, (e.currentTarget as HTMLElement).getBoundingClientRect())}>
                  {body}
                </button>
              ) : (
                <Link href={x.href!} className={cls}>
                  {body}
                </Link>
              )}
            </li>
          );
        })}
      </ul>
      <div className="mx-2 mt-1.5 rounded-[14px] bg-black/[0.04] px-3 py-2.5">
        <div className="text-[12px] leading-snug text-[#3a3a3c]">{r.rule}</div>
        {r.next.length > 0 && (
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[12px] text-[#6e6e73]">
            Next
            {r.next.map((n) => (
              <span key={n} className="rounded-full bg-white px-2 py-0.5 font-medium text-[#1d1d1f] shadow-sm">
                {titles[n] ?? n}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
