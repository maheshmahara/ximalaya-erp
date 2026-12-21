'use client';

import Link from 'next/link';
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import FloorMap, { Cell, MapPosition } from '@/components/store/FloorMap';
import { BoxPicker } from '@/components/store/Rack3D';
import FlowMap, { FlowData } from '@/components/store/FlowMap';
import { printBatchLabels } from '@/lib/storeLabel';

const PRODUCT_IMG: Record<string, string> = {
  RED_CHERRY: '/products/red-cherry.png',
  DRY_CHERRY: '/products/dry-cherry.png',
  PARCHMENT: '/products/parchment.png',
  GREEN_BEANS: '/products/green-bean.png',
  ROASTED_BEANS: '/products/roasted-bean.png',
};

/* ------------------------------------------------------------------ types */

type Flag = 'OK' | 'WATCH' | 'REDRY' | null;
interface Batch {
  id: string;
  code: string;
  kind: 'MIXED' | 'MICRO';
  product: string;
  kg: number;
  status: string;
  created_at: string;
  age_days: number;
  bag_count: number | null;
  bag_type: string | null;
  arrival_moisture_pct: number | null;
  last_moisture_pct: number | null;
  last_checked_at: string | null;
  moisture_flag: Flag;
  check_due: boolean;
  position_id: string | null;
  position: string | null;
  consignment_code: string | null;
  location?: string;
  deliveries: number;
  farmers: number;
  next_destination: string | null;
  next_location: string | null;
  planned_for: string | null;
  suggested_next: string | null;
  shelf_level?: number | null;
  shelf_bay?: number | null;
}
type Position = MapPosition;
const shelfTag = (b: { shelf_level?: number | null; shelf_bay?: number | null }) =>
  b.shelf_level ? ` · shelf ${b.shelf_level}${'ABCDEF'[(b.shelf_bay ?? 1) - 1]}` : '';

const DESTS: { value: string; label: string; icon: string }[] = [
  { value: 'WET_MILL', label: 'Wet mill', icon: '💧' },
  { value: 'DRY_MILL', label: 'Dry mill', icon: '⚙' },
  { value: 'ROASTERY', label: 'Roastery', icon: '🔥' },
  { value: 'EXPORT', label: 'Export', icon: '🚢' },
  { value: 'SALE', label: 'Local sale', icon: '🛒' },
  { value: 'REDRY', label: 'Re-drying', icon: '☀' },
  { value: 'HOLD', label: 'Hold in store', icon: '⏸' },
];
const destLabel = (d: string | null) => DESTS.find((x) => x.value === d)?.label ?? 'Not planned';
interface Overview {
  location_id: string;
  stores: { id: string; name: string }[];
  total_kg: number;
  by_product: { product: string; kg: number; batches: number; bags: number }[];
  alerts: { redry: string[]; watch: string[]; check_due: string[]; unplaced: string[] };
  positions: Position[];
  batches: Batch[];
  limits: Record<string, [number, number]>;
}
interface Movement {
  kind: string;
  kg_change: number;
  kg_after: number;
  reason: string | null;
  bag_count: number | null;
  moisture_pct: number | null;
  note: string | null;
  recorded_by: string | null;
  at: string;
  from_position: string | null;
  to_position: string | null;
}
interface Journey {
  first_intake: string | null;
  last_intake: string | null;
  districts: string[];
  collection_point: string | null;
  consignment: string | null;
  dispatched_at: string | null;
  received_at: string | null;
  vehicle_no: string | null;
  driver_name: string | null;
  placed_at: string | null;
}
interface Detail {
  journey: Journey;
  batch: Batch;
  movements: Movement[];
  sources: { master_lot_code: string; kg: number; full_name: string; supplier_code: string; district: string; assigned_grade: string }[];
}

/* -------------------------------------------------------------- helpers */

const PRODUCTS: Record<string, { label: string; color: string }> = {
  RED_CHERRY: { label: 'Red cherry', color: '#c8453b' },
  DRY_CHERRY: { label: 'Dry cherry', color: '#257de0' },
  PARCHMENT: { label: 'Parchment', color: '#e0a020' },
  GREEN_BEANS: { label: 'Green bean', color: '#2e8b57' },
  ROASTED_BEANS: { label: 'Roasted', color: '#6b3e1e' },
};
const REASONS: { value: string; label: string }[] = [
  { value: 'DRYING_LOSS', label: 'Drying loss' },
  { value: 'SPILLAGE', label: 'Spillage' },
  { value: 'DAMAGE', label: 'Damaged / wet' },
  { value: 'PEST', label: 'Pests' },
  { value: 'CORRECTION', label: 'Correction' },
  { value: 'OTHER', label: 'Other' },
];
const MOVE_LABEL: Record<string, string> = {
  RECEIPT: 'Received',
  PUT_AWAY: 'Placed',
  PLAN: 'Next step planned',
  MOISTURE_CHECK: 'Moisture check',
  ADJUSTMENT: 'Adjusted',
  STOCK_COUNT: 'Stock count',
  ISSUE: 'Issued to milling',
};
const BAG_TYPES = ['Jute', 'GrainPro', 'Poly', 'Jute + GrainPro'];
const kg = (n: number, d = 1) => `${n.toLocaleString('en-IN', { maximumFractionDigits: d })} kg`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const when = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Kathmandu', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const daysSince = (iso: string | null) => (iso ? Math.floor((Date.now() - new Date(iso).getTime()) / 86400_000) : null);
const newRef = (p: string) => `${p}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const field = 'h-11 w-full rounded-xl border border-line bg-paper px-3 text-ink focus:border-gold focus:outline-none';
const parseReadings = (s: string) =>
  s
    .split(/[\s,]+/)
    .map((x) => parseFloat(x))
    .filter((x) => Number.isFinite(x));

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...init });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof d.detail === 'string' ? d.detail : `HTTP ${res.status}`);
  return d as T;
}

function Product({ p }: { p: string }) {
  const x = PRODUCTS[p];
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: x?.color ?? '#999' }} />
      {x?.label ?? p}
    </span>
  );
}

function MoistureBadge({ b }: { b: Batch }) {
  if (b.last_moisture_pct == null) return <span className="text-muted">–</span>;
  const cls =
    b.moisture_flag === 'REDRY'
      ? 'bg-cherry-soft text-cherry'
      : b.moisture_flag === 'WATCH'
        ? 'bg-honey-soft text-honey'
        : 'bg-leaf-soft text-leaf';
  const label = b.moisture_flag === 'REDRY' ? 're-dry' : b.moisture_flag === 'WATCH' ? 'watch' : 'ok';
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs ${cls}`}>
      {b.moisture_flag === 'REDRY' ? '⚠ ' : ''}
      {b.last_moisture_pct}% · {label}
    </span>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={`min-h-10 rounded-full border px-4 text-sm ${on ? 'border-roast bg-roast text-cream' : 'border-line bg-paper text-ink hover:border-line-strong'}`}
    >
      {children}
    </button>
  );
}

