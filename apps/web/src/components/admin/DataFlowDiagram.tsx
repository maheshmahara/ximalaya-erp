'use client';

/**
 * Live data-flow diagram (DFD, Gane–Sarson style):
 *   external entities  = dark squares (farmers, traders, QC grader, roaster, customers)
 *   processes          = rounded glass boxes P1…P10
 *   data stores        = open-ended boxes D1…D5
 * Each arrow shows how much moved along it in the chosen window; arrows used in the last
 * 15 minutes run (animated dashes). Hover an arrow for the numbers, click a box to open its page.
 */
import { useMemo, useState } from 'react';

export interface Edge {
  id: string;
  from: string;
  to: string;
  label: string;
  unit: string | null;
  planned: boolean;
  count: number;
  amount: number | null;
  last_at: string | null;
  live: boolean;
}

type Kind = 'ext' | 'proc' | 'store';
interface Node {
  id: string;
  kind: Kind;
  tag?: string;
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
  href?: string;
  planned?: boolean;
}

const N: Node[] = [
  { id: 'FARMERS', kind: 'ext', title: 'Farmers & co-ops', x: 105, y: 190, w: 170, h: 60, href: '/procurement?tab=suppliers' },
  { id: 'TRADERS', kind: 'ext', title: 'Traders', x: 105, y: 420, w: 170, h: 56, href: '/procurement?tab=suppliers' },
  { id: 'D5', kind: 'store', tag: 'D5', title: 'Rules & approvals', x: 590, y: 500, w: 210, h: 44, href: '/admin?tab=approvals' },
  { id: 'D1', kind: 'store', tag: 'D1', title: 'Suppliers & plots', x: 590, y: 80, w: 210, h: 44, href: '/traceability/map' },
  { id: 'P1', kind: 'proc', tag: 'P1', title: 'Field intake', x: 340, y: 190, w: 180, h: 70, href: '/intake' },
  { id: 'P2', kind: 'proc', tag: 'P2', title: 'Bulk purchase', x: 340, y: 420, w: 180, h: 70, href: '/procurement?tab=purchases' },
  { id: 'D2', kind: 'store', tag: 'D2', title: 'Intake lots', x: 590, y: 305, w: 200, h: 44, href: '/intake' },
  { id: 'P3', kind: 'proc', tag: 'P3', title: 'Payments', x: 340, y: 660, w: 180, h: 70, href: '/procurement/payments' },
  { id: 'D3', kind: 'store', tag: 'D3', title: 'Payments ledger', x: 590, y: 690, w: 210, h: 44, href: '/procurement/payments' },
  { id: 'P4', kind: 'proc', tag: 'P4', title: 'Transport', x: 840, y: 190, w: 170, h: 70, href: '/procurement/transfers' },
  { id: 'P5', kind: 'proc', tag: 'P5', title: 'Central store', x: 840, y: 430, w: 190, h: 84, href: '/store' },
  { id: 'D4', kind: 'store', tag: 'D4', title: 'Stock ledger', x: 840, y: 640, w: 190, h: 44, href: '/store' },
  { id: 'P6', kind: 'proc', tag: 'P6', title: 'Milling', x: 1125, y: 190, w: 170, h: 70, href: '/milling' },
  { id: 'P7', kind: 'proc', tag: 'P7', title: 'Roasting', x: 1125, y: 400, w: 170, h: 70, href: '/roasting' },
  { id: 'ROASTER', kind: 'ext', title: 'ESP32 roaster', x: 1345, y: 400, w: 140, h: 56, href: '/roasting/live' },
  { id: 'P8', kind: 'proc', tag: 'P8', title: 'Cupping', x: 1125, y: 570, w: 170, h: 70, href: '/roasting/cupping' },
  { id: 'GRADER', kind: 'ext', title: 'QC grader & class', x: 1345, y: 570, w: 140, h: 56, href: '/roasting/cupping' },
  { id: 'P9', kind: 'proc', tag: 'P9', title: 'Packing', x: 1125, y: 740, w: 170, h: 70, href: '/packaging' },
  { id: 'P10', kind: 'proc', tag: 'P10', title: 'Sales', x: 840, y: 790, w: 160, h: 62, href: '/sales', planned: true },
  { id: 'CUSTOMERS', kind: 'ext', title: 'Customers', x: 590, y: 800, w: 170, h: 50, planned: true },
];
const BY = Object.fromEntries(N.map((n) => [n.id, n]));
const LABEL_T: Record<string, number> = { paid: 0.22, due: 0.6, rules_pay: 0.55, to_mill: 0.6, roasted: 0.55 };

