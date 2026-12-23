'use client';

/**
 * Farm map: every farmer's plot, what they delivered this season, and where their coffee is now.
 */
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { MapFarmer } from '@/components/farm/FarmMapView';
import type { Boundary, PlotLocation } from '@/components/intake/PlotLocationPicker';

const FarmMapView = dynamic(() => import('@/components/farm/FarmMapView'), {
  ssr: false,
  loading: () => <div className="grid h-[min(72vh,640px)] place-items-center rounded-2xl bg-[#2c2a27] text-sm text-night-muted">Loading the map…</div>,
});
const PlotLocationPicker = dynamic(() => import('@/components/intake/PlotLocationPicker'), { ssr: false });

/* ------------------------------------------------------------------ types */

interface Plot {
  id: string;
  label: string;
  area_ha: number;
  altitude: number;
  point: [number, number] | null;
  boundary: [number, number][] | null;
  eudr_verified: boolean;
  eudr_geo_ok: boolean;
}
interface Farmer extends MapFarmer {
  type: string;
  district: string;
  altitude: number | null;
  deliveries: number;
  npr: number;
  last_at: string | null;
  moisture: number | null;
  by_product: Record<string, number>;
  plots: Plot[];
  area_ha: number;
  mapped: boolean;
  eudr: 'VERIFIED' | 'READY' | 'MISSING';
}
interface Overview {
  period: string;
  since: string | null;
  farmers: Farmer[];
  districts: string[];
  totals: {
    farmers: number;
    mapped: number;
    plots: number;
    area_ha: number;
    kg: number;
    kg_mapped: number;
    altitude_min: number | null;
    altitude_max: number | null;
    eudr_verified: number;
    eudr_ready: number;
  };
}
interface Detail {
  id: string;
  code: string;
  name: string;
  type: string;
  district: string;
  altitude: number | null;
  phone: string | null;
  plots: Plot[];
  lots: { code: string; product: string; kg: number; at: string | null; grade: string | null; moisture: number | null; npr: number; state: string }[];
  where_now: {
    at_collection_kg: number;
    in_transit_kg: number;
    batches: { code: string; product: string; grade: string | null; kind: string; location: string; position: string | null; mill_run: string | null; kg: number }[];
  };
}

/* ------------------------------------------------------------------ helpers */

const PRODUCTS: Record<string, { label: string; color: string }> = {
  RED_CHERRY: { label: 'Red cherry', color: '#c8453b' },
  DRY_CHERRY: { label: 'Dry cherry', color: '#257de0' },
  PARCHMENT: { label: 'Parchment', color: '#e0a020' },
  GREEN_BEANS: { label: 'Green bean', color: '#2e8b57' },
  ROASTED_BEANS: { label: 'Roasted', color: '#6b3e1e' },
};
const GRADE: Record<string, string> = {
  SCREEN_17: 'Screen 17',
  SCREEN_16: 'Screen 16',
  SCREEN_15: 'Screen 15',
  SCREEN_18: 'Screen 18+',
  SCREEN_14: 'Screen 14–15',
  SCREEN_LOW: 'Below 14',
  REJECT: 'Below 15 & rejects',
};
// one hue, light -> deep, for "how much" (kg) on top of satellite imagery
const GOLD = ['#fbeec8', '#f3cf73', '#d9a23f', '#a8711c', '#6e4a0e'];
// altitude: one green hue, light (low) -> deep (high)
const ALT_BINS: { max: number; label: string; color: string }[] = [
  { max: 1000, label: 'below 1,000 m', color: '#d9eedf' },
  { max: 1200, label: '1,000–1,200 m', color: '#9fd0b0' },
  { max: 1400, label: '1,200–1,400 m', color: '#5fae7e' },
  { max: 1600, label: '1,400–1,600 m', color: '#2e8b57' },
  { max: 99999, label: '1,600 m and above', color: '#1a5634' },
];
const EUDR: Record<Farmer['eudr'], { label: string; color: string; hint: string }> = {
  VERIFIED: { label: 'EUDR verified', color: '#2f9e5b', hint: 'checked and signed off' },
  READY: { label: 'Location complete', color: '#efc45f', hint: 'ready to verify' },
  MISSING: { label: 'Location missing', color: '#e46a5e', hint: 'no pin, or >4 ha without a boundary' },
};