const day = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString('en-GB', { timeZone: 'Asia/Kathmandu', day: 'numeric', month: 'short' }) : '';

/** Where this batch came from, where it is and where it goes next, as one strip. */
function JourneyStrip({ d }: { d: Detail }) {
  const j = d.journey;
  const b = d.batch;
  const steps = [
    {
      icon: '👩‍🌾',
      title: `${plural(b.farmers, 'farmer', 'farmers')}`,
      sub: `${j.districts.join(', ') || '–'}${j.first_intake ? ` · ${day(j.first_intake)}${j.last_intake && day(j.last_intake) !== day(j.first_intake) ? `–${day(j.last_intake)}` : ''}` : ''}`,
    },
    { icon: '⚖', title: j.collection_point ?? 'Collection point', sub: `${plural(b.deliveries, 'delivery', 'deliveries')} weighed` },
    {
      icon: '🚚',
      title: j.consignment ?? 'Transfer',
      sub: `${j.dispatched_at ? `sent ${day(j.dispatched_at)}` : ''}${j.vehicle_no ? ` · ${j.vehicle_no}` : ''}`,
    },
    { icon: '📍', title: b.position ? `${b.location} · ${b.position}${shelfTag(b)}` : `${b.location} (not placed)`, sub: j.received_at ? `since ${day(j.received_at)}` : '', now: true },
    {
      icon: DESTS.find((x) => x.value === b.next_destination)?.icon ?? '…',
      title: b.next_destination ? `${destLabel(b.next_destination)}${b.next_location && b.next_location !== destLabel(b.next_destination) ? ` · ${b.next_location}` : ''}` : 'Next: not planned',
      sub: b.next_destination ? (b.planned_for ? `planned ${day(b.planned_for)}` : 'planned') : b.suggested_next ? `usually ${destLabel(b.suggested_next).toLowerCase()}` : '',
      future: true,
    },
  ];
  return (
    <ol className="grid gap-2 sm:grid-cols-5">
      {steps.map((st, i) => (
        <li
          key={i}
          className={`relative rounded-xl px-3 py-2 text-xs ${
            st.now ? 'glass-night text-night-text' : st.future ? 'border border-dashed border-gold/60 bg-white/60 text-ink' : 'glass text-ink'
          }`}
        >
          <div className={`text-base ${st.now ? 'text-gold-bright' : ''}`}>{st.icon}</div>
          <div className={`mt-0.5 font-semibold ${st.now ? 'text-gold-bright' : ''}`}>{st.title}</div>
          <div className={st.now ? 'text-night-muted' : 'text-muted'}>{st.sub}</div>
          {i < steps.length - 1 && <span className="absolute -right-2 top-1/2 hidden -translate-y-1/2 text-gold sm:block">›</span>}
        </li>
      ))}
    </ol>
  );
}

// Moisture limits per product, filled from the API (overview.limits)
let LIMITS: Record<string, [number, number]> = {};

/* --------------------------------------------------------- batch panel */

