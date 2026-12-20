'use client';

/**
 * Packaging: rested roasted coffee approved at cupping -> 1 kg / 500 g / 250 g bags and drip-bag
 * boxes, with labels that carry the cupping score, flavour notes, origin and a QR to its story.
 */
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { GRADE, gradeOf, NOTE_GROUPS } from '@/components/cupping/ScoreSheet';
import { PackLabel, printPackLabels } from '@/lib/packLabel';

interface Roasted {
  code: string;
  kg: number;
  kind: string;
  grade: string | null;
  level: string | null;
  roast: string;
  profile: string | null;
  roasted_at: string;
  position: string | null;
  districts: string | null;
  score: number | null;
  notes: string[];
  use: string | null;
  state: 'READY' | 'RESTING' | 'NOT_CUPPED' | 'REJECTED';
  why: string | null;
  rest_until: string | null;
}
interface Sku {
  code: string;
  name: string;
  grams: number;
  kind: 'BAG' | 'DRIP';
}
interface Pack {
  code: string;
  sku: string;
  name: string;
  grams: number;
  grind: string;
  units: number;
  units_left: number;
  roasted_on: string;
  best_before: string;
  packed_at: string;
  batch: string;
  score: number | null;
  notes: string[];
  level: string | null;
  profile: string | null;
  run: string;
}
interface Material {
  code: string;
  name: string;
  unit: string;
  on_hand: number | null;
  low_at: number;
  used_for: string | null;
  low: boolean;
}
interface Overview {
  roasted: Roasted[];
  skus: Sku[];
  grinds: Record<string, string>;
  stock: { sku: string; name: string; units: number; lots: number }[];
  packs: Pack[];
  materials: Material[];
}

