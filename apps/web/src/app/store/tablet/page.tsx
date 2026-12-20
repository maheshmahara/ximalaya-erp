'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import FloorMap, { MapPosition } from '@/components/store/FloorMap';
import { ShelfPicker } from '@/components/store/Rack3D';
import { printBatchLabels } from '@/lib/storeLabel';

/* ------------------------------------------------------------------ types */

type Flag = 'OK' | 'WATCH' | 'REDRY' | null;
interface Batch {
  id: string;
  code: string;
  kind: 'MIXED' | 'MICRO';
  product: string;
  kg: number;
  created_at: string;
  age_days: number;
  bag_count: number | null;
  bag_type: string | null;
  last_moisture_pct: number | null;
  last_checked_at: string | null;
  moisture_flag: Flag;
  check_due: boolean;
  position_id: string | null;
  position: string | null;
  deliveries: number;
  farmers: number;
  next_destination?: string | null;
  suggested_next?: string | null;
  shelf_level?: number | null;
  shelf_bay?: number | null;
}
interface Overview {
  location_id: string;
  stores: { id: string; name: string }[];
  alerts: { redry: string[]; watch: string[]; check_due: string[]; unplaced: string[] };
  positions: MapPosition[];
  batches: Batch[];
  limits: Record<string, [number, number]>;
}
type Screen = 'find' | 'batch' | 'place' | 'moisture' | 'adjust' | 'plan';
const DESTS = [
  { value: 'WET_MILL', label: '💧 Wet mill' },
  { value: 'DRY_MILL', label: '⚙ Dry mill' },
  { value: 'ROASTERY', label: '🔥 Roastery' },
  { value: 'EXPORT', label: '🚢 Export' },
  { value: 'SALE', label: '🛒 Local sale' },
  { value: 'REDRY', label: '☀ Re-drying' },
  { value: 'HOLD', label: '⏸ Hold in store' },
];

/* -------------------------------------------------------------- helpers */

const PRODUCTS: Record<string, { label: string; img: string }> = {
  RED_CHERRY: { label: 'Red cherry', img: '/products/red-cherry.png' },
  DRY_CHERRY: { label: 'Dry cherry', img: '/products/dry-cherry.png' },
  PARCHMENT: { label: 'Parchment', img: '/products/parchment.png' },
  GREEN_BEANS: { label: 'Green bean', img: '/products/green-bean.png' },
};
const REASONS = [
  { value: 'DRYING_LOSS', label: 'Drying loss' },
  { value: 'SPILLAGE', label: 'Spillage' },
  { value: 'DAMAGE', label: 'Damaged / wet' },
  { value: 'PEST', label: 'Pests' },
  { value: 'CORRECTION', label: 'Correction' },
  { value: 'OTHER', label: 'Other' },
];
const BAG_TYPES = ['Jute', 'GrainPro', 'Poly', 'Jute + GrainPro'];
const kg = (n: number) => `${n.toLocaleString('en-IN', { maximumFractionDigits: 1 })} kg`;
const newRef = (p: string) => `${p}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const CODE_RE = /BAT-\d{4}-\d{6}/i;

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...init });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof d.detail === 'string' ? d.detail : `HTTP ${res.status}`);
  return d as T;
}

function Big({
  children,
  onClick,
  disabled,
  tone = 'gold',
  className = '',
}: {
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  tone?: 'gold' | 'glass' | 'night';
  className?: string;
}) {
  const t =
    tone === 'gold'
      ? 'gold-fill font-semibold'
      : tone === 'night'
        ? 'border border-gold/45 bg-white/5 text-gold-bright'
        : 'glass text-ink';
  return (
    <button type="button" onClick={onClick} disabled={disabled} className={`min-h-16 rounded-2xl px-5 text-lg transition active:scale-[0.98] disabled:opacity-40 ${t} ${className}`}>
      {children}
    </button>
  );
}

function Pill({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={`min-h-14 rounded-2xl border px-4 text-base ${on ? 'border-gold bg-gold-soft font-semibold text-ink shadow-sm' : 'border-gold/25 bg-white/60 text-ink'}`}
    >
      {children}
    </button>
  );
}

function FlagBadge({ b }: { b: Batch }) {
  if (b.moisture_flag === 'REDRY') return <span className="rounded-full bg-cherry-soft px-3 py-1 text-sm text-cherry">⚠ {b.last_moisture_pct}% · re-dry</span>;
  if (b.moisture_flag === 'WATCH') return <span className="rounded-full bg-honey-soft px-3 py-1 text-sm text-honey">{b.last_moisture_pct}% · watch</span>;
  if (b.moisture_flag === 'OK') return <span className="rounded-full bg-leaf-soft px-3 py-1 text-sm text-leaf">{b.last_moisture_pct}% · ok</span>;
  return null;
}

function BatchCard({ b, onClick, big }: { b: Batch; onClick?: () => void; big?: boolean }) {
  const p = PRODUCTS[b.product];
  return (
    <button type="button" onClick={onClick} className={`glass flex w-full items-center gap-4 rounded-2xl text-left ${big ? 'p-5' : 'p-3'}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={p?.img}
        alt=""
        className={`${big ? 'h-20 w-20' : 'h-14 w-14'} shrink-0 rounded-full object-cover shadow-[0_0_0_3px_#fff,0_6px_14px_-6px_rgba(60,40,10,0.5)]`}
      />
      <span className="min-w-0 flex-1">
        <span className={`block font-display text-ink ${big ? 'text-2xl' : 'text-lg'}`}>{b.code}</span>
        <span className="block text-sm text-muted">
          {p?.label ?? b.product}
          {b.kind === 'MICRO' ? ' · micro-lot' : ''} · {kg(b.kg)}
          {b.bag_count ? ` · ${b.bag_count} bags` : ''}
        </span>
        <span className="mt-1 flex flex-wrap items-center gap-2 text-sm">
          {b.position ? <span className="rounded-full bg-white/80 px-3 py-1 text-ink">📍 {b.position}</span> : <span className="rounded-full bg-honey-soft px-3 py-1 text-honey">not placed</span>}
          <FlagBadge b={b} />
          {b.check_due && <span className="rounded-full bg-white/80 px-3 py-1 text-muted">check due</span>}
        </span>
      </span>
    </button>
  );
}