function BatchPanel({ code, positions, onDone }: { code: string; positions: Position[]; onDone: (msg: string) => void }) {
  const [d, setD] = useState<Detail | null>(null);
  const [action, setAction] = useState<'place' | 'moisture' | 'adjust' | 'plan'>('place');
  const [dest, setDest] = useState<string | null>(null);
  const [destLoc, setDestLoc] = useState('');
  const [planDay, setPlanDay] = useState('');
  const [places, setPlaces] = useState<{ id: string; name: string; kind: string; active: boolean }[]>([]);
  const [pos, setPos] = useState('');
  const [bags, setBags] = useState('');
  const [bagType, setBagType] = useState('Jute');
  const [readings, setReadings] = useState('');
  const [delta, setDelta] = useState('');
  const [sign, setSign] = useState<-1 | 1>(-1);
  const [reason, setReason] = useState('DRYING_LOSS');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    const x = await api<Detail>(`/api/procurement/store/batches/${code}`);
    setD(x);
    setPos(x.batch.position_id ?? positions.find((p) => p.active)?.id ?? '');
    setBags(x.batch.bag_count ? String(x.batch.bag_count) : '');
    setBagType(x.batch.bag_type ?? 'Jute');
    setDest(x.batch.next_destination ?? x.batch.suggested_next);
    setPlanDay(x.batch.planned_for ?? '');
  }, [code, positions]);
  useEffect(() => {
    if (action === 'plan' && !places.length) api<typeof places>('/api/procurement/locations').then(setPlaces).catch(() => {});
  }, [action, places.length]);
  useEffect(() => {
    load().catch((e) => setErr(e.message));
  }, [load]);

  async function run(url: string, body: object, msg: string) {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ status?: string; message?: string }>(url, { method: 'POST', body: JSON.stringify({ client_ref: newRef('st'), ...body }) });
      setNote('');
      setReadings('');
      setDelta('');
      await load();
      onDone(r?.status === 'pending_approval' ? r.message ?? 'Sent to the admin for approval.' : msg);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed');
    } finally {
      setBusy(false);
    }
  }

  if (!d) return <div className="px-4 py-3 text-sm text-muted">{err ?? 'Loading…'}</div>;
  const b = d.batch;
  const dry = b.product !== 'RED_CHERRY';
  const rs = parseReadings(readings);
  const amt = parseFloat(delta) || 0;

  return (
    <div className="space-y-4 border-t border-gold/30 bg-gold-soft/25 px-4 py-4">
      <JourneyStrip d={d} />
    <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
      <div className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <Chip on={action === 'place'} onClick={() => setAction('place')}>
            Place / bags
          </Chip>
          {dry && (
            <Chip on={action === 'moisture'} onClick={() => setAction('moisture')}>
              Moisture check
            </Chip>
          )}
          <Chip on={action === 'adjust'} onClick={() => setAction('adjust')}>
            Adjust weight
          </Chip>
          <Chip on={action === 'plan'} onClick={() => setAction('plan')}>
            Plan next step
          </Chip>
          <button
            type="button"
            onClick={() => printBatchLabels({ ...b, farmers: b.farmers })}
            className="min-h-10 rounded-full border border-gold/50 bg-white/70 px-4 text-sm text-gold-deep"
          >
            Print labels{b.bag_count ? ` (${b.bag_count})` : ''}
          </button>
          {['RED_CHERRY', 'DRY_CHERRY', 'PARCHMENT'].includes(b.product) && (
            <Link href={`/milling?batch=${b.code}`} className="inline-flex min-h-10 items-center rounded-full bg-roast px-4 text-sm font-semibold text-gold-bright">
              {b.product === 'RED_CHERRY' ? 'Send to wet processing →' : 'Send to milling →'}
            </Link>
          )}
          {b.product === 'GREEN_BEANS' && (
            <Link href={`/roasting?batch=${b.code}`} className="inline-flex min-h-10 items-center rounded-full bg-roast px-4 text-sm font-semibold text-gold-bright">
              Roast this →
            </Link>
          )}
        </div>

        {action === 'place' && (
          <div className="space-y-3 rounded-xl border border-line bg-paper p-3">
            {positions.filter((p) => p.active).length === 0 ? (
              <p className="text-sm text-muted">Add store positions first (below the alerts).</p>
            ) : (
              <>
                <label className="block text-sm text-muted">
                  Position
                  <select value={pos} onChange={(e) => setPos(e.target.value)} className={`${field} mt-1`}>
                    {positions
                      .filter((p) => p.active)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.code}
                          {p.label ? ` · ${p.label}` : ''} ({kg(p.kg)}
                          {p.capacity_kg ? ` of ${kg(p.capacity_kg)}` : ''})
                        </option>
                      ))}
                  </select>
                </label>
                {positions.some((p) => p.pos_type === 'BOX') && (
                  <BoxPicker positions={positions.filter((p) => p.active)} value={pos || null} onChange={setPos} batchKg={positions.find((p) => p.id === pos)?.id === b.position_id ? 0 : b.kg} />
                )}
                <div className="grid grid-cols-2 gap-2">
                  <label className="block text-sm text-muted">
                    Bags
                    <input inputMode="numeric" value={bags} onChange={(e) => setBags(e.target.value.replace(/\D/g, ''))} className={`${field} mt-1`} />
                  </label>
                  <label className="block text-sm text-muted">
                    Bag type
                    <select value={bagType} onChange={(e) => setBagType(e.target.value)} className={`${field} mt-1`}>
                      {BAG_TYPES.map((t) => (
                        <option key={t}>{t}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <button
                  type="button"
                  disabled={busy || !pos}
                  onClick={() =>
                    run(`/api/procurement/store/batches/${b.code}/put-away`, { position_id: pos, bag_count: parseInt(bags) > 0 ? parseInt(bags) : null, bag_type: bagType }, `${b.code} placed.`)
                  }
                  className="gold-fill min-h-11 w-full rounded-xl font-semibold disabled:opacity-50"
                >
                  {b.position_id ? 'Move / update bags' : 'Place in store'}
                </button>
              </>
            )}
          </div>
        )}

        {action === 'moisture' && (
          <div className="space-y-3 rounded-xl border border-line bg-paper p-3">
            <label className="block text-sm text-muted">
              Readings (%), from different bags, separated by commas
              <input value={readings} onChange={(e) => setReadings(e.target.value.replace(/[^0-9., ]/g, ''))} placeholder="11.9, 12.2, 12.0" className={`${field} mt-1`} />
            </label>
            <div className="text-xs text-muted">
              {rs.length ? `Average ${(rs.reduce((a, x) => a + x, 0) / rs.length).toFixed(1)}% · ` : ''}
              Safe up to {(LIMITS[b.product] ?? [12.5, 13.5])[0]}%; re-dry above{' '}
              {(LIMITS[b.product] ?? [12.5, 13.5])[1]}%.
            </div>
            <input value={note} onChange={(e) => setNote(e.target.value.slice(0, 300))} placeholder="Note (optional)" className={field} />
            <button
              type="button"
              disabled={busy || !rs.length}
              onClick={() => run(`/api/procurement/store/batches/${b.code}/moisture`, { readings: rs, note: note || null }, `Moisture check saved for ${b.code}.`)}
              className="gold-fill min-h-11 w-full rounded-xl font-semibold disabled:opacity-50"
            >
              Save moisture check
            </button>
          </div>
        )}

        {action === 'adjust' && (
          <div className="space-y-3 rounded-xl border border-line bg-paper p-3">
            <div className="flex gap-2">
              <Chip on={sign === -1} onClick={() => setSign(-1)}>
                Less (loss)
              </Chip>
              <Chip
                on={sign === 1}
                onClick={() => {
                  setSign(1);
                  setReason('CORRECTION');
                }}
              >
                More (correction)
              </Chip>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="block text-sm text-muted">
                How many kg
                <input inputMode="decimal" value={delta} onChange={(e) => setDelta(e.target.value.replace(/[^0-9.]/g, ''))} className={`${field} mt-1`} />
              </label>
              <label className="block text-sm text-muted">
                Why
                <select value={reason} onChange={(e) => setReason(e.target.value)} className={`${field} mt-1`}>
                  {REASONS.filter((r) => sign === -1 || r.value === 'CORRECTION' || r.value === 'OTHER').map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <input value={note} onChange={(e) => setNote(e.target.value.slice(0, 300))} placeholder={reason === 'OTHER' ? 'What happened? (required)' : 'Note (optional)'} className={field} />
            <div className="text-xs text-muted">
              {kg(b.kg, 3)} → <b className="text-ink">{kg(Math.max(0, b.kg + sign * amt), 3)}</b>
            </div>
            <button
              type="button"
              disabled={busy || amt <= 0 || (reason === 'OTHER' && !note.trim()) || b.kg + sign * amt < 0}
              onClick={() =>
                run(`/api/procurement/store/batches/${b.code}/adjust`, { kg_change: Math.round(sign * amt * 1000) / 1000, reason, note: note || null }, `${b.code} adjusted.`)
              }
              className="gold-fill min-h-11 w-full rounded-xl font-semibold disabled:opacity-50"
            >
              Save adjustment
            </button>
          </div>
        )}
        {action === 'plan' && (
          <div className="space-y-3 rounded-xl border border-line bg-paper p-3">
            <div className="text-sm text-muted">Where does this batch go next?</div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {DESTS.map((x) => (
                <button
                  key={x.value}
                  type="button"
                  onClick={() => setDest(x.value)}
                  aria-pressed={dest === x.value}
                  className={`min-h-11 rounded-xl border px-2 text-sm ${dest === x.value ? 'border-gold bg-gold-soft font-semibold text-ink' : 'border-line bg-white/70 text-ink'}`}
                >
                  {x.icon} {x.label}
                  {b.suggested_next === x.value && dest !== x.value && <span className="block text-[10px] text-muted">usual</span>}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="block text-sm text-muted">
                Place (optional)
                <select value={destLoc} onChange={(e) => setDestLoc(e.target.value)} className={`${field} mt-1`}>
                  <option value="">–</option>
                  {places
                    .filter((p) => p.active && p.kind !== 'COLLECTION_POINT')
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                </select>
              </label>
              <label className="block text-sm text-muted">
                When (optional)
                <input type="date" value={planDay} onChange={(e) => setPlanDay(e.target.value)} className={`${field} mt-1`} />
              </label>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy || !dest}
                onClick={() =>
                  run(
                    `/api/procurement/store/batches/${b.code}/plan`,
                    { destination: dest, location_id: destLoc || null, planned_for: planDay ? `${planDay}T12:00:00+05:45` : null, note: note || null },
                    `${b.code}: next step ${destLabel(dest)}.`,
                  )
                }
                className="gold-fill min-h-11 flex-1 rounded-xl font-semibold disabled:opacity-50"
              >
                Save plan
              </button>
              {b.next_destination && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => run(`/api/procurement/store/batches/${b.code}/plan`, { destination: null }, `${b.code}: plan cleared.`)}
                  className="min-h-11 rounded-xl border border-line bg-white/70 px-3 text-sm text-muted"
                >
                  Clear
                </button>
              )}
            </div>
          </div>
        )}
        {err && <p className="rounded-lg bg-cherry-soft px-3 py-2 text-sm text-cherry">{err}</p>}

        <div className="rounded-xl border border-line bg-paper p-3">
          <div className="text-sm font-semibold text-ink">Inside this batch</div>
          <ul className="mt-2 space-y-1 text-xs">
            {d.sources.map((s) => (
              <li key={s.master_lot_code} className="flex justify-between gap-3">
                <span>
                  <Link href={`/lot/${s.master_lot_code}`} className="text-gold-deep underline">
                    {s.master_lot_code}
                  </Link>{' '}
                  {s.full_name} · {s.district}
                </span>
                <span className="tabular">{kg(s.kg)}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="rounded-xl border border-line bg-paper p-3">
        <div className="text-sm font-semibold text-ink">History</div>
        <ol className="mt-2 space-y-2 text-sm">
          {d.movements.map((m, i) => (
            <li key={i} className="border-l-2 border-gold/50 pl-3">
              <div className="flex justify-between gap-3">
                <span className="text-ink">
                  {MOVE_LABEL[m.kind] ?? m.kind}
                  {m.reason ? ` · ${REASONS.find((r) => r.value === m.reason)?.label ?? m.reason}` : ''}
                </span>
                <span className="tabular text-xs text-muted">{when(m.at)}</span>
              </div>
              <div className="tabular text-xs text-muted">
                {m.kg_change !== 0 && (
                  <span className={m.kg_change < 0 ? 'text-cherry' : 'text-leaf'}>
                    {m.kg_change > 0 ? '+' : ''}
                    {kg(m.kg_change, 3)} →{' '}
                  </span>
                )}
                {kg(m.kg_after, 3)}
                {m.to_position ? ` · ${m.from_position ? `${m.from_position} → ` : ''}${m.to_position}` : ''}
                {m.bag_count ? ` · ${m.bag_count} bags` : ''}
                {m.moisture_pct != null ? ` · ${m.moisture_pct}%` : ''}
                {m.recorded_by ? ` · ${m.recorded_by}` : ''}
                {m.note ? ` · ${m.note}` : ''}
              </div>
            </li>
          ))}
        </ol>
      </div>
    </div>
    </div>
  );
}

/* ------------------------------------------------------------- stock count */

function StockCount({ batches, onDone, onCancel }: { batches: Batch[]; onDone: (msg: string) => void; onCancel: () => void }) {
  const [counts, setCounts] = useState<Record<string, string>>(() => Object.fromEntries(batches.map((b) => [b.code, String(b.kg)])));
  const [by, setBy] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const diffs = batches.map((b) => ({ b, c: parseFloat(counts[b.code]) }));
  const total = diffs.reduce((a, x) => a + (Number.isFinite(x.c) ? x.c - x.b.kg : 0), 0);
  const ok = diffs.every((x) => Number.isFinite(x.c) && x.c >= 0);

  async function submit() {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ total_difference_kg: number; lines: unknown[]; held_for_approval?: { batch_code: string }[] }>('/api/procurement/store/stock-count', {
        method: 'POST',
        body: JSON.stringify({
          client_ref: newRef('count'),
          recorded_by: by.trim() || null,
          lines: diffs.map((x) => ({ batch_code: x.b.code, counted_kg: Math.round(x.c * 1000) / 1000 })),
        }),
      });
      const held = r.held_for_approval ?? [];
      onDone(
        `Stock count saved: ${r.lines.length} batches, difference ${kg(r.total_difference_kg, 3)}.` +
          (held.length ? ` ${held.length} with a big difference (${held.map((h) => h.batch_code).join(', ')}) wait for admin approval.` : ''),
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="glass mt-4 rounded-2xl p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="font-display text-xl text-ink">Stock count</h2>
        <button type="button" onClick={onCancel} className="text-sm text-muted underline">
          Cancel
        </button>
      </div>
      <p className="mt-1 text-sm text-muted">Weigh what is physically in each batch. The book weight is set to your count and the difference is logged.</p>
      <div className="mt-3 max-h-[28rem] overflow-auto">
        <table className="w-full min-w-[560px] text-sm">
          <thead className="sticky top-0 bg-paper text-left text-xs text-muted">
            <tr>
              <th className="py-2 pr-3 font-normal">Batch</th>
              <th className="py-2 pr-3 font-normal">Position</th>
              <th className="py-2 pr-3 text-right font-normal">Book</th>
              <th className="py-2 pr-3 font-normal">Counted (kg)</th>
              <th className="py-2 text-right font-normal">Difference</th>
            </tr>
          </thead>
          <tbody className="tabular">
            {diffs.map(({ b, c }) => {
              const diff = Number.isFinite(c) ? c - b.kg : NaN;
              return (
                <tr key={b.code} className="border-t border-line">
                  <td className="py-2 pr-3">
                    {b.code}
                    <div className="text-xs text-muted">
                      <Product p={b.product} />
                    </div>
                  </td>
                  <td className="py-2 pr-3">{b.position ? `${b.position}${shelfTag(b)}` : '–'}</td>
                  <td className="py-2 pr-3 text-right">{kg(b.kg, 3)}</td>
                  <td className="py-2 pr-3">
                    <input
                      inputMode="decimal"
                      value={counts[b.code]}
                      aria-label={`Counted weight of ${b.code}`}
                      onChange={(e) => setCounts({ ...counts, [b.code]: e.target.value.replace(/[^0-9.]/g, '') })}
                      className="h-10 w-28 rounded-lg border border-line bg-paper px-2 text-right focus:border-gold focus:outline-none"
                    />
                  </td>
                  <td className={`py-2 text-right ${diff < 0 ? 'text-cherry' : diff > 0 ? 'text-leaf' : 'text-muted'}`}>
                    {Number.isFinite(diff) ? `${diff > 0 ? '+' : ''}${kg(diff, 3)}` : '–'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="text-sm text-muted">
          Counted by
          <input value={by} onChange={(e) => setBy(e.target.value.slice(0, 80))} className={`${field} mt-1 w-56`} />
        </label>
        <span className="tabular text-sm text-ink">
          Total difference <b className={total < 0 ? 'text-cherry' : ''}>{`${total > 0 ? '+' : ''}${kg(total, 3)}`}</b>
        </span>
        <button type="button" disabled={!ok || busy} onClick={submit} className="gold-fill ml-auto min-h-11 rounded-xl px-6 font-semibold disabled:opacity-50">
          {busy ? 'Saving…' : 'Save count'}
        </button>
      </div>
      {err && <p className="mt-2 text-sm text-cherry">{err}</p>}
    </section>
  );
}

/* ------------------------------------------------------------------- page */

export default function CentralStorePage() {
  const [storeId, setStoreId] = useState<string | null>(null);
  const [o, setO] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [product, setProduct] = useState<string | null>(null);
  const [view, setView] = useState<'all' | 'attention'>('all');
  const [open, setOpen] = useState<string | null>(null);
  const [counting, setCounting] = useState(false);
  const [newPos, setNewPos] = useState({ code: '', label: '', cap: '' });
  const [editMap, setEditMap] = useState(false);
  const [layout, setLayout] = useState<Cell[] | null>(null);
  const [mapPos, setMapPos] = useState<Position | null>(null);
  const [floorView, setFloorView] = useState<'floor' | 'flow'>('floor');
  const [origin, setOrigin] = useState<'district' | 'collection' | 'farmer'>('district');
  const [flow, setFlow] = useState<FlowData | null>(null);
  useEffect(() => {
    if (floorView !== 'flow') return;
    api<FlowData>(`/api/procurement/store/flow?origin=${origin}${storeId ? `&location_id=${storeId}` : ''}`)
      .then(setFlow)
      .catch((e) => setError(e.message));
  }, [floorView, origin, storeId, o]);
  function openBatchRow(c: string) {
    setMapPos(null);
    setProduct(null);
    setView('all');
    setOpen(c);
    setTimeout(() => document.getElementById(`batch-${c}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
  }

  const load = useCallback(async () => {
    try {
      const x = await api<Overview>(`/api/procurement/store/overview${storeId ? `?location_id=${storeId}` : ''}`);
      LIMITS = x.limits;
      setO(x);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'failed');
    }
  }, [storeId]);
  useEffect(() => {
    load();
  }, [load]);

  function done(msg: string) {
    setFlash(msg);
    setCounting(false);
    load();
  }

  async function saveLayout() {
    if (!layout) return setEditMap(false);
    try {
      await api('/api/procurement/store/layout', { method: 'PUT', body: JSON.stringify({ positions: layout }) });
      setLayout(null);
      setEditMap(false);
      done('Floor layout saved.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'failed');
    }
  }

  async function addPosition() {
    try {
      await api('/api/procurement/store/positions', {
        method: 'POST',
        body: JSON.stringify({ location_id: o?.location_id, code: newPos.code, label: newPos.label || null, capacity_kg: newPos.cap ? parseFloat(newPos.cap) : null }),
      });
      setNewPos({ code: '', label: '', cap: '' });
      done(`Position ${newPos.code.toUpperCase()} added.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'failed');
    }
  }

  const attention = useMemo(() => {
    if (!o) return new Set<string>();
    return new Set([...o.alerts.redry, ...o.alerts.watch, ...o.alerts.check_due, ...o.alerts.unplaced]);
  }, [o]);
  const rows = (o?.batches ?? []).filter(
    (b) => (!product || b.product === product) && (view === 'all' || attention.has(b.code)) && (!mapPos || b.position_id === mapPos.id),
  );

  return (
    <div className="xi-stage min-h-screen">
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      <div className="glass-night relative overflow-hidden rounded-3xl px-6 py-5">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/ximalaya-mark.png" alt="" aria-hidden className="pointer-events-none absolute -bottom-8 -right-6 w-64 opacity-[0.16]" />
        <div className="relative flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-[11px] uppercase tracking-[0.22em] text-night-muted">Ximalaya · Central store</div>
          <h1 className="gold-text mt-1 font-display text-4xl">Central store</h1>
          <p className="mt-1 text-sm text-night-text">
            {o ? `${kg(o.total_kg)} in ${plural(o.batches.length, 'batch', 'batches')}` : 'Coffee in store, where it sits and its moisture'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/store/tablet" className="inline-flex min-h-11 items-center rounded-xl border border-gold/50 bg-white/5 px-4 text-sm text-gold-bright">
            Tablet mode
          </Link>
          {o && o.stores.length > 1 && (
            <select value={o.location_id} onChange={(e) => setStoreId(e.target.value)} className="h-11 rounded-xl border border-white/20 bg-night-2 px-3 text-sm text-night-text">
              {o.stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}
          <Link href="/procurement/transfers" className="inline-flex min-h-11 items-center rounded-xl border border-white/20 bg-white/5 px-4 text-sm text-night-text">
            Receive a truck
          </Link>
          <button type="button" onClick={() => setCounting(true)} disabled={!o?.batches.length} className="gold-fill min-h-11 rounded-xl px-4 text-sm font-semibold disabled:opacity-40">
            Stock count
          </button>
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

      {o && (
        <>
          {/* Stock by product */}
          <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {o.by_product.map((p) => (
              <button
                key={p.product}
                type="button"
                onClick={() => setProduct(product === p.product ? null : p.product)}
                aria-pressed={product === p.product}
                className={`glass flex items-center gap-3 rounded-2xl p-4 text-left transition ${product === p.product ? 'ring-2 ring-gold' : ''}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={PRODUCT_IMG[p.product]}
                  alt=""
                  className="h-14 w-14 shrink-0 rounded-full object-cover shadow-[0_0_0_3px_#fff,0_6px_14px_-6px_rgba(60,40,10,0.5)]"
                />
                <span className="min-w-0">
                  <span className="block text-sm text-muted">{PRODUCTS[p.product]?.label ?? p.product}</span>
                  <span className="tabular block font-display text-2xl text-ink">{kg(p.kg)}</span>
                  <span className="block text-xs text-muted">
                    {plural(p.batches, 'batch', 'batches')}
                    {p.bags ? ` · ${p.bags} bags` : ''}
                  </span>
                </span>
              </button>
            ))}
          </div>

          {/* Alerts */}
          {attention.size > 0 && (
            <div className="mt-4 flex flex-wrap gap-2 text-sm">
              {o.alerts.redry.length > 0 && (
                <span className="rounded-full bg-cherry-soft px-3 py-1.5 text-cherry">⚠ {plural(o.alerts.redry.length, 'batch', 'batches')} too wet: re-dry</span>
              )}
              {o.alerts.watch.length > 0 && (
                <span className="rounded-full bg-honey-soft px-3 py-1.5 text-honey">{plural(o.alerts.watch.length, 'batch', 'batches')} near the moisture limit</span>
              )}
              {o.alerts.check_due.length > 0 && (
                <span className="rounded-full bg-white/70 px-3 py-1.5 text-ink ring-1 ring-white/80">
                  {plural(o.alerts.check_due.length, 'batch', 'batches')} not checked for 14+ days
                </span>
              )}
              {o.alerts.unplaced.length > 0 && (
                <span className="rounded-full bg-white/70 px-3 py-1.5 text-ink ring-1 ring-white/80">{plural(o.alerts.unplaced.length, 'batch', 'batches')} not placed yet</span>
              )}
            </div>
          )}

          {counting && <StockCount batches={o.batches} onDone={done} onCancel={() => setCounting(false)} />}

          {/* Store floor */}
          <section className="glass mt-5 rounded-2xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="mr-1 font-display text-xl text-ink">{floorView === 'floor' ? 'Store floor' : 'Coffee flow'}</h2>
                <div className="flex overflow-hidden rounded-lg border border-line">
                  {(['floor', 'flow'] as const).map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => {
                        setFloorView(v);
                        setEditMap(false);
                      }}
                      className={`min-h-9 px-3 text-sm ${floorView === v ? 'bg-roast text-cream' : 'bg-white/70 text-ink'}`}
                    >
                      {v === 'floor' ? 'Floor' : 'Flow'}
                    </button>
                  ))}
                </div>
              </div>
              {floorView === 'flow' ? (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="text-muted">From:</span>
                  {(
                    [
                      ['district', 'District'],
                      ['collection', 'Collection point'],
                      ['farmer', 'Farmer'],
                    ] as const
                  ).map(([k, l]) => (
                    <Chip key={k} on={origin === k} onClick={() => setOrigin(k)}>
                      {l}
                    </Chip>
                  ))}
                </div>
              ) : (
              <div className="flex flex-wrap items-center gap-2">
                {mapPos && !editMap && (
                  <button type="button" onClick={() => setMapPos(null)} className="text-sm text-gold-deep underline">
                    Showing {mapPos.code} · show all
                  </button>
                )}
                {editMap ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setEditMap(false);
                        setLayout(null);
                        load();
                      }}
                      className="min-h-10 rounded-xl border border-line bg-white/70 px-3 text-sm text-ink"
                    >
                      Cancel
                    </button>
                    <button type="button" onClick={saveLayout} className="gold-fill min-h-10 rounded-xl px-4 text-sm font-semibold">
                      Save layout
                    </button>
                  </>
                ) : (
                  <button type="button" onClick={() => { setEditMap(true); setMapPos(null); }} className="min-h-10 rounded-xl border border-gold/50 bg-white/70 px-3 text-sm text-gold-deep">
                    Edit layout
                  </button>
                )}
              </div>
              )}
            </div>
            {floorView === 'flow' ? (
              <div className="mt-3">
                {flow ? (
                  <FlowMap data={flow} originLabel={origin === 'district' ? 'District' : origin === 'collection' ? 'Collection point' : 'Farmer'} onPickBatch={openBatchRow} />
                ) : (
                  <p className="py-8 text-center text-sm text-muted">Loading…</p>
                )}
              </div>
            ) : (
            <div className="mt-3">
              <FloorMap
                positions={o.positions}
                mode={editMap ? 'edit' : 'view'}
                selectedId={mapPos?.id}
                highlightProduct={product}
                onSelect={(p) => setMapPos(p as Position | null)}
                onLayoutChange={setLayout}
              />
            </div>
            )}
            {editMap && floorView === 'floor' && (
              <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-gold/25 pt-3">
                <input value={newPos.code} onChange={(e) => setNewPos({ ...newPos, code: e.target.value.slice(0, 24) })} placeholder="New position, e.g. A-3" className="h-10 w-40 rounded-lg border border-white/80 bg-white/80 px-2" />
                <input value={newPos.label} onChange={(e) => setNewPos({ ...newPos, label: e.target.value.slice(0, 80) })} placeholder="Label (optional)" className="h-10 flex-1 rounded-lg border border-white/80 bg-white/80 px-2" />
                <input inputMode="decimal" value={newPos.cap} onChange={(e) => setNewPos({ ...newPos, cap: e.target.value.replace(/[^0-9.]/g, '') })} placeholder="Capacity kg" className="h-10 w-32 rounded-lg border border-white/80 bg-white/80 px-2" />
                <button type="button" disabled={!newPos.code.trim()} onClick={addPosition} className="min-h-10 rounded-lg bg-roast px-3 text-sm text-cream disabled:opacity-40">
                  Add position
                </button>
              </div>
            )}
          </section>

          {/* Batches */}
          <section className="glass mt-5 rounded-2xl p-5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="mr-2 font-display text-xl text-ink">Batches{mapPos ? ` in ${mapPos.code}` : ''}</h2>
              <Chip on={view === 'all'} onClick={() => setView('all')}>
                All
              </Chip>
              <Chip on={view === 'attention'} onClick={() => setView('attention')}>
                Needs attention ({attention.size})
              </Chip>
              <span className="mx-1 hidden h-6 w-px bg-line sm:block" />
              <Chip on={!product} onClick={() => setProduct(null)}>
                All products
              </Chip>
              {o.by_product.map((p) => (
                <Chip key={p.product} on={product === p.product} onClick={() => setProduct(p.product)}>
                  {PRODUCTS[p.product]?.label ?? p.product}
                </Chip>
              ))}
            </div>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[900px] text-sm">
                <thead className="text-left text-xs text-muted">
                  <tr>
                    <th className="py-2 pr-3 font-normal">Batch</th>
                    <th className="py-2 pr-3 font-normal">Product</th>
                    <th className="py-2 pr-3 font-normal">Position</th>
                    <th className="py-2 pr-3 text-right font-normal">Weight</th>
                    <th className="py-2 pr-3 font-normal">Moisture</th>
                    <th className="py-2 pr-3 font-normal">In store</th>
                    <th className="py-2 pr-3 font-normal">From</th>
                    <th className="py-2 pr-3 font-normal">Next</th>
                    <th className="py-2 font-normal" />
                  </tr>
                </thead>
                <tbody className="tabular">
                  {rows.map((b) => {
                    const checked = daysSince(b.last_checked_at);
                    return (
                      <Fragment key={b.id}>
                        <tr id={`batch-${b.code}`} className={`border-t border-line align-top ${open === b.code ? 'bg-gold-soft/25' : ''}`}>
                          <td className="py-2 pr-3">
                            {b.code}
                            <div className="text-xs">
                              {b.kind === 'MICRO' ? <span className="rounded bg-gold-soft px-1 text-gold-deep">micro-lot</span> : <span className="text-muted">mixed</span>}
                            </div>
                          </td>
                          <td className="py-2 pr-3">
                            <Product p={b.product} />
                          </td>
                          <td className="py-2 pr-3">
                            {b.position ? `${b.position}${shelfTag(b)}` : <span className="text-honey">not placed</span>}
                            <div className="text-xs text-muted">
                              {b.bag_count ? `${b.bag_count} ${b.bag_type ?? ''} bags` : ''}
                            </div>
                          </td>
                          <td className="py-2 pr-3 text-right">{kg(b.kg)}</td>
                          <td className="py-2 pr-3">
                            <MoistureBadge b={b} />
                            {b.product !== 'RED_CHERRY' && (
                              <div className={`text-xs ${b.check_due ? 'text-honey' : 'text-muted'}`}>
                                {checked == null ? 'never checked' : checked === 0 ? 'checked today' : `checked ${checked} d ago`}
                              </div>
                            )}
                          </td>
                          <td className="py-2 pr-3">
                            {b.age_days} d<div className="text-xs text-muted">{when(b.created_at)}</div>
                          </td>
                          <td className="py-2 pr-3">
                            {plural(b.deliveries, 'delivery', 'deliveries')}
                            <div className="text-xs text-muted">
                              {plural(b.farmers, 'farmer', 'farmers')}
                              {b.consignment_code ? ` · ${b.consignment_code}` : ''}
                            </div>
                          </td>
                          <td className="py-2 pr-3">
                            {b.next_destination ? (
                              <span className={b.next_destination === 'REDRY' ? 'text-cherry' : 'text-ink'}>
                                {DESTS.find((x) => x.value === b.next_destination)?.icon} {destLabel(b.next_destination)}
                              </span>
                            ) : (
                              <span className="text-muted">not planned</span>
                            )}
                            <div className="text-xs text-muted">{b.planned_for ? day(b.planned_for) : ''}</div>
                          </td>
                          <td className="py-2 text-right">
                            <button type="button" onClick={() => setOpen(open === b.code ? null : b.code)} className="min-h-9 rounded-lg border border-line px-3 text-xs text-ink">
                              {open === b.code ? 'Close' : 'Open'}
                            </button>
                          </td>
                        </tr>
                        {open === b.code && (
                          <tr>
                            <td colSpan={9} className="p-0">
                              <BatchPanel code={b.code} positions={o.positions} onDone={(m) => { setFlash(m); load(); }} />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={9} className="py-8 text-center text-muted">
                        {o.batches.length ? 'Nothing matches this filter.' : 'The store is empty: stock appears when a truck is received.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
    </div>
  );
}
