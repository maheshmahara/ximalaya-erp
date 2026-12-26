'use client';

/**
 * Process roadmap: where all coffee is right now, from field intake to the packed bag.
 * Tap a stage to see what is in it; tap anything to see its whole journey (back to the farmers,
 * forward to the bags). Any code works in the search: lot, transfer, batch, mill run, roast, sample, pack.
 */
import { RULES, useHoverPopover } from '@/components/tracking/routes';
import { BubbleMenu } from '@/components/tracking/BubbleMenu';
import { GuidedDesk } from '@/components/tracking/GuidedDesk';
import type { Work } from '@/components/workspace/jobForms';
import { IntakeSheet } from '@/components/tracking/IntakeSheet';
import { StepSheet, type StepTarget } from '@/components/tracking/StepSheet';
import Link from 'next/link';
import { useCallback, useEffect, useState, type ReactNode } from 'react';

type StageKey = 'intake' | 'transit' | 'store' | 'raw' | 'wet' | 'dry' | 'green' | 'rest' | 'cupping' | 'ready' | 'packed';
interface Item {
  code: string;
  title: string;
  sub: string;
  kg: number | null;
  since: string | null;
  age_days: number | null;
  product: string | null;
  attention: string | null;
  units?: number;
  moisture?: number | null;
  rest_until?: string | null;
  cup_score?: number | null;
}
interface Stage {
  key: StageKey;
  title: string;
  description: string;
  link: string;
  count: number;
  kg: number;
  units: number | null;
  attention: number;
  oldest_days: number | null;
  items: Item[];
}
interface Overview {
  as_of: string;
  attention: number;
  stages: Stage[];
  season: {
    from: string;
    bought: { product: string; kg: number }[];
    green_kg: number;
    roasted_green_kg: number;
    roasted_kg: number;
    roasts: number;
    cupped: number;
    avg_cup: number | null;
    packed_kg: number;
    pack_runs: number;
    units: number;
  };
}
interface Step {
  stage: string;
  kind: string;
  code: string | null;
  title: string;
  at: string | null;
  kg: number | null;
  lines: string[];
  link: string | null;
  product: string | null;
  here: boolean;
}
interface Journey {
  code: string;
  kind: string;
  farmers: { name: string; code: string; district: string; altitude: number | null; type: string; lots: number; kg: number; in_this: number }[];
  steps: Step[];
  now: { code: string; title: string; where: string }[];
  stages: { key: string; title: string }[];
}

/* ------------------------------------------------------------------ look */

const IMG: Record<string, string> = {
  RED_CHERRY: '/products/red-cherry.png',
  DRY_CHERRY: '/products/dry-cherry.png',
  PARCHMENT: '/products/parchment.png',
  GREEN_BEANS: '/products/green-bean.png',
  ROASTED_BEANS: '/products/roasted-bean.png',
};
const PCOLOR: Record<string, string> = {
  RED_CHERRY: '#c8453b',
  DRY_CHERRY: '#257de0',
  PARCHMENT: '#e0a020',
  GREEN_BEANS: '#2e8b57',
  ROASTED_BEANS: '#6b3e1e',
};
const PNAME: Record<string, string> = {
  RED_CHERRY: 'Red cherry',
  DRY_CHERRY: 'Dry cherry',
  PARCHMENT: 'Parchment',
  GREEN_BEANS: 'Green bean',
  ROASTED_BEANS: 'Roasted',
};
/** Picture for each station on the road */
const STATION: Record<StageKey, { img?: string; icon?: ReactNode; step: string }> = {
  intake: { img: IMG.RED_CHERRY, step: '01' },
  transit: { icon: <Truck />, step: '02' },
  store: { icon: <Shelf />, step: '03' },
  raw: { img: IMG.PARCHMENT, step: '04' },
  wet: { img: IMG.DRY_CHERRY, step: '05' },
  dry: { icon: <Mill />, step: '06' },
  green: { img: IMG.GREEN_BEANS, step: '07' },
  rest: { img: IMG.ROASTED_BEANS, step: '08' },
  cupping: { icon: <Cup />, step: '09' },
  ready: { icon: <Check />, step: '10' },
  packed: { icon: <Bag />, step: '11' },
};
const PAGE: Record<string, string> = {
  '/intake': 'Intake dashboard',
  '/procurement/transfers': 'Delivery schedule',
  '/store': 'Central store',
  '/milling': 'Milling',
  '/roasting': 'Roasting',
  '/roasting/cupping': 'Cupping',
  '/packaging': 'Packaging',
};
const KIND: Record<string, string> = {
  lot: 'Intake lot',
  transfer: 'Transfer',
  batch: 'Store batch',
  run: 'Mill run',
  roast: 'Roast',
  sample: 'Cupping sample',
  pack: 'Packed lot',
  packrun: 'Packing run',
};
const STAGE_TITLE: Record<string, string> = {
  intake: 'Bought at the field',
  transit: 'Transport',
  store: 'Put in a store place',
  raw: 'Received at the store',
  wet: 'Wet processing',
  dry: 'Dry milling',
  green: 'Green coffee',
  roast: 'Roasting',
  rest: 'Roasted coffee',
  cupping: 'Cupping',
  ready: 'Ready to pack',
  packed: 'Packed',
};