/* ---------------------------------------------------------------- scanner */

function Scanner({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    let stopped = false;
    (async () => {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const Det = (window as any).BarcodeDetector;
        const det = new Det({ formats: ['qr_code'] });
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (stopped || !video.current) return;
        video.current.srcObject = stream;
        await video.current.play();
        timer = setInterval(async () => {
          if (!video.current) return;
          try {
            const found = await det.detect(video.current);
            const hit = found.map((f: { rawValue: string }) => f.rawValue.match(CODE_RE)?.[0]).find(Boolean);
            if (hit) onCode(hit.toUpperCase());
          } catch {}
        }, 300);
      } catch {
        setErr('The camera could not start. Allow camera access for this site, or type the code.');
      }
    })();
    return () => {
      stopped = true;
      if (timer) clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [onCode]);
  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-night/90 p-6">
      <video ref={video} className="aspect-square w-full max-w-md rounded-3xl object-cover ring-4 ring-gold" playsInline muted />
      <p className="text-center text-night-text">{err ?? 'Point the camera at the QR code on the bag label.'}</p>
      <Big tone="night" onClick={onClose}>
        Close
      </Big>
    </div>
  );
}

/* ------------------------------------------------------------------- page */

export default function StoreTabletPage() {
  const [o, setO] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [screen, setScreen] = useState<Screen>('find');
  const [code, setCode] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [scanning, setScanning] = useState(false);
  const [canScan, setCanScan] = useState(false);
  const [busy, setBusy] = useState(false);
  const [by, setBy] = useState('');

  // action state
  const [pos, setPos] = useState<string | null>(null);
  const [slot, setSlot] = useState<{ level: number; bay: number } | null>(null);
  const [bags, setBags] = useState(0);
  const [bagType, setBagType] = useState('Jute');
  const [readings, setReadings] = useState<number[]>([]);
  const [reading, setReading] = useState('');
  const [sign, setSign] = useState<-1 | 1>(-1);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('DRYING_LOSS');
  const [note, setNote] = useState('');
  const [dest, setDest] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setO(await api<Overview>('/api/procurement/store/overview'));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'failed');
    }
  }, []);
  useEffect(() => {
    load();
    setCanScan(typeof window !== 'undefined' && 'BarcodeDetector' in window && !!navigator.mediaDevices);
    try {
      setBy(localStorage.getItem('xcc_store_user') ?? '');
    } catch {}
  }, [load]);

  const b = o?.batches.find((x) => x.code === code) ?? null;
  const lim = b ? o?.limits[b.product] : undefined;

  const matches = useMemo(() => {
    const t = q.trim().toUpperCase();
    if (!o || !t) return [];
    return o.batches.filter((x) => x.code.includes(t) || x.code.endsWith(t.padStart(6, '0'))).slice(0, 8);
  }, [q, o]);
  const attention = useMemo(() => {
    if (!o) return [];
    const set = new Set([...o.alerts.redry, ...o.alerts.watch, ...o.alerts.unplaced, ...o.alerts.check_due]);
    const order = (x: Batch) => (x.moisture_flag === 'REDRY' ? 0 : !x.position_id ? 1 : x.moisture_flag === 'WATCH' ? 2 : 3);
    return o.batches.filter((x) => set.has(x.code)).sort((a, c) => order(a) - order(c));
  }, [o]);

  const openBatch = useCallback(
    (c: string) => {
      setScanning(false);
      setCode(c);
      setQ('');
      setScreen('batch');
    },
    [],
  );
  const onScan = useCallback(
    (c: string) => {
      if (o?.batches.some((x) => x.code === c)) openBatch(c);
      else {
        setScanning(false);
        setError(`${c} is not in this store's stock.`);
      }
    },
    [o, openBatch],
  );

  function startAction(s: Screen) {
    if (!b) return;
    setPos(b.position_id);
    setSlot(b.shelf_level ? { level: b.shelf_level, bay: b.shelf_bay ?? 1 } : { level: 1, bay: 1 });
    setBags(b.bag_count ?? 0);
    setBagType(b.bag_type ?? 'Jute');
    setReadings([]);
    setReading('');
    setSign(-1);
    setAmount('');
    setReason('DRYING_LOSS');
    setNote('');
    setDest(b.next_destination ?? b.suggested_next ?? null);
    setScreen(s);
  }

  async function post(url: string, body: object, msg: string) {
    setBusy(true);
    setError(null);
    try {
      try {
        localStorage.setItem('xcc_store_user', by);
      } catch {}
      await api(url, { method: 'POST', body: JSON.stringify({ client_ref: newRef('tab'), recorded_by: by.trim() || null, ...body }) });
      await load();
      setFlash(msg);
      setScreen('batch');
      setTimeout(() => setFlash(null), 4000);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'failed');
    } finally {
      setBusy(false);
    }
  }

  function addReading() {
    const v = parseFloat(reading);
    if (!Number.isFinite(v) || v < 5 || v > 75) return;
    setReadings((r) => [...r, Math.round(v * 10) / 10]);
    setReading('');
  }
  const avg = readings.length ? readings.reduce((a, x) => a + x, 0) / readings.length : null;
  const avgFlag = avg == null || !lim ? null : avg > lim[1] ? 'REDRY' : avg > lim[0] ? 'WATCH' : 'OK';
  const amt = parseFloat(amount) || 0;

  return (
    <div className="xi-stage min-h-screen">
      <div className="mx-auto max-w-3xl px-4 pb-16 pt-5 sm:px-6">
        {/* Hero */}
        <div className="glass-night relative overflow-hidden rounded-3xl px-5 pb-5 pt-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/ximalaya-mark.png" alt="" aria-hidden className="pointer-events-none absolute -bottom-8 -right-6 w-60 opacity-[0.18]" />
          <div className="relative flex items-center justify-between gap-3">
            <span className="text-[11px] uppercase tracking-[0.22em] text-night-muted">Ximalaya · {o?.stores.find((s) => s.id === o.location_id)?.name ?? 'Central store'}</span>
            <Link href="/store" className="text-sm text-night-text underline">
              Full view
            </Link>
          </div>
          <h1 className="gold-text relative mt-2 font-display text-4xl">Store tablet</h1>
          <label className="relative mt-3 flex items-center gap-2 text-sm text-night-text">
            Your name
            <input value={by} onChange={(e) => setBy(e.target.value.slice(0, 80))} placeholder="for the history" className="h-10 flex-1 rounded-xl border border-white/20 bg-white/10 px-3 text-white placeholder:text-night-muted" />
          </label>
        </div>

        {flash && <div className="mt-4 rounded-2xl border border-leaf/30 bg-leaf-soft px-5 py-4 text-lg text-leaf">✓ {flash}</div>}
        {error && (
          <div className="mt-4 flex items-start justify-between gap-3 rounded-2xl border border-cherry/30 bg-cherry-soft px-5 py-4 text-cherry">
            <span>{error}</span>
            <button type="button" onClick={() => setError(null)} className="text-sm underline">
              ok
            </button>
          </div>
        )}
        {scanning && <Scanner onCode={onScan} onClose={() => setScanning(false)} />}

        {/* ---------------- find a batch */}
        {screen === 'find' && o && (
          <div className="mt-5 space-y-4">
            <div className="glass rounded-2xl p-4">
              <div className="text-sm text-muted">Find a batch</div>
              <div className="mt-2 flex gap-2">
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value.toUpperCase().slice(0, 20))}
                  placeholder="Type the batch code or its last digits"
                  className="h-16 w-full min-w-0 rounded-2xl border border-white/80 bg-white/80 px-4 font-display text-2xl text-ink placeholder:font-sans placeholder:text-base placeholder:text-muted focus:border-gold focus:outline-none"
                />
                {canScan && (
                  <Big tone="gold" onClick={() => setScanning(true)} className="shrink-0">
                    Scan
                  </Big>
                )}
              </div>
              {matches.length > 0 && (
                <div className="mt-3 space-y-2">
                  {matches.map((x) => (
                    <BatchCard key={x.code} b={x} onClick={() => openBatch(x.code)} />
                  ))}
                </div>
              )}
              {q && matches.length === 0 && <p className="mt-2 text-sm text-muted">No batch matches “{q}”.</p>}
            </div>

            <div>
              <h2 className="text-sm font-semibold uppercase tracking-[0.12em] text-muted">Needs attention ({attention.length})</h2>
              <div className="mt-2 space-y-2">
                {attention.map((x) => (
                  <BatchCard key={x.code} b={x} onClick={() => openBatch(x.code)} />
                ))}
                {attention.length === 0 && <p className="glass rounded-2xl px-5 py-6 text-center text-muted">All batches are placed and checked.</p>}
              </div>
            </div>
            <details className="glass rounded-2xl p-4">
              <summary className="cursor-pointer text-sm font-semibold uppercase tracking-[0.12em] text-muted">All batches ({o.batches.length})</summary>
              <div className="mt-3 space-y-2">
                {o.batches.map((x) => (
                  <BatchCard key={x.code} b={x} onClick={() => openBatch(x.code)} />
                ))}
              </div>
            </details>
          </div>
        )}

        {/* ---------------- one batch */}
        {screen !== 'find' && b && (
          <div className="mt-5 space-y-4">
            <BatchCard b={b} big />

            {screen === 'batch' && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <Big onClick={() => startAction('place')}>📍 {b.position_id ? 'Move / bags' : 'Place'}</Big>
                  {b.product !== 'RED_CHERRY' ? (
                    <Big onClick={() => startAction('moisture')}>💧 Moisture</Big>
                  ) : (
                    <Big tone="glass" disabled>
                      💧 Moisture (not for cherry)
                    </Big>
                  )}
                  <Big tone="glass" onClick={() => startAction('adjust')}>
                    ⚖ Adjust weight
                  </Big>
                  <Big tone="glass" onClick={() => printBatchLabels(b)}>
                    🏷 Print labels
                  </Big>
                  <Big tone="glass" className="col-span-2" onClick={() => startAction('plan')}>
                    ➜ Next step: {DESTS.find((d) => d.value === b.next_destination)?.label ?? 'not planned'}
                  </Big>
                </div>
                <Big tone="glass" className="w-full" onClick={() => { setScreen('find'); setCode(null); }}>
                  ← Another batch
                </Big>
              </>
            )}

            {screen === 'place' && (
              <div className="space-y-4">
                <div className="glass rounded-2xl p-4">
                  <div className="text-sm text-muted">Tap where the bags are</div>
                  <div className="mt-2">
                    <FloorMap positions={o?.positions ?? []} mode="select" selectedId={pos} onSelect={(p) => setPos(p?.id ?? null)} compact />
                  </div>
                </div>
                {o?.positions.find((p) => p.id === pos)?.pos_type === 'RACK' && (
                  <ShelfPicker rack={o.positions.find((p) => p.id === pos)!} batch={b} value={slot} onChange={setSlot} />
                )}
                <div className="glass rounded-2xl p-4">
                  <div className="text-sm text-muted">Bags</div>
                  <div className="mt-2 flex items-center gap-3">
                    <Big tone="glass" onClick={() => setBags(Math.max(0, bags - 1))} className="w-16">
                      −
                    </Big>
                    <input
                      inputMode="numeric"
                      value={bags}
                      onChange={(e) => setBags(parseInt(e.target.value.replace(/\D/g, '') || '0'))}
                      aria-label="Number of bags"
                      className="tabular h-16 w-full rounded-2xl border border-white/80 bg-white text-center font-display text-4xl text-ink"
                    />
                    <Big tone="glass" onClick={() => setBags(bags + 1)} className="w-16">
                      +
                    </Big>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {BAG_TYPES.map((t) => (
                      <Pill key={t} on={bagType === t} onClick={() => setBagType(t)}>
                        {t}
                      </Pill>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-[1fr_2fr] gap-3">
                  <Big tone="glass" onClick={() => setScreen('batch')}>
                    Back
                  </Big>
                  <Big
                    disabled={!pos || busy}
                    onClick={() =>
                      post(`/api/procurement/store/batches/${b.code}/put-away`, { position_id: pos, bag_count: bags > 0 ? bags : null, bag_type: bagType, shelf_level: slot?.level ?? null, shelf_bay: slot?.bay ?? null }, `${b.code} placed at ${o?.positions.find((p) => p.id === pos)?.code}${o?.positions.find((p) => p.id === pos)?.pos_type === 'RACK' && slot ? `, shelf ${slot.level}${'ABCDEF'[slot.bay - 1]}` : ''}.`)
                    }
                  >
                    {busy ? 'Saving…' : `Save · ${o?.positions.find((p) => p.id === pos)?.code ?? 'choose a position'}`}
                  </Big>
                </div>
              </div>
            )}

            {screen === 'moisture' && (
              <div className="space-y-4">
                <div className="glass rounded-2xl p-4">
                  <div className="flex items-baseline justify-between">
                    <span className="text-sm text-muted">Moisture readings (M1 meter)</span>
                    <span className="text-xs text-muted">from different bags · 3 or more</span>
                  </div>
                  <div className="mt-2 flex gap-2">
                    <input
                      inputMode="decimal"
                      value={reading}
                      onChange={(e) => setReading(e.target.value.replace(/[^0-9.]/g, ''))}
                      onKeyDown={(e) => e.key === 'Enter' && addReading()}
                      placeholder="e.g. 11.8"
                      aria-label="Moisture reading"
                      className="tabular h-16 w-full min-w-0 rounded-2xl border border-white/80 bg-white px-4 font-display text-3xl text-ink focus:border-gold focus:outline-none"
                    />
                    <Big onClick={addReading} disabled={!reading} className="shrink-0">
                      Add
                    </Big>
                  </div>
                  {readings.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {readings.map((m, i) => (
                        <button key={i} type="button" onClick={() => setReadings(readings.filter((_, j) => j !== i))} className="tabular min-h-12 rounded-full border border-gold/30 bg-white/80 px-4 text-lg text-ink">
                          {m}% <span className="text-muted">×</span>
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="mt-3 flex items-baseline justify-between border-t border-gold/25 pt-3">
                    <span className="text-muted">Average</span>
                    <span className={`tabular font-display text-4xl ${avgFlag === 'REDRY' ? 'text-cherry' : avgFlag === 'WATCH' ? 'text-honey' : 'text-ink'}`}>
                      {avg != null ? `${avg.toFixed(1)}%` : '–'}
                    </span>
                  </div>
                  {lim && (
                    <p className="mt-1 text-sm text-muted">
                      Safe up to {lim[0]}% · re-dry above {lim[1]}%
                      {avgFlag === 'REDRY' && <b className="text-cherry"> · this batch needs re-drying</b>}
                    </p>
                  )}
                </div>
                <div className="grid grid-cols-[1fr_2fr] gap-3">
                  <Big tone="glass" onClick={() => setScreen('batch')}>
                    Back
                  </Big>
                  <Big
                    disabled={readings.length === 0 || busy}
                    onClick={() => post(`/api/procurement/store/batches/${b.code}/moisture`, { readings }, `Moisture ${avg?.toFixed(1)}% saved for ${b.code}.`)}
                  >
                    {busy ? 'Saving…' : 'Save check'}
                  </Big>
                </div>
              </div>
            )}

            {screen === 'plan' && (
              <div className="space-y-4">
                <div className="glass rounded-2xl p-4">
                  <div className="text-sm text-muted">Where does this batch go next?</div>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    {DESTS.map((d) => (
                      <Pill key={d.value} on={dest === d.value} onClick={() => setDest(d.value)}>
                        {d.label}
                        {b.suggested_next === d.value && dest !== d.value ? ' · usual' : ''}
                      </Pill>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-[1fr_2fr] gap-3">
                  <Big tone="glass" onClick={() => setScreen('batch')}>
                    Back
                  </Big>
                  <Big disabled={!dest || busy} onClick={() => post(`/api/procurement/store/batches/${b.code}/plan`, { destination: dest }, `${b.code}: next step saved.`)}>
                    {busy ? 'Saving…' : 'Save next step'}
                  </Big>
                </div>
              </div>
            )}

            {screen === 'adjust' && (
              <div className="space-y-4">
                <div className="glass space-y-3 rounded-2xl p-4">
                  <div className="grid grid-cols-2 gap-2">
                    <Pill on={sign === -1} onClick={() => setSign(-1)}>
                      Less (loss)
                    </Pill>
                    <Pill
                      on={sign === 1}
                      onClick={() => {
                        setSign(1);
                        setReason('CORRECTION');
                      }}
                    >
                      More (correction)
                    </Pill>
                  </div>
                  <label className="block">
                    <span className="text-sm text-muted">How many kg</span>
                    <input
                      inputMode="decimal"
                      value={amount}
                      onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))}
                      className="tabular mt-1 h-16 w-full rounded-2xl border border-white/80 bg-white px-4 font-display text-4xl text-ink focus:border-gold focus:outline-none"
                    />
                  </label>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {REASONS.filter((r) => sign === -1 || r.value === 'CORRECTION' || r.value === 'OTHER').map((r) => (
                      <Pill key={r.value} on={reason === r.value} onClick={() => setReason(r.value)}>
                        {r.label}
                      </Pill>
                    ))}
                  </div>
                  <input
                    value={note}
                    onChange={(e) => setNote(e.target.value.slice(0, 300))}
                    placeholder={reason === 'OTHER' ? 'What happened? (required)' : 'Note (optional)'}
                    className="h-14 w-full rounded-2xl border border-white/80 bg-white px-4 text-ink"
                  />
                  <p className="tabular text-lg text-ink">
                    {kg(b.kg)} → <b>{kg(Math.max(0, b.kg + sign * amt))}</b>
                  </p>
                </div>
                <div className="grid grid-cols-[1fr_2fr] gap-3">
                  <Big tone="glass" onClick={() => setScreen('batch')}>
                    Back
                  </Big>
                  <Big
                    disabled={busy || amt <= 0 || (reason === 'OTHER' && !note.trim()) || b.kg + sign * amt < 0}
                    onClick={() =>
                      post(`/api/procurement/store/batches/${b.code}/adjust`, { kg_change: Math.round(sign * amt * 1000) / 1000, reason, note: note || null }, `${b.code} adjusted.`)
                    }
                  >
                    {busy ? 'Saving…' : 'Save adjustment'}
                  </Big>
                </div>
              </div>
            )}
          </div>
        )}

        {!o && !error && <p className="mt-10 text-center text-muted">Loading the store…</p>}
      </div>
    </div>
  );
}