const LEVEL: Record<string, string> = { LIGHT: 'Light', MEDIUM_LIGHT: 'Medium-light', MEDIUM: 'Medium', MEDIUM_DARK: 'Medium-dark', DARK: 'Dark' };
const USE: Record<string, string> = { FILTER: 'Filter', ESPRESSO: 'Espresso', OMNI: 'Filter & espresso', DRIP_BAG: 'Drip bags', BLEND: 'Blend' };
const SKU_ICON: Record<string, string> = { BAG_1000: '1 kg', BAG_500: '500 g', BAG_250: '250 g', DRIP_10: 'Drip' };
const ref = () => `pack-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const day = (s: string) => new Date(s).toLocaleDateString('en-GB', { timeZone: 'Asia/Kathmandu', day: 'numeric', month: 'short', year: 'numeric' });
const noteColor = (n: string) => NOTE_GROUPS.find(([, , ns]) => ns.includes(n))?.[1] ?? '#1e1d21';

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...init });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof d.detail === 'string' ? d.detail : Array.isArray(d.detail) ? d.detail[0]?.msg ?? `HTTP ${res.status}` : `HTTP ${res.status}`);
  return d as T;
}

function ScoreBadge({ s }: { s: number | null }) {
  if (s == null) return null;
  const g = GRADE[gradeOf(s)];
  return (
    <span className="inline-flex items-baseline gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold text-white" style={{ background: g.color }}>
      <span className="tabular text-sm">{s.toFixed(2)}</span> {g.label}
    </span>
  );
}
function Notes({ n }: { n: string[] }) {
  return (
    <span className="flex flex-wrap gap-1">
      {n.map((x) => (
        <span key={x} className="rounded-full px-2 py-0.5 text-xs text-white" style={{ background: noteColor(x) }}>
          {x}
        </span>
      ))}
    </span>
  );
}
/** a little bag drawing, size by weight */
function BagIcon({ sku, active }: { sku: string; active?: boolean }) {
  const h = { BAG_1000: 34, BAG_500: 28, BAG_250: 22, DRIP_10: 20 }[sku] ?? 24;
  const drip = sku === 'DRIP_10';
  return (
    <svg viewBox="0 0 40 40" className="h-10 w-10" aria-hidden>
      {drip ? (
        <g>
          <rect x={7} y={14} width={26} height={20} rx={2} fill={active ? '#efc45f' : '#d9cdb8'} stroke="#1e1d21" strokeWidth={1.2} />
          <rect x={11} y={10} width={8} height={10} rx={1} fill="#fff" stroke="#1e1d21" strokeWidth={1} />
          <rect x={21} y={10} width={8} height={10} rx={1} fill="#fff" stroke="#1e1d21" strokeWidth={1} />
        </g>
      ) : (
        <g>
          <path d={`M${20 - h / 3},${38 - h} h${(h / 3) * 2} l2,${h} h-${(h / 3) * 2 + 4} z`} fill={active ? '#efc45f' : '#d9cdb8'} stroke="#1e1d21" strokeWidth={1.2} />
          <circle cx={20} cy={38 - h + h * 0.35} r={2} fill="#1e1d21" />
          <rect x={20 - h / 5} y={38 - h * 0.45} width={(h / 5) * 2} height={h * 0.25} fill="#fff" />
        </g>
      )}
    </svg>
  );
}

function Sheet({ title, sub, onClose, children }: { title: string; sub?: ReactNode; onClose: () => void; children: ReactNode }) {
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
          <button type="button" onClick={onClose} aria-label="Close" className="h-10 w-10 shrink-0 rounded-full border border-line bg-white text-lg text-muted">
            ×
          </button>
        </div>
        <div className="px-5 py-5">{children}</div>
      </div>
    </div>
  );
}

async function printLabels(code: string, copies: number) {
  const p = await api<PackLabel>(`/api/procurement/packing/packs/${code}`);
  printPackLabels(p, copies);
}

/* ------------------------------------------------------------------ pack run */

function PackRun({ o, b, onClose, onDone }: { o: Overview; b: Roasted; onClose: () => void; onDone: (msg: string) => void }) {
  const [units, setUnits] = useState<Record<string, number>>({});
  const [grind, setGrind] = useState<Record<string, string>>({});
  const [loss, setLoss] = useState('');
  const [early, setEarly] = useState(false);
  const [operator, setOperator] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [made, setMade] = useState<{ code: string; name: string; grind: string; units: number; best_before: string }[] | null>(null);
  useEffect(() => {
    try {
      setOperator(localStorage.getItem('xcc_packer') ?? '');
    } catch {
      /* ignore */
    }
  }, []);
  const kgNeed = o.skus.reduce((a, s) => a + ((units[s.code] ?? 0) * s.grams) / 1000, 0) + (parseFloat(loss) || 0) / 1000;
  const over = kgNeed > b.kg + 1e-9;
  const lines = o.skus.filter((s) => (units[s.code] ?? 0) > 0);
  const resting = b.state === 'RESTING';
  // what the materials will look like after this run
  const matUse = useMemo(() => {
    const m: Record<string, number> = {};
    lines.forEach((s) => {
      const u = units[s.code];
      if (s.kind === 'DRIP') {
        m.DRIP_FILTER = (m.DRIP_FILTER ?? 0) + 10 * u;
        m.DRIP_BOX = (m.DRIP_BOX ?? 0) + u;
      } else m[`VALVE_${s.grams}`] = (m[`VALVE_${s.grams}`] ?? 0) + u;
      m.LABEL = (m.LABEL ?? 0) + u;
    });
    return m;
  }, [lines, units]);

  async function save() {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ code: string; packs: typeof made; kg_left: number }>('/api/procurement/packing/runs', {
        method: 'POST',
        body: JSON.stringify({
          client_ref: ref(),
          batch_code: b.code,
          lines: lines.map((s) => ({ sku: s.code, units: units[s.code], grind: s.kind === 'DRIP' ? 'FILTER' : grind[s.code] ?? 'WHOLE' })),
          loss_g: parseInt(loss) || 0,
          pack_early: early,
          operator: operator || null,
        }),
      });
      try {
        localStorage.setItem('xcc_packer', operator);
      } catch {
        /* ignore */
      }
      setMade(r.packs);
      onDone(`${r.code}: ${r.packs!.map((p) => `${p.units} × ${p.name}`).join(', ')} packed. ${r.kg_left.toFixed(2)} kg left in ${b.code}.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      title={`Pack ${b.profile ?? 'roast'}`}
      sub={
        <p className="mt-0.5 flex flex-wrap items-center gap-2 text-sm text-muted">
          <span className="font-mono">{b.code}</span> · {b.level ? LEVEL[b.level] : ''} · {b.kg.toFixed(2)} kg · <ScoreBadge s={b.score} />
        </p>
      }
      onClose={onClose}
    >
      {made ? (
        <div>
          <p className="rounded-2xl bg-leaf-soft px-4 py-3 text-sm text-leaf">Packed. Print a label for every bag:</p>
          <ul className="mt-3 divide-y divide-line overflow-hidden rounded-2xl border border-line bg-white">
            {made.map((m) => (
              <li key={m.code} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold text-ink">
                    {m.units} × {m.name}
                  </span>
                  <span className="block text-xs text-muted">
                    <span className="font-mono">{m.code}</span> · {o.grinds[m.grind]} · best before {day(m.best_before)}
                  </span>
                </span>
                <button type="button" onClick={() => printLabels(m.code, m.units)} className="gold-fill min-h-11 rounded-xl px-4 text-sm font-semibold">
                  Print {m.units} labels
                </button>
              </li>
            ))}
          </ul>
          <button type="button" onClick={onClose} className="mt-4 min-h-11 w-full rounded-xl border border-line bg-white text-sm">
            Done
          </button>
        </div>
      ) : (
        <>
          {b.notes.length > 0 && (
            <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
              <span className="text-muted">Goes on the label:</span> <Notes n={b.notes} />
              {b.use && <span className="text-muted">· best for {USE[b.use]}</span>}
            </div>
          )}
          <div className="space-y-2">
            {o.skus.map((s) => {
              const u = units[s.code] ?? 0;
              return (
                <div key={s.code} className={`flex flex-wrap items-center gap-3 rounded-2xl border px-3 py-2.5 ${u ? 'border-gold bg-gold-soft/50' : 'border-line bg-white'}`}>
                  <BagIcon sku={s.code} active={u > 0} />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-ink">{s.name}</span>
                    <span className="block text-xs text-muted">{s.kind === 'DRIP' ? 'always ground for filter' : `${s.grams} g of coffee each`}</span>
                  </span>
                  {s.kind === 'BAG' && (
                    <select value={grind[s.code] ?? 'WHOLE'} onChange={(e) => setGrind({ ...grind, [s.code]: e.target.value })} className="h-11 rounded-xl border border-line bg-white px-2 text-sm">
                      {Object.entries(o.grinds).map(([k, l]) => (
                        <option key={k} value={k}>
                          {l}
                        </option>
                      ))}
                    </select>
                  )}
                  <span className="flex items-center gap-1.5">
                    <button type="button" aria-label={`fewer ${s.name}`} onClick={() => setUnits({ ...units, [s.code]: Math.max(0, u - 1) })} className="h-11 w-11 rounded-full border border-line bg-white text-lg">
                      −
                    </button>
                    <input
                      inputMode="numeric"
                      value={u || ''}
                      placeholder="0"
                      onChange={(e) => setUnits({ ...units, [s.code]: parseInt(e.target.value.replace(/\D/g, '')) || 0 })}
                      aria-label={`${s.name} count`}
                      className="tabular h-11 w-16 rounded-xl border border-line bg-white text-center text-lg"
                    />
                    <button type="button" aria-label={`more ${s.name}`} onClick={() => setUnits({ ...units, [s.code]: u + 1 })} className="h-11 w-11 rounded-full border border-line bg-white text-lg">
                      +
                    </button>
                  </span>
                </div>
              );
            })}
          </div>

          <div className="mt-4">
            <div className="flex justify-between text-xs text-muted">
              <span>
                Uses <b className="tabular text-ink">{kgNeed.toFixed(2)} kg</b>
              </span>
              <span>
                {over ? <b className="text-cherry">only {b.kg.toFixed(2)} kg in the batch</b> : `${(b.kg - kgNeed).toFixed(2)} kg stays in the store`}
              </span>
            </div>
            <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-line">
              <div className={`h-full ${over ? 'bg-cherry' : 'gold-fill'}`} style={{ width: `${Math.min(100, (kgNeed / b.kg) * 100)}%` }} />
            </div>
          </div>

          {Object.keys(matUse).length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2 text-xs">
              {Object.entries(matUse).map(([c, q]) => {
                const m = o.materials.find((x) => x.code === c);
                const short = m?.on_hand != null && m.on_hand < q;
                return (
                  <span key={c} className={`rounded-full px-2.5 py-1 ${short ? 'bg-cherry-soft text-cherry' : 'bg-white text-muted'}`}>
                    {m?.name ?? c}: {q}
                    {m?.on_hand != null ? ` of ${m.on_hand}` : ' (not counted)'}
                  </span>
                );
              })}
            </div>
          )}

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="block text-xs text-muted">
              Lost while packing (grams, optional)
              <input inputMode="numeric" value={loss} onChange={(e) => setLoss(e.target.value.replace(/\D/g, ''))} placeholder="spill, grinder" className="mt-0.5 h-11 w-full rounded-xl border border-line bg-white px-3 text-sm text-ink" />
            </label>
            <label className="block text-xs text-muted">
              Packed by
              <input value={operator} onChange={(e) => setOperator(e.target.value)} className="mt-0.5 h-11 w-full rounded-xl border border-line bg-white px-3 text-sm text-ink" />
            </label>
          </div>
          {resting && (
            <label className="mt-3 flex items-start gap-2 rounded-xl bg-honey-soft px-3 py-2 text-sm text-honey">
              <input type="checkbox" checked={early} onChange={(e) => setEarly(e.target.checked)} className="mt-0.5 h-5 w-5" />
              <span>
                Still {b.why}. Pack it before the rest is over anyway (it keeps degassing in the valve bag; this is recorded).
              </span>
            </label>
          )}
          {err && <p className="mt-3 rounded-xl bg-cherry-soft px-3 py-2 text-sm text-cherry">{err}</p>}
          <button type="button" disabled={busy || !lines.length || over || (resting && !early)} onClick={save} className="gold-fill mt-4 min-h-12 w-full rounded-xl font-semibold disabled:opacity-40">
            {busy ? 'Packing…' : `Pack ${lines.reduce((a, s) => a + units[s.code], 0) || ''} ${lines.length ? 'units' : ''}`}
          </button>
        </>
      )}
    </Sheet>
  );
}

