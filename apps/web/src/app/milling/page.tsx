'use client';

/**
 * Milling: Central store batches -> moisture check (<= 11 % hull, else dry first) -> hull & grade
 * by screen -> green bean batches back to the Central store. Red cherry goes through wet
 * processing (washed / natural / honey / anaerobic) and drying, and comes back as parchment or
 * dry cherry.
 */
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { printBatchLabels } from '@/lib/storeLabel';

/* ------------------------------------------------------------------ types */

interface StoreBatch {
  id: string;
  code: string;
  kind: 'MIXED' | 'MICRO';
  product: string;
  kg: number;
  created_at: string;
  bag_count: number | null;
  last_moisture_pct: number | null;
  position: string | null;
  farmers: number;
  next_destination: string | null;
}
interface Run {
  id: string;
  code: string;
  kind: 'DRY' | 'WET';
  method: string | null;
  product_in: string;
  status: 'ISSUED' | 'CHECK' | 'PROCESSING' | 'DRYING' | 'READY' | 'DONE' | 'CANCELLED';
  input_kg: number;
  checked_kg: number | null;
  start_moisture_pct: number | null;
  moisture_pct: number | null;
  target_moisture_pct: number;
  process_note: string | null;
  fermentation_hours: number | null;
  output_kg: number | null;
  byproduct_kg: number | null;
  reject_kg: number | null;
  yield_pct: number | null;
  out_moisture_pct: number | null;
  note: string | null;
  started_at: string;
  ready_at: string | null;
  finished_at: string | null;
  days: number;
  cancelled_reason: string | null;
  inputs?: string | { code: string; product: string; kind: string; kg: number }[];
  trend?: { moisture: number; at: string }[];
}
interface Detail extends Run {
  inputs: { code: string; product: string; kind: string; kg: number }[];
  checks: { kind: 'PRE' | 'DRYING' | 'OUTPUT'; kg: number | null; moisture_pct: number; readings: number[]; result: string | null; at: string }[];
  outputs: { grade: string; label: string; kg: number; batch_code: string | null; position: string | null }[];
  farmers: { name: string; code: string; district: string; kg: number }[];
}
interface Overview {
  rule: { max_moisture: number; min_readings: number };
  grades: Record<string, string>;
  available: StoreBatch[];
  runs: Run[];
  stats: { checking: number; drying: number; ready: number; green_this_month_kg: number; avg_yield_pct: number | null };
}
interface Position {
  id: string;
  code: string;
  label: string | null;
  active: boolean;
  capacity_kg: number | null;
  kg: number;
}

/* ------------------------------------------------------------------ helpers */

const PRODUCTS: Record<string, { label: string; color: string; img: string }> = {
  RED_CHERRY: { label: 'Red cherry', color: '#c8453b', img: '/products/red-cherry.png' },
  DRY_CHERRY: { label: 'Dry cherry', color: '#257de0', img: '/products/dry-cherry.png' },
  PARCHMENT: { label: 'Parchment', color: '#e0a020', img: '/products/parchment.png' },
  GREEN_BEANS: { label: 'Green bean', color: '#2e8b57', img: '/products/green-bean.png' },
};
const METHODS: { value: string; label: string; out: string; hint: string }[] = [
  { value: 'WASHED', label: 'Washed', out: 'PARCHMENT', hint: 'Pulped, fermented, washed' },
  { value: 'NATURAL', label: 'Natural', out: 'DRY_CHERRY', hint: 'Dried whole in the cherry' },
  { value: 'HONEY', label: 'Honey', out: 'PARCHMENT', hint: 'Pulped, dried with the mucilage' },
  { value: 'ANAEROBIC', label: 'Anaerobic', out: 'PARCHMENT', hint: 'Sealed fermentation, experimental' },
];
// outputs: screen grades on one green ramp (bigger bean = deeper), rejects grey, husk/pulp tan
const OUT: Record<string, { label: string; color: string; hint?: string }> = {
  SCREEN_17: { label: 'Screen 17', color: '#1f5e3c', hint: '≥ 6.75 mm (17 and up)' },
  SCREEN_16: { label: 'Screen 16', color: '#2e8b57', hint: '6.35–6.75 mm' },
  SCREEN_15: { label: 'Screen 15', color: '#62ad80', hint: '5.95–6.35 mm' },
  REJECT: { label: 'Below 15 & rejects', color: '#8f8a82', hint: 'Under 5.95 mm, broken, black, sour, insect' },
  // older runs, graded before screens 15–17 only
  SCREEN_18: { label: 'Screen 18+', color: '#1f5e3c', hint: '≥ 7.1 mm' },
  SCREEN_14: { label: 'Screen 14–15', color: '#62ad80', hint: '5.6–6.3 mm' },
  SCREEN_LOW: { label: 'Below 14', color: '#a7d3b6', hint: '< 5.6 mm' },
  HUSK: { label: 'Husk', color: '#c9a46a', hint: 'Not stocked' },
  PARCHMENT: { label: 'Parchment', color: '#e0a020' },
  DRY_CHERRY: { label: 'Dry cherry', color: '#257de0' },
  PULP: { label: 'Pulp & skin', color: '#c9a46a', hint: 'Not stocked' },
};
const STAGES: { key: string; label: string; statuses: Run['status'][]; hint: string }[] = [
  { key: 'check', label: 'Moisture check', statuses: ['ISSUED', 'CHECK', 'PROCESSING'], hint: 'Weigh + 3 readings' },
  { key: 'drying', label: 'Drying', statuses: ['DRYING'], hint: 'Until 11 % or below' },
  { key: 'ready', label: 'Ready to mill', statuses: ['READY'], hint: 'Hull and grade' },
  { key: 'done', label: 'Milled', statuses: ['DONE'], hint: 'Last 60 days' },
];

