'use client';

/**
 * Where coffee can go from each station of the Process roadmap, by the process rules.
 * Hover (or focus, or tap on a tablet) a station: a glass popover grows out of it with the jobs you
 * can do there and the next station. A job either opens its own screen right here (intake for now,
 * the other steps follow one by one) or the page where that step is done today.
 */
import { useRef, useState, type ReactNode } from 'react';

export type StageKey = 'intake' | 'transit' | 'store' | 'raw' | 'wet' | 'dry' | 'green' | 'rest' | 'cupping' | 'ready' | 'packed';

export interface Route {
  key: string;
  label: string;
  sub: string;
  icon: ReactNode;
  /** a screen that opens over the roadmap */
  screen?: 'intake-store' | 'intake-point';
  /** or the jobs of a step, done in a small sheet over the roadmap */
  job?: { stages: string[]; types: string[] };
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
export const ICON = {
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
    routes: [{ key: 'new', label: 'New intake', sub: 'Farmer, weigh, moisture, rate, pay', icon: ICON.plus, screen: 'intake-store' }],
    next: ['transit'],
    rule: 'Every lot is weighed, checked for moisture and paid or owed before it moves.',
  },
  transit: {
    routes: [{ key: 'delivery', label: 'Delivery', sub: 'Load the truck and send it to the store', icon: ICON.truck, job: { stages: ['intake'], types: ['dispatch'] }, href: '/procurement/transfers' }],
    next: ['store'],
    rule: 'What waits at the collection points goes on a delivery to the store.',
  },
  store: {
    routes: [
      { key: 'receive', label: 'Receive', sub: 'Moisture, sacks, free place, place it', icon: ICON.scale, job: { stages: ['transit'], types: ['receive'] }, href: '/store/room' },
      { key: 'place', label: 'Put in a box', sub: 'Coffee that has no store place yet', icon: ICON.box, job: { stages: ['store'], types: ['put_away'] }, href: '/store/room' },
      { key: 'moisture', label: 'Moisture', sub: 'Checks on the store schedule', icon: ICON.drop, job: { stages: ['store'], types: ['moisture'] }, href: '/store/room' },
    ],
    next: ['raw'],
    rule: 'Check moisture first, then sacks, then a free place. Nothing moves on until it is in a store place.',
  },
  raw: {
    routes: [
      { key: 'plan', label: 'Plan milling', sub: 'The store sends a batch to the mill', icon: ICON.mill, job: { stages: ['raw'], types: ['mill_start'] }, href: '/milling' },
      { key: 'mrecv', label: 'Mill receive', sub: 'The mill weighs in what the store sent', icon: ICON.scale, job: { stages: ['dry', 'wet'], types: ['mill_receive'] }, href: '/milling' },
    ],
    next: ['wet', 'dry'],
    rule: 'Only from a store place. Red cherry goes to wet processing; dry cherry and parchment to milling.',
  },
  wet: {
    routes: [
      { key: 'mrecv', label: 'Mill receive', sub: 'Weigh in what the store sent', icon: ICON.scale, job: { stages: ['wet'], types: ['mill_receive'] }, href: '/milling' },
      { key: 'steps', label: 'Wet process', sub: 'Pulp, ferment, dry, moisture checks', icon: ICON.drop, job: { stages: ['wet'], types: ['process', 'check', 'finish'] }, href: '/milling' },
    ],
    next: ['dry'],
    rule: 'It goes to hulling once the moisture reading is in range.',
  },
  dry: {
    routes: [
      { key: 'mrecv', label: 'Mill receive', sub: 'Weigh in what the store sent', icon: ICON.scale, job: { stages: ['dry'], types: ['mill_receive'] }, href: '/milling' },
      { key: 'steps', label: 'Milling', sub: 'Moisture check, hull, grade 17 · 16 · 15', icon: ICON.mill, job: { stages: ['dry'], types: ['check', 'finish'] }, href: '/milling' },
    ],
    next: ['green'],
    rule: 'A yield more than 8 points off the expected goes to a manager.',
  },
  green: {
    routes: [
      { key: 'place', label: 'Put away', sub: 'Green coffee into a box', icon: ICON.box, job: { stages: ['green'], types: ['put_away'] }, href: '/store/room' },
      { key: 'roast', label: 'Roast', sub: 'From a store place, moisture fine', icon: ICON.flame, job: { stages: ['green'], types: ['roast'] }, href: '/roasting' },
    ],
    next: ['rest'],
    rule: 'Coffee marked re-dry is locked until a new reading is fine.',
  },
  rest: {
    routes: [{ key: 'sample', label: 'Cupping sample', sub: 'After the roast has rested', icon: ICON.cup, job: { stages: ['rest'], types: ['sample', 'put_away'] }, href: '/roasting' }],
    next: ['cupping'],
    rule: 'Roast loss more than 2.5 points off the usual goes to a manager.',
  },
  cupping: {
    routes: [{ key: 'score', label: 'Cupping score', sub: 'Final result for each roast', icon: ICON.cup, job: { stages: ['cupping'], types: ['final'] }, href: '/roasting/cupping' }],
    next: ['ready'],
    rule: 'A manager signs off the cupping result before it can be packed.',
  },
  ready: {
    routes: [{ key: 'pack', label: 'Grind & pack', sub: 'Bags and drip boxes, labels', icon: ICON.bag, job: { stages: ['ready'], types: ['pack'] }, href: '/workspace?stage=ready' }],
    next: ['packed'],
    rule: 'Drip bags are filter ground first; the grind is ticked before packing.',
  },
  packed: {
    routes: [{ key: 'sales', label: 'For sales', sub: 'Packs in stock by size and grind', icon: ICON.tag, href: '/dashboard' }],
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