/* ------------------------------------------------------------------ page */

export default function PackagingPage() {
  const [o, setO] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [packing, setPacking] = useState<Roasted | null>(null);
  const [mat, setMat] = useState<{ code: string; qty: string; low: string; mode: 'RECEIVED' | 'COUNT' } | null>(null);

  const load = useCallback(() => {
    api<Overview>('/api/procurement/packing/overview')
      .then((x) => {
        setO(x);
        setError(null);
      })
      .catch((e) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  const ready = (o?.roasted ?? []).filter((r) => r.state === 'READY' || r.state === 'RESTING');
  const waiting = (o?.roasted ?? []).filter((r) => r.state === 'NOT_CUPPED' || r.state === 'REJECTED');
  const lowMats = (o?.materials ?? []).filter((m) => m.low);

  async function saveMat() {
    if (!mat) return;
    try {
      await api(`/api/procurement/packing/materials/${mat.code}`, {
        method: 'POST',
        body: JSON.stringify({ qty: parseInt(mat.qty) || 0, reason: mat.mode, low_at: mat.low ? parseInt(mat.low) : null }),
      });
      setMat(null);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'failed');
    }
  }

  return (
    <div className="xi-stage min-h-screen">
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        <div className="glass-night relative overflow-hidden rounded-3xl px-6 py-5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/ximalaya-mark.png" alt="" aria-hidden className="pointer-events-none absolute -bottom-8 -right-6 w-64 opacity-[0.16]" />
          <div className="relative flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="text-[11px] uppercase tracking-[0.22em] text-night-muted">Ximalaya · Packing</div>
              <h1 className="gold-text mt-1 font-display text-4xl">Packaging</h1>
              <p className="mt-1 text-sm text-night-text">Rested, cupped and approved roasts → bags and drip boxes with their score on the label</p>
            </div>
            <Link href="/roasting/cupping" className="inline-flex min-h-11 items-center rounded-xl border border-white/20 bg-white/5 px-4 text-sm text-night-text">
              Cupping results
            </Link>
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
            {/* finished stock */}
            <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
              {o.stock.map((s) => (
                <div key={s.sku} className="glass flex items-center gap-3 rounded-2xl px-4 py-3">
                  <BagIcon sku={s.sku} active={s.units > 0} />
                  <span>
                    <span className="block text-xs text-muted">{s.name}</span>
                    <span className="tabular block font-display text-2xl text-ink">{s.units}</span>
                    <span className="block text-xs text-muted">
                      in stock · {s.lots} lot{s.lots === 1 ? '' : 's'}
                    </span>
                  </span>
                </div>
              ))}
            </div>

            {lowMats.length > 0 && (
              <div className="mt-4 rounded-2xl border border-honey/30 bg-honey-soft px-5 py-3 text-sm text-honey">
                Running low: {lowMats.map((m) => `${m.name} (${m.on_hand})`).join(', ')}
              </div>
            )}

            {/* ready to pack */}
            <section className="glass mt-4 rounded-2xl p-5">
              <h2 className="font-display text-xl text-ink">Ready to pack</h2>
              {ready.length === 0 ? (
                <p className="mt-2 text-sm text-muted">
                  Nothing approved yet. Roasts need a final cupping result first — <Link href="/roasting/cupping" className="text-gold-deep underline">Cupping →</Link>
                </p>
              ) : (
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  {ready.map((r) => (
                    <button key={r.code} type="button" onClick={() => setPacking(r)} className={`rounded-2xl p-4 text-left transition hover:-translate-y-0.5 ${r.state === 'READY' ? 'glass-night text-night-text' : 'bg-white text-ink shadow-sm'}`}>
                      <div className="flex items-start gap-3">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src="/products/roasted-bean.png" alt="" className="h-12 w-12 rounded-full" />
                        <span className="min-w-0 flex-1">
                          <span className={`block font-semibold ${r.state === 'READY' ? 'text-gold-bright' : ''}`}>{r.profile ?? 'Roast'}</span>
                          <span className={`block text-xs ${r.state === 'READY' ? 'text-night-muted' : 'text-muted'}`}>
                            <span className="font-mono">{r.code}</span> · {r.level ? LEVEL[r.level] : ''} · {r.districts ?? ''} · {r.position ?? 'not placed'}
                          </span>
                        </span>
                        <span className="tabular text-lg">{r.kg.toFixed(2)} kg</span>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <ScoreBadge s={r.score} />
                        <Notes n={r.notes} />
                      </div>
                      <div className={`mt-2 text-xs ${r.state === 'READY' ? 'font-semibold text-[#8fd6a8]' : 'text-honey'}`}>
                        {r.state === 'READY' ? `✓ rested and approved${r.use ? ` · best for ${USE[r.use]}` : ''} — tap to pack` : `Approved, ${r.why}`}
                      </div>
                    </button>
                  ))}
                </div>
              )}
              {waiting.length > 0 && (
                <div className="mt-4 text-sm">
                  <div className="text-xs text-muted">Not ready</div>
                  <ul className="mt-1">
                    {waiting.map((r) => (
                      <li key={r.code} className="flex flex-wrap justify-between gap-2 border-t border-line py-1.5">
                        <span>
                          {r.profile ?? 'Roast'} <span className="font-mono text-xs text-muted">{r.code}</span>
                        </span>
                        <span className={r.state === 'REJECTED' ? 'text-cherry' : 'text-muted'}>{r.why}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>

            {/* packed lots */}
            <section className="glass mt-4 rounded-2xl p-5">
              <h2 className="font-display text-xl text-ink">Packed lots</h2>
              {o.packs.length === 0 ? (
                <p className="mt-2 text-sm text-muted">Nothing packed yet.</p>
              ) : (
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full min-w-[720px] text-sm">
                    <thead>
                      <tr className="text-left text-xs text-muted">
                        <th className="py-2 pr-3 font-normal">Lot</th>
                        <th className="py-2 pr-3 font-normal">Coffee</th>
                        <th className="py-2 pr-3 font-normal">Pack</th>
                        <th className="py-2 pr-3 text-right font-normal">In stock</th>
                        <th className="py-2 pr-3 font-normal">Best before</th>
                        <th className="py-2 font-normal" />
                      </tr>
                    </thead>
                    <tbody>
                      {o.packs.map((p) => {
                        const soon = (new Date(p.best_before).getTime() - Date.now()) / 86400000 < 30;
                        return (
                          <tr key={p.code} className="border-t border-line">
                            <td className="py-2 pr-3">
                              <span className="block font-mono text-xs">{p.code}</span>
                              <span className="block text-xs text-muted">packed {day(p.packed_at)}</span>
                            </td>
                            <td className="py-2 pr-3">
                              <span className="block font-semibold text-ink">{p.profile ?? 'Roast'}</span>
                              <span className="flex items-center gap-2">
                                <ScoreBadge s={p.score} />
                                <span className="text-xs text-muted">{p.level ? LEVEL[p.level] : ''}</span>
                              </span>
                            </td>
                            <td className="py-2 pr-3">
                              {p.name}
                              <span className="block text-xs text-muted">{o.grinds[p.grind]}</span>
                            </td>
                            <td className="tabular py-2 pr-3 text-right">
                              <b>{p.units_left}</b> <span className="text-muted">of {p.units}</span>
                            </td>
                            <td className={`py-2 pr-3 ${soon ? 'font-semibold text-honey' : ''}`}>{day(p.best_before)}</td>
                            <td className="py-2 text-right">
                              <span className="inline-flex gap-1.5">
                                <button type="button" onClick={() => printLabels(p.code, 1)} className="rounded-lg border border-line bg-white px-2.5 py-1 text-xs">
                                  1 label
                                </button>
                                <a href={`/p/${p.code}`} target="_blank" rel="noreferrer" className="rounded-lg border border-line bg-white px-2.5 py-1 text-xs">
                                  Story ↗
                                </a>
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* materials */}
            <section className="glass mt-4 rounded-2xl p-5">
              <h2 className="font-display text-xl text-ink">Packing materials</h2>
              <p className="text-xs text-muted">A material is counted from its first delivery. Until then it is not checked.</p>
              <div className="mt-2 overflow-x-auto">
                <table className="w-full min-w-[600px] text-sm">
                  <tbody>
                    {o.materials.map((m) => (
                      <tr key={m.code} className="border-t border-line">
                        <td className="py-2 pr-3">
                          <span className="block font-semibold text-ink">{m.name}</span>
                          <span className="block text-xs text-muted">for {m.used_for}</span>
                        </td>
                        <td className={`tabular py-2 pr-3 text-right ${m.low ? 'font-semibold text-honey' : ''}`}>{m.on_hand == null ? <span className="text-muted">not counted</span> : `${m.on_hand.toLocaleString('en-IN')} ${m.unit}`}</td>
                        <td className="py-2 pr-3 text-xs text-muted">warn at {m.low_at}</td>
                        <td className="py-2 text-right">
                          {mat?.code === m.code ? (
                            <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
                              <select value={mat.mode} onChange={(e) => setMat({ ...mat, mode: e.target.value as 'RECEIVED' | 'COUNT' })} className="h-9 rounded-lg border border-line bg-white px-2 text-xs">
                                <option value="RECEIVED">received</option>
                                <option value="COUNT">counted (set to)</option>
                              </select>
                              <input inputMode="numeric" value={mat.qty} onChange={(e) => setMat({ ...mat, qty: e.target.value.replace(/\D/g, '') })} placeholder="qty" className="tabular h-9 w-20 rounded-lg border border-line px-2 text-xs" />
                              <input inputMode="numeric" value={mat.low} onChange={(e) => setMat({ ...mat, low: e.target.value.replace(/\D/g, '') })} placeholder={`warn ${m.low_at}`} className="tabular h-9 w-20 rounded-lg border border-line px-2 text-xs" />
                              <button type="button" onClick={saveMat} className="gold-fill h-9 rounded-lg px-3 text-xs font-semibold">
                                Save
                              </button>
                            </span>
                          ) : (
                            <button type="button" onClick={() => setMat({ code: m.code, qty: '', low: '', mode: 'RECEIVED' })} className="rounded-lg border border-line bg-white px-3 py-1.5 text-xs">
                              Receive / count
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </div>
      {o && packing && (
        <PackRun
          o={o}
          b={packing}
          onClose={() => {
            setPacking(null);
            load();
          }}
          onDone={(m) => {
            setFlash(m);
            load();
          }}
        />
      )}
    </div>
  );
}