function Shelf() {
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 3v18M21 3v18M3 9h18M3 15h18" />
      <path d="M6 9V6h4v3M13 15v-3h5v3" />
    </svg>
  );
}

function Truck() {
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 6h11v9H2zM13 9h4l3 3v3h-7" />
      <circle cx="6" cy="17" r="2" fill="currentColor" />
      <circle cx="17" cy="17" r="2" fill="currentColor" />
    </svg>
  );
}
function Mill() {
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 20h16M6 20V9l6-5 6 5v11M10 20v-5h4v5" />
      <circle cx="12" cy="10" r="1.6" />
    </svg>
  );
}
function Cup() {
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 9h13v4a6 6 0 0 1-6 6h-1a6 6 0 0 1-6-6zM17 10h1.5a2.5 2.5 0 0 1 0 5H16M8 3c0 1.5 1 1.5 1 3M12 3c0 1.5 1 1.5 1 3" />
    </svg>
  );
}
function Check() {
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z" />
      <path d="M8.5 12l2.5 2.5 4.5-5" />
    </svg>
  );
}
function Bag() {
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
      <path d="M7 4h10l1 3v13H6V7zM6 7h12M10 4v3M14 4v3" />
      <circle cx="12" cy="13.5" r="2.2" />
    </svg>
  );
}

