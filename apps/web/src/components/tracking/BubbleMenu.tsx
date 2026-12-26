'use client';

/**
 * Hover a station: a round glass "To do" bubble pops out of it, and the station's branches pop out
 * of that bubble one after another (New intake, Delivery, Receive, Plan milling…), joined by thin
 * curved lines. Each branch shows how many jobs wait there. Tap the To do bubble for all of the
 * station's jobs, or a branch for just that job; it opens in a small sheet.
 */
import Link from 'next/link';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { RULES, type Route, type StageKey } from './routes';

const R_MAIN = 28; // To do bubble radius
const R_BR = 19; // branch bubble radius
const DIST = 80; // centre to centre

export function BubbleMenu({
  k,
  step,
  title,
  anchor,
  counts,
  total,
  nextTitles,
  here,
  onDetail,
  onTodo,
  onBranch,
  onScreen,
  onEnter,
  onLeave,
}: {
  k: StageKey;
  step: string;
  title: string;
  anchor: DOMRect;
  counts: Record<string, number>;
  total: number;
  nextTitles: string[];
  here: number;
  onDetail: () => void;
  onTodo: (from: DOMRect) => void;
  onBranch: (route: Route, from: DOMRect) => void;
  onScreen: (s: NonNullable<Route['screen']>, from: DOMRect) => void;
  onEnter: () => void;
  onLeave: () => void;
}) {
  const routes = RULES[k].routes;
  const ref = useRef<HTMLDivElement>(null);
  const [geo, setGeo] = useState<{ cx: number; cy: number; dir: 1 | -1; vdir: 1 | -1 } | null>(null);
  const [hot, setHot] = useState<string | null>(null);

  // the To do bubble grows out of the station; branches fan below it (above it on the lower row)
  useLayoutEffect(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cx = Math.max(DIST + R_BR, Math.min(vw - DIST - R_BR, anchor.width > 220 ? anchor.left + 150 : anchor.left + anchor.width / 2));
    const cy = anchor.top + Math.min(anchor.height, 120) / 2 - (anchor.height > 90 ? 22 : 0);
    const vdir: 1 | -1 = cy + DIST + R_BR + 60 < vh ? 1 : -1;
    setGeo({ cx, cy, dir: 1, vdir });
  }, [anchor]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onLeave();
    const out = (e: PointerEvent) => {
      const t = e.target as HTMLElement;
      if (!t.closest('[data-bubbles]') && !t.closest('[data-station]')) onLeave();
    };
    window.addEventListener('keydown', esc);
    window.addEventListener('pointerdown', out);
    return () => {
      window.removeEventListener('keydown', esc);
      window.removeEventListener('pointerdown', out);
    };
  }, [onLeave]);

  if (!geo) return <div ref={ref} />;
  const n = routes.length;
  const spread = n === 1 ? 0 : Math.min(150, 52 * (n - 1));
  const base = geo.vdir === 1 ? 90 : 270;
  const pts = routes.map((_, i) => {
    const deg = base + (n === 1 ? 0 : (spread / 2 - (spread / (n - 1)) * i) * geo.vdir);
    const a = (deg * Math.PI) / 180;
    return { x: geo.cx + Math.cos(a) * DIST, y: geo.cy + Math.sin(a) * DIST };
  });
  const HALO = DIST + R_BR + 26;
  const minX = geo.cx - HALO;
  const maxX = geo.cx + HALO;
  const minY = Math.min(geo.cy - R_MAIN - 56, ...pts.map((p) => p.y - R_BR - 20));
  const maxY = Math.max(geo.cy + R_MAIN + 56, ...pts.map((p) => p.y + R_BR + 36));
  const box = { left: minX, top: minY, width: maxX - minX, height: maxY - minY };
  const L = (x: number) => x - box.left;
  const T = (y: number) => y - box.top;

  return (
    <div
      ref={ref}
      data-bubbles
      role="menu"
      aria-label={`To do at ${title}`}
      onPointerEnter={onEnter}
      onPointerLeave={onLeave}
      className="bubble-zone fixed z-50"
      style={box}
    >
      <div
        aria-hidden
        className="bubble-halo"
        style={{ left: L(geo.cx) - HALO, top: T(geo.cy) - HALO, width: HALO * 2, height: HALO * 2 }}
      />
      {/* thin curved lines from the To do bubble to each branch */}
      <svg className="pointer-events-none absolute inset-0 overflow-visible" width={box.width} height={box.height} aria-hidden>
        {pts.map((p, i) => {
          return (
            <path
              key={i}
              className="bubble-line"
              style={{ animationDelay: `${60 + i * 50}ms` }}
              d={`M${L(geo.cx)},${T(geo.cy)} Q${L((geo.cx + p.x) / 2 + (p.y - geo.cy) * 0.18)},${T((geo.cy + p.y) / 2 - (p.x - geo.cx) * 0.18)} ${L(p.x)},${T(p.y)}`}
            />
          );
        })}
      </svg>

      {/* the To do bubble */}
      <button
        type="button"
        role="menuitem"
        onClick={(e) => onTodo(e.currentTarget.getBoundingClientRect())}
        className="bubble bubble-main"
        style={{ left: L(geo.cx) - R_MAIN, top: T(geo.cy) - R_MAIN, width: R_MAIN * 2, height: R_MAIN * 2 }}
        aria-label={`To do at ${title}: ${total} waiting`}
      >
        <span className="text-[8px] font-semibold uppercase tracking-[0.14em] text-[#6e6e73]">To do</span>
        <span className="text-[17px] font-semibold leading-none tabular-nums text-[#1d1d1f]">{total}</span>
        <span className="bubble-step">{step}</span>
      </button>
      <div className="bubble-caption" style={geo.vdir === 1 ? { left: L(geo.cx) - 90, bottom: box.height - (T(geo.cy) - R_MAIN - 8), width: 180 } : { left: L(geo.cx) - 90, top: T(geo.cy) + R_MAIN + 8, width: 180 }}>
        <span className="block text-[12px] font-semibold text-[#1d1d1f]">{title}</span>
        {nextTitles.length > 0 && <span className="block text-[11px] text-[#6e6e73]">then {nextTitles.join(' or ')}</span>}
        <button type="button" onClick={onDetail} className="mt-0.5 text-[11px] font-semibold text-[#0a66c2]">
          What&apos;s here{here ? ` · ${here}` : ''}
        </button>
      </div>

      {/* the branches */}
      {routes.map((r, i) => {
        const p = pts[i];
        const c = counts[r.key] ?? 0;
        const body = (
          <>
            <span className="bubble-ic">{r.icon}</span>
            {c > 0 && <span className="bubble-count">{c}</span>}
          </>
        );
        const style = { left: L(p.x) - R_BR, top: T(p.y) - R_BR, width: R_BR * 2, height: R_BR * 2, animationDelay: `${80 + i * 60}ms` };
        const cls = `bubble bubble-branch ${hot === r.key ? 'is-hot' : ''}`;
        const events = {
          onPointerEnter: () => setHot(r.key),
          onPointerLeave: () => setHot(null),
          onFocus: () => setHot(r.key),
          onBlur: () => setHot(null),
        };
        return (
          <div key={r.key}>
            {r.screen || r.job ? (
              <button
                type="button"
                role="menuitem"
                className={cls}
                style={style}
                aria-label={`${r.label}: ${r.sub}${c ? `, ${c} waiting` : ''}`}
                onClick={(e) => (r.screen ? onScreen(r.screen, e.currentTarget.getBoundingClientRect()) : onBranch(r, e.currentTarget.getBoundingClientRect()))}
                {...events}
              >
                {body}
              </button>
            ) : (
              <Link href={r.href ?? '/'} role="menuitem" className={cls} style={style} aria-label={`${r.label}: ${r.sub}`} {...events}>
                {body}
              </Link>
            )}
            <span className={`bubble-label ${hot === r.key ? 'is-hot' : ''}`} style={{ left: L(p.x) - 55, top: T(p.y) + R_BR + 3, width: 110, animationDelay: `${120 + i * 60}ms` }}>
              <span className="block text-[11px] font-semibold text-[#1d1d1f]">{r.label}</span>
              {hot === r.key && <span className="block text-[10px] leading-snug text-[#6e6e73]">{r.sub}</span>}
            </span>
          </div>
        );
      })}
    </div>
  );
}
