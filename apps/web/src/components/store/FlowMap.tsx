'use client';

import { useMemo, useRef, useState } from 'react';
import { PRODUCT_COLOR } from './colors';

export interface FlowLink {
  source: string;
  target: string;
  product: string;
  kg: number;
  batches: string[];
}
export interface FlowData {
  origin: 'district' | 'collection' | 'farmer';
  in_links: FlowLink[];
  out_links: FlowLink[];
  total_kg: number;
}

const PRODUCT_LABEL: Record<string, string> = {
  RED_CHERRY: 'Red cherry',
  DRY_CHERRY: 'Dry cherry',
  PARCHMENT: 'Parchment',
  GREEN_BEANS: 'Green bean',
  ROASTED_BEANS: 'Roasted',
};
const PRODUCT_ORDER = ['RED_CHERRY', 'DRY_CHERRY', 'PARCHMENT', 'GREEN_BEANS'];
// Destinations in the order coffee moves through the business; "Re-drying" and "Not planned" last
const DEST_ORDER = ['Wet mill', 'Dry mill', 'Roastery', 'Export', 'Local sale', 'Hold in store', 'Re-drying', 'Not planned'];
const destRank = (d: string) => {
  const i = DEST_ORDER.findIndex((x) => d === x || d.startsWith(`${x} ·`));
  return i < 0 ? DEST_ORDER.length - 2 : i;
};
const kg = (n: number) => `${Math.round(n).toLocaleString('en-IN')} kg`;

type Col = 'L' | 'M' | 'R';
interface Node {
  key: string; // `${col}:${name}`
  col: Col;
  name: string;
  kg: number;
  y: number;
  h: number;
}
interface Band {
  link: FlowLink;
  side: 'in' | 'out';
  x1: number;
  x2: number;
  y1: number;
  y2: number;
  h: number;
  srcKey: string;
  tgtKey: string;
}

const W = 1000;
const X_L = 170; // left node x
const X_M = 468; // middle node x (box)
const M_W = 64; // middle box width
const X_R = 820; // right node x
const N_W = 12; // left/right node width
const GAP = 14;
const PAD = 16;

/**
 * Store flow map: origin -> store position -> next destination, ribbons sized by kg and
 * coloured by product (Sankey diagram). Tap a box to follow its coffee through the store.
 */