const kg = (n: number | null | undefined, d = 1) => (n == null ? '–' : `${n.toLocaleString('en-IN', { maximumFractionDigits: d })} kg`);
const when = (s: string | null) =>
  s ? new Date(s).toLocaleString('en-GB', { timeZone: 'Asia/Kathmandu', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
const ago = (d: number | null) => (d == null ? '' : d < 1 ? `${Math.max(1, Math.round(d * 24))} h` : `${Math.round(d)} d`);

async function api<T>(url: string): Promise<T> {
  const r = await fetch(url);
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(typeof d.detail === 'string' ? d.detail : `HTTP ${r.status}`);
  return d as T;
}

/* ------------------------------------------------------------------ roadmap */

function StationBadge({ k, active, warn }: { k: StageKey; active: boolean; warn: boolean }) {
  const s = STATION[k];
  return (
    <span
      className={`relative grid h-16 w-16 place-items-center rounded-full border-4 transition ${
        active ? 'border-gold bg-[#1e1d21] text-gold-bright shadow-[0_0_0_6px_rgba(212,156,61,0.25)]' : 'border-white bg-[#2a2830] text-night-text'
      }`}
    >
      {s.img ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={s.img} alt="" className="h-12 w-12 rounded-full object-cover" />
      ) : (
        s.icon
      )}
      <span className="absolute -left-1 -top-1 rounded-full bg-white px-1.5 text-[10px] font-bold text-ink shadow">{s.step}</span>
      {warn && <span className="absolute -right-1 -top-1 h-4 w-4 rounded-full border-2 border-white bg-honey" aria-label="needs attention" />}
    </span>
  );
}

type Hover = { show: (k: StageKey, el: HTMLElement, touch?: boolean) => void; hide: () => void };

function StationCard({ s, active, onClick, hover }: { s: Stage; active: boolean; onClick: () => void; hover: Hover }) {
  return (
    <button
      type="button"
      onClick={onClick}
      onPointerEnter={(e) => e.pointerType === 'mouse' && hover.show(s.key, e.currentTarget)}
      onPointerLeave={(e) => e.pointerType === 'mouse' && hover.hide()}
      onPointerUp={(e) => e.pointerType !== 'mouse' && hover.show(s.key, e.currentTarget, true)}
      onFocus={(e) => hover.show(s.key, e.currentTarget)}
      onBlur={() => hover.hide()}
      aria-haspopup="dialog"
      data-station={s.key}
      aria-pressed={active}
      className={`group relative z-10 flex w-full flex-col items-center rounded-2xl px-2 pb-3 pt-1 text-center transition ${active ? '' : 'hover:-translate-y-0.5'}`}
    >
      <StationBadge k={s.key} active={active} warn={s.attention > 0} />
      <span className={`mt-2 text-sm font-semibold leading-tight ${active ? 'text-gold-deep' : 'text-ink'}`}>{s.title}</span>
      <span className="tabular mt-0.5 font-display text-xl leading-tight text-ink">
        {s.key === 'packed' ? `${s.units ?? 0} units` : s.count ? kg(s.kg, 0) : '—'}
      </span>
      <span className="text-[11px] text-muted">
        {s.count ? `${s.count} ${s.key === 'packed' ? 'lots' : s.count === 1 ? 'item' : 'items'}${s.oldest_days ? ` · oldest ${ago(s.oldest_days)}` : ''}` : 'empty'}
      </span>
      {s.attention > 0 && <span className="mt-1 rounded-full bg-honey-soft px-2 py-0.5 text-[11px] font-semibold text-honey">{s.attention} need attention</span>}
    </button>
  );
}

/** Desktop: a road in two rows (left→right, then back right→left). Phone: one column. */
function Roadmap({ stages, active, onPick, hover }: { stages: Stage[]; active: StageKey | null; onPick: (k: StageKey) => void; hover: Hover }) {
  const top = stages.slice(0, 6);
  const bottom = stages.slice(6, 11).reverse();
  return (
    <>
      <div className="relative hidden lg:block">
        <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 1000 400" preserveAspectRatio="none" aria-hidden>
          <defs>
            <linearGradient id="roadTop" x1="0" x2="1">
              <stop offset="0" stopColor="#c8453b" />
              <stop offset="1" stopColor="#e0a020" />
            </linearGradient>
            <linearGradient id="roadBottom" x1="1" x2="0">
              <stop offset="0" stopColor="#2e8b57" />
              <stop offset="1" stopColor="#6b3e1e" />
            </linearGradient>
          </defs>
          <path d="M83 52 H917 C990 52 990 252 900 252 H100" fill="none" stroke="#e7e2d9" strokeWidth={22} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          <path d="M83 52 H917 C990 52 990 252 900 252" fill="none" stroke="url(#roadTop)" strokeWidth={4} strokeDasharray="10 8" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          <path d="M900 252 H100" fill="none" stroke="url(#roadBottom)" strokeWidth={4} strokeDasharray="10 8" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        </svg>
        <div className="relative grid grid-cols-6 gap-2">
          {top.map((s) => (
            <StationCard key={s.key} s={s} active={active === s.key} onClick={() => onPick(s.key)} hover={hover} />
          ))}
        </div>
        <div className="relative mt-8 grid grid-cols-5 gap-2">
          {bottom.map((s) => (
            <StationCard key={s.key} s={s} active={active === s.key} onClick={() => onPick(s.key)} hover={hover} />
          ))}
        </div>
      </div>
      <ol className="relative space-y-1 lg:hidden">
        <span className="absolute bottom-6 left-[31px] top-6 w-1 rounded-full bg-gradient-to-b from-[#c8453b] via-[#2e8b57] to-[#6b3e1e] opacity-60" aria-hidden />
        {stages.map((s) => (
          <li key={s.key}>
            <button type="button" data-station={s.key} onClick={(e) => { onPick(s.key); hover.show(s.key, e.currentTarget, true); }} className={`relative flex w-full items-center gap-3 rounded-2xl p-1 text-left ${active === s.key ? 'bg-white/70' : ''}`}>
              <StationBadge k={s.key} active={active === s.key} warn={s.attention > 0} />
              <span className="min-w-0 flex-1">
                <span className="block font-semibold text-ink">{s.title}</span>
                <span className="block text-xs text-muted">
                  {s.key === 'packed' ? `${s.units ?? 0} units` : s.count ? kg(s.kg, 0) : 'empty'}
                  {s.count ? ` · ${s.count}` : ''}
                  {s.attention ? ` · ${s.attention} need attention` : ''}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ol>
    </>
  );
}

/* ------------------------------------------------------------------ stage detail */

function StageDetail({ s, onOpen }: { s: Stage; onOpen: (code: string) => void }) {
  const [only, setOnly] = useState(false);
  const [q, setQ] = useState('');
  const items = s.items.filter((i) => (!only || i.attention) && (!q.trim() || `${i.code} ${i.title} ${i.sub}`.toLowerCase().includes(q.trim().toLowerCase())));
  const products = Array.from(new Set(s.items.map((i) => i.product).filter((p): p is string => !!p)));
  return (
    <section className="glass mt-6 rounded-3xl p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <StationBadge k={s.key} active warn={false} />
          <div>
            <div className="text-[11px] uppercase tracking-[0.18em] text-muted">Step {STATION[s.key].step}</div>
            <h2 className="font-display text-2xl text-ink">{s.title}</h2>
            <p className="text-sm text-muted">{s.description}</p>
          </div>
        </div>
        <Link href={s.link} className="gold-fill inline-flex min-h-11 items-center rounded-xl px-4 text-sm font-semibold">
          Work on it →
        </Link>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          [s.key === 'packed' ? 'Units' : 'Kilograms', s.key === 'packed' ? String(s.units ?? 0) : kg(s.kg)],
          [s.key === 'packed' ? 'Lots' : 'Items', String(s.count)],
          ['Oldest', s.oldest_days != null ? ago(s.oldest_days) : '–'],
          ['Need attention', String(s.attention)],
        ].map(([a, b], i) => (
          <div key={a} className={`rounded-xl px-3 py-2 ${i === 3 && s.attention ? 'bg-honey-soft' : 'bg-white/70'}`}>
            <div className="text-xs text-muted">{a}</div>
            <div className={`tabular font-display text-xl ${i === 3 && s.attention ? 'text-honey' : 'text-ink'}`}>{b}</div>
          </div>
        ))}
      </div>
      {products.length > 1 && (
        <div className="mt-3 flex flex-wrap gap-3 text-xs text-muted">
          {products.map((p) => {
            const v = s.items.filter((i) => i.product === p).reduce((a, i) => a + (i.kg ?? 0), 0);
            return (
              <span key={p} className="inline-flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: PCOLOR[p] }} /> {PNAME[p] ?? p} {kg(v, 0)}
              </span>
            );
          })}
        </div>
      )}
      {s.count > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find in this step" className="h-10 w-56 rounded-xl border border-line bg-white px-3 text-sm" />
          {s.attention > 0 && (
            <label className="inline-flex items-center gap-1.5 text-sm text-ink">
              <input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} className="h-4 w-4" /> only what needs attention
            </label>
          )}
          {s.items.length < s.count && <span className="text-xs text-muted">showing {s.items.length} of {s.count}</span>}
        </div>
      )}
      <ul className="mt-3 divide-y divide-line">
        {items.map((i) => (
          <li key={i.code}>
            <button type="button" onClick={() => onOpen(i.code)} className="flex w-full items-center gap-3 px-1 py-2.5 text-left hover:bg-white/60">
              {i.product && IMG[i.product] ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={IMG[i.product]} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover" />
              ) : (
                <span className="h-9 w-9 shrink-0 rounded-full bg-line" />
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-ink">
                  {i.title} <span className="font-mono text-xs font-normal text-muted">{i.code}</span>
                </span>
                <span className="block truncate text-xs text-muted">{i.sub}</span>
                {i.attention && <span className="mt-0.5 block text-xs font-semibold text-honey">● {i.attention}</span>}
              </span>
              <span className="shrink-0 text-right">
                <span className="tabular block text-sm text-ink">{i.units ? `${i.units} units` : kg(i.kg)}</span>
                <span className="block text-xs text-muted">{ago(i.age_days)}</span>
              </span>
              <span className="text-muted" aria-hidden>
                ›
              </span>
            </button>
          </li>
        ))}
        {s.count === 0 && <li className="py-8 text-center text-sm text-muted">Nothing in this step right now.</li>}
        {s.count > 0 && items.length === 0 && <li className="py-6 text-center text-sm text-muted">Nothing matches.</li>}
      </ul>
    </section>
  );
}

/* ------------------------------------------------------------------ journey */

function JourneySheet({ code, onClose, onOpen }: { code: string; onClose: () => void; onOpen: (c: string) => void }) {
  const [j, setJ] = useState<Journey | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setJ(null);
    setErr(null);
    api<Journey>(`/api/procurement/flow/journey/${encodeURIComponent(code)}`).then(setJ).catch((e) => setErr(e.message));
  }, [code]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  // group steps by stage, keeping order
  const groups: { stage: string; steps: Step[] }[] = [];
  (j?.steps ?? []).forEach((s) => {
    const g = groups[groups.length - 1];
    if (g && g.stage === s.stage) g.steps.push(s);
    else groups.push({ stage: s.stage, steps: [s] });
  });
  const totalFarmKg = (j?.farmers ?? []).reduce((a, f) => a + (f.in_this || 0), 0);
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/35 backdrop-blur-[2px]" onClick={onClose}>
      <div role="dialog" aria-label={`Journey of ${code}`} className="h-full w-full max-w-2xl overflow-y-auto bg-cream shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-line bg-cream/95 px-5 py-4 backdrop-blur">
          <div>
            <div className="text-[11px] uppercase tracking-[0.18em] text-muted">{j ? KIND[j.kind] ?? j.kind : 'Journey'}</div>
            <h2 className="font-mono text-xl text-ink">{code}</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="h-10 w-10 shrink-0 rounded-full border border-line bg-white text-lg text-muted">
            ×
          </button>
        </div>
        <div className="px-5 py-5">
          {err && <p className="rounded-xl bg-cherry-soft px-3 py-2 text-sm text-cherry">{err}</p>}
          {!j && !err && <p className="text-sm text-muted">Following the coffee…</p>}
          {j && (
            <>
              {j.now.length > 0 && (
                <section className="rounded-2xl bg-[#1e1d21] px-4 py-3 text-night-text">
                  <div className="text-[11px] uppercase tracking-[0.18em] text-gold">Where it is now</div>
                  <ul className="mt-1 space-y-0.5 text-sm">
                    {j.now.slice(0, 6).map((n) => (
                      <li key={n.code}>
                        <button type="button" onClick={() => onOpen(n.code)} className="text-left hover:underline">
                          <span className="font-semibold text-white">{n.title}</span> <span className="font-mono text-xs">{n.code}</span> · {n.where}
                        </button>
                      </li>
                    ))}
                    {j.now.length > 6 && <li className="text-xs">and {j.now.length - 6} more batches</li>}
                  </ul>
                </section>
              )}
              {j.farmers.length > 0 && (
                <section className="mt-4">
                  <h3 className="text-sm font-semibold text-ink">
                    From {j.farmers.length} {j.farmers.length === 1 ? 'supplier' : 'suppliers'}
                  </h3>
                  {totalFarmKg > 0 && (
                    <div className="mt-2 flex h-3 overflow-hidden rounded-full bg-line">
                      {j.farmers.map((f, i) => (
                        <div
                          key={f.code}
                          title={`${f.name}: ${kg(f.in_this, 2)}`}
                          className="h-full border-r-2 border-cream last:border-r-0"
                          style={{ width: `${(f.in_this / totalFarmKg) * 100}%`, background: ['#d49c3d', '#6b3e1e', '#2e8b57', '#257de0', '#c8453b', '#8a7f72'][i % 6] }}
                        />
                      ))}
                    </div>
                  )}
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {j.farmers.slice(0, 20).map((f, i) => (
                      <span key={f.code} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-2.5 py-1 text-xs">
                        {totalFarmKg > 0 && <span className="h-2 w-2 rounded-full" style={{ background: ['#d49c3d', '#6b3e1e', '#2e8b57', '#257de0', '#c8453b', '#8a7f72'][i % 6] }} />}
                        <b className="text-ink">{f.name}</b>
                        <span className="text-muted">
                          {f.district}
                          {f.altitude ? ` · ${f.altitude.toLocaleString('en-IN')} m` : ''}
                          {totalFarmKg > 0 ? ` · ${kg(f.in_this, 2)} in this` : ` · ${kg(f.kg)}`}
                        </span>
                      </span>
                    ))}
                    {j.farmers.length > 20 && <span className="text-xs text-muted">+{j.farmers.length - 20} more</span>}
                  </div>
                </section>
              )}

              <ol className="relative mt-6">
                <span className="absolute bottom-2 left-[15px] top-2 w-0.5 bg-line" aria-hidden />
                {groups.map((g) => (
                  <li key={g.stage + g.steps[0].code} className="relative pb-5 pl-11">
                    <span className="absolute left-0 top-0 grid h-8 w-8 place-items-center rounded-full border-2 border-white bg-[#1e1d21] text-[11px] font-bold text-gold">
                      {groups.indexOf(g) + 1}
                    </span>
                    <h3 className="pt-1 text-xs font-semibold uppercase tracking-[0.14em] text-muted">{STAGE_TITLE[g.stage] ?? g.stage}</h3>
                    <div className="mt-2 space-y-2">
                      {g.steps.map((s, i) => (
                        <div key={(s.code ?? '') + i} className={`rounded-2xl border bg-white px-4 py-3 ${s.here ? 'border-gold shadow-[0_0_0_3px_rgba(212,156,61,0.25)]' : 'border-line'}`}>
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <span className="flex items-center gap-2">
                              {s.product && PCOLOR[s.product] && <span className="h-2.5 w-2.5 rounded-sm" style={{ background: PCOLOR[s.product] }} />}
                              <span className="font-semibold text-ink">{s.title}</span>
                              {s.here && <span className="rounded-full bg-gold-soft px-2 text-[11px] font-semibold text-gold-deep">you are here</span>}
                            </span>
                            <span className="tabular text-sm text-ink">{s.kg != null ? kg(s.kg, 2) : ''}</span>
                          </div>
                          <div className="mt-0.5 flex flex-wrap gap-x-2 text-xs text-muted">
                            {s.code &&
                              (s.here ? (
                                <span className="font-mono">{s.code}</span>
                              ) : (
                                <button type="button" onClick={() => onOpen(s.code!)} className="font-mono text-gold-deep underline">
                                  {s.code}
                                </button>
                              ))}
                            <span>{when(s.at)}</span>
                          </div>
                          {s.lines.length > 0 && (
                            <ul className="mt-1.5 space-y-0.5 text-sm text-ink/80">
                              {s.lines.map((l, k) => (
                                <li key={k}>{l}</li>
                              ))}
                            </ul>
                          )}
                          {s.link && (
                            <Link href={s.link} className="mt-1.5 inline-block text-xs text-muted underline">
                              Open {PAGE[s.link] ?? 'page'} →
                            </Link>
                          )}
                        </div>
                      ))}
                    </div>
                  </li>
                ))}
              </ol>
              {j.steps.length === 0 && <p className="text-sm text-muted">No steps recorded yet.</p>}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ page */

export default function TrackingPage() {
  const [ov, setOv] = useState<Overview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [active, setActive] = useState<StageKey | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  // where-to-go popover and the step screens it opens
  const pop = useHoverPopover();
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const [detail, setDetail] = useState<StageKey | null>(null);
  const [job, setJob] = useState<{ target: StepTarget; from: DOMRect } | null>(null);
  const [sheet, setSheet] = useState<{ mode: 'store' | 'point'; from: DOMRect | null } | null>(null);
  const hover: Hover = {
    show: (k, el, touch) => {
      setAnchor(el.getBoundingClientRect());
      pop.show(k, touch ? 0 : 140);
    },
    hide: () => pop.hide(),
  };
  useEffect(() => {
    if (!pop.open) return;
    const off = () => pop.close();
    window.addEventListener('scroll', off, { passive: true });
    return () => window.removeEventListener('scroll', off);
  }, [pop]);

  const [work, setWork] = useState<Work | null>(null);
  const [view, setView] = useState<'map' | 'steps'>('map');
  const [deskAt, setDeskAt] = useState<StageKey | null>(null);
  const load = useCallback(() => {
    api<Work>('/api/procurement/flow/work').then(setWork).catch(() => undefined);
    api<Overview>('/api/procurement/flow/overview')
      .then((o) => {
        setOv(o);
        setErr(null);
        setActive((cur) => cur ?? (o.stages.find((s) => s.attention > 0 && s.key !== 'intake') ?? o.stages.find((s) => s.count > 0) ?? o.stages[0]).key);
      })
      .catch((e) => setErr(e.message));
  }, []);
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const st = p.get('stage') as StageKey | null;
    if (p.get('view') === 'steps') setView('steps');
    if (st) setActive(st);
    const c = p.get('code');
    if (c) setCode(c.toUpperCase());
    load();
    const t = window.setInterval(load, 60000);
    return () => window.clearInterval(t);
  }, [load]);

  const pick = (k: StageKey) => {
    setActive(k);
    const u = new URL(window.location.href);
    u.searchParams.set('stage', k);
    window.history.replaceState(null, '', u.toString());
  };
  const open = useCallback((c: string) => setCode(c.trim().toUpperCase()), []);
  const se = ov?.season;
  const boughtKg = se ? se.bought.reduce((a, b) => a + (b.kg ?? 0), 0) : 0;

  return (
    <div className="xi-stage min-h-screen">
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <div className="glass-night relative overflow-hidden rounded-3xl px-6 py-5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/ximalaya-mark.png" alt="" aria-hidden className="pointer-events-none absolute -bottom-8 -right-6 w-64 opacity-[0.16]" />
          <div className="relative flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="text-[11px] uppercase tracking-[0.22em] text-night-muted">Ximalaya · From farm to bag</div>
              <h1 className="gold-text mt-1 font-display text-4xl">Process roadmap</h1>
              <p className="mt-1 text-sm text-night-text">
                Where every kilo is right now{ov ? ` · updated ${new Date(ov.as_of).toLocaleTimeString('en-GB', { timeZone: 'Asia/Kathmandu', hour: '2-digit', minute: '2-digit' })}` : ''}
                {ov && ov.attention > 0 ? ` · ${ov.attention} need attention` : ''}
              </p>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (search.trim()) open(search);
              }}
              className="flex w-full gap-2 sm:w-auto"
            >
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Track any code: LOT-, BAT-, MIL-, RST-, PKG-…"
                aria-label="Track a code"
                className="h-11 min-w-0 flex-1 rounded-xl border border-white/20 sm:w-72 sm:flex-none bg-white/10 px-3 text-sm text-white placeholder:text-night-muted"
              />
              <button type="submit" className="gold-fill min-h-11 rounded-xl px-4 text-sm font-semibold">
                Track
              </button>
            </form>
          </div>
          {se && (
            <div className="relative mt-5 grid grid-cols-2 gap-2 sm:grid-cols-5">
              {[
                ['Bought', kg(boughtKg, 0), se.bought.map((b) => `${PNAME[b.product] ?? b.product} ${Math.round(b.kg).toLocaleString('en-IN')}`).join(' · ')],
                ['Milled to green', kg(se.green_kg, 0), 'graded green beans'],
                ['Roasted', kg(se.roasted_kg, 1), `${se.roasts} roasts from ${kg(se.roasted_green_kg, 1)} green`],
                ['Cupped', String(se.cupped), se.avg_cup != null ? `average score ${se.avg_cup}` : 'no final scores yet'],
                ['Packed', `${se.units} units`, `${kg(se.packed_kg, 1)} in ${se.pack_runs} runs`],
              ].map(([a, b, c], i) => (
                <div key={a} className="relative rounded-2xl border border-white/10 bg-white/5 px-3 py-2">
                  <div className="text-[11px] uppercase tracking-[0.14em] text-night-muted">{a}</div>
                  <div className="tabular font-display text-xl text-white">{b}</div>
                  <div className="truncate text-[11px] text-night-muted" title={c}>
                    {c}
                  </div>
                  {i < 4 && <span className="absolute -right-2 top-1/2 z-10 hidden -translate-y-1/2 text-gold sm:block">›</span>}
                </div>
              ))}
            </div>
          )}
          {se && <p className="relative mt-2 text-[11px] text-night-muted">This season, since {new Date(se.from).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</p>}
        </div>

        {err && <div className="mt-4 rounded-2xl border border-cherry/30 bg-cherry-soft px-5 py-3 text-sm text-cherry">{err}</div>}
        {!ov && !err && <p className="mt-8 text-center text-sm text-muted">Loading the roadmap…</p>}

        {ov && (
          <div className="mt-6 flex justify-center">
            <div className="desk-seg" role="tablist" aria-label="View">
              {([['map', 'Roadmap'], ['steps', 'Step by step']] as const).map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  role="tab"
                  aria-selected={view === v}
                  onClick={() => {
                    setView(v);
                    pop.close();
                    const u = new URL(window.location.href);
                    if (v === 'steps') u.searchParams.set('view', 'steps');
                    else u.searchParams.delete('view');
                    window.history.replaceState(null, '', u);
                  }}
                  className={view === v ? 'is-on' : ''}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
        {ov && view === 'map' && (
          <section className="glass mt-4 rounded-3xl px-4 py-6 sm:px-6">
            <Roadmap stages={ov.stages} active={active} onPick={pick} hover={hover} />
          </section>
        )}
        {ov && view === 'steps' && (
          <section className="mt-4">
            <GuidedDesk titles={Object.fromEntries(ov.stages.map((x) => [x.key, x.title]))} start={deskAt} onSaved={load} />
          </section>
        )}
      </div>
      {code && <JourneySheet code={code} onClose={() => setCode(null)} onOpen={open} />}
      {ov && view === 'map' && pop.open && anchor && (() => {
        const k = pop.open;
        const routes = RULES[k].routes;
        const tasksOf = (r: (typeof routes)[number]) => (work?.tasks ?? []).filter((t) => r.job && r.job.stages.includes(t.stage) && r.job.types.includes(t.type));
        const counts = Object.fromEntries(routes.map((r) => [r.key, tasksOf(r).length]));
        const all = new Set(routes.flatMap((r) => tasksOf(r).map((t) => t.id)));
        const stTitle = ov.stages.find((x) => x.key === k)?.title ?? '';
        const openTodo = () => {
          pop.close();
          setDeskAt(k);
          setView('steps');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        };
        return (
          <BubbleMenu
            k={k}
            step={STATION[k].step}
            title={stTitle}
            anchor={anchor}
            counts={counts}
            total={all.size}
            here={ov.stages.find((x) => x.key === k)?.count ?? 0}
            nextTitles={RULES[k].next.map((n) => ov.stages.find((x) => x.key === n)?.title ?? n)}
            onDetail={() => {
              pop.close();
              pick(k);
              setDetail(k);
            }}
            onTodo={openTodo}
            onBranch={(r, from) => {
              pop.close();
              setJob({ target: { stages: r.job!.stages, types: r.job!.types as StepTarget['types'], title: r.label, step: STATION[k].step, href: r.href }, from });
            }}
            onScreen={(scr, from) => {
              pop.close();
              setSheet({ mode: scr === 'intake-store' ? 'store' : 'point', from });
            }}
            onEnter={pop.keep}
            onLeave={() => pop.hide()}
          />
        );
      })()}
      {detail && ov && (() => {
        const st = ov.stages.find((x) => x.key === detail);
        return st ? (
          <div className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-label={`What's in ${st.title}`}>
            <button type="button" aria-label="Close" onClick={() => setDetail(null)} className="absolute inset-0 bg-black/30 backdrop-blur-[6px]" />
            <div className="apple-toast relative max-h-[88vh] w-full max-w-5xl overflow-y-auto rounded-t-[28px] p-1 sm:rounded-[28px]">
              <button type="button" onClick={() => setDetail(null)} aria-label="Close" className="apple-press absolute right-4 top-4 z-10 grid h-9 w-9 place-items-center rounded-full bg-black/[0.06] text-[#1d1d1f]">
                ✕
              </button>
              <StageDetail key={st.key} s={st} onOpen={(c) => { setDetail(null); open(c); }} />
            </div>
          </div>
        ) : null;
      })()}
      {job && <StepSheet target={job.target} from={job.from} onClose={() => setJob(null)} onSaved={load} />}
      {sheet && <IntakeSheet mode={sheet.mode} from={sheet.from} onClose={() => setSheet(null)} onSaved={load} />}
    </div>
  );
}