const kg = (n: number | null | undefined, d = 1) => (n == null ? '–' : `${n.toLocaleString('en-IN', { maximumFractionDigits: d })} kg`);
const pct = (n: number | null | undefined) => (n == null ? '–' : `${n.toLocaleString('en-IN', { maximumFractionDigits: 1 })} %`);
const ref = () => `mill-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const when = (s: string) => new Date(s).toLocaleString('en-GB', { timeZone: 'Asia/Kathmandu', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const daysTxt = (d: number) => (d < 1 ? `${Math.max(1, Math.round(d * 24))} h` : `${Math.round(d)} d`);
const avg = (xs: number[]) => Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10;

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...init });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof d.detail === 'string' ? d.detail : Array.isArray(d.detail) ? d.detail[0]?.msg ?? `HTTP ${res.status}` : `HTTP ${res.status}`);
  return d as T;
}

function Dot({ p }: { p: string }) {
  return <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: PRODUCTS[p]?.color ?? OUT[p]?.color ?? '#999' }} />;
}
function runTitle(r: Run) {
  return r.kind === 'DRY' ? `Hulling · ${PRODUCTS[r.product_in]?.label ?? r.product_in}` : `Wet · ${METHODS.find((m) => m.value === r.method)?.label ?? r.method}`;
}

/** Moisture over time against the 11 % line. */
function MoistureTrend({ points, target, height = 34, wide }: { points: { moisture: number; at: string }[]; target: number; height?: number; wide?: boolean }) {
  if (!points.length) return null;
  const W = wide ? 520 : 120;
  const H = height;
  const vals = points.map((p) => p.moisture);
  const hi = Math.max(target + 1, ...vals);
  const lo = Math.min(target - 1, ...vals);
  const x = (i: number) => (points.length === 1 ? W / 2 : 6 + (i * (W - 12)) / (points.length - 1));
  const top = wide ? 18 : 4;
  const y = (v: number) => top + ((hi - v) / (hi - lo)) * (H - top - 6);
  const ok = vals[vals.length - 1] <= target;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ height: wide ? H : undefined }} role="img" aria-label={`Moisture ${vals.join(' → ')} %, target ${target} %`}>
      <line x1={0} x2={W} y1={y(target)} y2={y(target)} stroke="#2f6b45" strokeDasharray="3 3" strokeWidth={1} />
      {wide && (
        <text x={2} y={y(target) + 12} fontSize={10} fill="#2f6b45">
          {target} % — ready to mill
        </text>
      )}
      <polyline points={vals.map((v, i) => `${x(i)},${y(v)}`).join(' ')} fill="none" stroke={ok ? '#2f6b45' : '#b45309'} strokeWidth={2} strokeLinejoin="round" />
      {vals.map((v, i) => (
        <g key={i}>
          <circle cx={x(i)} cy={y(v)} r={wide ? 4 : 2.6} fill={v <= target ? '#2f6b45' : '#b45309'} stroke="#fff" strokeWidth={1.5}>
            <title>
              {v} % · {when(points[i].at)}
            </title>
          </circle>
          {wide && (
            <text x={x(i)} y={y(v) - 8} textAnchor="middle" fontSize={10.5} fill="#1e1d21">
              {v}
            </text>
          )}
        </g>
      ))}
    </svg>
  );
}

/** Where every kilo went: outputs as one bar, plus what was not weighed. */
function MassBalance({ base, parts }: { base: number; parts: { grade: string; kg: number }[] }) {
  const shown = parts.filter((p) => p.kg > 0);
  const total = shown.reduce((a, p) => a + p.kg, 0);
  const lost = Math.max(0, base - total);
  if (!base) return null;
  return (
    <div>
      <div className="flex h-5 w-full overflow-hidden rounded-md bg-line" role="img" aria-label="Where the input went">
        {shown.map((p) => (
          <div key={p.grade} style={{ width: `${(p.kg / base) * 100}%`, background: OUT[p.grade]?.color }} className="h-full border-r-2 border-white last:border-r-0" title={`${OUT[p.grade]?.label}: ${kg(p.kg)} (${((p.kg / base) * 100).toFixed(1)} %)`} />
        ))}
        {lost > 0.0005 && (
          <div
            style={{ width: `${(lost / base) * 100}%`, backgroundImage: 'repeating-linear-gradient(45deg,#e7e2d9 0 4px,#f8f6f2 4px 8px)' }}
            className="h-full"
            title={`Not weighed / moisture loss: ${kg(lost)}`}
          />
        )}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        {shown.map((p) => (
          <span key={p.grade} className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: OUT[p.grade]?.color }} />
            {OUT[p.grade]?.label} <span className="tabular text-ink">{((p.kg / base) * 100).toFixed(1)} %</span>
          </span>
        ))}
        {lost > 0.0005 && (
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-sm border border-line-strong" style={{ backgroundImage: 'repeating-linear-gradient(45deg,#e7e2d9 0 2px,#f8f6f2 2px 4px)' }} />
            Not weighed / drying loss <span className="tabular text-ink">{((lost / base) * 100).toFixed(1)} %</span>
          </span>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ readings input */

function Readings({ value, onChange, min }: { value: string[]; onChange: (v: string[]) => void; min: number }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {value.map((v, i) => (
        <input
          key={i}
          inputMode="decimal"
          value={v}
          onChange={(e) => onChange(value.map((x, j) => (j === i ? e.target.value.replace(/[^0-9.]/g, '') : x)))}
          placeholder={`Bag ${i + 1}`}
          aria-label={`Moisture reading ${i + 1} (%)`}
          className="tabular h-12 w-20 rounded-xl border border-line bg-white px-2 text-center text-lg"
        />
      ))}
      {value.length < 12 && (
        <button type="button" onClick={() => onChange([...value, ''])} className="h-12 rounded-xl border border-dashed border-line-strong px-3 text-sm text-muted">
          + reading
        </button>
      )}
      <span className="text-xs text-muted">%, at least {min} bags</span>
    </div>
  );
}

/** Live verdict on the readings: the 11 % rule. */
function Verdict({ readings, target, kind, min }: { readings: number[]; target: number; kind: 'DRY' | 'WET'; min: number }) {
  if (readings.length < min) return <p className="text-sm text-muted">Enter {min - readings.length} more reading{min - readings.length > 1 ? 's' : ''}.</p>;
  const m = avg(readings);
  const ok = m <= target;
  return (
    <div className={`flex items-center gap-3 rounded-2xl px-4 py-3 ${ok ? 'bg-leaf-soft text-leaf' : 'bg-honey-soft text-honey'}`}>
      <span className="tabular font-display text-3xl">{m} %</span>
      <span className="text-sm font-semibold">
        {ok ? (kind === 'DRY' ? `✓ ${target} % or below — goes to hulling` : `✓ ${target} % or below — dry enough for the store`) : `☀ Above ${target} % — goes to drying first`}
      </span>
    </div>
  );
}

/* ------------------------------------------------------------------ start a run */

function StartRun({ o, onDone, onClose, preset }: { o: Overview; onDone: (code: string) => void; onClose: () => void; preset?: string | null }) {
  const presetBatch = o.available.find((b) => b.code === preset);
  const [kind, setKind] = useState<'DRY' | 'WET'>(presetBatch?.product === 'RED_CHERRY' ? 'WET' : 'DRY');
  const [product, setProduct] = useState<string>(presetBatch && presetBatch.product !== 'RED_CHERRY' ? presetBatch.product : 'PARCHMENT');
  const [method, setMethod] = useState<string | null>(null);
  const [pick, setPick] = useState<Record<string, string>>(presetBatch ? { [presetBatch.code]: String(presetBatch.kg) } : {});
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const want = kind === 'WET' ? 'RED_CHERRY' : product;
  const list = o.available.filter((b) => b.product === want);
  const chosen = Object.entries(pick).filter(([c]) => list.some((b) => b.code === c));
  const total = chosen.reduce((a, [, v]) => a + (parseFloat(v) || 0), 0);
  const counts = (p: string) => o.available.filter((b) => b.product === p).reduce((a, b) => a + b.kg, 0);

  async function start() {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ code: string }>('/api/procurement/milling/runs', {
        method: 'POST',
        body: JSON.stringify({
          client_ref: ref(),
          kind,
          method: kind === 'WET' ? method : null,
          inputs: chosen.map(([batch_code, v]) => ({ batch_code, kg: parseFloat(v) })),
          note: note || null,
        }),
      });
      onDone(r.code);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet title="Start a milling run" onClose={onClose}>
      <div className="grid gap-3 sm:grid-cols-2">
        {(
          [
            ['DRY', 'Hulling (dry mill)', 'Parchment or dry cherry → green beans by screen size', '/products/green-bean.png'],
            ['WET', 'Wet processing', 'Red cherry → washed, natural, honey or anaerobic', '/products/red-cherry.png'],
          ] as const
        ).map(([k, t, h, img]) => (
          <button
            key={k}
            type="button"
            onClick={() => {
              setKind(k);
              setPick({});
            }}
            aria-pressed={kind === k}
            className={`flex items-center gap-3 rounded-2xl border p-3 text-left transition ${kind === k ? 'border-gold bg-gold-soft ring-2 ring-gold' : 'border-line bg-white'}`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={img} alt="" className="h-12 w-12 rounded-full object-cover" />
            <span>
              <span className="block font-semibold text-ink">{t}</span>
              <span className="block text-xs text-muted">{h}</span>
            </span>
          </button>
        ))}
      </div>

      {kind === 'DRY' ? (
        <div className="mt-4 flex flex-wrap gap-2">
          {['PARCHMENT', 'DRY_CHERRY'].map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => {
                setProduct(p);
                setPick({});
              }}
              aria-pressed={product === p}
              className={`inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm ${product === p ? 'border-roast bg-roast text-white' : 'border-line bg-white text-ink'}`}
            >
              <Dot p={p} /> {PRODUCTS[p].label} <span className="opacity-70">{kg(counts(p), 0)}</span>
            </button>
          ))}
        </div>
      ) : (
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {METHODS.map((m) => (
            <button
              key={m.value}
              type="button"
              onClick={() => setMethod(m.value)}
              aria-pressed={method === m.value}
              className={`rounded-xl border p-3 text-left ${method === m.value ? 'border-roast bg-roast text-white' : 'border-line bg-white text-ink'}`}
            >
              <span className="block font-semibold">{m.label}</span>
              <span className="block text-xs opacity-75">{m.hint}</span>
              <span className="mt-1 inline-flex items-center gap-1 text-xs opacity-90">
                → <Dot p={m.out} /> {PRODUCTS[m.out].label}
              </span>
            </button>
          ))}
        </div>
      )}

      <h3 className="mt-5 text-sm font-semibold text-ink">Take from the Central store</h3>
      {list.length === 0 ? (
        <p className="mt-2 rounded-xl bg-cream px-4 py-3 text-sm text-muted">No {PRODUCTS[want].label.toLowerCase()} in the store.</p>
      ) : (
        <div className="mt-2 divide-y divide-line overflow-hidden rounded-2xl border border-line bg-white">
          {list.map((b) => {
            const on = b.code in pick;
            return (
              <label key={b.code} className={`flex flex-wrap items-center gap-3 px-4 py-3 ${on ? 'bg-gold-soft/60' : ''}`}>
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() => setPick((p) => (on ? Object.fromEntries(Object.entries(p).filter(([c]) => c !== b.code)) : { ...p, [b.code]: String(b.kg) }))}
                  className="h-5 w-5 accent-[#1e1d21]"
                />
                <span className="min-w-0 flex-1">
                  <span className="block font-mono text-sm text-ink">
                    {b.code}
                    {b.kind === 'MICRO' && <span className="ml-2 rounded bg-gold-soft px-1.5 py-0.5 font-sans text-[10px] font-semibold text-gold-deep">micro-lot</span>}
                    {(b.next_destination === 'DRY_MILL' || b.next_destination === 'WET_MILL') && (
                      <span className="ml-2 rounded bg-leaf-soft px-1.5 py-0.5 font-sans text-[10px] font-semibold text-leaf">planned for milling</span>
                    )}
                  </span>
                  <span className="block text-xs text-muted">
                    {b.position ?? 'not placed'} · {b.farmers} farmer{b.farmers === 1 ? '' : 's'} · moisture {pct(b.last_moisture_pct)}
                    {b.bag_count ? ` · ${b.bag_count} bags` : ''}
                  </span>
                </span>
                {on ? (
                  <span className="flex items-center gap-1">
                    <input
                      inputMode="decimal"
                      value={pick[b.code]}
                      onChange={(e) => setPick((p) => ({ ...p, [b.code]: e.target.value.replace(/[^0-9.]/g, '') }))}
                      aria-label={`kg to take from ${b.code}`}
                      className="tabular h-10 w-24 rounded-lg border border-line px-2 text-right"
                    />
                    <span className="text-sm text-muted">of {kg(b.kg)}</span>
                  </span>
                ) : (
                  <span className="tabular text-sm text-ink">{kg(b.kg)}</span>
                )}
              </label>
            );
          })}
        </div>
      )}
      <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" className="mt-3 h-11 w-full rounded-xl border border-line bg-white px-3 text-sm" />
      {err && <p className="mt-3 rounded-xl bg-cherry-soft px-4 py-2 text-sm text-cherry">{err}</p>}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <span className="text-sm text-muted">
          {chosen.length} batch{chosen.length === 1 ? '' : 'es'} · <b className="tabular text-ink">{kg(total)}</b>
          {kind === 'DRY' && ' · next: weigh and check moisture'}
        </span>
        <button
          type="button"
          disabled={busy || !chosen.length || total <= 0 || (kind === 'WET' && !method)}
          onClick={start}
          className="gold-fill min-h-12 rounded-xl px-6 font-semibold disabled:opacity-40"
        >
          {busy ? 'Starting…' : 'Issue from store & start'}
        </button>
      </div>
    </Sheet>
  );
}

/* ------------------------------------------------------------------ run panel */

function Sheet({ title, onClose, children, sub }: { title: string; sub?: ReactNode; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/35 backdrop-blur-[2px]" onClick={onClose}>
      <div role="dialog" aria-label={title} className="h-full w-full max-w-2xl overflow-y-auto bg-cream shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-line bg-cream/95 px-5 py-4 backdrop-blur">
          <div>
            <h2 className="font-display text-2xl text-ink">{title}</h2>
            {sub}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="h-10 w-10 rounded-full border border-line bg-white text-lg text-muted">
            ×
          </button>
        </div>
        <div className="px-5 py-5">{children}</div>
      </div>
    </div>
  );
}

function Stepper({ r }: { r: Detail }) {
  const wet = r.kind === 'WET';
  const dried = r.checks.some((c) => c.result === 'DRY') || r.status === 'DRYING';
  const steps = [
    { k: 'issued', label: 'Issued' },
    ...(wet ? [{ k: 'process', label: 'Processing' }] : [{ k: 'check', label: 'Moisture check' }]),
    ...(dried || wet ? [{ k: 'drying', label: 'Drying' }] : []),
    { k: 'ready', label: wet ? 'Dry' : 'Ready to hull' },
    { k: 'done', label: wet ? 'Back in store' : 'Milled & graded' },
  ];
  const at =
    r.status === 'CANCELLED'
      ? -1
      : { CHECK: 1, PROCESSING: 1, DRYING: steps.findIndex((s) => s.k === 'drying'), READY: steps.length - 2, DONE: steps.length }[r.status] ?? 0;
  return (
    <ol className="flex flex-wrap items-center gap-1.5 text-xs">
      {steps.map((s, i) => (
        <li key={s.k} className="flex items-center gap-1.5">
          <span
            className={`inline-flex h-7 items-center rounded-full px-3 font-semibold ${
              i < at ? 'bg-leaf-soft text-leaf' : i === at ? 'bg-roast text-gold-bright' : 'border border-line bg-white text-muted'
            }`}
          >
            {i < at ? '✓ ' : ''}
            {s.label}
          </span>
          {i < steps.length - 1 && <span className="text-line-strong">›</span>}
        </li>
      ))}
    </ol>
  );
}

function RunPanel({ code, o, positions, onClose, onChanged }: { code: string; o: Overview; positions: Position[]; onClose: () => void; onChanged: (msg: string) => void }) {
  const [r, setR] = useState<Detail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [readings, setReadings] = useState<string[]>(['', '', '']);
  const [weight, setWeight] = useState('');
  const [hours, setHours] = useState('');
  const [pnote, setPnote] = useState('');
  const [outs, setOuts] = useState<Record<string, string>>({});
  const [outM, setOutM] = useState('');
  const [pos, setPos] = useState('');
  const [bags, setBags] = useState('');
  const [made, setMade] = useState<{ code: string; grade: string; label: string; product: string; kg: number }[] | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [why, setWhy] = useState('');

  const load = useCallback(() => {
    api<Detail>(`/api/procurement/milling/runs/${code}`)
      .then((d) => {
        setR(d);
        setWeight((w) => w || String(d.checked_kg ?? d.input_kg));
      })
      .catch((e) => setErr(e.message));
  }, [code]);
  useEffect(load, [load]);

  const nums = readings.map((x) => parseFloat(x)).filter((x) => !isNaN(x));
  async function post(path: string, body: unknown, msg: (x: Record<string, unknown>) => string) {
    setBusy(true);
    setErr(null);
    try {
      const x = await api<Record<string, unknown>>(`/api/procurement/milling/runs/${code}/${path}`, { method: 'POST', body: JSON.stringify(body) });
      setReadings(['', '', '']);
      load();
      onChanged(msg(x));
      return x;
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'failed');
    } finally {
      setBusy(false);
    }
  }

  if (!r) return <Sheet title={code} onClose={onClose}>{err ? <p className="text-cherry">{err}</p> : <p className="text-muted">Loading…</p>}</Sheet>;
  const wet = r.kind === 'WET';
  const grades = wet ? (r.method === 'NATURAL' ? ['DRY_CHERRY', 'PULP'] : ['PARCHMENT', 'PULP']) : ['SCREEN_17', 'SCREEN_16', 'SCREEN_15', 'REJECT', 'HUSK'];
  const base = r.checked_kg ?? r.input_kg;
  const parts = grades.map((g) => ({ grade: g, kg: parseFloat(outs[g]) || 0 }));
  const outTotal = parts.reduce((a, p) => a + p.kg, 0);
  const saleable = parts.filter((p) => !['REJECT', 'HUSK', 'PULP'].includes(p.grade)).reduce((a, p) => a + p.kg, 0);
  const stockedCount = parts.filter((p) => !['HUSK', 'PULP'].includes(p.grade) && p.kg > 0).length;
  const trend = r.checks.filter((c) => c.kind !== 'OUTPUT').map((c) => ({ moisture: c.moisture_pct, at: c.at }));
  const doneParts = r.outputs.map((x) => ({ grade: x.grade, kg: x.kg }));

  return (
    <Sheet
      title={runTitle(r)}
      onClose={onClose}
      sub={
        <p className="mt-0.5 text-sm text-muted">
          <span className="font-mono">{r.code}</span> · started {when(r.started_at)} · {daysTxt(r.days)}
        </p>
      }
    >
      <Stepper r={r} />
      {r.status === 'CANCELLED' && <p className="mt-3 rounded-xl bg-cherry-soft px-4 py-2 text-sm text-cherry">Cancelled: {r.cancelled_reason}. The coffee went back to its store batches.</p>}

      {/* what went in */}
      <section className="glass mt-4 rounded-2xl p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-semibold text-ink">From the store</h3>
          <span className="tabular text-sm text-muted">
            issued <b className="text-ink">{kg(r.input_kg)}</b>
            {r.checked_kg != null && (
              <>
                {' '}
                · weighed <b className="text-ink">{kg(r.checked_kg)}</b>
              </>
            )}
          </span>
        </div>
        <ul className="mt-2 flex flex-wrap gap-2 text-sm">
          {r.inputs.map((i) => (
            <li key={i.code} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-3 py-1">
              <Dot p={i.product} /> <span className="font-mono">{i.code}</span> <span className="tabular text-muted">{kg(i.kg)}</span>
            </li>
          ))}
        </ul>
        {r.farmers.length > 0 && (
          <p className="mt-2 text-xs text-muted">
            From {r.farmers.length} farmer{r.farmers.length === 1 ? '' : 's'}:{' '}
            {r.farmers
              .slice(0, 4)
              .map((f) => `${f.name} (${f.district}, ${kg(f.kg, 0)})`)
              .join(', ')}
            {r.farmers.length > 4 ? ` and ${r.farmers.length - 4} more` : ''}
          </p>
        )}
        {(r.fermentation_hours != null || r.process_note) && (
          <p className="mt-2 text-xs text-muted">
            Processing: {r.fermentation_hours != null ? `${r.fermentation_hours} h fermentation` : ''}
            {r.process_note ? ` · ${r.process_note}` : ''}
          </p>
        )}
      </section>

      {/* moisture */}
      {trend.length > 0 && (
        <section className="glass mt-4 rounded-2xl p-4">
          <div className="flex items-baseline justify-between">
            <h3 className="font-semibold text-ink">Moisture</h3>
            <span className="text-sm text-muted">
              {r.start_moisture_pct != null && `${r.start_moisture_pct} % → `}
              <b className={r.moisture_pct != null && r.moisture_pct <= r.target_moisture_pct ? 'text-leaf' : 'text-honey'}>{pct(r.moisture_pct)}</b>
            </span>
          </div>
          <div className="mt-2">
            <MoistureTrend points={trend} target={r.target_moisture_pct} height={trend.length > 1 ? 130 : 70} wide />
          </div>
          <table className="mt-2 w-full text-xs">
            <tbody>
              {r.checks.map((c, i) => (
                <tr key={i} className="border-t border-line">
                  <td className="py-1.5 text-muted">{when(c.at)}</td>
                  <td className="py-1.5">{c.kind === 'PRE' ? 'Before milling' : 'Drying check'}</td>
                  <td className="tabular py-1.5 text-muted">{c.readings?.join(' · ')}</td>
                  <td className="tabular py-1.5 text-right font-semibold">{c.moisture_pct} %</td>
                  <td className="py-1.5 text-right">{c.result === 'MILL' ? <span className="text-leaf">✓ mill</span> : <span className="text-honey">☀ dry</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {/* the action for this step */}
      {r.status === 'PROCESSING' && (
        <section className="glass-night mt-4 rounded-2xl p-4 text-night-text">
          <h3 className="font-semibold text-gold-bright">Processing — {METHODS.find((m) => m.value === r.method)?.label}</h3>
          <p className="mt-1 text-sm text-night-muted">When pulping and fermentation are done, the coffee goes to the drying beds.</p>
          <div className="mt-3 grid gap-2 sm:grid-cols-[10rem_1fr]">
            <input inputMode="decimal" value={hours} onChange={(e) => setHours(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="Fermentation h" className="h-12 rounded-xl border border-white/20 bg-night-2 px-3" />
            <input value={pnote} onChange={(e) => setPnote(e.target.value)} placeholder="Note: tank, water, turning…" className="h-12 rounded-xl border border-white/20 bg-night-2 px-3" />
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => post('process', { fermentation_hours: hours ? parseFloat(hours) : null, note: pnote || null }, () => `${r.code} is on the drying beds.`)}
            className="gold-fill mt-3 min-h-12 w-full rounded-xl font-semibold disabled:opacity-40"
          >
            Processing done — start drying
          </button>
        </section>
      )}

      {(r.status === 'CHECK' || r.status === 'DRYING') && (
        <section className="glass-night mt-4 rounded-2xl p-4 text-night-text">
          <h3 className="font-semibold text-gold-bright">{r.status === 'CHECK' ? 'Weigh and check moisture before milling' : 'Drying check'}</h3>
          <p className="mt-1 text-sm text-night-muted">
            {r.status === 'CHECK'
              ? `At ${r.target_moisture_pct} % or below it goes to hulling. Above that, it goes to drying first.`
              : `Check every day or two. At ${r.target_moisture_pct} % or below it is ready to ${wet ? 'go back to the store' : 'hull'}.`}
          </p>
          {r.status === 'CHECK' && (
            <label className="mt-3 flex items-center gap-2 text-sm">
              Weight on the scale
              <input inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value.replace(/[^0-9.]/g, ''))} className="tabular h-12 w-28 rounded-xl border border-white/20 bg-night-2 px-3 text-right text-lg" />
              kg <span className="text-night-muted">(issued {kg(r.input_kg)})</span>
            </label>
          )}
          <div className="mt-3 [&_input]:border-white/20 [&_input]:bg-night-2 [&_input]:text-night-text">
            <Readings value={readings} onChange={setReadings} min={o.rule.min_readings} />
          </div>
          <div className="mt-3">
            <Verdict readings={nums} target={r.target_moisture_pct} kind={r.kind} min={o.rule.min_readings} />
          </div>
          <button
            type="button"
            disabled={busy || nums.length < o.rule.min_readings || (r.status === 'CHECK' && !(parseFloat(weight) > 0))}
            onClick={() =>
              post('check', { client_ref: ref(), readings: nums, kg: r.status === 'CHECK' ? parseFloat(weight) : null }, (x) => `${r.code}: ${x.decision}.`)
            }
            className="gold-fill mt-3 min-h-12 w-full rounded-xl font-semibold disabled:opacity-40"
          >
            Save check
          </button>
        </section>
      )}

      {r.status === 'READY' && !made && (
        <section className="glass mt-4 rounded-2xl p-4">
          <h3 className="font-semibold text-ink">{wet ? 'Weigh what goes back to the store' : 'Hull and grade — weigh every output'}</h3>
          <p className="mt-1 text-sm text-muted">
            In: <b className="tabular text-ink">{kg(base)}</b> at {pct(r.moisture_pct)}.{' '}
            {wet ? '' : 'Each screen grade becomes its own green bean batch in the Central store.'}
          </p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {grades.map((g) => (
              <label key={g} className="flex items-center gap-3 rounded-xl border border-line bg-white px-3 py-2">
                <span className="inline-block h-8 w-8 shrink-0 rounded-full" style={{ background: OUT[g].color }} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-ink">{OUT[g].label}</span>
                  {OUT[g].hint && <span className="block text-xs text-muted">{OUT[g].hint}</span>}
                </span>
                <input
                  inputMode="decimal"
                  value={outs[g] ?? ''}
                  onChange={(e) => setOuts((s) => ({ ...s, [g]: e.target.value.replace(/[^0-9.]/g, '') }))}
                  aria-label={`${OUT[g].label} kg`}
                  className="tabular h-11 w-24 rounded-lg border border-line px-2 text-right text-lg"
                />
                <span className="text-sm text-muted">kg</span>
              </label>
            ))}
          </div>
          <div className="mt-4">
            <MassBalance base={base} parts={parts} />
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl bg-white px-2 py-2">
              <div className="text-xs text-muted">{wet ? 'Back to store' : 'Green beans'}</div>
              <div className="tabular font-display text-xl text-ink">{kg(saleable)}</div>
            </div>
            <div className="rounded-xl bg-white px-2 py-2">
              <div className="text-xs text-muted">Yield</div>
              <div className="tabular font-display text-xl text-ink">{r.input_kg ? pct((saleable / r.input_kg) * 100) : '–'}</div>
            </div>
            <div className="rounded-xl bg-white px-2 py-2">
              <div className="text-xs text-muted">Not weighed</div>
              <div className={`tabular font-display text-xl ${outTotal > base * 1.02 ? 'text-cherry' : 'text-ink'}`}>{kg(base - outTotal)}</div>
            </div>
          </div>
          {(() => {
            // usual green yield: parchment ~78-82 %, dry cherry ~48-55 %; wet: parchment ~18-22 %, dry cherry ~38-45 % of red cherry
            const y = r.input_kg ? (saleable / r.input_kg) * 100 : 0;
            const [lo, hi, usual] = wet
              ? r.method === 'NATURAL'
                ? [25, 60, '38–45 %']
                : [12, 35, '18–22 %']
              : r.product_in === 'DRY_CHERRY'
                ? [35, 70, '48–55 %']
                : [60, 90, '78–82 %'];
            if (saleable <= 0 || (y >= lo && y <= hi)) return null;
            return (
              <p className="mt-2 rounded-xl bg-honey-soft px-3 py-2 text-sm text-honey">
                Yield {y.toFixed(1)} % looks {y > hi ? 'too high' : 'too low'}: {PRODUCTS[r.product_in]?.label.toLowerCase()} usually gives about {usual}
                {wet ? '' : ' green beans'}. Check the weights before saving.
              </p>
            );
          })()}
          {outTotal > base * 1.02 && (
            <p className="mt-2 rounded-xl bg-cherry-soft px-3 py-2 text-sm text-cherry">
              The outputs add up to {kg(outTotal)}, more than the {kg(base)} that went in. Check the weights.
            </p>
          )}
          <div className="mt-3 grid gap-2 sm:grid-cols-3">
            <input inputMode="decimal" value={outM} onChange={(e) => setOutM(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="Moisture out %" className="h-11 rounded-xl border border-line bg-white px-3 text-sm" />
            {stockedCount === 1 && (
              <>
                <select value={pos} onChange={(e) => setPos(e.target.value)} className="h-11 rounded-xl border border-line bg-white px-3 text-sm">
                  <option value="">Place later</option>
                  {positions
                    .filter((p) => p.active)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.code} · {kg(Math.max(0, (p.capacity_kg ?? 0) - p.kg), 0)} free
                      </option>
                    ))}
                </select>
                <input inputMode="numeric" value={bags} onChange={(e) => setBags(e.target.value.replace(/\D/g, ''))} placeholder="Bags" className="h-11 rounded-xl border border-line bg-white px-3 text-sm" />
              </>
            )}
          </div>
          <button
            type="button"
            disabled={busy || saleable <= 0 || outTotal > base * 1.02}
            onClick={async () => {
              const x = await post(
                'finish',
                {
                  client_ref: ref(),
                  outputs: parts.filter((p) => p.kg > 0 || ['HUSK', 'PULP'].includes(p.grade)),
                  out_moisture_pct: outM ? parseFloat(outM) : null,
                  position_id: stockedCount === 1 && pos ? pos : null,
                  bag_count: stockedCount === 1 && bags ? parseInt(bags) : null,
                },
                (y) => `${r.code} milled: ${(y.batches as unknown[]).length} new batch${(y.batches as unknown[]).length === 1 ? '' : 'es'} in the Central store, yield ${y.yield_pct} %.`,
              );
              if (x) setMade(x.batches as typeof made);
            }}
            className="gold-fill mt-3 min-h-12 w-full rounded-xl font-semibold disabled:opacity-40"
          >
            {wet ? 'Send to the Central store' : 'Milled — send green beans to the Central store'}
          </button>
        </section>
      )}

      {(r.status === 'DONE' || made) && (
        <section className="glass mt-4 rounded-2xl p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="font-semibold text-ink">Back in the Central store</h3>
            <span className="text-sm text-muted">
              yield <b className="tabular text-ink">{pct(r.yield_pct)}</b> of {kg(r.input_kg)} · out at {pct(r.out_moisture_pct)}
            </span>
          </div>
          {doneParts.length > 0 && (
            <div className="mt-3">
              <MassBalance base={base} parts={doneParts} />
            </div>
          )}
          <ul className="mt-3 divide-y divide-line overflow-hidden rounded-xl border border-line bg-white">
            {r.outputs
              .filter((x) => x.batch_code)
              .map((x) => (
                <li key={x.grade} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
                  <span className="inline-block h-3 w-3 rounded-sm" style={{ background: OUT[x.grade]?.color }} />
                  <span className="w-28 font-semibold text-ink">{x.label}</span>
                  <span className="font-mono text-muted">{x.batch_code}</span>
                  <span className="tabular ml-auto text-ink">{kg(x.kg)}</span>
                  <span className="text-xs text-muted">{x.position ?? 'not placed'}</span>
                  <button
                    type="button"
                    onClick={() =>
                      printBatchLabels({
                        code: x.batch_code!,
                        product: wet ? (r.method === 'NATURAL' ? 'DRY_CHERRY' : 'PARCHMENT') : 'GREEN_BEANS',
                        kind: 'MIXED',
                        kg: x.kg,
                        created_at: r.finished_at ?? new Date().toISOString(),
                        position: x.position,
                        last_moisture_pct: r.out_moisture_pct,
                      })
                    }
                    className="rounded-lg border border-line px-2.5 py-1 text-xs text-ink"
                  >
                    Label
                  </button>
                </li>
              ))}
          </ul>
          <Link href="/store" className="mt-3 inline-block text-sm text-gold-deep underline">
            Place them in the store →
          </Link>
        </section>
      )}

      {err && <p className="mt-3 rounded-xl bg-cherry-soft px-4 py-2 text-sm text-cherry">{err}</p>}

      {!['DONE', 'CANCELLED'].includes(r.status) && !made && (
        <div className="mt-6 border-t border-line pt-4">
          {cancelling ? (
            <div className="flex flex-wrap gap-2">
              <input value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Why cancel?" className="h-11 flex-1 rounded-xl border border-line bg-white px-3 text-sm" />
              <button
                type="button"
                disabled={busy || why.trim().length < 3}
                onClick={() => post('cancel', { reason: why.trim() }, () => `${r.code} cancelled; the coffee is back in its store batches.`)}
                className="h-11 rounded-xl bg-cherry px-4 text-sm font-semibold text-white disabled:opacity-40"
              >
                Cancel run
              </button>
            </div>
          ) : (
            <button type="button" onClick={() => setCancelling(true)} className="text-sm text-muted underline">
              Cancel this run and return the coffee to the store
            </button>
          )}
        </div>
      )}
    </Sheet>
  );
}

/* ------------------------------------------------------------------ page */

export default function MillingPage() {
  const [o, setO] = useState<Overview | null>(null);
  const [positions, setPositions] = useState<Position[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [starting, setStarting] = useState<string | null | false>(false);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [x, s] = await Promise.all([
        api<Overview>('/api/procurement/milling/overview'),
        api<{ positions: Position[] }>('/api/procurement/store/overview').catch(() => ({ positions: [] })),
      ]);
      setO(x);
      setPositions(s.positions);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'failed');
    }
  }, []);
  useEffect(() => {
    load();
    const q = new URLSearchParams(window.location.search);
    if (q.get('run')) setOpen(q.get('run'));
    if (q.get('batch')) setStarting(q.get('batch'));
  }, [load]);

  const byStage = useMemo(() => {
    const m: Record<string, Run[]> = {};
    STAGES.forEach((s) => (m[s.key] = (o?.runs ?? []).filter((r) => s.statuses.includes(r.status))));
    return m;
  }, [o]);
  const planned = (o?.available ?? []).filter((b) => b.next_destination === 'DRY_MILL' || b.next_destination === 'WET_MILL');

  return (
    <div className="xi-stage min-h-screen">
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        <div className="glass-night relative overflow-hidden rounded-3xl px-6 py-5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/ximalaya-mark.png" alt="" aria-hidden className="pointer-events-none absolute -bottom-8 -right-6 w-64 opacity-[0.16]" />
          <div className="relative flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="text-[11px] uppercase tracking-[0.22em] text-night-muted">Ximalaya · Processing</div>
              <h1 className="gold-text mt-1 font-display text-4xl">Milling</h1>
              <p className="mt-1 text-sm text-night-text">Central store → moisture check → hulling &amp; grading → back to the store</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Link href="/store" className="inline-flex min-h-11 items-center rounded-xl border border-white/20 bg-white/5 px-4 text-sm text-night-text">
                Central store
              </Link>
              <button type="button" onClick={() => setStarting(null)} disabled={!o} className="gold-fill min-h-11 rounded-xl px-5 text-sm font-semibold disabled:opacity-40">
                + Start a run
              </button>
            </div>
          </div>
        </div>

        {/* the 11 % rule */}
        <div className="glass mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-2xl px-5 py-3 text-sm">
          <span className="font-semibold text-ink">Before milling: weigh + {o?.rule.min_readings ?? 3} moisture readings</span>
          <span className="inline-flex items-center gap-2 text-leaf">
            <span className="tabular rounded-full bg-leaf-soft px-2.5 py-0.5 font-semibold">≤ {o?.rule.max_moisture ?? 11} %</span> hull now
          </span>
          <span className="inline-flex items-center gap-2 text-honey">
            <span className="tabular rounded-full bg-honey-soft px-2.5 py-0.5 font-semibold">&gt; {o?.rule.max_moisture ?? 11} %</span> dry first, then mill
          </span>
        </div>

        {flash && (
          <div className="mt-4 flex items-start justify-between gap-3 rounded-2xl border border-leaf/30 bg-leaf-soft px-5 py-3 text-sm text-leaf">
            <span>✓ {flash}</span>
            <button type="button" onClick={() => setFlash(null)} className="text-xs underline">
              close
            </button>
          </div>
        )}
        {error && <div className="mt-4 rounded-2xl border border-cherry/30 bg-cherry-soft px-5 py-3 text-sm text-cherry">{error}</div>}

        {o && (
          <>
            <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
              {[
                ['Moisture check', String(o.stats.checking), 'runs waiting'],
                ['Drying', String(o.stats.drying), `until ≤ ${o.rule.max_moisture} %`],
                ['Ready to mill', String(o.stats.ready), 'hull & grade'],
                ['Green beans', kg(o.stats.green_this_month_kg, 0), 'milled this month'],
                ['Average yield', pct(o.stats.avg_yield_pct), 'green ÷ input'],
              ].map(([t, v, s]) => (
                <div key={t} className="glass rounded-2xl px-4 py-3">
                  <div className="text-xs text-muted">{t}</div>
                  <div className="tabular font-display text-2xl text-ink">{v}</div>
                  <div className="text-xs text-muted">{s}</div>
                </div>
              ))}
            </div>

            {planned.length > 0 && (
              <div className="glass mt-4 rounded-2xl px-5 py-3">
                <div className="text-sm font-semibold text-ink">Planned for milling in the store</div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {planned.map((b) => (
                    <button key={b.code} type="button" onClick={() => setStarting(b.code)} className="inline-flex items-center gap-2 rounded-full border border-line bg-white px-3 py-1.5 text-sm">
                      <Dot p={b.product} /> <span className="font-mono">{b.code}</span> <span className="tabular text-muted">{kg(b.kg)}</span>
                      <span className="text-gold-deep">Start →</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* the board */}
            <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
              {STAGES.map((s) => (
                <section key={s.key} className="glass rounded-2xl p-3">
                  <div className="px-1">
                    <h2 className="whitespace-nowrap font-display text-lg text-ink">{s.label}</h2>
                    <span className="block text-xs text-muted">{s.hint}</span>
                  </div>
                  <div className="mt-2 space-y-2">
                    {byStage[s.key].length === 0 && <p className="rounded-xl border border-dashed border-line px-3 py-4 text-center text-xs text-muted">Nothing here</p>}
                    {byStage[s.key].map((r) => {
                      const wet = r.kind === 'WET';
                      return (
                        <button
                          key={r.code}
                          type="button"
                          onClick={() => setOpen(r.code)}
                          className={`w-full rounded-xl p-3 text-left transition hover:-translate-y-0.5 ${s.key === 'ready' ? 'glass-night text-night-text' : 'bg-white text-ink shadow-sm'}`}
                        >
                          <div className="flex items-center gap-2">
                            <Dot p={r.product_in} />
                            <span className={`text-sm font-semibold ${s.key === 'ready' ? 'text-gold-bright' : 'text-ink'}`}>{runTitle(r)}</span>
                          </div>
                          <div className={`mt-0.5 flex justify-between font-mono text-xs ${s.key === 'ready' ? 'text-night-muted' : 'text-muted'}`}>
                            <span>{r.code}</span>
                            <span>{daysTxt(r.days)}</span>
                          </div>
                          <div className="mt-2 flex items-end justify-between gap-2">
                            <span className="tabular text-lg">{kg(r.checked_kg ?? r.input_kg, 0)}</span>
                            {r.status === 'DONE' ? (
                              <span className="tabular text-sm">
                                yield <b>{pct(r.yield_pct)}</b>
                              </span>
                            ) : r.moisture_pct != null ? (
                              <span
                                className={`tabular text-sm font-semibold ${
                                  r.moisture_pct <= r.target_moisture_pct ? (s.key === 'ready' ? 'text-[#8fd6a8]' : 'text-leaf') : 'text-honey'
                                }`}
                              >
                                {r.moisture_pct} %
                              </span>
                            ) : (
                              <span className="text-xs text-honey">{r.status === 'PROCESSING' ? `${wet ? 'processing' : ''}` : 'not checked'}</span>
                            )}
                          </div>
                          {r.status === 'DRYING' && (r.trend?.length ?? 0) > 0 && (
                            <div className="mt-1 h-8">
                              <MoistureTrend points={r.trend!} target={r.target_moisture_pct} />
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>

            {o.runs.some((r) => r.status === 'CANCELLED') && (
              <p className="mt-3 text-xs text-muted">
                Cancelled:{' '}
                {o.runs
                  .filter((r) => r.status === 'CANCELLED')
                  .map((r) => (
                    <button key={r.code} type="button" onClick={() => setOpen(r.code)} className="mr-2 font-mono underline">
                      {r.code}
                    </button>
                  ))}
              </p>
            )}
          </>
        )}
      </div>

      {o && starting !== false && (
        <StartRun
          o={o}
          preset={starting}
          onClose={() => setStarting(false)}
          onDone={(code) => {
            setStarting(false);
            setFlash(`${code} started — the coffee is issued from the store.`);
            load();
            setOpen(code);
          }}
        />
      )}
      {o && open && <RunPanel code={open} o={o} positions={positions} onClose={() => setOpen(null)} onChanged={(m) => {
            setFlash(m);
            load();
          }} />}
    </div>
  );
}