export default function FlowMap({
  data,
  originLabel,
  onPickBatch,
}: {
  data: FlowData;
  originLabel: string;
  onPickBatch?: (code: string) => void;
}) {
  const [sel, setSel] = useState<string | null>(null);
  const [tip, setTip] = useState<{ x: number; y: number; b: Band } | null>(null);
  const [table, setTable] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  const layout = useMemo(() => {
    const sum = (links: FlowLink[], f: (l: FlowLink) => string) => {
      const m: Record<string, number> = {};
      links.forEach((l) => (m[f(l)] = (m[f(l)] ?? 0) + l.kg));
      return m;
    };
    const L = sum(data.in_links, (l) => l.source);
    const M = sum(data.in_links, (l) => l.target);
    const R = sum(data.out_links, (l) => l.target);
    const lNames = Object.keys(L).sort((a, b) => L[b] - L[a]);
    const mNames = Object.keys(M).sort((a, b) =>
      a === 'Not placed' ? 1 : b === 'Not placed' ? -1 : a.localeCompare(b, undefined, { numeric: true }),
    );
    const rNames = Object.keys(R).sort((a, b) => destRank(a) - destRank(b) || a.localeCompare(b));
    const maxN = Math.max(lNames.length, mNames.length, rNames.length, 1);
    const H = Math.max(200, maxN * 46 + PAD * 2);
    const total = data.total_kg || 1;
    // px per kg: fill the height, but never let a small store become one solid block —
    // the whole flow is at most ~70 px tall per box in the busiest column.
    const k = Math.min((H - PAD * 2 - GAP * (maxN - 1)) / total, (70 * maxN) / total);

    const place = (col: Col, names: string[], vals: Record<string, number>): Node[] => {
      const used = names.reduce((a, n) => a + vals[n] * k, 0) + GAP * (names.length - 1);
      let y = (H - used) / 2;
      return names.map((name) => {
        const h = Math.max(2, vals[name] * k);
        const n = { key: `${col}:${name}`, col, name, kg: vals[name], y, h };
        y += h + GAP;
        return n;
      });
    };
    const nodes = [...place('L', lNames, L), ...place('M', mNames, M), ...place('R', rNames, R)];
    const byKey = Object.fromEntries(nodes.map((n) => [n.key, n]));
    const rank = (col: Col, name: string) => (col === 'L' ? lNames : col === 'M' ? mNames : rNames).indexOf(name);
    const pRank = (p: string) => PRODUCT_ORDER.indexOf(p);

    // stack ribbons at each end so they do not cross needlessly
    const bands: Band[] = [];
    const stack = (links: FlowLink[], side: 'in' | 'out') => {
      const [sc, tc]: [Col, Col] = side === 'in' ? ['L', 'M'] : ['M', 'R'];
      const outOff: Record<string, number> = {};
      const inOff: Record<string, number> = {};
      const srcSorted = [...links].sort((a, b) => rank(tc, a.target) - rank(tc, b.target) || pRank(a.product) - pRank(b.product));
      const tgtSorted = [...links].sort((a, b) => rank(sc, a.source) - rank(sc, b.source) || pRank(a.product) - pRank(b.product));
      const y1 = new Map<FlowLink, number>();
      const y2 = new Map<FlowLink, number>();
      srcSorted.forEach((l) => {
        const n = byKey[`${sc}:${l.source}`];
        const o = outOff[n.key] ?? 0;
        y1.set(l, n.y + o);
        outOff[n.key] = o + l.kg * k;
      });
      tgtSorted.forEach((l) => {
        const n = byKey[`${tc}:${l.target}`];
        const o = inOff[n.key] ?? 0;
        y2.set(l, n.y + o);
        inOff[n.key] = o + l.kg * k;
      });
      links.forEach((l) =>
        bands.push({
          link: l,
          side,
          x1: side === 'in' ? X_L + N_W : X_M + M_W,
          x2: side === 'in' ? X_M : X_R,
          y1: y1.get(l)!,
          y2: y2.get(l)!,
          h: Math.max(1, l.kg * k),
          srcKey: `${sc}:${l.source}`,
          tgtKey: `${tc}:${l.target}`,
        }),
      );
    };
    stack(data.in_links, 'in');
    stack(data.out_links, 'out');
    return { nodes, bands, H };
  }, [data]);

  // What the selected box touches: its own ribbons strongly, ribbons sharing its batches softly
  const selBatches = useMemo(() => {
    if (!sel) return null;
    const s = new Set<string>();
    layout.bands.filter((b) => b.srcKey === sel || b.tgtKey === sel).forEach((b) => b.link.batches.forEach((c) => s.add(c)));
    return s;
  }, [sel, layout]);
  const strength = (b: Band) => {
    if (!sel || !selBatches) return tip ? (tip.b === b ? 0.9 : 0.35) : 0.55;
    if (b.srcKey === sel || b.tgtKey === sel) return 0.85;
    return b.link.batches.some((c) => selBatches.has(c)) ? 0.4 : 0.07;
  };
  const selNode = sel ? layout.nodes.find((n) => n.key === sel) : null;

  const ribbon = (b: Band) => {
    const xm = (b.x1 + b.x2) / 2;
    return `M${b.x1},${b.y1} C${xm},${b.y1} ${xm},${b.y2} ${b.x2},${b.y2} L${b.x2},${b.y2 + b.h} C${xm},${b.y2 + b.h} ${xm},${b.y1 + b.h} ${b.x1},${b.y1 + b.h} Z`;
  };

  if (!data.in_links.length) {
    return <p className="rounded-xl border border-dashed border-line-strong px-4 py-8 text-center text-sm text-muted">No coffee in this store yet.</p>;
  }

  const products = PRODUCT_ORDER.filter((p) => data.out_links.some((l) => l.product === p));

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {products.map((p) => (
            <span key={p} className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-4 rounded-sm" style={{ background: PRODUCT_COLOR[p] }} />
              {PRODUCT_LABEL[p]}
            </span>
          ))}
        </div>
        <button type="button" onClick={() => setTable(!table)} className="text-gold-deep underline">
          {table ? 'Show map' : 'Show as table'}
        </button>
      </div>

      {table ? (
        <div className="mt-3 grid gap-4 lg:grid-cols-2">
          {(['in', 'out'] as const).map((side) => (
            <table key={side} className="w-full text-sm">
              <thead className="text-left text-xs text-muted">
                <tr>
                  <th className="py-1 pr-2 font-normal">{side === 'in' ? originLabel : 'Position'}</th>
                  <th className="py-1 pr-2 font-normal">{side === 'in' ? 'Position' : 'Going to'}</th>
                  <th className="py-1 pr-2 font-normal">Product</th>
                  <th className="py-1 text-right font-normal">kg</th>
                </tr>
              </thead>
              <tbody className="tabular">
                {(side === 'in' ? data.in_links : data.out_links)
                  .slice()
                  .sort((a, b) => b.kg - a.kg)
                  .map((l, i) => (
                    <tr key={i} className="border-t border-line">
                      <td className="py-1 pr-2">{l.source}</td>
                      <td className="py-1 pr-2">{l.target}</td>
                      <td className="py-1 pr-2">{PRODUCT_LABEL[l.product] ?? l.product}</td>
                      <td className="py-1 text-right">{kg(l.kg)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          ))}
        </div>
      ) : (
        <div ref={box} className="relative mt-2 overflow-x-auto" onMouseLeave={() => setTip(null)}>
          <svg viewBox={`0 0 ${W} ${layout.H + 28}`} className="w-full min-w-[720px]" role="img" aria-label={`Coffee flow: ${originLabel} to store positions to next destination`}>
            {/* column headings */}
            {[
              [X_L + N_W / 2, `From · ${originLabel}`],
              [X_M + M_W / 2, 'In the store'],
              [X_R + N_W / 2, 'Going to'],
            ].map(([x, t]) => (
              <text key={t as string} x={x as number} y={12} textAnchor="middle" fontSize={12} fontWeight={600} fill="#6f6a63" letterSpacing="0.08em">
                {(t as string).toUpperCase()}
              </text>
            ))}
            <g transform="translate(0,24)">
              {/* ribbons */}
              {layout.bands.map((b, i) => (
                <path
                  key={i}
                  d={ribbon(b)}
                  fill={PRODUCT_COLOR[b.link.product] ?? '#999'}
                  opacity={strength(b)}
                  style={{ transition: 'opacity 150ms' }}
                  onMouseMove={(e) => {
                    const r = box.current?.getBoundingClientRect();
                    if (r) setTip({ x: e.clientX - r.left + (box.current?.scrollLeft ?? 0), y: e.clientY - r.top, b });
                  }}
                  onClick={() => setSel(sel === b.srcKey ? null : b.srcKey)}
                />
              ))}
              {/* boxes */}
              {layout.nodes.map((n) => {
                const on = sel === n.key;
                const faded = sel && !on && selBatches && !layout.bands.some((b) => (b.srcKey === n.key || b.tgtKey === n.key) && b.link.batches.some((c) => selBatches.has(c)));
                const warn = n.col === 'R' && n.name === 'Re-drying';
                const grey = n.col === 'R' && n.name === 'Not planned';
                return (
                  <g key={n.key} opacity={faded ? 0.3 : 1} onClick={() => setSel(on ? null : n.key)} style={{ cursor: 'pointer' }}>
                    {n.col === 'M' ? (
                      <>
                        <rect x={X_M} y={n.y} width={M_W} height={Math.max(n.h, 22)} rx={6} fill={on ? '#1e1d21' : '#ffffff'} stroke={on ? '#d49c3d' : '#d3cabb'} strokeWidth={on ? 2 : 1} />
                        <text x={X_M + M_W / 2} y={n.y + Math.max(n.h, 22) / 2 - (n.h > 34 ? 4 : -4)} textAnchor="middle" fontSize={13} fontWeight={600} fill={on ? '#efc45f' : '#1e1d21'}>
                          {n.name}
                        </text>
                        {n.h > 34 && (
                          <text x={X_M + M_W / 2} y={n.y + n.h / 2 + 12} textAnchor="middle" fontSize={11} fill={on ? '#d9d4cb' : '#6f6a63'}>
                            {kg(n.kg)}
                          </text>
                        )}
                      </>
                    ) : (
                      <>
                        <rect
                          x={n.col === 'L' ? X_L : X_R}
                          y={n.y}
                          width={N_W}
                          height={n.h}
                          rx={3}
                          fill={on ? '#d49c3d' : warn ? '#a8322a' : grey ? '#b9b2a6' : '#1e1d21'}
                        />
                        <text
                          x={n.col === 'L' ? X_L - 8 : X_R + N_W + 8}
                          y={n.y + n.h / 2 + 4}
                          textAnchor={n.col === 'L' ? 'end' : 'start'}
                          fontSize={13}
                          fontWeight={on ? 700 : 500}
                          fill={warn ? '#a8322a' : '#1e1d21'}
                        >
                          {warn ? '⚠ ' : ''}
                          {n.name}
                          <tspan fill="#6f6a63" fontWeight={400}>{`  ${kg(n.kg)}`}</tspan>
                        </text>
                      </>
                    )}
                  </g>
                );
              })}
            </g>
          </svg>
          {tip && (
            <div
              className="pointer-events-none absolute z-10 rounded-xl border border-line bg-paper px-3 py-2 text-xs shadow-md"
              style={{ left: tip.x + 14, top: tip.y + 10, maxWidth: 260 }}
            >
              <div className="font-semibold text-ink">
                {tip.b.link.source} → {tip.b.link.target}
              </div>
              <div className="mt-0.5 flex items-center gap-1.5 text-ink">
                <span className="inline-block h-2 w-3 rounded-sm" style={{ background: PRODUCT_COLOR[tip.b.link.product] }} />
                {PRODUCT_LABEL[tip.b.link.product]} · <b className="tabular">{kg(tip.b.link.kg)}</b>
              </div>
              <div className="mt-0.5 text-muted">
                {tip.b.link.batches.length} batch{tip.b.link.batches.length === 1 ? '' : 'es'}: {tip.b.link.batches.slice(0, 4).join(', ')}
                {tip.b.link.batches.length > 4 ? '…' : ''}
              </div>
            </div>
          )}
        </div>
      )}

      {selNode && !table && (
        <div className="mt-3 rounded-xl border border-gold/40 bg-gold-soft/40 px-4 py-3 text-sm">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-ink">
              <b>{selNode.name}</b> · {kg(selNode.kg)}
              <span className="text-muted">
                {' '}
                · {selNode.col === 'L' ? `from ${originLabel.toLowerCase()}` : selNode.col === 'M' ? 'in this position' : 'going there next'}
              </span>
            </span>
            <button type="button" onClick={() => setSel(null)} className="text-xs text-gold-deep underline">
              clear
            </button>
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {Array.from(selBatches ?? new Set<string>()).sort().map((c) => (
              <button key={c} type="button" onClick={() => onPickBatch?.(c)} className="rounded-full border border-gold/40 bg-white/80 px-3 py-1 text-xs text-ink hover:bg-white">
                {c}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
