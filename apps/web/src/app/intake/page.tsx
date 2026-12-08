'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';

/* ------------------------------------------------------------------ types */

type Product = 'RED_CHERRY' | 'DRY_CHERRY' | 'PARCHMENT' | 'GREEN_BEANS';

interface Totals {
  deliveries: number;
  net_kg: number;
  payout: number;
  farmers: number;
  avg_rate?: number;
}
interface ByProduct {
  product: Product;
  deliveries: number;
  net_kg: number;
  payout: number;
  kg_a: number;
  kg_b: number;
  kg_c: number;
  kg_ungraded: number;
  avg_moisture: number | null;
  avg_brix: number | null;
}
interface Recent {
  lot_code: string;
  intake_timestamp: string;
  full_name: string;
  supplier_code: string;
  product: Product;
  net_kg: number;
  grade: string;
  rate: number;
  payout: number;
  moisture_pct: number | null;
  brix_reading: number;
  status: string;
}
interface Dashboard {
  days: number;
  totals: Totals;
  previous: Totals;
  by_product: ByProduct[];
  daily: { day: string; product: Product; net_kg: number; deliveries: number }[];
  alerts: { late_cherry: number; needs_redrying: number; grade_c: number };
  top_farmers: { full_name: string; supplier_code: string; deliveries: number; net_kg: number; payout: number }[];
  recent: Recent[];
}

/* -------------------------------------------------------------- constants */

// Categorical order validated with the dataviz palette checker (light surface):
// adjacent CVD ΔE ≥ 14, normal-vision ΔE ≥ 24. Parchment's yellow is under 3:1,
// so every chart carries a legend and a table view.
const PRODUCTS: { key: Product; label: string; color: string }[] = [
  { key: 'RED_CHERRY', label: 'Red cherry', color: '#c8453b' },
  { key: 'DRY_CHERRY', label: 'Dry cherry', color: '#257de0' },
  { key: 'PARCHMENT', label: 'Parchment', color: '#e0a020' },
  { key: 'GREEN_BEANS', label: 'Green bean', color: '#2e8b57' },
];
const P = Object.fromEntries(PRODUCTS.map((p) => [p.key, p])) as Record<Product, (typeof PRODUCTS)[number]>;

// Grades are ordered, so they use one hue light → dark (roast brown).
const GRADES = [
  { key: 'kg_a', label: 'Grade A', color: '#5a3320' },
  { key: 'kg_b', label: 'Grade B', color: '#a7795a' },
  { key: 'kg_c', label: 'Grade C', color: '#dcc6b2' },
  { key: 'kg_ungraded', label: 'Not graded', color: '#ebe6df' },
] as const;

const RANGES = [
  { days: 1, label: 'Today' },
  { days: 7, label: '7 days' },
  { days: 30, label: '30 days' },
  { days: 120, label: 'Season' },
];

const GRADE_BADGE: Record<string, string> = {
  GRADE_A: 'bg-leaf-soft text-leaf',
  GRADE_B: 'bg-honey-soft text-honey',
  GRADE_C: 'bg-cherry-soft text-cherry',
};

/* ---------------------------------------------------------------- helpers */

const kg = (n: number) => `${Math.round(n).toLocaleString('en-IN')} kg`;
const rs = (n: number) => `रु ${Math.round(n).toLocaleString('en-IN')}`;
const num = (n: number) => Math.round(n).toLocaleString('en-IN');

function delta(cur: number, prev: number) {
  if (!prev) return null;
  return ((cur - prev) / prev) * 100;
}

