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
  /** or the jobs of a step, done in a small sheet over the roadmap */
  job?: { stage: string; types: string[] };
  /** the page where the step is done in full */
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
      { key: 'truck', label: 'Plan the truck', sub: 'Send what waits at the points to the store', icon: ICON.truck, job: { stage: 'intake', types: ['dispatch'] }, href: '/procurement/transfers' },
    ],
    next: ['transit', 'store'],
    rule: 'Every lot is weighed, checked for moisture and paid or owed before it moves.',
  },
  transit: {
    routes: [{ key: 'receive', label: 'Receive at the store', sub: 'Weigh each lot in and put it in a box', icon: ICON.scale, job: { stage: 'transit', types: ['receive'] }, href: '/store/room' }],
    next: ['store'],
    rule: 'Arrival weight is checked against what left; a loss over 2 % goes to a manager.',
  },
  store: {
    routes: [{ key: 'place', label: 'Put in a box', sub: 'Best free place suggested', icon: ICON.box, job: { stage: 'store', types: ['put_away'] }, href: '/store/room' }],
    next: ['raw'],
    rule: 'Nothing moves on until it is in a store place.',
  },
  raw: {
    routes: [
      { key: 'wet', label: 'Start wet processing', sub: 'Red cherry: wash or honey, then dry', icon: ICON.drop, job: { stage: 'raw', types: ['mill_start'] }, href: '/milling' },
      { key: 'dry', label: 'Start dry milling', sub: 'Dry cherry and parchment', icon: ICON.mill, job: { stage: 'raw', types: ['mill_start'] }, href: '/milling' },
    ],
    next: ['wet', 'dry'],
    rule: 'Only from a store place. Red cherry goes to wet processing; dry cherry and parchment to milling.',
  },
  wet: {
    routes: [{ key: 'check', label: 'Pulp, ferment and dry', sub: 'Process steps and moisture checks until dry', icon: ICON.drop, job: { stage: 'wet', types: ['process', 'check', 'finish'] }, href: '/milling' }],
    next: ['dry'],
    rule: 'It goes to milling once the moisture reading is in range.',
  },
  dry: {
    routes: [{ key: 'finish', label: 'Mill and grade', sub: 'Check, then weigh screens 17 · 16 · 15, rejects and husk', icon: ICON.mill, job: { stage: 'dry', types: ['check', 'finish'] }, href: '/milling' }],
    next: ['green'],
    rule: 'A yield more than 8 points off the expected goes to a manager.',
  },
  green: {
    routes: [
      { key: 'roast', label: 'Roast', sub: 'From a store place, moisture fine', icon: ICON.flame, job: { stage: 'green', types: ['roast'] }, href: '/roasting' },
      { key: 'place', label: 'Put away', sub: 'New green coffee into a box', icon: ICON.box, job: { stage: 'green', types: ['put_away'] }, href: '/store/room' },
    ],
    next: ['rest'],
    rule: 'Coffee marked re-dry is locked until a new reading is fine.',
  },
  rest: {
    routes: [{ key: 'sample', label: 'Take a cupping sample', sub: 'After the roast has rested', icon: ICON.cup, job: { stage: 'rest', types: ['sample', 'put_away'] }, href: '/roasting' }],
    next: ['cupping'],
    rule: 'Roast loss more than 2.5 points off the usual goes to a manager.',
  },
  cupping: {
    routes: [{ key: 'score', label: 'Final cupping score', sub: 'Record the result for each roast', icon: ICON.cup, job: { stage: 'cupping', types: ['final'] }, href: '/roasting/cupping' }],
    next: ['ready'],
    rule: 'A manager signs off the cupping result before it can be packed.',
  },
  ready: {
    routes: [{ key: 'pack', label: 'Grind and pack', sub: 'Bags and drip boxes, labels', icon: ICON.bag, job: { stage: 'ready', types: ['pack'] }, href: '/workspace?stage=ready' }],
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

const LIST = <I d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />;
const INFO = <I d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8h.01" />;

/**
 * The station's jobs as a frosted glass pill next to the station: one icon per job, a label
 * that slides out on hover or focus, "what's here", the next stations and the rule.
 * On touch screens (no hover) the labels show beside the icons all the time.
 */
export function RoutePopover({
  k,
  step,
  title,
  titles,
  steps,
  count,
  anchor,
  onScreen,
  onJob,
  onDetail,
  onNext,
  onEnter,
  onLeave,
}: {
  k: StageKey;
  step: string;
  title: string;
  titles: Record<string, string>;
  steps: Record<string, string>;
  count: number;
  anchor: DOMRect;
  onScreen: (s: NonNullable<Route['screen']>, from: DOMRect) => void;
  onJob: (job: NonNullable<Route['job']>, label: string, from: DOMRect) => void;
  onDetail: (from: DOMRect) => void;
  onNext: (k: StageKey) => void;
  onEnter: () => void;
  onLeave: () => void;
}) {
  const r = RULES[k];
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; side: 'right' | 'left' } | null>(null);
  const [tip, setTip] = useState<string | null>(null);
  const [touch, setTouch] = useState(false);
  useEffect(() => setTouch(window.matchMedia('(hover: none)').matches), []);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    // touch: the station is a wide row, so open just right of its badge
    const right = touch || anchor.right + 10 + w + 220 < vw;
    const left = touch ? Math.min(vw - w - 12, anchor.left + 76) : right ? anchor.right + 10 : Math.max(12, anchor.left - w - 10);
    const top = Math.max(12, Math.min(vh - h - 12, anchor.top + (touch ? 0 : anchor.height / 2 - 56)));
    setPos({ left, top, side: right ? 'right' : 'left' });
  }, [anchor, touch]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onLeave();
    // a tap or click anywhere else puts it away (a station opens its own)
    const out = (e: PointerEvent) => {
      const t = e.target as HTMLElement;
      if (!ref.current?.contains(t) && !t.closest('[data-station]')) onLeave();
    };
    window.addEventListener('keydown', esc);
    window.addEventListener('pointerdown', out);
    return () => {
      window.removeEventListener('keydown', esc);
      window.removeEventListener('pointerdown', out);
    };
  }, [onLeave]);

  const items: { key: string; icon: ReactNode; label: string; sub: string; dot?: boolean; run: (el: HTMLElement) => void; href?: string }[] = [
    ...r.routes.map((x) => ({
      key: x.key,
      icon: x.icon,
      label: x.label,
      sub: x.sub,
      href: x.screen || x.job ? undefined : x.href,
      run: (el: HTMLElement) => (x.screen ? onScreen(x.screen, el.getBoundingClientRect()) : x.job && onJob(x.job, x.label, el.getBoundingClientRect())),
    })),
  ];
  // a plain render function (not a component), so hovering does not remount the button under the pointer
  const btn = (it: (typeof items)[number], big = false) => {
    const inner = (
      <>
        <span className={`glass-ic ${big ? 'glass-ic-accent' : ''}`}>{it.icon}</span>
        {it.dot && <span className="glass-dot" aria-hidden />}
        {touch && (
          <span className="min-w-0 flex-1 pr-2 text-left">
            <span className="block truncate text-[14px] font-medium text-white">{it.label}</span>
            <span className="block truncate text-[11px] text-white/60">{it.sub}</span>
          </span>
        )}
      </>
    );
    const common = {
      className: `glass-btn ${touch ? 'glass-btn-wide' : ''}`,
      'aria-label': `${it.label}: ${it.sub}`,
      onPointerEnter: () => setTip(it.key),
      onPointerLeave: () => setTip((t) => (t === it.key ? null : t)),
      onFocus: () => setTip(it.key),
      onBlur: () => setTip((t) => (t === it.key ? null : t)),
    };
    return (
      <div key={it.key} className="relative">
        {it.href ? (
          <Link href={it.href} {...common}>
            {inner}
          </Link>
        ) : (
          <button type="button" {...common} onClick={(e) => it.run(e.currentTarget)}>
            {inner}
          </button>
        )}
        {!touch && tip === it.key && (
          <span role="tooltip" className={`glass-tip ${pos?.side === 'left' ? 'glass-tip-left' : ''}`}>
            <span className="block text-[13px] font-semibold text-white">{it.label}</span>
            <span className="block text-[11px] text-white/65">{it.sub}</span>
          </span>
        )}
      </div>
    );
  };

  const extra: (typeof items)[number][] = [
    { key: 'here', icon: LIST, label: count ? `What's here · ${count}` : "What's here", sub: count ? 'Every lot and batch in this step' : 'Nothing in this step right now', dot: count > 0, run: (el) => onDetail(el.getBoundingClientRect()) },
    ...r.next.map((n) => ({
      key: `next-${n}`,
      icon: <span className="text-[12px] font-bold tabular-nums">{steps[n]}</span>,
      label: `Next: ${titles[n] ?? n}`,
      sub: 'Show where to go from there',
      run: () => onNext(n),
    })),
    { key: 'rule', icon: INFO, label: 'Process rule', sub: r.rule, run: () => setTip((t) => (t === 'rule' ? null : 'rule')) },
  ];

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={`Where to go from ${title}`}
      onPointerEnter={onEnter}
      onPointerLeave={onLeave}
      className={`glass-pill fixed z-50 flex flex-col items-center gap-1.5 p-2 ${touch ? 'glass-pill-touch w-[280px] items-stretch' : 'w-[64px]'}`}
      style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999, transformOrigin: pos?.side === 'left' ? 'right top' : 'left top' }}
    >
      {/* the station itself, with its step number */}
      <div className={`relative flex items-center gap-2 ${touch ? 'px-1' : ''}`}>
        <span className="glass-ic glass-ic-accent text-[13px] font-bold tabular-nums" title={title}>
          {step}
        </span>
        <span className="glass-chev" aria-hidden>
          ›
        </span>
        {touch && <span className="text-[15px] font-semibold text-white">{title}</span>}
      </div>
      <span className="glass-sep" aria-hidden />
      {items.map((it) => btn(it))}
      <span className="glass-sep" aria-hidden />
      {extra.map((it) => btn(it))}
    </div>
  );
}
