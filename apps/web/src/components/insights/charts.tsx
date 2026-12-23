'use client';

/**
 * Charts for the master dashboard and analytics, drawn for the dark glass surface.
 * One measure per chart (one axis), history as a solid 2px line, forecast dashed in the same hue,
 * an 80 % band behind it, a "today" rule, and a crosshair + tooltip on hover or touch.
 */
import { useMemo, useRef, useState } from 'react';

export interface Point {
  d: string;
  v: number;
  lo?: number;
  hi?: number;
}

const INK = '#ece7df';
const INK2 = 'rgba(236,231,223,0.62)';
const GRID = 'rgba(255,255,255,0.08)';

export const fmt = (v: number | null | undefined, unit = '') => {
  if (v == null || Number.isNaN(v)) return '—';
  const a = Math.abs(v);
  const s = a >= 100000 ? `${(v / 100000).toFixed(a >= 1000000 ? 1 : 2)} L` : a >= 1000 ? Math.round(v).toLocaleString('en-IN') : a >= 10 ? Math.round(v).toString() : (Math.round(v * 10) / 10).toString();
  return unit === 'रु' ? `रु ${s}` : unit ? `${s} ${unit}` : s;
};
const day = (iso: string) => new Date(iso + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

/** A tiny trend line: the last days, with a dot on today. */
export function Spark({ values, color = '#d49c3d', w = 120, h = 34 }: { values: number[]; color?: string; w?: number; h?: number }) {
  if (!values.length) return null;
  const max = Math.max(...values, 1);
  const pts = values.map((v, i) => [(i / Math.max(values.length - 1, 1)) * (w - 6) + 3, h - 4 - (v / max) * (h - 8)]);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
  const last = pts[pts.length - 1];
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width={w} height={h} aria-hidden className="overflow-visible">
      <path d={`${d} L${last[0]},${h - 2} L3,${h - 2} Z`} fill={color} opacity={0.14} />
      <path d={d} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={last[0]} cy={last[1]} r={3.2} fill={color} stroke="#1e1d21" strokeWidth={1.5} />
    </svg>
  );
}

/** History + forecast with its band. */
export function ForecastChart({
  history,
  forecast,
  unit,
  color = '#d49c3d',
  height = 260,
  title,
}: {
  history: Point[];
  forecast: Point[];
  unit: string;
  color?: string;
  height?: number;
  title: string;
}) {
  const W = 760;
  const H = height;
  const pad = { l: 56, r: 16, t: 14, b: 30 };
  const all = useMemo(() => [...history.map((p) => ({ ...p, f: false })), ...forecast.map((p) => ({ ...p, f: true }))], [history, forecast]);
  const max = Math.max(1, ...history.map((p) => p.v), ...forecast.map((p) => p.hi ?? p.v));
  const nice = (() => {
    const e = Math.pow(10, Math.floor(Math.log10(max)));
    const m = max / e;
    return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * e;
  })();
  const x = (i: number) => pad.l + (i / Math.max(all.length - 1, 1)) * (W - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - v / nice) * (H - pad.t - pad.b);
  const hN = history.length;
  const line = (pts: { v: number }[], off: number) => pts.map((p, i) => `${i ? 'L' : 'M'}${x(i + off).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
  const histD = line(history, 0);
  const fcD = forecast.length ? `M${x(hN - 1).toFixed(1)},${y(history[hN - 1]?.v ?? 0).toFixed(1)} ` + line(forecast, hN).replace(/^M/, 'L') : '';
  const band = forecast.length
    ? `M${x(hN - 1)},${y(history[hN - 1]?.v ?? 0)} ` +
      forecast.map((p, i) => `L${x(hN + i)},${y(p.hi ?? p.v)}`).join(' ') +
      ' ' +
      forecast
        .map((p, i) => `L${x(hN + i)},${y(p.lo ?? p.v)}`)
        .reverse()
        .join(' ') +
      ` L${x(hN - 1)},${y(history[hN - 1]?.v ?? 0)} Z`
    : '';
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => nice * t);
  const every = Math.max(1, Math.ceil(all.length / 7));
  const [hover, setHover] = useState<number | null>(null);
  const ref = useRef<SVGSVGElement>(null);
  const move = (clientX: number) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const px = ((clientX - r.left) / r.width) * W;
    const i = Math.round(((px - pad.l) / (W - pad.l - pad.r)) * (all.length - 1));
    setHover(Math.max(0, Math.min(all.length - 1, i)));
  };
  const h = hover != null ? all[hover] : null;
  return (
    <figure className="relative">
      <svg
        ref={ref}
        viewBox={`0 0 ${W} ${H}`}
        className="h-auto w-full touch-none select-none"
        role="img"
        aria-label={`${title}: history and forecast`}
        onPointerMove={(e) => move(e.clientX)}
        onPointerDown={(e) => move(e.clientX)}
        onPointerLeave={() => setHover(null)}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke={GRID} />
            <text x={pad.l - 8} y={y(t) + 4} textAnchor="end" fontSize={11} fill={INK2}>
              {fmt(t, unit === 'रु' ? '' : '')}
            </text>
          </g>
        ))}
        {all.map((p, i) =>
          i % every === 0 ? (
            <text key={p.d} x={x(i)} y={H - 9} textAnchor="middle" fontSize={11} fill={INK2}>
              {day(p.d)}
            </text>
          ) : null,
        )}
        {forecast.length > 0 && (
          <>
            <rect x={x(hN - 1)} y={pad.t} width={W - pad.r - x(hN - 1)} height={H - pad.t - pad.b} fill="rgba(255,255,255,0.03)" />
            <line x1={x(hN - 1)} x2={x(hN - 1)} y1={pad.t} y2={H - pad.b} stroke="rgba(255,255,255,0.28)" strokeDasharray="2 3" />
            <text x={x(hN - 1) - 6} y={pad.t + 11} fontSize={11} fill={INK2} textAnchor="end">
              today
            </text>
            <text x={W - pad.r - 4} y={pad.t + 11} fontSize={11} fill={INK2} textAnchor="end">
              forecast
            </text>
            <path d={band} fill={color} opacity={0.16} />
          </>
        )}
        <path d={histD} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {fcD && <path d={fcD} fill="none" stroke={color} strokeWidth={2} strokeDasharray="6 5" strokeLinecap="round" />}
        {h && hover != null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={H - pad.b} stroke="rgba(255,255,255,0.35)" />
            <circle cx={x(hover)} cy={y(h.v)} r={5} fill={color} stroke="#1e1d21" strokeWidth={2} />
          </g>
        )}
      </svg>
      {h && hover != null && (
        <div
          className="pointer-events-none absolute top-2 z-10 min-w-[150px] rounded-xl border border-white/15 bg-[#1e1d21]/95 px-3 py-2 text-xs shadow-xl"
          style={{ left: `clamp(8px, calc(${(x(hover) / W) * 100}% - 75px), calc(100% - 160px))` }}
        >
          <div className="text-[11px]" style={{ color: INK2 }}>
            {day(h.d)} · {h.f ? 'forecast' : 'actual'}
          </div>
          <div className="text-base font-semibold" style={{ color: INK }}>
            {fmt(h.v, unit)}
          </div>
          {h.f && h.lo != null && (
            <div style={{ color: INK2 }}>
              likely {fmt(h.lo)} – {fmt(h.hi ?? h.v)}
            </div>
          )}
        </div>
      )}
    </figure>
  );
}