/** Day keys (YYYY-MM-DD, Nepal time) for the last `days` days, oldest first. */
function dayKeys(days: number): string[] {
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kathmandu' });
  const out: string[] = [];
  const now = Date.now();
  for (let i = days - 1; i >= 0; i--) out.push(fmt.format(new Date(now - i * 86400_000)));
  return out;
}
const dayLabel = (k: string) =>
  new Date(`${k}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const timeLabel = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', {
    timeZone: 'Asia/Kathmandu',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

/* ------------------------------------------------------------- components */

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={`min-h-10 rounded-full border px-4 text-sm ${
        on ? 'border-roast bg-roast text-cream' : 'border-line bg-paper text-ink hover:border-line-strong'
      }`}
    >
      {children}
    </button>
  );
}

function Kpi({ label, value, sub, d }: { label: string; value: string; sub?: string; d?: number | null }) {
  return (
    <div className="rounded-2xl border border-line bg-paper p-4 sm:p-5">
      <div className="text-sm text-muted">{label}</div>
      <div className="tabular mt-2 font-display text-2xl text-ink sm:text-3xl">{value}</div>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-2 text-xs text-muted">
        {d != null && (
          <span className={d >= 0 ? 'text-leaf' : 'text-cherry'}>
            {d >= 0 ? '▲' : '▼'} {Math.abs(d).toFixed(0)}%
          </span>
        )}
        {d != null && <span>vs previous period</span>}
        {sub && <span>{sub}</span>}
      </div>
    </div>
  );
}

function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: i.color }} />
          {i.label}
        </span>
      ))}
    </div>
  );
}

/** Stacked bars: kg received per day, split by product. Hover a day for its breakdown. */
function DailyChart({ data, days, products }: { data: Dashboard['daily']; days: number; products: Product[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const keys = useMemo(() => dayKeys(days), [days]);
  const rows = useMemo(
    () =>
      keys.map((k) => {
        const v: Record<string, number> = {};
        for (const p of products) v[p] = 0;
        data.filter((d) => d.day === k).forEach((d) => (v[d.product] = (v[d.product] ?? 0) + d.net_kg));
        return { day: k, v, total: Object.values(v).reduce((a, b) => a + b, 0) };
      }),
    [keys, data, products],
  );
  const max = Math.max(1, ...rows.map((r) => r.total));
  // Round the axis top to a tidy number
  const step = 10 ** Math.floor(Math.log10(max));
  const top = Math.ceil(max / step) * step;
  const W = 760;
  const H = 220;
  const padL = 48;
  const padB = 24;
  const plotW = W - padL - 8;
  const plotH = H - padB - 8;
  const slot = plotW / rows.length;
  const barW = Math.max(2, Math.min(28, slot - 2));
  const every = Math.ceil(rows.length / 8);
  const h = hover != null ? rows[hover] : null;

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Coffee received per day, by product">
        {[0, 0.5, 1].map((t) => {
          const y = 8 + plotH * (1 - t);
          return (
            <g key={t}>
              <line x1={padL} x2={W - 8} y1={y} y2={y} stroke="#ece5dc" strokeWidth={1} />
              <text x={padL - 8} y={y + 4} textAnchor="end" fontSize={11} fill="#7a6a5d">
                {num(top * t)}
              </text>
            </g>
          );
        })}
        {rows.map((r, i) => {
          const x = padL + i * slot + (slot - barW) / 2;
          let y = 8 + plotH;
          const segs = products.filter((p) => r.v[p] > 0);
          return (
            <g key={r.day}>
              {segs.map((p, j) => {
                const hgt = (r.v[p] / top) * plotH;
                y -= hgt;
                const isTop = j === segs.length - 1;
                // 2px surface gap between stacked segments
                const gap = j > 0 ? 2 : 0;
                const hh = Math.max(0, hgt - gap);
                const rr = isTop ? Math.min(4, barW / 2, hh) : 0;
                // Only the data end (top of the stack) is rounded; the baseline stays square.
                const d = `M${x},${y + hh} V${y + rr} Q${x},${y} ${x + rr},${y} H${x + barW - rr} Q${x + barW},${y} ${x + barW},${y + rr} V${y + hh} Z`;
                return <path key={p} d={d} fill={P[p].color} opacity={hover == null || hover === i ? 1 : 0.45} />;
              })}
              {i % every === 0 && (
                <text x={padL + i * slot + slot / 2} y={H - 6} textAnchor="middle" fontSize={11} fill="#7a6a5d">
                  {dayLabel(r.day)}
                </text>
              )}
              {/* hit target bigger than the bar */}
              <rect
                x={padL + i * slot}
                y={0}
                width={slot}
                height={H - padB}
                fill="transparent"
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
                onClick={() => setHover(hover === i ? null : i)}
              />
            </g>
          );
        })}
      </svg>
      {h && (
        <div
          className="pointer-events-none absolute top-2 z-10 min-w-44 rounded-xl border border-line bg-paper px-3 py-2 text-xs shadow-sm"
          style={(() => {
            // Sit beside the hovered bar, never on top of it: right of it, or left when near the edge.
            const pct = ((padL + (hover! + 0.5) * slot) / W) * 100;
            const off = `${(barW / 2 / W) * 100}%`;
            return pct < 60
              ? { left: `calc(${pct}% + ${off} + 10px)` }
              : { left: `calc(${pct}% - ${off} - 10px)`, transform: 'translateX(-100%)' };
          })()}
        >
          <div className="font-semibold text-ink">{dayLabel(h.day)}</div>
          {products
            .filter((p) => h.v[p] > 0)
            .map((p) => (
              <div key={p} className="mt-1 flex items-center justify-between gap-4 text-ink">
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-block h-2 w-2 rounded-sm" style={{ background: P[p].color }} />
                  {P[p].label}
                </span>
                <span className="tabular">{kg(h.v[p])}</span>
              </div>
            ))}
          <div className="mt-1 flex justify-between border-t border-line pt-1 font-semibold text-ink">
            <span>Total</span>
            <span className="tabular">{kg(h.total)}</span>
          </div>
        </div>
      )}
    </div>
  );
}

function GradeBar({ row }: { row: ByProduct }) {
  const total = row.net_kg || 1;
  const parts = GRADES.map((g) => ({ ...g, kg: row[g.key] || 0 })).filter((g) => g.kg > 0);
  return (
    <div className="min-w-40">
      <div className="flex h-2.5 w-full gap-[2px] overflow-hidden rounded-full">
        {parts.map((g) => (
          <div
            key={g.key}
            title={`${g.label}: ${kg(g.kg)} (${Math.round((g.kg / total) * 100)}%)`}
            style={{ width: `${(g.kg / total) * 100}%`, background: g.color }}
          />
        ))}
      </div>
      <div className="mt-1 text-xs text-muted">
        {parts.map((g) => `${g.label.replace('Grade ', '')} ${Math.round((g.kg / total) * 100)}%`).join(' · ')}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------- page */

export default function IntakeDashboardPage() {
  const [days, setDays] = useState(7);
  const [product, setProduct] = useState<Product | null>(null);
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [updated, setUpdated] = useState<Date | null>(null);
  const [showTable, setShowTable] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const q = new URLSearchParams({ days: String(days) });
      if (product) q.set('product', product);
      const res = await fetch(`/api/procurement/intakes/dashboard?${q}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setData(await res.json());
      setError(null);
      setUpdated(new Date());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'failed');
    } finally {
      setLoading(false);
    }
  }, [days, product]);

  useEffect(() => {
    load();
    const t = setInterval(load, 60_000); // deliveries keep arriving through the day
    return () => clearInterval(t);
  }, [load]);

  const shownProducts = product ? [product] : PRODUCTS.map((p) => p.key);
  const t = data?.totals;
  const prev = data?.previous;
  const byProduct = useMemo(
    () =>
      PRODUCTS.map((p) => data?.by_product.find((b) => b.product === p.key)).filter(Boolean) as ByProduct[],
    [data],
  );
  const maxFarmerKg = Math.max(1, ...(data?.top_farmers.map((f) => f.net_kg) ?? [1]));
  const rangeLabel = RANGES.find((r) => r.days === days)?.label.toLowerCase();

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl text-ink">Intake</h1>
          <p className="mt-1 text-sm text-muted">
            Coffee received through Field intake
            {updated && ` · updated ${updated.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`}
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={load}
            className="min-h-11 rounded-xl border border-line bg-paper px-4 text-sm text-ink"
            disabled={loading}
          >
            {loading ? 'Loading…' : 'Refresh'}
          </button>
          <Link
            href="/intake/mobile"
            className="inline-flex min-h-11 items-center rounded-xl bg-roast px-5 text-sm font-semibold text-cream"
          >
            Record intake
          </Link>
        </div>
      </div>

      {/* Filters: one row above the charts */}
      <div className="mt-5 flex flex-wrap items-center gap-2">
        {RANGES.map((r) => (
          <Chip key={r.days} on={days === r.days} onClick={() => setDays(r.days)}>
            {r.label}
          </Chip>
        ))}
        <span className="mx-1 hidden h-6 w-px bg-line sm:block" />
        <Chip on={!product} onClick={() => setProduct(null)}>
          All products
        </Chip>
        {PRODUCTS.map((p) => (
          <Chip key={p.key} on={product === p.key} onClick={() => setProduct(p.key)}>
            {p.label}
          </Chip>
        ))}
      </div>

      {error && (
        <div className="mt-5 rounded-2xl border border-cherry/30 bg-cherry-soft px-5 py-4 text-sm text-cherry">
          Could not load intake figures ({error}). Check that the API is running, then press Refresh.
        </div>
      )}

      {data && t && prev && (
        <>
          {/* KPIs */}
          <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi label="Coffee received" value={kg(t.net_kg)} d={delta(t.net_kg, prev.net_kg)} />
            <Kpi label="Paid to farmers" value={rs(t.payout)} d={delta(t.payout, prev.payout)} />
            <Kpi
              label="Deliveries"
              value={num(t.deliveries)}
              d={delta(t.deliveries, prev.deliveries)}
              sub={`${t.farmers} farmer${t.farmers === 1 ? '' : 's'}`}
            />
            <Kpi label="Average rate" value={t.avg_rate ? `${rs(t.avg_rate)}/kg` : '–'} sub="across all grades" />
          </div>

          {/* Alerts */}
          {(data.alerts.late_cherry > 0 || data.alerts.needs_redrying > 0 || data.alerts.grade_c > 0) && (
            <div className="mt-4 flex flex-wrap gap-2 text-sm">
              {data.alerts.late_cherry > 0 && (
                <span className="rounded-full bg-cherry-soft px-3 py-1.5 text-cherry">
                  ⚠ {data.alerts.late_cherry} cherry deliver{data.alerts.late_cherry === 1 ? 'y' : 'ies'} over 8 h old
                </span>
              )}
              {data.alerts.needs_redrying > 0 && (
                <span className="rounded-full bg-honey-soft px-3 py-1.5 text-honey">
                  ⚠ {data.alerts.needs_redrying} lot{data.alerts.needs_redrying === 1 ? '' : 's'} too wet, need re-drying
                </span>
              )}
              {data.alerts.grade_c > 0 && (
                <span className="rounded-full bg-cream px-3 py-1.5 text-muted ring-1 ring-line">
                  {data.alerts.grade_c} Grade C deliver{data.alerts.grade_c === 1 ? 'y' : 'ies'}
                </span>
              )}
            </div>
          )}

          {t.deliveries === 0 ? (
            <div className="mt-6 rounded-2xl border border-dashed border-line-strong bg-paper px-6 py-12 text-center">
              <p className="font-display text-xl text-ink">No deliveries {days === 1 ? 'today' : `in the last ${rangeLabel}`}</p>
              <p className="mt-1 text-sm text-muted">Deliveries recorded on the tablet appear here within a minute.</p>
            </div>
          ) : (
            <>
              {/* Daily chart */}
              {days > 1 && (
                <section className="mt-6 rounded-2xl border border-line bg-paper p-5">
                  <div className="flex flex-wrap items-baseline justify-between gap-3">
                    <h2 className="font-display text-xl text-ink">Received per day</h2>
                    <div className="flex items-center gap-4">
                      {shownProducts.length > 1 && (
                        <Legend items={PRODUCTS.filter((p) => shownProducts.includes(p.key))} />
                      )}
                      <button type="button" onClick={() => setShowTable(!showTable)} className="text-xs text-roast underline">
                        {showTable ? 'Show chart' : 'Show as table'}
                      </button>
                    </div>
                  </div>
                  {showTable ? (
                    <div className="mt-4 max-h-80 overflow-auto">
                      <table className="w-full text-sm">
                        <thead className="text-left text-xs text-muted">
                          <tr>
                            <th className="py-1 pr-3 font-normal">Day</th>
                            {shownProducts.map((p) => (
                              <th key={p} className="py-1 pr-3 text-right font-normal">
                                {P[p].label}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="tabular">
                          {dayKeys(days)
                            .slice()
                            .reverse()
                            .map((k) => (
                              <tr key={k} className="border-t border-line">
                                <td className="py-1.5 pr-3">{dayLabel(k)}</td>
                                {shownProducts.map((p) => {
                                  const v = data.daily.filter((d) => d.day === k && d.product === p).reduce((a, d) => a + d.net_kg, 0);
                                  return (
                                    <td key={p} className="py-1.5 pr-3 text-right">
                                      {v ? kg(v) : '–'}
                                    </td>
                                  );
                                })}
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="mt-4">
                      <DailyChart data={data.daily} days={days} products={shownProducts} />
                    </div>
                  )}
                </section>
              )}

              {/* By product */}
              <section className="mt-6 rounded-2xl border border-line bg-paper p-5">
                <div className="flex flex-wrap items-baseline justify-between gap-3">
                  <h2 className="font-display text-xl text-ink">By product</h2>
                  <Legend items={GRADES.map((g) => ({ label: g.label, color: g.color }))} />
                </div>
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full min-w-[640px] text-sm">
                    <thead className="text-left text-xs text-muted">
                      <tr>
                        <th className="py-2 pr-3 font-normal">Product</th>
                        <th className="py-2 pr-3 text-right font-normal">Deliveries</th>
                        <th className="py-2 pr-3 text-right font-normal">Received</th>
                        <th className="py-2 pr-3 text-right font-normal">Paid</th>
                        <th className="py-2 pr-3 text-right font-normal">Avg rate</th>
                        <th className="py-2 pr-3 text-right font-normal">Quality</th>
                        <th className="py-2 font-normal">Grade mix (by kg)</th>
                      </tr>
                    </thead>
                    <tbody className="tabular">
                      {byProduct.map((b) => (
                        <tr key={b.product} className="border-t border-line align-top">
                          <td className="py-3 pr-3">
                            <span className="inline-flex items-center gap-2 text-ink">
                              <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: P[b.product].color }} />
                              {P[b.product].label}
                            </span>
                          </td>
                          <td className="py-3 pr-3 text-right">{num(b.deliveries)}</td>
                          <td className="py-3 pr-3 text-right">{kg(b.net_kg)}</td>
                          <td className="py-3 pr-3 text-right">{rs(b.payout)}</td>
                          <td className="py-3 pr-3 text-right">{rs(b.net_kg ? b.payout / b.net_kg : 0)}/kg</td>
                          <td className="py-3 pr-3 text-right text-muted">
                            {b.product === 'RED_CHERRY'
                              ? b.avg_brix != null
                                ? `Brix ${b.avg_brix}`
                                : '–'
                              : b.avg_moisture != null
                                ? `${b.avg_moisture}% moisture`
                                : '–'}
                          </td>
                          <td className="py-3">
                            <GradeBar row={b} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_2fr]">
                {/* Top farmers */}
                <section className="rounded-2xl border border-line bg-paper p-5">
                  <h2 className="font-display text-xl text-ink">Top suppliers</h2>
                  <ol className="mt-3 space-y-3">
                    {data.top_farmers.map((f, i) => (
                      <li key={f.supplier_code}>
                        <div className="flex items-baseline justify-between gap-3 text-sm">
                          <span className="truncate text-ink">
                            <span className="text-muted">{i + 1}.</span> {f.full_name}
                          </span>
                          <span className="tabular shrink-0 text-ink">{kg(f.net_kg)}</span>
                        </div>
                        <div className="mt-1 h-1.5 rounded-full bg-cream">
                          <div className="h-1.5 rounded-full bg-roast" style={{ width: `${(f.net_kg / maxFarmerKg) * 100}%` }} />
                        </div>
                        <div className="mt-0.5 text-xs text-muted">
                          {f.supplier_code} · {f.deliveries} deliver{f.deliveries === 1 ? 'y' : 'ies'} · {rs(f.payout)}
                        </div>
                      </li>
                    ))}
                  </ol>
                </section>

                {/* Recent deliveries */}
                <section className="rounded-2xl border border-line bg-paper p-5">
                  <h2 className="font-display text-xl text-ink">Latest deliveries</h2>
                  <div className="mt-3 max-h-[28rem] overflow-auto">
                    <table className="w-full min-w-[560px] text-sm">
                      <thead className="sticky top-0 bg-paper text-left text-xs text-muted">
                        <tr>
                          <th className="py-2 pr-3 font-normal">When</th>
                          <th className="py-2 pr-3 font-normal">Supplier</th>
                          <th className="py-2 pr-3 font-normal">Product</th>
                          <th className="py-2 pr-3 text-right font-normal">Net</th>
                          <th className="py-2 pr-3 font-normal">Grade</th>
                          <th className="py-2 text-right font-normal">Paid</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.recent.map((r) => (
                          <tr key={r.lot_code} className="border-t border-line align-top">
                            <td className="py-2 pr-3 text-muted">
                              <div className="whitespace-nowrap">{timeLabel(r.intake_timestamp)}</div>
                              <Link href={`/lot/${r.lot_code}`} className="text-xs text-roast underline">
                                {r.lot_code}
                              </Link>
                            </td>
                            <td className="py-2 pr-3 text-ink">
                              <div>{r.full_name}</div>
                              <div className="text-xs text-muted">{r.supplier_code}</div>
                            </td>
                            <td className="py-2 pr-3 text-ink">
                              <span className="inline-flex items-center gap-1.5">
                                <span className="inline-block h-2 w-2 rounded-sm" style={{ background: P[r.product]?.color ?? '#999' }} />
                                {P[r.product]?.label ?? r.product}
                              </span>
                              <div className="text-xs text-muted">
                                {r.product === 'RED_CHERRY'
                                  ? `Brix ${r.brix_reading}`
                                  : r.moisture_pct != null
                                    ? `${r.moisture_pct}% moisture`
                                    : ''}
                                {r.status === 'NEEDS_REDRYING' && <span className="text-honey"> · re-dry</span>}
                                {r.status === 'DELAYED_TRANSIT_COMMERCIAL' && <span className="text-cherry"> · over 8 h</span>}
                              </div>
                            </td>
                            <td className="tabular py-2 pr-3 text-right text-ink">{kg(r.net_kg)}</td>
                            <td className="py-2 pr-3">
                              <span className={`rounded-full px-2 py-0.5 text-xs ${GRADE_BADGE[r.grade] ?? 'bg-cream text-muted'}`}>
                                {r.grade.startsWith('GRADE_') ? r.grade.replace('GRADE_', 'Grade ') : 'Not graded'}
                              </span>
                            </td>
                            <td className="tabular py-2 text-right text-ink">
                              {rs(r.payout)}
                              <div className="text-xs text-muted">{rs(r.rate)}/kg</div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              </div>
            </>
          )}
        </>
      )}

      {!data && !error && <div className="mt-10 text-center text-sm text-muted">Loading intake figures…</div>}
    </div>
  );
}