const kg = (n: number | null | undefined, d = 0) => (n == null ? '–' : `${n.toLocaleString('en-IN', { maximumFractionDigits: d })} kg`);
const npr = (n: number) => `Rs ${n.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
const ha = (n: number) => `${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })} ha`;
const day = (s: string | null) => (s ? new Date(s).toLocaleDateString('en-GB', { timeZone: 'Asia/Kathmandu', day: 'numeric', month: 'short', year: 'numeric' }) : '–');

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...init });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof d.detail === 'string' ? d.detail : Array.isArray(d.detail) ? d.detail[0]?.msg ?? `HTTP ${res.status}` : `HTTP ${res.status}`);
  return d as T;
}

/** kg bins from the data: 5 even steps up to the largest farmer */
function kgBins(farmers: Farmer[]) {
  const max = Math.max(1, ...farmers.map((f) => f.kg));
  const step = max / 5;
  return GOLD.map((color, i) => ({ max: i === 4 ? Infinity : step * (i + 1), color, label: i === 0 ? `up to ${kg(step)}` : i === 4 ? `${kg(step * 4)} +` : `${kg(step * i)}–${kg(step * (i + 1))}` }));
}

function ProductBar({ by }: { by: Record<string, number> }) {
  const total = Object.values(by).reduce((a, b) => a + b, 0);
  if (!total) return <p className="text-sm text-muted">No deliveries in this period.</p>;
  const parts = Object.entries(by).sort((a, b) => Object.keys(PRODUCTS).indexOf(a[0]) - Object.keys(PRODUCTS).indexOf(b[0]));
  return (
    <div>
      <div className="flex h-3 overflow-hidden rounded-full bg-line">
        {parts.map(([p, v]) => (
          <div key={p} title={`${PRODUCTS[p]?.label ?? p}: ${kg(v)}`} className="h-full border-r-2 border-white last:border-r-0" style={{ width: `${(v / total) * 100}%`, background: PRODUCTS[p]?.color }} />
        ))}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
        {parts.map(([p, v]) => (
          <span key={p} className="inline-flex items-center gap-1">
            <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: PRODUCTS[p]?.color }} />
            {PRODUCTS[p]?.label} <span className="tabular text-ink">{kg(v)}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ farmer panel */

function FarmerPanel({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: (msg: string) => void }) {
  const [d, setD] = useState<Detail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [loc, setLoc] = useState<PlotLocation | null>(null);
  const [bnd, setBnd] = useState<Boundary>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<Detail>(`/api/procurement/farm-map/farmers/${id}`)
      .then((x) => {
        setD(x);
        setErr(null);
      })
      .catch((e) => setErr(e.message));
  }, [id]);
  useEffect(() => {
    setEditing(null);
    load();
  }, [load]);

  function startEdit(p: Plot | null) {
    setEditing(p ? p.id : 'new');
    setLoc(p?.point ? { lat: p.point[0], lng: p.point[1], accuracyM: null, altitudeM: null } : null);
    setBnd(p?.boundary ?? []);
  }
  async function savePlot() {
    if (!d) return;
    setBusy(true);
    setErr(null);
    try {
      await api(`/api/procurement/farm-map/farmers/${d.id}/plot`, {
        method: 'PUT',
        body: JSON.stringify({
          plot_id: editing === 'new' ? null : editing,
          label: d.plots.find((p) => p.id === editing)?.label ?? 'Main plot',
          lat: loc?.lat ?? null,
          lng: loc?.lng ?? null,
          boundary: bnd.length >= 3 ? bnd : null,
          altitude: loc?.altitudeM ? Math.round(loc.altitudeM) : null,
        }),
      });
      setEditing(null);
      load();
      onChanged(`${d.name}'s plot saved.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'failed');
    } finally {
      setBusy(false);
    }
  }
  async function eudr(p: Plot, v: boolean) {
    setBusy(true);
    setErr(null);
    try {
      await api(`/api/procurement/farm-map/plots/${p.id}/eudr`, { method: 'POST', body: JSON.stringify({ verified: v }) });
      load();
      onChanged(v ? `${p.label} marked EUDR verified.` : `${p.label}: EUDR verification removed.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'failed');
    } finally {
      setBusy(false);
    }
  }

  if (!d) return <div className="glass rounded-2xl p-5 text-sm text-muted">{err ?? 'Loading…'}</div>;
  const w = d.where_now;
  const stored = w.batches.reduce((a, b) => a + b.kg, 0);
  return (
    <div className="glass rounded-2xl p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-xs uppercase tracking-[0.16em] text-muted">{d.type === 'COOPERATIVE' || d.code.startsWith('C-') ? 'Cooperative' : 'Farmer'} · {d.code}</div>
          <h2 className="font-display text-2xl text-ink">{d.name}</h2>
          <p className="text-sm text-muted">
            {d.district}
            {d.altitude ? ` · ${d.altitude.toLocaleString('en-IN')} m` : ''}
            {d.phone ? (
              <>
                {' · '}
                <a href={`tel:${d.phone}`} className="text-gold-deep underline">
                  {d.phone}
                </a>
              </>
            ) : null}
          </p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="h-9 w-9 shrink-0 rounded-full border border-line bg-white text-muted">
          ×
        </button>
      </div>

      {/* plots */}
      <h3 className="mt-4 text-sm font-semibold text-ink">Plots</h3>
      {d.plots.length === 0 && <p className="mt-1 text-sm text-honey">No location yet.</p>}
      <ul className="mt-2 space-y-2">
        {d.plots.map((p) => (
          <li key={p.id} className="rounded-xl border border-line bg-white px-3 py-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-ink">{p.label}</span>
              <span className="text-xs text-muted">
                {p.boundary ? `boundary · ${ha(p.area_ha)}` : p.point ? 'pin only' : 'no location'}
                {p.altitude ? ` · ${p.altitude.toLocaleString('en-IN')} m` : ''}
              </span>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {p.eudr_verified ? (
                <span className="rounded-full bg-leaf-soft px-2.5 py-1 text-xs font-semibold text-leaf">✓ EUDR verified</span>
              ) : p.eudr_geo_ok ? (
                <span className="rounded-full bg-gold-soft px-2.5 py-1 text-xs font-semibold text-gold-deep">Location complete</span>
              ) : (
                <span className="rounded-full bg-cherry-soft px-2.5 py-1 text-xs font-semibold text-cherry">Over 4 ha: draw the boundary</span>
              )}
              <button type="button" onClick={() => startEdit(p)} className="rounded-lg border border-line px-2.5 py-1 text-xs text-ink">
                Edit location
              </button>
              {p.eudr_geo_ok && (
                <button type="button" disabled={busy} onClick={() => eudr(p, !p.eudr_verified)} className="rounded-lg border border-line px-2.5 py-1 text-xs text-ink disabled:opacity-40">
                  {p.eudr_verified ? 'Remove verification' : 'Mark EUDR verified'}
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {!editing && (
        <button type="button" onClick={() => startEdit(null)} className="mt-2 text-sm text-gold-deep underline">
          + Add {d.plots.length ? 'another plot' : 'the plot location'}
        </button>
      )}
      {editing && (
        <div className="mt-3 rounded-2xl border border-gold/40 bg-white p-3">
          <PlotLocationPicker value={loc} onChange={setLoc} boundary={bnd} onBoundaryChange={setBnd} />
          <div className="mt-3 flex gap-2">
            <button type="button" disabled={busy || (!loc && bnd.length < 3)} onClick={savePlot} className="gold-fill min-h-11 flex-1 rounded-xl font-semibold disabled:opacity-40">
              Save plot
            </button>
            <button type="button" onClick={() => setEditing(null)} className="min-h-11 rounded-xl border border-line px-4 text-sm">
              Cancel
            </button>
          </div>
          <p className="mt-2 text-xs text-muted">Changing a verified plot removes its EUDR verification until it is checked again.</p>
        </div>
      )}

      {/* where their coffee is now */}
      <h3 className="mt-5 text-sm font-semibold text-ink">Where their coffee is now</h3>
      <div className="mt-2 grid grid-cols-3 gap-2 text-center">
        {[
          ['At collection', w.at_collection_kg],
          ['On the truck', w.in_transit_kg],
          ['In the store', stored],
        ].map(([t, v]) => (
          <div key={t as string} className="rounded-xl bg-white px-2 py-2">
            <div className="text-xs text-muted">{t}</div>
            <div className="tabular font-display text-lg text-ink">{kg(v as number)}</div>
          </div>
        ))}
      </div>
      {w.batches.length > 0 && (
        <ul className="mt-2 divide-y divide-line overflow-hidden rounded-xl border border-line bg-white text-sm">
          {w.batches.map((b) => (
            <li key={b.code} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-2">
              <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: PRODUCTS[b.product]?.color }} />
              <span className="min-w-0 flex-1 truncate text-ink">
                {PRODUCTS[b.product]?.label}
                {b.grade ? ` · ${GRADE[b.grade] ?? b.grade}` : ''}
              </span>
              <span className="tabular text-ink">{kg(b.kg, 1)}</span>
              <span className="w-full font-mono text-xs text-muted">{b.code}</span>
              <span className="w-full text-xs text-muted">
                {b.location}
                {b.position ? ` · ${b.position}` : ' · not placed'}
                {b.mill_run ? (
                  <>
                    {' · milled in '}
                    <Link href={`/milling?run=${b.mill_run}`} className="font-mono underline">
                      {b.mill_run}
                    </Link>
                  </>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-1 text-xs text-muted">Their share of each batch, by weight. Mixed batches hold coffee from several farmers.</p>

      {/* deliveries */}
      <h3 className="mt-5 text-sm font-semibold text-ink">Recent deliveries</h3>
      <table className="mt-2 w-full text-xs">
        <tbody>
          {d.lots.map((l) => (
            <tr key={l.code} className="border-t border-line">
              <td className="py-1.5 text-muted">{day(l.at)}</td>
              <td className="py-1.5">
                <span className="mr-1 inline-block h-2 w-2 rounded-sm" style={{ background: PRODUCTS[l.product]?.color }} />
                {PRODUCTS[l.product]?.label ?? l.product}
              </td>
              <td className="tabular py-1.5 text-right">{kg(l.kg, 1)}</td>
              <td className="tabular py-1.5 text-right text-muted">{l.moisture != null ? `${l.moisture} %` : ''}</td>
              <td className="tabular py-1.5 text-right">{npr(l.npr)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {err && <p className="mt-3 rounded-xl bg-cherry-soft px-3 py-2 text-sm text-cherry">{err}</p>}
    </div>
  );
}

/* ------------------------------------------------------------------ page */

export default function FarmMapPage() {
  const [period, setPeriod] = useState<'season' | '12m' | 'all'>('season');
  const [o, setO] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [colorBy, setColorBy] = useState<'kg' | 'altitude' | 'eudr'>('kg');
  const [q, setQ] = useState('');
  const [district, setDistrict] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);

  const load = useCallback(() => {
    api<Overview>(`/api/procurement/farm-map?period=${period}`)
      .then((x) => {
        setO(x);
        setError(null);
      })
      .catch((e) => setError(e.message));
  }, [period]);
  useEffect(load, [load]);

  const farmers = o?.farmers ?? [];
  const bins = useMemo(() => kgBins(farmers), [farmers]);
  const colorOf = useCallback(
    (f: MapFarmer) => {
      const x = f as Farmer;
      if (colorBy === 'eudr') return EUDR[x.eudr].color;
      if (colorBy === 'altitude') return (ALT_BINS.find((b) => (x.altitude ?? 0) < b.max) ?? ALT_BINS[4]).color;
      return (bins.find((b) => x.kg <= b.max) ?? bins[4]).color;
    },
    [colorBy, bins],
  );
  const match = useCallback(
    (f: Farmer) =>
      (!district || f.district === district) &&
      (!q.trim() || `${f.name} ${f.code} ${f.district}`.toLowerCase().includes(q.trim().toLowerCase())),
    [district, q],
  );
  const dimIds = useMemo(() => new Set(farmers.filter((f) => !match(f)).map((f) => f.id)), [farmers, match]);
  const mapped = useMemo(() => farmers.filter((f) => f.mapped), [farmers]);
  const listed = farmers.filter(match).sort((a, b) => b.kg - a.kg);
  const legend =
    colorBy === 'kg'
      ? bins.map((b) => ({ color: b.color, label: b.label }))
      : colorBy === 'altitude'
        ? ALT_BINS.map((b) => ({ color: b.color, label: b.label }))
        : (Object.keys(EUDR) as Farmer['eudr'][]).map((k) => ({ color: EUDR[k].color, label: `${EUDR[k].label} (${farmers.filter((f) => f.eudr === k).length})` }));
  const t = o?.totals;

  return (
    <div className="xi-stage min-h-screen">
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <div className="glass-night relative overflow-hidden rounded-3xl px-6 py-5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/ximalaya-mark.png" alt="" aria-hidden className="pointer-events-none absolute -bottom-8 -right-6 w-64 opacity-[0.16]" />
          <div className="relative flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="text-[11px] uppercase tracking-[0.22em] text-night-muted">Ximalaya · Sourcing</div>
              <h1 className="gold-text mt-1 font-display text-4xl">Farm map</h1>
              <p className="mt-1 text-sm text-night-text">Where our coffee grows, who grows it, and where it is now</p>
            </div>
            <div className="flex overflow-hidden rounded-xl border border-white/20">
              {(
                [
                  ['season', 'This season'],
                  ['12m', '12 months'],
                  ['all', 'All time'],
                ] as const
              ).map(([k, l]) => (
                <button key={k} type="button" onClick={() => setPeriod(k)} aria-pressed={period === k} className={`min-h-11 px-4 text-sm ${period === k ? 'gold-fill font-semibold' : 'bg-white/5 text-night-text'}`}>
                  {l}
                </button>
              ))}
            </div>
          </div>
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

        {t && (
          <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
            {[
              ['On the map', `${t.mapped} of ${t.farmers}`, t.mapped < t.farmers ? `${t.farmers - t.mapped} still need a location` : 'every farmer located'],
              ['Plots', `${t.plots} · ${ha(t.area_ha)}`, 'drawn or pinned'],
              ['Coffee delivered', kg(t.kg), period === 'season' ? 'this season' : period === '12m' ? 'last 12 months' : 'all time'],
              ['Altitude', t.altitude_min ? `${t.altitude_min.toLocaleString('en-IN')}–${(t.altitude_max ?? 0).toLocaleString('en-IN')} m` : '–', 'lowest to highest farm'],
              ['EUDR', `${t.eudr_verified} verified`, `${t.eudr_ready} more ready to verify`],
            ].map(([a, b, c]) => (
              <div key={a} className="glass rounded-2xl px-4 py-3">
                <div className="text-xs text-muted">{a}</div>
                <div className="tabular font-display text-2xl text-ink">{b}</div>
                <div className="text-xs text-muted">{c}</div>
              </div>
            ))}
          </div>
        )}

        <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
          <div>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <span className="text-sm text-muted">Colour by</span>
              {(
                [
                  ['kg', 'Coffee delivered'],
                  ['altitude', 'Altitude'],
                  ['eudr', 'EUDR'],
                ] as const
              ).map(([k, l]) => (
                <button key={k} type="button" onClick={() => setColorBy(k)} aria-pressed={colorBy === k} className={`min-h-9 rounded-full border px-3.5 text-sm ${colorBy === k ? 'border-roast bg-roast text-white' : 'border-line bg-white text-ink'}`}>
                  {l}
                </button>
              ))}
            </div>
            <FarmMapView farmers={mapped} colorOf={colorOf} selectedId={sel} onSelect={setSel} dimIds={dimIds} />
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
              {legend.map((x) => (
                <span key={x.label} className="inline-flex items-center gap-1.5">
                  <span className="inline-block h-3 w-3 rounded-sm border border-black/15" style={{ background: x.color }} />
                  {x.label}
                </span>
              ))}
              <span className="ml-auto">Shapes = drawn boundary · circles = pin only (bigger = more coffee)</span>
            </div>
          </div>

          <div className="space-y-4">
            {sel ? (
              <FarmerPanel
                id={sel}
                onClose={() => setSel(null)}
                onChanged={(m) => {
                  setFlash(m);
                  load();
                }}
              />
            ) : (
              <div className="glass rounded-2xl p-4">
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search farmer, code or district" className="h-11 w-full rounded-xl border border-line bg-white px-3 text-sm" />
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <button type="button" onClick={() => setDistrict(null)} className={`rounded-full border px-3 py-1 text-xs ${!district ? 'border-roast bg-roast text-white' : 'border-line bg-white'}`}>
                    All districts
                  </button>
                  {(o?.districts ?? []).map((d) => (
                    <button key={d} type="button" onClick={() => setDistrict(district === d ? null : d)} className={`rounded-full border px-3 py-1 text-xs ${district === d ? 'border-roast bg-roast text-white' : 'border-line bg-white'}`}>
                      {d}
                    </button>
                  ))}
                </div>
                <ul className="mt-3 max-h-[52vh] divide-y divide-line overflow-y-auto rounded-xl border border-line bg-white">
                  {listed.map((f) => (
                    <li key={f.id}>
                      <button type="button" onClick={() => setSel(f.id)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-cream">
                        <span className="inline-block h-3 w-3 shrink-0 rounded-full border border-black/15" style={{ background: f.mapped ? colorOf(f) : 'transparent' }} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold text-ink">{f.name}</span>
                          <span className="block text-xs text-muted">
                            {f.code} · {f.district}
                            {f.altitude ? ` · ${f.altitude.toLocaleString('en-IN')} m` : ''}
                          </span>
                        </span>
                        <span className="text-right">
                          <span className="tabular block text-sm text-ink">{kg(f.kg)}</span>
                          {!f.mapped ? (
                            <span className="block text-xs font-semibold text-cherry">add location</span>
                          ) : f.eudr === 'VERIFIED' ? (
                            <span className="block text-xs text-leaf">✓ EUDR</span>
                          ) : (
                            <span className="block text-xs text-muted">{f.deliveries} deliveries</span>
                          )}
                        </span>
                      </button>
                    </li>
                  ))}
                  {listed.length === 0 && <li className="px-3 py-6 text-center text-sm text-muted">No farmer matches.</li>}
                </ul>
              </div>
            )}

            {!sel && o && (
              <div className="glass rounded-2xl p-4">
                <h3 className="text-sm font-semibold text-ink">Coffee by product, all mapped farms</h3>
                <div className="mt-2">
                  <ProductBar
                    by={mapped.reduce<Record<string, number>>((a, f) => {
                      Object.entries(f.by_product).forEach(([p, v]) => {
                        a[p] = (a[p] ?? 0) + v;
                      });
                      return a;
                    }, {})}
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