const fmt = (e: Edge) => {
  if (e.planned) return 'planned';
  if (!e.count) return '—';
  const a = e.amount;
  if (a == null) return `${e.count.toLocaleString('en-IN')}`;
  if (e.unit === 'npr') return `रु ${a >= 100000 ? `${(a / 100000).toFixed(1)} L` : Math.round(a).toLocaleString('en-IN')}`;
  if (e.unit === 'kg') return `${a >= 1000 ? `${(a / 1000).toFixed(1)} t` : `${Math.round(a)} kg`}`;
  if (e.unit === 'units') return `${Math.round(a)} units`;
  if (e.unit === 'score') return `avg ${a.toFixed(1)}`;
  return String(a);
};

/** point on the box border in the direction (dx, dy) from its centre */
function border(n: Node, dx: number, dy: number) {
  const hw = n.w / 2 + 4;
  const hh = n.h / 2 + 4;
  const t = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity);
  return { x: n.x + dx * t, y: n.y + dy * t };
}

function ago(s: string | null) {
  if (!s) return 'never';
  const m = (Date.now() - new Date(s).getTime()) / 60000;
  if (m < 1) return 'just now';
  if (m < 60) return `${Math.round(m)} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} d ago`;
}

export default function DataFlowDiagram({ edges, onOpen }: { edges: Edge[]; onOpen?: (href: string) => void }) {
  const [hover, setHover] = useState<string | null>(null);
  const max = useMemo(() => Math.max(1, ...edges.map((e) => e.count)), [edges]);
  const pairs = useMemo(() => new Set(edges.map((e) => `${e.from}>${e.to}`)), [edges]);
  const liveNodes = useMemo(() => new Set(edges.filter((e) => e.live).flatMap((e) => [e.from, e.to])), [edges]);
  const hv = edges.find((e) => e.id === hover);

  return (
    <div className="relative">
      <svg viewBox="0 0 1420 840" className="w-full" role="img" aria-label="Live data-flow diagram of the coffee chain">
        <defs>
          <marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="13" markerHeight="13" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" fill="#d49c3d" />
          </marker>
          <marker id="arr-dim" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="11" markerHeight="11" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" fill="rgba(236,231,223,0.35)" />
          </marker>
          <linearGradient id="proc" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="rgba(255,255,255,0.2)" />
            <stop offset="1" stopColor="rgba(255,255,255,0.06)" />
          </linearGradient>
          <filter id="glow" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="6" result="b" />
            <feMerge>
              <feMergeNode in="b" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* arrows */}
        {edges.map((e) => {
          const a = BY[e.from];
          const b = BY[e.to];
          if (!a || !b) return null;
          let dx = b.x - a.x;
          let dy = b.y - a.y;
          const len = Math.hypot(dx, dy) || 1;
          dx /= len;
          dy /= len;
          // two arrows between the same boxes: bend them apart
          const both = pairs.has(`${e.to}>${e.from}`);
          const off = both ? 20 : 0;
          const nx = -dy * off;
          const ny = dx * off;
          const p1 = border(a, dx, dy);
          const p2 = border(b, -dx, -dy);
          const s = { x: p1.x + nx, y: p1.y + ny };
          const t = { x: p2.x + nx, y: p2.y + ny };
          const bend = both ? 30 : 10;
          const c = { x: (s.x + t.x) / 2 - dy * bend, y: (s.y + t.y) / 2 + dx * bend };
          const d = `M${s.x},${s.y} Q${c.x},${c.y} ${t.x},${t.y}`;
          const used = e.count > 0;
          const w = used ? 1.6 + 4 * Math.sqrt(e.count / max) : 1.2;
          // short arrows: move the label off the line so the arrow stays visible
          const short = Math.hypot(t.x - s.x, t.y - s.y) < 150;
          const flat = Math.abs(dx) >= Math.abs(dy);
          // where along the arrow the label sits: arrows in pairs put theirs nearer their own start
          const at = LABEL_T[e.id] ?? (both ? 0.36 : 0.5);
          const q = (u: number, a0: number, a1: number, a2: number) => (1 - u) * (1 - u) * a0 + 2 * (1 - u) * u * a1 + u * u * a2;
          const mid = {
            x: q(at, s.x, c.x, t.x) + (short && !flat ? 34 : 0),
            y: q(at, s.y, c.y, t.y) + (short && flat ? -20 : 0),
          };
          const bw = Math.max(44, fmt(e).length * 8.2 + 20);
          const on = hover === e.id;
          return (
            <g key={e.id} onPointerEnter={() => setHover(e.id)} onPointerLeave={() => setHover(null)} className="cursor-default">
              <path d={d} fill="none" stroke="transparent" strokeWidth={18} />
              <path
                d={d}
                fill="none"
                stroke={e.planned ? 'rgba(236,231,223,0.25)' : used ? (on ? '#efc45f' : '#d49c3d') : 'rgba(236,231,223,0.28)'}
                strokeWidth={on ? w + 1.5 : w}
                strokeDasharray={e.planned ? '4 6' : e.live ? '10 4' : undefined}
                className={e.live ? 'dfd-live' : undefined}
                markerEnd={used && !e.planned ? 'url(#arr)' : 'url(#arr-dim)'}
                opacity={hover && !on ? 0.45 : 1}
                filter={e.live ? 'url(#glow)' : undefined}
              />
              <g transform={`translate(${mid.x},${mid.y})`} opacity={hover && !on ? 0.4 : 1}>
                <rect x={-bw / 2} y={-13} width={bw} height={26} rx={13} fill={on ? '#efc45f' : 'rgba(20,19,23,0.9)'} stroke={used ? 'rgba(239,196,95,0.55)' : 'rgba(255,255,255,0.14)'} />
                <text y={5} textAnchor="middle" fontSize={13.5} fontWeight={700} fill={on ? '#1e1d21' : used ? '#efc45f' : 'rgba(236,231,223,0.45)'}>
                  {fmt(e)}
                </text>
              </g>
            </g>
          );
        })}

        {/* boxes */}
        {N.map((n) => {
          const live = liveNodes.has(n.id);
          const x = n.x - n.w / 2;
          const y = n.y - n.h / 2;
          const click = n.href && onOpen ? () => onOpen(n.href!) : undefined;
          return (
            <g key={n.id} onClick={click} className={click ? 'cursor-pointer' : undefined} opacity={n.planned ? 0.55 : 1}>
              {n.kind === 'proc' && (
                <>
                  {live && <rect x={x - 5} y={y - 5} width={n.w + 10} height={n.h + 10} rx={20} fill="none" stroke="#2e8b57" strokeWidth={2} className="dfd-pulse" />}
                  <rect x={x} y={y} width={n.w} height={n.h} rx={16} fill="url(#proc)" stroke="rgba(255,255,255,0.28)" />
                  <rect x={x} y={y} width={n.w} height={22} rx={11} fill="rgba(212,156,61,0.22)" />
                  <text x={n.x} y={y + 15} textAnchor="middle" fontSize={12} fontWeight={700} fill="#efc45f" letterSpacing={1.5}>
                    {n.tag}
                  </text>
                  <text x={n.x} y={y + 22 + (n.h - 22) / 2 + 6} textAnchor="middle" fontSize={17} fontWeight={600} fill="#f4efe7">
                    {n.title}
                  </text>
                </>
              )}
              {n.kind === 'store' && (
                <>
                  <rect x={x} y={y} width={n.w} height={n.h} fill="rgba(255,255,255,0.06)" />
                  <line x1={x} y1={y} x2={x + n.w} y2={y} stroke="rgba(236,231,223,0.55)" strokeWidth={1.5} />
                  <line x1={x} y1={y + n.h} x2={x + n.w} y2={y + n.h} stroke="rgba(236,231,223,0.55)" strokeWidth={1.5} />
                  <line x1={x} y1={y} x2={x} y2={y + n.h} stroke="rgba(236,231,223,0.55)" strokeWidth={1.5} />
                  <line x1={x + 34} y1={y} x2={x + 34} y2={y + n.h} stroke="rgba(236,231,223,0.35)" />
                  <text x={x + 17} y={n.y + 5} textAnchor="middle" fontSize={13} fontWeight={700} fill="#8fc9a7">
                    {n.tag}
                  </text>
                  <text x={x + 44} y={n.y + 5.5} fontSize={15} fill="#e6ded2">
                    {n.title}
                  </text>
                </>
              )}
              {n.kind === 'ext' && (
                <>
                  <rect x={x + 4} y={y + 4} width={n.w} height={n.h} rx={4} fill="rgba(0,0,0,0.45)" />
                  <rect x={x} y={y} width={n.w} height={n.h} rx={4} fill="rgba(30,29,33,0.9)" stroke="rgba(239,196,95,0.45)" />
                  <text x={n.x} y={n.y + 5.5} textAnchor="middle" fontSize={15} fontWeight={600} fill="#efc45f">
                    {n.title}
                  </text>
                </>
              )}
            </g>
          );
        })}
      </svg>

      {hv && (
        <div className="pointer-events-none absolute left-3 top-3 rounded-xl border border-white/15 bg-black/70 px-3 py-2 text-xs text-white backdrop-blur">
          <div className="font-semibold text-[#efc45f]">
            {BY[hv.from]?.title} → {BY[hv.to]?.title}
          </div>
          <div>{hv.label}</div>
          {hv.planned ? (
            <div className="text-white/60">Comes with the Sales module</div>
          ) : (
            <>
              <div>
                {hv.count.toLocaleString('en-IN')} records{hv.amount != null && hv.unit ? ` · ${fmt(hv)}` : ''}
              </div>
              <div className="text-white/60">
                last {ago(hv.last_at)}
                {hv.live ? ' · moving now' : ''}
              </div>
            </>
          )}
        </div>
      )}

      <div className="mt-3 grid gap-x-4 gap-y-1 text-xs sm:grid-cols-2 lg:grid-cols-3">
        {edges.map((e) => (
          <button
            key={e.id}
            type="button"
            onPointerEnter={() => setHover(e.id)}
            onPointerLeave={() => setHover(null)}
            onFocus={() => setHover(e.id)}
            onBlur={() => setHover(null)}
            className={`flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-left ${hover === e.id ? 'bg-white/10' : ''}`}
          >
            <span className="min-w-0 truncate text-white/70">
              {e.live && <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-[#2e8b57] align-middle" />}
              {BY[e.from]?.tag ?? BY[e.from]?.title} → {BY[e.to]?.tag ?? BY[e.to]?.title} · {e.label}
            </span>
            <span className={`tabular shrink-0 ${e.count ? 'text-[#efc45f]' : 'text-white/35'}`}>{fmt(e)}</span>
          </button>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[11px] text-white/60">
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-3 w-4 rounded-[3px] border border-[#efc45f]/50 bg-[#1e1d21]" /> outside the company
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-3 w-4 rounded-md border border-white/30 bg-white/15" /> process (P)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-3 w-4 border-y border-l border-white/50 bg-white/5" /> data store (D)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-0.5 w-5 bg-[#d49c3d]" /> data moved (thicker = more)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-0.5 w-5 border-t-2 border-dashed border-[#d49c3d]" /> moving in the last 15 min
        </span>
      </div>
    </div>
  );
}
