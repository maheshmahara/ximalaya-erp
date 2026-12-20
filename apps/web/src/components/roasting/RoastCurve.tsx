'use client';

/**
 * A roast curve: bean temperature (BT) and environment temperature (ET) over time, with the roast
 * events marked, and the rate of rise (RoR) as its own small chart underneath on the same time
 * axis (never a second y-axis). Optional dashed BT of an earlier roast of the same profile.
 */
import { useMemo, useState } from 'react';

export interface Curve {
  t: number[];
  bt: (number | null)[];
  et?: (number | null)[];
}
export interface RoastEvents {
  tp_time?: number | null;
  dry_time?: number | null;
  fc_time?: number | null;
  drop_time?: number | null;
}

export const mmss = (s: number | null | undefined) => (s == null ? '–' : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`);

/** rate of rise, °C per minute, smoothed over ~30 s */
export function ror(c: Curve) {
  const out: (number | null)[] = [];
  for (let i = 0; i < c.t.length; i++) {
    let j = i;
    while (j > 0 && c.t[i] - c.t[j] < 30) j--;
    const a = c.bt[j], b = c.bt[i];
    out.push(a != null && b != null && c.t[i] > c.t[j] ? ((b - a) / (c.t[i] - c.t[j])) * 60 : null);
  }
  return out;
}

const BT = '#8a3b12';
const ET = '#c9a46a';
const PREV = '#8f8a82';
const RORC = '#2e6f9e';

export default function RoastCurve({ curve, events, previous, height = 260 }: { curve: Curve; events: RoastEvents; previous?: Curve | null; height?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 640, H = height, RH = 90, PADL = 40, PADR = 12, PADT = 14, PADB = 22;
  const end = Math.max(...curve.t, events.drop_time ?? 0, ...(previous?.t ?? [0]));
  const temps = [...curve.bt, ...(curve.et ?? []), ...(previous?.bt ?? [])].filter((v): v is number => v != null);
  const hi = Math.ceil((Math.max(230, ...temps) + 5) / 25) * 25;
  const lo = 50;
  const x = (t: number) => PADL + (Math.max(0, t) / end) * (W - PADL - PADR);
  const y = (v: number) => PADT + ((hi - v) / (hi - lo)) * (H - PADT - PADB);
  const rr = useMemo(() => ror(curve), [curve]);
  const rrStart = curve.t.findIndex((t) => t >= (events.tp_time ?? 60) + 30); // skip the turnaround spike
  const rrVals = rr.filter((v, i) => v != null && i >= rrStart && (events.drop_time == null || curve.t[i] <= events.drop_time)) as number[];
  const rhi = Math.max(5, Math.ceil(Math.max(...rrVals, 0) / 5) * 5);
  const ry = (v: number) => 8 + ((rhi - Math.max(0, Math.min(rhi, v))) / rhi) * (RH - 26);
  const path = (ts: number[], vs: (number | null)[], yy: (v: number) => number, from = 0) => {
    let d = '';
    let pen = false;
    vs.forEach((v, i) => {
      if (i < from || v == null || ts[i] < 0) {
        pen = false;
        return;
      }
      d += `${pen ? 'L' : 'M'}${x(ts[i]).toFixed(1)},${yy(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  const marks = [
    ['TP', events.tp_time],
    ['Dry end', events.dry_time],
    ['First crack', events.fc_time],
    ['Drop', events.drop_time],
  ].filter((m): m is [string, number] => m[1] != null);
  const ticks: number[] = [];
  for (let t = 0; t <= end; t += end > 900 ? 120 : 60) ticks.push(t);
  const yt: number[] = [];
  for (let v = 75; v <= hi; v += 25) if (v >= lo) yt.push(v);

  function onMove(e: React.PointerEvent<SVGSVGElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    const t = ((((e.clientX - r.left) / r.width) * W - PADL) / (W - PADL - PADR)) * end;
    let best = 0;
    for (let i = 0; i < curve.t.length; i++) if (Math.abs(curve.t[i] - t) < Math.abs(curve.t[best] - t)) best = i;
    setHover(best);
  }
  const hv = hover != null ? { t: curve.t[hover], bt: curve.bt[hover], et: curve.et?.[hover], r: rr[hover] } : null;

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H + RH}`} className="w-full touch-none" onPointerMove={onMove} onPointerLeave={() => setHover(null)} role="img" aria-label="Roast curve">
        {/* grid */}
        {yt.map((v) => (
          <g key={v}>
            <line x1={PADL} x2={W - PADR} y1={y(v)} y2={y(v)} stroke="#e7e2d9" strokeWidth={1} />
            <text x={PADL - 6} y={y(v) + 3.5} textAnchor="end" fontSize={10} fill="#6f6a63">
              {v}°
            </text>
          </g>
        ))}
        {ticks.map((t) => (
          <text key={t} x={x(t)} y={H - 6} textAnchor="middle" fontSize={10} fill="#6f6a63">
            {mmss(t)}
          </text>
        ))}
        {/* development phase shading */}
        {events.fc_time != null && events.drop_time != null && (
          <rect x={x(events.fc_time)} y={PADT} width={x(events.drop_time) - x(events.fc_time)} height={H - PADT - PADB} fill="#8a3b12" opacity={0.06} />
        )}
        {marks.map(([n, t], mi) => (
          <g key={n}>
            <line x1={x(t)} x2={x(t)} y1={PADT} y2={H + RH - 18} stroke="#1e1d21" strokeOpacity={0.25} strokeDasharray="3 3" />
            <text x={x(t) > W - 90 ? x(t) - 3 : x(t) + 3} y={PADT + 9} textAnchor={x(t) > W - 90 ? 'end' : 'start'} fontSize={9.5} fill="#1e1d21" opacity={0.7} dy={mi % 2 ? 12 : 0}>
              {n} {mmss(t)}
            </text>
          </g>
        ))}
        {previous && <path d={path(previous.t, previous.bt, y)} fill="none" stroke={PREV} strokeWidth={1.5} strokeDasharray="5 4" />}
        {curve.et && curve.et.length > 0 && <path d={path(curve.t, curve.et, y)} fill="none" stroke={ET} strokeWidth={2} />}
        <path d={path(curve.t, curve.bt, y)} fill="none" stroke={BT} strokeWidth={2.4} strokeLinejoin="round" />

        {/* RoR, its own panel on the same time axis */}
        <g transform={`translate(0, ${H})`}>
          <rect x={PADL} y={4} width={W - PADL - PADR} height={RH - 22} fill="#faf7f1" />
          {[0, rhi / 2, rhi].map((v) => (
            <text key={v} x={PADL - 6} y={ry(v) + 3.5} textAnchor="end" fontSize={9.5} fill="#6f6a63">
              {v}
            </text>
          ))}
          <path d={path(curve.t, rr, ry, Math.max(0, rrStart))} fill="none" stroke={RORC} strokeWidth={1.8} />
          <text x={W - PADR - 4} y={16} textAnchor="end" fontSize={9.5} fill={RORC}>
            Rate of rise, °C/min
          </text>
        </g>

        {hv && (
          <g pointerEvents="none">
            <line x1={x(hv.t)} x2={x(hv.t)} y1={PADT} y2={H + RH - 18} stroke="#1e1d21" strokeOpacity={0.5} />
            {hv.bt != null && <circle cx={x(hv.t)} cy={y(hv.bt)} r={4} fill={BT} stroke="#fff" strokeWidth={1.5} />}
            {hv.et != null && <circle cx={x(hv.t)} cy={y(hv.et)} r={3.5} fill={ET} stroke="#fff" strokeWidth={1.5} />}
          </g>
        )}
      </svg>
      {hv && (
        <div className="pointer-events-none absolute right-2 top-2 rounded-lg bg-[#1e1d21]/85 px-2.5 py-1.5 text-xs text-white">
          <div className="font-semibold">{mmss(hv.t)}</div>
          <div>BT {hv.bt ?? '–'}°</div>
          {hv.et != null && <div>ET {hv.et}°</div>}
          {hv.r != null && <div>RoR {hv.r.toFixed(1)}°/min</div>}
        </div>
      )}
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-0.5 w-4" style={{ background: BT }} /> Bean temp (BT)
        </span>
        {curve.et && curve.et.length > 0 && (
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-4" style={{ background: ET }} /> Environment (ET)
          </span>
        )}
        {previous && (
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-0 w-4 border-t-2 border-dashed" style={{ borderColor: PREV }} /> Last roast, same profile
          </span>
        )}
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-3 w-4 rounded-sm" style={{ background: '#8a3b12', opacity: 0.15 }} /> Development
        </span>
      </div>
    </div>
  );
}

/** Drying / Maillard / development split of the roast time. */
export function Phases({ dry, fc, drop }: { dry?: number | null; fc?: number | null; drop?: number | null }) {
  if (!drop) return null;
  const parts =
    dry == null && fc != null
      ? [
          { k: 'Before first crack', s: fc, c: '#c08a4a' },
          { k: 'Development', s: drop - fc, c: '#8a3b12' },
        ]
      : [
          { k: 'Drying', s: dry ?? null, c: '#c9b458' },
          { k: 'Maillard', s: dry != null && fc != null ? fc - dry : null, c: '#c08a4a' },
          { k: 'Development', s: fc != null ? drop - fc : null, c: '#8a3b12' },
        ];
  if (parts.every((p) => p.s == null)) return null;
  return (
    <div>
      <div className="flex h-4 overflow-hidden rounded-md bg-line">
        {parts.map((p) =>
          p.s != null ? <div key={p.k} title={`${p.k}: ${mmss(p.s)}`} className="h-full border-r-2 border-white last:border-r-0" style={{ width: `${(p.s / drop) * 100}%`, background: p.c }} /> : null,
        )}
      </div>
      <div className="mt-1 flex flex-wrap gap-x-4 text-xs text-muted">
        {parts.map((p) =>
          p.s != null ? (
            <span key={p.k} className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: p.c }} /> {p.k} <span className="tabular text-ink">{mmss(p.s)} · {((p.s / drop) * 100).toFixed(0)} %</span>
            </span>
          ) : null,
        )}
      </div>
    </div>
  );
}
