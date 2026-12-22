'use client';

/**
 * Procurement: the season at a glance, every supplier (farmers, cooperatives, collectors, traders),
 * bulk purchases from traders (order -> receive at the Central store), and the price board that
 * Field intake shows next to the rate.
 */
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';

/* ------------------------------------------------------------------ types */

type Product = 'RED_CHERRY' | 'DRY_CHERRY' | 'PARCHMENT' | 'GREEN_BEANS';
type SType = 'FARMER' | 'SAHAKARI' | 'COLLECTOR' | 'TRADER';
interface Price {
  product: Product;
  min: number;
  max: number;
  from: string;
  note: string | null;
  set_by: string | null;
}
interface Season {
  start: string;
  end: string;
  by_product: { product: Product; deliveries: number; kg: number; npr: number; avg_rate: number | null; min_rate: number | null; max_rate: number | null }[];
  by_district: { district: string; product: Product; kg: number; npr: number }[];
  by_type: { type: SType; suppliers: number; kg: number; npr: number }[];
  weekly: { week: string; product: Product; kg: number; rate: number | null }[];
  top: { id: string; name: string; code: string; type: SType; district: string; kg: number; npr: number; deliveries: number }[];
  owed_npr: number;
  open_orders: { count: number; kg_due: number };
  prices: Price[];
}
interface Supplier {
  id: string;
  code: string;
  type: SType;
  name: string;
  phone: string | null;
  pan: string | null;
  district: string;
  altitude: number;
  pay_method: string;
  consent: boolean;
  address: string | null;
  contact_person: string | null;
  member_of: string | null;
  member_of_name?: string | null;
  vat_registered: boolean;
  bank_name: string | null;
  bank_account_name: string | null;
  wallet_id: string | null;
  notes: string | null;
  active: boolean;
  members?: number;
  plots?: number;
  deliveries?: number;
  kg?: number;
  npr?: number;
  last_at?: string | null;
  due?: number | null;
  advance?: number | null;
}
interface SupplierDetail extends Omit<Supplier, 'members' | 'plots'> {
  lots: { code: string; product: Product; kg: number; rate: number; npr: number; paid: number; at: string | null; grade: string; moisture: number | null; state: string }[];
  payments: { kind: string; method: string; npr: number; reference: string | null; at: string | null; voided: boolean }[];
  members: { id: string; code: string; name: string; district: string }[];
  orders: { code: string; product: Product; kg: number; rate: number; status: string; at: string }[];
  plots: { label: string; ha: number; altitude: number; eudr: boolean; mapped: boolean }[];
}
interface Receipt {
  code: string;
  at: string;
  net_kg: number;
  gross_kg: number;
  bags: number | null;
  moisture: number | null;
  defect: number | null;
  rate: number;
  npr: number;
  invoice_no: string | null;
  batch: string | null;
  lot: string | null;
  due: number | null;
  received_by: string | null;
  note: string | null;
}
interface Order {
  code: string;
  supplier: { name: string; code: string; type: SType; vat: boolean };
  product: Product;
  kg: number;
  rate: number;
  max_moisture: number | null;
  expected_on: string | null;
  status: 'OPEN' | 'PARTIAL' | 'RECEIVED' | 'CLOSED' | 'CANCELLED';
  note: string | null;
  kg_received: number;
  value: number;
  created_at: string;
  receipts: Receipt[];
}

/* ------------------------------------------------------------------ helpers */

const PRODUCTS: Record<Product, { label: string; color: string; img: string }> = {
  RED_CHERRY: { label: 'Red cherry', color: '#c8453b', img: '/products/red-cherry.png' },
  DRY_CHERRY: { label: 'Dry cherry', color: '#257de0', img: '/products/dry-cherry.png' },
  PARCHMENT: { label: 'Parchment', color: '#e0a020', img: '/products/parchment.png' },
  GREEN_BEANS: { label: 'Green bean', color: '#2e8b57', img: '/products/green-bean.png' },
};
const TYPES: Record<SType, { label: string; short: string }> = {
  FARMER: { label: 'Farmer', short: 'F' },
  SAHAKARI: { label: 'Cooperative', short: 'C' },
  COLLECTOR: { label: 'Collector', short: 'K' },
  TRADER: { label: 'Trader', short: 'T' },
};
const PAY: Record<string, string> = { CASH: 'Cash', ESEWA: 'eSewa', KHALTI: 'Khalti', BANK: 'Bank' };
const STATUS: Record<Order['status'], { label: string; cls: string }> = {
  OPEN: { label: 'Waiting', cls: 'bg-gold-soft text-gold-deep' },
  PARTIAL: { label: 'Part arrived', cls: 'bg-honey-soft text-honey' },
  RECEIVED: { label: 'Received', cls: 'bg-leaf-soft text-leaf' },
  CLOSED: { label: 'Closed', cls: 'bg-line text-muted' },
  CANCELLED: { label: 'Cancelled', cls: 'bg-cherry-soft text-cherry' },
};
const kg = (n: number | null | undefined, d = 0) => (n == null ? '–' : `${n.toLocaleString('en-IN', { maximumFractionDigits: d })} kg`);
const rs = (n: number | null | undefined) => (n == null ? '–' : `रु ${n.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`);
const rate = (n: number | null | undefined) => (n == null ? '–' : `रु ${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}/kg`);
const day = (s: string | null | undefined) => (s ? new Date(s).toLocaleDateString('en-GB', { timeZone: 'Asia/Kathmandu', day: 'numeric', month: 'short', year: 'numeric' }) : '–');
const ref = () => `proc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const num = (v: string) => (v.trim() === '' || isNaN(parseFloat(v)) ? null : parseFloat(v));

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...init });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof d.detail === 'string' ? d.detail : Array.isArray(d.detail) ? d.detail[0]?.msg ?? `HTTP ${res.status}` : `HTTP ${res.status}`);
  return d as T;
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
function Field({ label, children, hint, wide }: { label: string; children: ReactNode; hint?: ReactNode; wide?: boolean }) {
  return (
    <label className={`block text-xs text-muted ${wide ? 'sm:col-span-2' : ''}`}>
      {label}
      {children}
      {hint && <span className="mt-0.5 block text-[11px]">{hint}</span>}
    </label>
  );
}
const inp = 'mt-0.5 h-11 w-full rounded-xl border border-line bg-white px-3 text-base text-ink';
function TypeBadge({ t }: { t: SType }) {
  return <span className="rounded-full border border-line bg-white px-2 py-0.5 text-[11px] font-semibold text-ink">{TYPES[t]?.label ?? t}</span>;
}
function ProductDot({ p }: { p: Product }) {
  return <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: PRODUCTS[p]?.color }} />;
}

/* ------------------------------------------------------------------ charts */

/** Weekly kg by product, stacked. */
function WeeklyBars({ weekly }: { weekly: Season['weekly'] }) {
  const [hover, setHover] = useState<string | null>(null);
  const weeks = Array.from(new Set(weekly.map((w) => w.week))).sort();
  if (!weeks.length) return <p className="py-10 text-center text-sm text-muted">No deliveries in this period.</p>;
  const order: Product[] = ['RED_CHERRY', 'DRY_CHERRY', 'PARCHMENT', 'GREEN_BEANS'];
  const tot = (w: string) => weekly.filter((x) => x.week === w).reduce((a, x) => a + x.kg, 0);
  const max = Math.max(...weeks.map(tot));
  const W = 720, H = 200, PL = 46, PB = 22;
  const bw = Math.min(36, (W - PL - 8) / weeks.length - 4);
  const x = (i: number) => PL + 4 + i * ((W - PL - 8) / weeks.length);
  const y = (v: number) => H - PB - (v / max) * (H - PB - 10);
  const ticks = [0, max / 2, max].map((v) => Math.round(v / 10) * 10);
  const hv = hover ? weekly.filter((w) => w.week === hover) : [];
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Kilograms bought each week, by product">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PL} x2={W} y1={y(t)} y2={y(t)} stroke="#e7e2d9" />
            <text x={PL - 6} y={y(t) + 3.5} textAnchor="end" fontSize={10} fill="#6f6a63">
              {t.toLocaleString('en-IN')}
            </text>
          </g>
        ))}
        {weeks.map((w, i) => {
          let acc = 0;
          return (
            <g key={w} onPointerEnter={() => setHover(w)} onPointerLeave={() => setHover(null)}>
              <rect x={x(i) - 2} y={8} width={bw + 4} height={H - PB - 8} fill="transparent" />
              {order.map((p) => {
                const v = weekly.find((q) => q.week === w && q.product === p)?.kg ?? 0;
                if (!v) return null;
                const top = y(acc + v), bot = y(acc);
                acc += v;
                return <rect key={p} x={x(i)} y={top} width={bw} height={Math.max(0, bot - top - 2)} rx={2} fill={PRODUCTS[p].color} opacity={hover && hover !== w ? 0.5 : 1} />;
              })}
              {(i % Math.ceil(weeks.length / 10) === 0 || i === weeks.length - 1) && (
                <text x={x(i) + bw / 2} y={H - 6} textAnchor="middle" fontSize={10} fill="#6f6a63">
                  {new Date(w).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {hover && (
        <div className="pointer-events-none absolute right-2 top-0 rounded-lg bg-[#1e1d21]/90 px-3 py-2 text-xs text-white">
          <div className="font-semibold">Week of {new Date(hover).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</div>
          {hv.map((q) => (
            <div key={q.product}>
              {PRODUCTS[q.product].label}: {kg(q.kg)} · {rate(q.rate)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Price paid per week for one product, with the price board band behind it. */
function PriceTrend({ p, weekly, board }: { p: Product; weekly: Season['weekly']; board?: Price }) {
  const pts = weekly.filter((w) => w.product === p && w.rate != null).sort((a, b) => a.week.localeCompare(b.week));
  const W = 300, H = 90;
  if (pts.length < 2)
    return (
      <div className="grid h-[90px] place-items-center text-xs text-muted">{pts.length ? `${rate(pts[0].rate)} in one week` : 'No deliveries'}</div>
    );
  const vals = pts.map((x) => x.rate!).concat(board ? [board.min, board.max] : []);
  const lo = Math.min(...vals) * 0.97, hi = Math.max(...vals) * 1.03;
  const x = (i: number) => 4 + (i / (pts.length - 1)) * (W - 8);
  const y = (v: number) => H - 12 - ((v - lo) / (hi - lo)) * (H - 22);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`${PRODUCTS[p].label} average rate per week`}>
      {board && <rect x={0} y={y(board.max)} width={W} height={y(board.min) - y(board.max)} fill={PRODUCTS[p].color} opacity={0.1} />}
      <polyline points={pts.map((q, i) => `${x(i)},${y(q.rate!)}`).join(' ')} fill="none" stroke={PRODUCTS[p].color} strokeWidth={2} strokeLinejoin="round" />
      {pts.map((q, i) => (
        <circle key={q.week} cx={x(i)} cy={y(q.rate!)} r={3} fill={PRODUCTS[p].color} stroke="#fff" strokeWidth={1}>
          <title>
            {new Date(q.week).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}: {rate(q.rate)} ({kg(q.kg)})
          </title>
        </circle>
      ))}
      <text x={W - 4} y={y(pts[pts.length - 1].rate!) - 6} textAnchor="end" fontSize={10.5} fill="#1e1d21">
        {rate(pts[pts.length - 1].rate)}
      </text>
    </svg>
  );
}

/* ------------------------------------------------------------------ season tab */

function SeasonTab({ s }: { s: Season }) {
  const totKg = s.by_product.reduce((a, x) => a + x.kg, 0);
  const totRs = s.by_product.reduce((a, x) => a + x.npr, 0);
  const suppliers = s.by_type.reduce((a, x) => a + x.suppliers, 0);
  const districts = Array.from(new Set(s.by_district.map((d) => d.district)));
  const dkg = (d: string) => s.by_district.filter((x) => x.district === d).reduce((a, x) => a + x.kg, 0);
  const dmax = Math.max(1, ...districts.map(dkg));
  return (
    <>
      <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
        {[
          ['Bought this season', kg(totKg), `since ${day(s.start)}`],
          ['Paid / owed in total', rs(totRs), 'at the agreed rates'],
          ['Suppliers delivering', String(suppliers), s.by_type.map((t) => `${t.suppliers} ${(TYPES[t.type]?.label ?? t.type).toLowerCase().replace(/y$/, t.suppliers > 1 ? 'ie' : 'y')}${t.suppliers > 1 ? 's' : ''}`).join(' · ')],
          ['Still owed', rs(s.owed_npr), 'to all suppliers'],
          ['Orders on the way', kg(s.open_orders.kg_due), `${s.open_orders.count} open purchase order${s.open_orders.count === 1 ? '' : 's'}`],
        ].map(([a, b, c], i) => (
          <div key={a} className="glass rounded-2xl px-4 py-3">
            <div className="text-xs text-muted">{a}</div>
            <div className="tabular font-display text-2xl text-ink">{b}</div>
            <div className="text-xs text-muted">
              {i === 3 && s.owed_npr > 0 ? (
                <Link href="/procurement/payments" className="text-gold-deep underline">
                  pay in Farmer payments →
                </Link>
              ) : (
                c
              )}
            </div>
          </div>
        ))}
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {(Object.keys(PRODUCTS) as Product[]).map((p) => {
          const x = s.by_product.find((q) => q.product === p);
          const b = s.prices.find((q) => q.product === p);
          return (
            <div key={p} className="glass rounded-2xl p-4">
              <div className="flex items-center gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={PRODUCTS[p].img} alt="" className="h-11 w-11 rounded-full object-cover" />
                <span>
                  <span className="block font-semibold text-ink">{PRODUCTS[p].label}</span>
                  <span className="tabular block text-xs text-muted">
                    {kg(x?.kg)} · {x?.deliveries ?? 0} deliveries
                  </span>
                </span>
              </div>
              <div className="mt-2 flex items-baseline justify-between">
                <span className="tabular font-display text-xl text-ink">{rate(x?.avg_rate)}</span>
                <span className="text-xs text-muted">average paid</span>
              </div>
              <PriceTrend p={p} weekly={s.weekly} board={b} />
              <div className="flex justify-between text-[11px] text-muted">
                <span>
                  paid {x?.min_rate != null ? `${x.min_rate}–${x.max_rate}` : '–'}
                </span>
                <span>{b ? `board ${b.min}–${b.max}` : 'no board price'}</span>
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <section className="glass rounded-2xl p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="font-display text-lg text-ink">Bought each week</h3>
            <span className="flex flex-wrap gap-3 text-xs text-muted">
              {(Object.keys(PRODUCTS) as Product[]).map((p) => (
                <span key={p} className="inline-flex items-center gap-1.5">
                  <ProductDot p={p} /> {PRODUCTS[p].label}
                </span>
              ))}
            </span>
          </div>
          <WeeklyBars weekly={s.weekly} />
        </section>
        <section className="glass rounded-2xl p-4">
          <h3 className="font-display text-lg text-ink">By district</h3>
          <ul className="mt-2 space-y-2">
            {districts
              .sort((a, b) => dkg(b) - dkg(a))
              .map((d) => (
                <li key={d}>
                  <div className="flex justify-between text-sm">
                    <span className="text-ink">{d}</span>
                    <span className="tabular text-muted">{kg(dkg(d))}</span>
                  </div>
                  <div className="mt-1 flex h-2.5 overflow-hidden rounded-full bg-line/60" style={{ width: `${(dkg(d) / dmax) * 100}%` }}>
                    {(Object.keys(PRODUCTS) as Product[]).map((p) => {
                      const v = s.by_district.find((x) => x.district === d && x.product === p)?.kg ?? 0;
                      return v ? <div key={p} title={`${PRODUCTS[p].label}: ${kg(v)}`} style={{ width: `${(v / dkg(d)) * 100}%`, background: PRODUCTS[p].color }} className="h-full border-r-2 border-white last:border-r-0" /> : null;
                    })}
                  </div>
                </li>
              ))}
          </ul>
        </section>
      </div>

      <section className="glass mt-4 rounded-2xl p-4">
        <h3 className="font-display text-lg text-ink">Biggest suppliers this season</h3>
        <table className="mt-2 w-full text-sm">
          <tbody>
            {s.top.map((t, i) => (
              <tr key={t.id} className="border-t border-line">
                <td className="tabular w-6 py-1.5 text-muted">{i + 1}</td>
                <td className="py-1.5">
                  <span className="font-semibold text-ink">{t.name}</span> <span className="font-mono text-xs text-muted">{t.code}</span>
                </td>
                <td className="py-1.5">
                  <TypeBadge t={t.type} />
                </td>
                <td className="py-1.5 text-muted">{t.district}</td>
                <td className="tabular py-1.5 text-right">{kg(t.kg)}</td>
                <td className="tabular py-1.5 text-right text-muted">{rs(t.npr)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}

/* ------------------------------------------------------------------ suppliers tab */

const blankSup = (): Omit<Supplier, 'id' | 'code'> => ({
  type: 'FARMER',
  name: '',
  phone: '',
  pan: '',
  district: '',
  altitude: 0,
  pay_method: 'CASH',
  consent: false,
  address: '',
  contact_person: '',
  member_of: null,
  vat_registered: false,
  bank_name: '',
  bank_account_name: '',
  wallet_id: '',
  notes: '',
  active: true,
});

function SupplierForm({ init, id, all, onSaved, onCancel }: { init: Omit<Supplier, 'id' | 'code'>; id?: string; all: Supplier[]; onSaved: (msg: string) => void; onCancel: () => void }) {
  const [v, setV] = useState(init);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = <K extends keyof typeof v>(k: K, x: (typeof v)[K]) => setV({ ...v, [k]: x });
  const groups = all.filter((s) => (s.type === 'SAHAKARI' || s.type === 'COLLECTOR') && s.id !== id);
  async function save() {
    setBusy(true);
    setErr(null);
    try {
      const body = {
        type: v.type,
        name: v.name,
        phone: v.phone || null,
        district: v.district,
        altitude: v.altitude || 0,
        pan: v.pan || null,
        vat_registered: v.vat_registered,
        address: v.address || null,
        contact_person: v.contact_person || null,
        member_of: v.type === 'FARMER' ? v.member_of || null : null,
        pay_method: v.pay_method,
        bank_name: v.bank_name || null,
        bank_account_name: v.bank_account_name || null,
        wallet_id: v.wallet_id || null,
        consent: v.consent,
        notes: v.notes || null,
        active: v.active,
      };
      const r = await api<{ code: string }>(`/api/procurement/hub/suppliers${id ? `/${id}` : ''}`, { method: id ? 'PUT' : 'POST', body: JSON.stringify(body) });
      onSaved(`${v.name} ${id ? 'updated' : `added as ${r.code}`}.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'failed');
    } finally {
      setBusy(false);
    }
  }
  const biz = v.type === 'TRADER' || v.type === 'SAHAKARI' || v.type === 'COLLECTOR';
  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {(Object.keys(TYPES) as SType[]).map((t) => (
          <button key={t} type="button" onClick={() => set('type', t)} aria-pressed={v.type === t} className={`min-h-11 rounded-full border px-4 text-sm ${v.type === t ? 'border-roast bg-roast text-white' : 'border-line bg-white text-ink'}`}>
            {TYPES[t].label}
          </button>
        ))}
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Field label={v.type === 'FARMER' ? 'Full name' : 'Name (as on PAN / registration)'} wide>
          <input value={v.name} onChange={(e) => set('name', e.target.value)} className={inp} />
        </Field>
        <Field label="Mobile (98…) or landline (0…)">
          <input inputMode="tel" value={v.phone ?? ''} onChange={(e) => set('phone', e.target.value.replace(/\D/g, ''))} className={inp} />
        </Field>
        <Field label="District">
          <input value={v.district} onChange={(e) => set('district', e.target.value)} className={inp} />
        </Field>
        {v.type === 'FARMER' ? (
          <>
            <Field label="Farm altitude (m)">
              <input inputMode="numeric" value={v.altitude || ''} onChange={(e) => set('altitude', parseInt(e.target.value.replace(/\D/g, '')) || 0)} className={inp} />
            </Field>
            <Field label="Member of (cooperative or collector)">
              <select value={v.member_of ?? ''} onChange={(e) => set('member_of', e.target.value || null)} className={inp}>
                <option value="">— sells on their own —</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name} ({TYPES[g.type].label.toLowerCase()})
                  </option>
                ))}
              </select>
            </Field>
          </>
        ) : (
          <>
            <Field label="Contact person">
              <input value={v.contact_person ?? ''} onChange={(e) => set('contact_person', e.target.value)} className={inp} />
            </Field>
            <Field label="Address">
              <input value={v.address ?? ''} onChange={(e) => set('address', e.target.value)} className={inp} />
            </Field>
          </>
        )}
        <Field label={`PAN (9 digits)${v.type === 'TRADER' ? ' — required for traders' : ''}`}>
          <input inputMode="numeric" value={v.pan ?? ''} onChange={(e) => set('pan', e.target.value.replace(/\D/g, '').slice(0, 9))} className={inp} />
        </Field>
        {biz && (
          <label className="mt-5 flex items-center gap-2 text-sm text-ink">
            <input type="checkbox" checked={v.vat_registered} onChange={(e) => set('vat_registered', e.target.checked)} className="h-5 w-5" /> VAT registered (issues VAT bills)
          </label>
        )}
        <Field label="Paid by">
          <select value={v.pay_method} onChange={(e) => set('pay_method', e.target.value)} className={inp}>
            {Object.entries(PAY).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        {v.pay_method === 'BANK' && (
          <>
            <Field label="Bank">
              <input value={v.bank_name ?? ''} onChange={(e) => set('bank_name', e.target.value)} className={inp} />
            </Field>
            <Field label="Account name">
              <input value={v.bank_account_name ?? ''} onChange={(e) => set('bank_account_name', e.target.value)} className={inp} />
            </Field>
          </>
        )}
        {(v.pay_method === 'ESEWA' || v.pay_method === 'KHALTI') && (
          <Field label={`${PAY[v.pay_method]} ID`}>
            <input value={v.wallet_id ?? ''} onChange={(e) => set('wallet_id', e.target.value)} className={inp} />
          </Field>
        )}
        <Field label="Notes" wide>
          <input value={v.notes ?? ''} onChange={(e) => set('notes', e.target.value)} className={inp} />
        </Field>
      </div>
      <div className="mt-3 space-y-2 text-sm text-ink">
        {v.type !== 'TRADER' && (
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={v.consent} onChange={(e) => set('consent', e.target.checked)} className="h-5 w-5" /> Agreed to have their name on our coffee bags
          </label>
        )}
        {id && (
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={v.active} onChange={(e) => set('active', e.target.checked)} className="h-5 w-5" /> Active (untick to hide from lists; history stays)
          </label>
        )}
      </div>
      {err && <p className="mt-3 rounded-xl bg-cherry-soft px-3 py-2 text-sm text-cherry">{err}</p>}
      <div className="mt-4 flex gap-2">
        <button type="button" disabled={busy || v.name.trim().length < 2 || v.district.trim().length < 2} onClick={save} className="gold-fill min-h-12 flex-1 rounded-xl font-semibold disabled:opacity-40">
          {id ? 'Save changes' : 'Add supplier'}
        </button>
        <button type="button" onClick={onCancel} className="min-h-12 rounded-xl border border-line bg-white px-5 text-sm">
          Cancel
        </button>
      </div>
    </div>
  );
}

function SupplierPanel({ id, all, onClose, onChanged }: { id: string; all: Supplier[]; onClose: () => void; onChanged: (m: string) => void }) {
  const [d, setD] = useState<SupplierDetail | null>(null);
  const [editing, setEditing] = useState(false);
  const load = useCallback(() => {
    api<SupplierDetail>(`/api/procurement/hub/suppliers/${id}`).then(setD).catch(() => setD(null));
  }, [id]);
  useEffect(load, [load]);
  if (!d) return <Sheet title="Supplier" onClose={onClose}>Loading…</Sheet>;
  const due = d.lots.reduce((a, l) => a + Math.max(0, l.npr - l.paid), 0);
  return (
    <Sheet
      title={d.name}
      sub={
        <p className="mt-0.5 flex flex-wrap items-center gap-2 text-sm text-muted">
          <span className="font-mono">{d.code}</span> <TypeBadge t={d.type} /> {d.district}
          {d.altitude ? ` · ${d.altitude.toLocaleString('en-IN')} m` : ''}
          {!d.active && <span className="rounded-full bg-line px-2 text-xs">inactive</span>}
        </p>
      }
      onClose={onClose}
    >
      {editing ? (
        <SupplierForm
          init={{ ...d, members: undefined, plots: undefined }}
          id={d.id}
          all={all}
          onCancel={() => setEditing(false)}
          onSaved={(m) => {
            setEditing(false);
            load();
            onChanged(m);
          }}
        />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
            {[
              ['Phone', d.phone ? <a href={`tel:${d.phone}`} className="text-gold-deep underline">{d.phone}</a> : '–'],
              ['PAN', d.pan ? `${d.pan}${d.vat_registered ? ' · VAT' : ''}` : '–'],
              ['Paid by', `${PAY[d.pay_method] ?? d.pay_method}${d.wallet_id ? ` · ${d.wallet_id}` : ''}${d.bank_name ? ` · ${d.bank_name}` : ''}`],
              ['Member of', d.member_of_name ?? '–'],
              ['Contact', d.contact_person ?? '–'],
              ['Name on bags', d.consent ? 'agreed' : 'no'],
            ].map(([a, b]) => (
              <div key={a as string} className="rounded-xl bg-white px-3 py-2">
                <div className="text-xs text-muted">{a}</div>
                <div className="text-ink">{b}</div>
              </div>
            ))}
          </div>
          {d.notes && <p className="mt-2 text-sm text-muted">“{d.notes}”</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={() => setEditing(true)} className="min-h-11 rounded-xl border border-line bg-white px-4 text-sm">
              Edit details
            </button>
            {due > 0 && (
              <Link href="/procurement/payments" className="gold-fill inline-flex min-h-11 items-center rounded-xl px-4 text-sm font-semibold">
                Pay {rs(due)} →
              </Link>
            )}
            {d.type === 'FARMER' && (
              <Link href="/traceability/map" className="inline-flex min-h-11 items-center rounded-xl border border-line bg-white px-4 text-sm">
                {d.plots.length ? `${d.plots.length} plot${d.plots.length > 1 ? 's' : ''} on the farm map` : 'Add plot on the farm map'} →
              </Link>
            )}
          </div>

          {d.members.length > 0 && (
            <section className="mt-5">
              <h3 className="text-sm font-semibold text-ink">{d.members.length} member farmers</h3>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {d.members.map((m) => (
                  <span key={m.id} className="rounded-full border border-line bg-white px-2.5 py-1 text-xs">
                    {m.name} <span className="text-muted">· {m.district}</span>
                  </span>
                ))}
              </div>
            </section>
          )}

          {d.orders.length > 0 && (
            <section className="mt-5">
              <h3 className="text-sm font-semibold text-ink">Purchase orders</h3>
              <ul className="mt-1 text-sm">
                {d.orders.map((o) => (
                  <li key={o.code} className="flex justify-between border-t border-line py-1.5">
                    <span>
                      <span className="font-mono text-xs">{o.code}</span> · {PRODUCTS[o.product]?.label} · {kg(o.kg)} at {rate(o.rate)}
                    </span>
                    <span className="text-muted">{o.status.toLowerCase()}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="mt-5">
            <h3 className="text-sm font-semibold text-ink">Deliveries</h3>
            {d.lots.length === 0 ? (
              <p className="text-sm text-muted">None yet.</p>
            ) : (
              <table className="mt-1 w-full text-xs">
                <tbody>
                  {d.lots.map((l) => (
                    <tr key={l.code} className="border-t border-line">
                      <td className="py-1.5 text-muted">{day(l.at)}</td>
                      <td className="py-1.5">
                        <span className="inline-flex items-center gap-1.5">
                          <ProductDot p={l.product} /> {PRODUCTS[l.product]?.label}
                        </span>
                      </td>
                      <td className="tabular py-1.5 text-right">{kg(l.kg, 1)}</td>
                      <td className="tabular py-1.5 text-right text-muted">{rate(l.rate)}</td>
                      <td className="tabular py-1.5 text-right">{rs(l.npr)}</td>
                      <td className={`py-1.5 text-right ${l.paid >= l.npr - 0.005 ? 'text-leaf' : 'text-honey'}`}>{l.paid >= l.npr - 0.005 ? 'paid' : `${rs(l.npr - l.paid)} due`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          {d.payments.length > 0 && (
            <section className="mt-5">
              <h3 className="text-sm font-semibold text-ink">Payments</h3>
              <table className="mt-1 w-full text-xs">
                <tbody>
                  {d.payments.map((p, i) => (
                    <tr key={i} className={`border-t border-line ${p.voided ? 'text-muted line-through' : ''}`}>
                      <td className="py-1.5 text-muted">{day(p.at)}</td>
                      <td className="py-1.5">{p.kind === 'ADVANCE' ? 'Advance' : p.kind === 'ADVANCE_RECOVERY' ? 'From advance' : 'Payment'}</td>
                      <td className="py-1.5">{PAY[p.method] ?? p.method}</td>
                      <td className="tabular py-1.5 text-right">{rs(p.npr)}</td>
                      <td className="py-1.5 text-right text-muted">{p.reference}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
        </>
      )}
    </Sheet>
  );
}

function SuppliersTab({ onFlash }: { onFlash: (m: string) => void }) {
  const [list, setList] = useState<Supplier[]>([]);
  const [districts, setDistricts] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const [type, setType] = useState<SType | ''>('');
  const [district, setDistrict] = useState('');
  const [inactive, setInactive] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const load = useCallback(() => {
    const p = new URLSearchParams();
    if (inactive) p.set('include_inactive', 'true');
    api<{ suppliers: Supplier[]; districts: string[] }>(`/api/procurement/hub/suppliers?${p}`).then((x) => {
      setList(x.suppliers);
      setDistricts(x.districts);
    });
  }, [inactive]);
  useEffect(load, [load]);
  const shown = list.filter(
    (s) => (!type || s.type === type) && (!district || s.district === district) && (!q.trim() || `${s.name} ${s.code} ${s.phone ?? ''}`.toLowerCase().includes(q.trim().toLowerCase())),
  );
  const counts = (t: SType) => list.filter((s) => s.type === t).length;
  return (
    <>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, code or phone" className="h-11 w-64 rounded-xl border border-line bg-white px-3 text-sm" />
        <button type="button" onClick={() => setType('')} className={`min-h-9 rounded-full border px-3 text-sm ${!type ? 'border-roast bg-roast text-white' : 'border-line bg-white'}`}>
          All {list.length}
        </button>
        {(Object.keys(TYPES) as SType[]).map((t) => (
          <button key={t} type="button" onClick={() => setType(type === t ? '' : t)} className={`min-h-9 rounded-full border px-3 text-sm ${type === t ? 'border-roast bg-roast text-white' : 'border-line bg-white'}`}>
            {TYPES[t].label} {counts(t)}
          </button>
        ))}
        <select value={district} onChange={(e) => setDistrict(e.target.value)} className="h-9 rounded-full border border-line bg-white px-3 text-sm">
          <option value="">All districts</option>
          {districts.map((d) => (
            <option key={d}>{d}</option>
          ))}
        </select>
        <label className="inline-flex items-center gap-1.5 text-xs text-muted">
          <input type="checkbox" checked={inactive} onChange={(e) => setInactive(e.target.checked)} /> show inactive
        </label>
        <button type="button" onClick={() => setAdding(true)} className="gold-fill ml-auto min-h-11 rounded-xl px-4 text-sm font-semibold">
          + Add supplier
        </button>
      </div>
      <section className="glass mt-3 overflow-x-auto rounded-2xl p-2">
        <table className="w-full min-w-[860px] text-sm">
          <thead>
            <tr className="text-left text-xs text-muted">
              <th className="px-2 py-2 font-normal">Supplier</th>
              <th className="px-2 py-2 font-normal">Type</th>
              <th className="px-2 py-2 font-normal">District</th>
              <th className="px-2 py-2 text-right font-normal">This season</th>
              <th className="px-2 py-2 text-right font-normal">Owed</th>
              <th className="px-2 py-2 text-right font-normal">Advance</th>
              <th className="px-2 py-2 font-normal">Last delivery</th>
              <th className="px-2 py-2 font-normal">Paid by</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((s) => (
              <tr key={s.id} onClick={() => setOpen(s.id)} className={`cursor-pointer border-t border-line hover:bg-white/70 ${s.active ? '' : 'opacity-50'}`}>
                <td className="px-2 py-2">
                  <span className="block font-semibold text-ink">{s.name}</span>
                  <span className="block text-xs text-muted">
                    <span className="font-mono">{s.code}</span>
                    {s.member_of_name ? ` · ${s.member_of_name}` : ''}
                    {s.members ? ` · ${s.members} members` : ''}
                    {s.type === 'FARMER' && !s.plots ? ' · no plot yet' : ''}
                  </span>
                </td>
                <td className="px-2 py-2">
                  <TypeBadge t={s.type} />
                </td>
                <td className="px-2 py-2">{s.district}</td>
                <td className="tabular px-2 py-2 text-right">
                  {kg(s.kg)}
                  <span className="block text-xs text-muted">{s.deliveries} deliveries</span>
                </td>
                <td className={`tabular px-2 py-2 text-right ${s.due ? 'font-semibold text-honey' : 'text-muted'}`}>{s.due ? rs(s.due) : '—'}</td>
                <td className="tabular px-2 py-2 text-right text-muted">{s.advance ? rs(s.advance) : '—'}</td>
                <td className="px-2 py-2 text-muted">{day(s.last_at)}</td>
                <td className="px-2 py-2 text-muted">{PAY[s.pay_method] ?? s.pay_method}</td>
              </tr>
            ))}
            {shown.length === 0 && (
              <tr>
                <td colSpan={8} className="px-2 py-8 text-center text-muted">
                  No supplier matches.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>
      {open && (
        <SupplierPanel
          id={open}
          all={list}
          onClose={() => setOpen(null)}
          onChanged={(m) => {
            onFlash(m);
            load();
          }}
        />
      )}
      {adding && (
        <Sheet title="Add a supplier" onClose={() => setAdding(false)}>
          <SupplierForm
            init={blankSup()}
            all={list}
            onCancel={() => setAdding(false)}
            onSaved={(m) => {
              setAdding(false);
              onFlash(m);
              load();
            }}
          />
          <p className="mt-3 text-xs text-muted">Farmers met at the field can still be registered in Field intake, with their plot on the map.</p>
        </Sheet>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ purchases tab */

function NewOrder({ suppliers, prices, onClose, onDone }: { suppliers: Supplier[]; prices: Price[]; onClose: () => void; onDone: (m: string) => void }) {
  const sellers = suppliers.filter((s) => s.type !== 'FARMER' && s.active);
  const [v, setV] = useState({ supplier: sellers[0]?.id ?? '', product: 'PARCHMENT' as Product, kg: '', rate: '', max_moisture: '12.5', expected_on: '', note: '' });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const b = prices.find((p) => p.product === v.product);
  const r = num(v.rate);
  const value = (num(v.kg) ?? 0) * (r ?? 0);
  async function save() {
    setBusy(true);
    setErr(null);
    try {
      const x = await api<{ code: string }>('/api/procurement/hub/purchases', {
        method: 'POST',
        body: JSON.stringify({ client_ref: ref(), supplier_id: v.supplier, product: v.product, kg: num(v.kg), rate: r, max_moisture: num(v.max_moisture), expected_on: v.expected_on || null, note: v.note || null }),
      });
      onDone(`${x.code} placed: ${kg(num(v.kg))} of ${PRODUCTS[v.product].label.toLowerCase()} at ${rate(r)}.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'failed');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet title="New purchase order" onClose={onClose}>
      {sellers.length === 0 ? (
        <p className="text-sm text-muted">Add a trader, cooperative or collector in Suppliers first.</p>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Buy from" wide>
              <select value={v.supplier} onChange={(e) => setV({ ...v, supplier: e.target.value })} className={inp}>
                {sellers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} · {TYPES[s.type].label.toLowerCase()} · {s.district}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {(['DRY_CHERRY', 'PARCHMENT', 'GREEN_BEANS'] as Product[]).map((p) => (
              <button key={p} type="button" onClick={() => setV({ ...v, product: p, max_moisture: p === 'DRY_CHERRY' ? '13' : p === 'PARCHMENT' ? '12.5' : '12' })} aria-pressed={v.product === p} className={`flex min-h-11 items-center gap-2 rounded-full border pl-1 pr-4 text-sm ${v.product === p ? 'border-roast bg-roast text-white' : 'border-line bg-white'}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={PRODUCTS[p].img} alt="" className="h-9 w-9 rounded-full" /> {PRODUCTS[p].label}
              </button>
            ))}
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label="Quantity (kg)">
              <input inputMode="decimal" value={v.kg} onChange={(e) => setV({ ...v, kg: e.target.value.replace(/[^0-9.]/g, '') })} className={inp} />
            </Field>
            <Field
              label="Agreed rate (रु per kg)"
              hint={b ? <span className={r != null && (r < b.min || r > b.max) ? 'text-honey' : ''}>Price board: रु {b.min}–{b.max}/kg{r != null && (r < b.min || r > b.max) ? ' — outside the board' : ''}</span> : 'No board price for this product'}
            >
              <input inputMode="decimal" value={v.rate} onChange={(e) => setV({ ...v, rate: e.target.value.replace(/[^0-9.]/g, '') })} className={inp} />
            </Field>
            <Field label="Highest moisture accepted (%)">
              <input inputMode="decimal" value={v.max_moisture} onChange={(e) => setV({ ...v, max_moisture: e.target.value.replace(/[^0-9.]/g, '') })} className={inp} />
            </Field>
            <Field label="Expected by">
              <input type="date" value={v.expected_on} onChange={(e) => setV({ ...v, expected_on: e.target.value })} className={inp} />
            </Field>
            <Field label="Note (lot, origin, terms)" wide>
              <input value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} className={inp} />
            </Field>
          </div>
          {value > 0 && (
            <p className="mt-3 text-sm text-muted">
              Order value <b className="tabular text-ink">{rs(value)}</b> before any VAT on the supplier&apos;s bill.
            </p>
          )}
          {err && <p className="mt-3 rounded-xl bg-cherry-soft px-3 py-2 text-sm text-cherry">{err}</p>}
          <button type="button" disabled={busy || !v.supplier || !num(v.kg) || !r} onClick={save} className="gold-fill mt-4 min-h-12 w-full rounded-xl font-semibold disabled:opacity-40">
            Place order
          </button>
        </>
      )}
    </Sheet>
  );
}

function Receive({ o, onClose, onDone }: { o: Order; onClose: () => void; onDone: (m: string) => void }) {
  const [v, setV] = useState({ gross: '', tare: '', bags: '', r1: '', r2: '', r3: '', defect: '', rate: '', invoice: '', note: '', by: '' });
  const [micro, setMicro] = useState(false);
  const [wet, setWet] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // the store place it goes into: coffee is placed as it arrives
  const [pl, setPl] = useState<{ needs_place: boolean; options: { id: string; code: string; label: string; free_kg: number | null; used_kg: number; fits: boolean }[] } | null>(null);
  const [place, setPlace] = useState('');
  useEffect(() => {
    api<NonNullable<typeof pl>>(`/api/procurement/hub/places?kg=${Math.max(1, o.kg - o.kg_received)}`)
      .then((d) => {
        setPl(d);
        setPlace(d.options.find((x) => x.fits)?.id ?? d.options[0]?.id ?? '');
      })
      .catch(() => setPl({ needs_place: false, options: [] }));
  }, [o.kg, o.kg_received]);
  const readings = [v.r1, v.r2, v.r3].map(num).filter((x): x is number => x != null);
  const moist = readings.length ? Math.round((readings.reduce((a, b) => a + b, 0) / readings.length) * 10) / 10 : null;
  const tooWet = moist != null && o.max_moisture != null && moist > o.max_moisture;
  const net = (num(v.gross) ?? 0) - (num(v.tare) ?? 0);
  const rt = num(v.rate) ?? o.rate;
  async function save() {
    setBusy(true);
    setErr(null);
    try {
      const x = await api<{ code: string; batch: string; net_kg: number; npr: number; order_status: string }>(`/api/procurement/hub/purchases/${o.code}/receive`, {
        method: 'POST',
        body: JSON.stringify({
          client_ref: ref(),
          gross_kg: num(v.gross),
          tare_kg: num(v.tare) ?? 0,
          bags: num(v.bags),
          moisture_readings: readings,
          defect_pct: num(v.defect),
          rate: num(v.rate),
          invoice_no: v.invoice || null,
          micro_lot: micro,
          position_id: pl?.needs_place ? place || null : null,
          accept_wet: wet,
          received_by: v.by || null,
          note: v.note || null,
        }),
      });
      onDone(`${x.code}: ${kg(x.net_kg, 1)} received into the Central store as ${x.batch}. ${rs(x.npr)} is now owed to ${o.supplier.name}.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'failed');
    } finally {
      setBusy(false);
    }
  }
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: k === 'invoice' || k === 'note' || k === 'by' ? e.target.value : e.target.value.replace(/[^0-9.]/g, '') });
  return (
    <Sheet
      title={`Receive on ${o.code}`}
      sub={
        <p className="text-sm text-muted">
          {o.supplier.name} · {PRODUCTS[o.product].label} · {kg(o.kg_received)} of {kg(o.kg)} so far · {rate(o.rate)}
        </p>
      }
      onClose={onClose}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Gross weight (kg)">
          <input inputMode="decimal" value={v.gross} onChange={set('gross')} className={inp} />
        </Field>
        <Field label="Bags / tare (kg)">
          <input inputMode="decimal" value={v.tare} onChange={set('tare')} className={inp} />
        </Field>
        <Field label="Number of bags">
          <input inputMode="numeric" value={v.bags} onChange={set('bags')} className={inp} />
        </Field>
      </div>
      <p className="mt-1 text-sm text-muted">
        Net <b className="tabular text-ink">{kg(net > 0 ? net : null, 2)}</b>
      </p>
      <div className="mt-3">
        <span className="text-xs text-muted">Moisture from 3 different bags (%)</span>
        <div className="mt-0.5 flex flex-wrap items-center gap-2">
          {(['r1', 'r2', 'r3'] as const).map((k, i) => (
            <input key={k} inputMode="decimal" value={v[k]} onChange={set(k)} placeholder={`Bag ${i + 1}`} className="tabular h-12 w-20 rounded-xl border border-line bg-white text-center text-lg" />
          ))}
          {moist != null && (
            <span className={`rounded-full px-3 py-1 text-sm font-semibold ${tooWet ? 'bg-honey-soft text-honey' : 'bg-leaf-soft text-leaf'}`}>
              {moist} %{o.max_moisture != null ? (tooWet ? ` — above the ${o.max_moisture} % agreed` : ` — within ${o.max_moisture} %`) : ''}
            </span>
          )}
        </div>
      </div>
      {tooWet && (
        <label className="mt-2 flex items-start gap-2 rounded-xl bg-honey-soft px-3 py-2 text-sm text-honey">
          <input type="checkbox" checked={wet} onChange={(e) => setWet(e.target.checked)} className="mt-0.5 h-5 w-5" /> Accept it anyway (agree a lower rate below if needed; it will need drying before milling)
        </label>
      )}
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <Field label="Defects (%)">
          <input inputMode="decimal" value={v.defect} onChange={set('defect')} className={inp} />
        </Field>
        <Field label={`Rate (रु/kg), if changed`}>
          <input inputMode="decimal" value={v.rate} onChange={set('rate')} placeholder={String(o.rate)} className={inp} />
        </Field>
        <Field label={`Supplier's bill no.${o.supplier.vat ? ' (VAT bill)' : ''}`}>
          <input value={v.invoice} onChange={set('invoice')} className={inp} />
        </Field>
        <Field label="Received by">
          <input value={v.by} onChange={set('by')} className={inp} />
        </Field>
        <Field label="Note" wide>
          <input value={v.note} onChange={set('note')} className={inp} />
        </Field>
      </div>
      <label className="mt-3 flex items-center gap-2 text-sm text-ink">
        <input type="checkbox" checked={micro} onChange={(e) => setMicro(e.target.checked)} className="h-5 w-5" /> Keep it as its own micro-lot (don&apos;t mix in the store)
      </label>
      {net > 0 && (
        <p className="mt-3 text-sm text-muted">
          Owed to {o.supplier.name}: <b className="tabular text-ink">{rs(net * rt)}</b> — pay it in Farmer payments.
        </p>
      )}
      {pl?.needs_place && (
        <Field label="Store place it goes into" hint="Coffee is put in a store place as it arrives; it only moves on from there.">
          <select value={place} onChange={(e) => setPlace(e.target.value)} className={inp}>
            <option value="">— choose a place —</option>
            {pl.options.map((x) => (
              <option key={x.id} value={x.id}>
                {x.code}
                {x.free_kg != null ? ` · ${x.free_kg} kg free` : ' · open floor'}
                {x.used_kg > 0 ? ` (has ${x.used_kg} kg)` : ' (empty)'}
              </option>
            ))}
          </select>
        </Field>
      )}
      {err && <p className="mt-3 rounded-xl bg-cherry-soft px-3 py-2 text-sm text-cherry">{err}</p>}
      <button type="button" disabled={busy || !(net > 0) || (readings.length > 0 && readings.length < 3) || (tooWet && !wet) || !pl || (pl.needs_place && !place)} onClick={save} className="gold-fill mt-4 min-h-12 w-full rounded-xl font-semibold disabled:opacity-40">
        Receive into the Central store
      </button>
    </Sheet>
  );
}

function PurchasesTab({ suppliers, prices, onFlash }: { suppliers: Supplier[]; prices: Price[]; onFlash: (m: string) => void }) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [newOrder, setNewOrder] = useState(false);
  const [receiving, setReceiving] = useState<Order | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => {
    api<{ orders: Order[] }>('/api/procurement/hub/purchases').then((x) => setOrders(x.orders)).catch((e) => setErr(e.message));
  }, []);
  useEffect(load, [load]);
  async function close(o: Order, action: 'CLOSE' | 'CANCEL') {
    try {
      await api(`/api/procurement/hub/purchases/${o.code}/close`, { method: 'POST', body: JSON.stringify({ action }) });
      onFlash(`${o.code} ${action === 'CANCEL' ? 'cancelled' : 'closed'}.`);
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'failed');
    }
  }
  return (
    <>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted">Parchment, green beans or dry cherry bought in bulk: order, then receive each delivery at the Central store.</p>
        <button type="button" onClick={() => setNewOrder(true)} className="gold-fill min-h-11 rounded-xl px-4 text-sm font-semibold">
          + New purchase order
        </button>
      </div>
      {err && <p className="mt-3 rounded-xl bg-cherry-soft px-3 py-2 text-sm text-cherry">{err}</p>}
      <div className="mt-3 space-y-3">
        {orders.length === 0 && <div className="glass rounded-2xl px-5 py-8 text-center text-sm text-muted">No purchase orders yet.</div>}
        {orders.map((o) => {
          const pct = Math.min(100, (o.kg_received / o.kg) * 100);
          const live = o.status === 'OPEN' || o.status === 'PARTIAL';
          return (
            <section key={o.code} className="glass rounded-2xl p-4">
              <div className="flex flex-wrap items-start gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={PRODUCTS[o.product].img} alt="" className="h-11 w-11 rounded-full" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-ink">
                      {kg(o.kg)} {PRODUCTS[o.product].label.toLowerCase()}
                    </span>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS[o.status].cls}`}>{STATUS[o.status].label}</span>
                  </div>
                  <div className="text-xs text-muted">
                    <span className="font-mono">{o.code}</span> · {o.supplier.name} · {rate(o.rate)} · {rs(o.value)}
                    {o.max_moisture != null ? ` · ≤ ${o.max_moisture} % moisture` : ''}
                    {o.expected_on ? ` · expected ${day(o.expected_on)}` : ''}
                  </div>
                  {o.note && <div className="text-xs text-muted">“{o.note}”</div>}
                </div>
                <div className="flex flex-wrap gap-2">
                  {live && (
                    <button type="button" onClick={() => setReceiving(o)} className="gold-fill min-h-10 rounded-xl px-4 text-sm font-semibold">
                      Receive delivery
                    </button>
                  )}
                  {live && (
                    <button type="button" onClick={() => close(o, o.receipts.length ? 'CLOSE' : 'CANCEL')} className="min-h-10 rounded-xl border border-line bg-white px-3 text-sm">
                      {o.receipts.length ? 'Close order' : 'Cancel'}
                    </button>
                  )}
                </div>
              </div>
              <div className="mt-3">
                <div className="flex justify-between text-xs text-muted">
                  <span>
                    {kg(o.kg_received, 1)} received of {kg(o.kg)}
                  </span>
                  <span>{o.receipts.length} deliver{o.receipts.length === 1 ? 'y' : 'ies'}</span>
                </div>
                <div className="mt-1 h-2 overflow-hidden rounded-full bg-line">
                  <div className="h-full rounded-full" style={{ width: `${pct}%`, background: PRODUCTS[o.product].color }} />
                </div>
              </div>
              {o.receipts.length > 0 && (
                <>
                  <button type="button" onClick={() => setOpen(open === o.code ? null : o.code)} className="mt-2 text-xs text-gold-deep underline">
                    {open === o.code ? 'Hide deliveries' : 'Show deliveries'}
                  </button>
                  {open === o.code && (
                    <table className="mt-2 w-full text-xs">
                      <tbody>
                        {o.receipts.map((r) => (
                          <tr key={r.code} className="border-t border-line">
                            <td className="py-1.5">
                              <span className="font-mono">{r.code}</span>
                              <span className="block text-muted">{day(r.at)}</span>
                            </td>
                            <td className="tabular py-1.5 text-right">{kg(r.net_kg, 1)}</td>
                            <td className="tabular py-1.5 text-right text-muted">{r.moisture != null ? `${r.moisture} %` : ''}</td>
                            <td className="py-1.5 pl-3 text-muted">{r.invoice_no ? `bill ${r.invoice_no}` : ''}</td>
                            <td className="py-1.5">
                              <Link href="/store" className="font-mono underline">
                                {r.batch}
                              </Link>
                            </td>
                            <td className="tabular py-1.5 text-right">{rs(r.npr)}</td>
                            <td className={`py-1.5 text-right ${r.due && r.due > 0.005 ? 'text-honey' : 'text-leaf'}`}>{r.due && r.due > 0.005 ? `${rs(r.due)} due` : 'paid'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </>
              )}
            </section>
          );
        })}
      </div>
      {newOrder && (
        <NewOrder
          suppliers={suppliers}
          prices={prices}
          onClose={() => setNewOrder(false)}
          onDone={(m) => {
            setNewOrder(false);
            onFlash(m);
            load();
          }}
        />
      )}
      {receiving && (
        <Receive
          o={receiving}
          onClose={() => setReceiving(null)}
          onDone={(m) => {
            setReceiving(null);
            onFlash(m);
            load();
          }}
        />
      )}
    </>
  );
}

/* ------------------------------------------------------------------ price board tab */

function PricesTab({ onFlash }: { onFlash: (m: string) => void }) {
  const [d, setD] = useState<{ current: Price[]; history: (Price & { at: string })[]; paid_14d: { product: Product; avg: number | null; min: number; max: number; deliveries: number }[] } | null>(null);
  const [edit, setEdit] = useState<{ product: Product; min: string; max: string; note: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => {
    api<typeof d>('/api/procurement/hub/prices').then(setD);
  }, []);
  useEffect(load, [load]);
  async function save() {
    if (!edit) return;
    setErr(null);
    try {
      await api('/api/procurement/hub/prices', { method: 'POST', body: JSON.stringify({ product: edit.product, min: num(edit.min), max: num(edit.max), note: edit.note || null }) });
      onFlash(`${PRODUCTS[edit.product].label} board price set to रु ${edit.min}–${edit.max}/kg. Field intake shows it next time the tablet is online.`);
      setEdit(null);
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'failed');
    }
  }
  if (!d) return <p className="mt-6 text-sm text-muted">Loading…</p>;
  return (
    <>
      <p className="mt-4 text-sm text-muted">
        The rate is still bargained with each farmer at the field. The board is the range field staff should stay in: Field intake shows it next to the rate and warns when the agreed rate falls outside.
      </p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {(Object.keys(PRODUCTS) as Product[]).map((p) => {
          const c = d.current.find((x) => x.product === p);
          const paid = d.paid_14d.find((x) => x.product === p);
          const lo = Math.min(...[c?.min, paid?.min].filter((x): x is number => x != null)) * 0.9 || 0;
          const hi = Math.max(...[c?.max, paid?.max].filter((x): x is number => x != null)) * 1.1 || 1;
          const pos = (v: number) => `${((v - lo) / (hi - lo)) * 100}%`;
          return (
            <section key={p} className="glass rounded-2xl p-4">
              <div className="flex items-center gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={PRODUCTS[p].img} alt="" className="h-11 w-11 rounded-full" />
                <span className="flex-1">
                  <span className="block font-semibold text-ink">{PRODUCTS[p].label}</span>
                  <span className="block text-xs text-muted">{c ? `since ${day(c.from)}${c.set_by ? ` · ${c.set_by}` : ''}` : 'no board price yet'}</span>
                </span>
                <span className="tabular font-display text-2xl text-ink">{c ? `${c.min}–${c.max}` : '–'}</span>
              </div>
              {(c || paid) && (
                <div className="mt-3">
                  <div className="relative h-7">
                    <div className="absolute top-3 h-1 w-full rounded-full bg-line" />
                    {c && <div className="absolute top-1.5 h-4 rounded" style={{ left: pos(c.min), width: `calc(${pos(c.max)} - ${pos(c.min)})`, background: PRODUCTS[p].color, opacity: 0.25 }} title="Board range" />}
                    {paid && <div className="absolute top-[11px] h-1.5 rounded-full bg-ink" style={{ left: pos(paid.min), width: `calc(${pos(paid.max)} - ${pos(paid.min)} + 2px)` }} title="Paid, last 14 days" />}
                    {paid?.avg != null && <div className="absolute top-1 h-5 w-0.5 bg-ink" style={{ left: pos(paid.avg) }} title={`Average paid ${paid.avg}`} />}
                  </div>
                  <div className="flex flex-wrap justify-between gap-2 text-xs text-muted">
                    <span className="inline-flex items-center gap-1">
                      <span className="inline-block h-2.5 w-4 rounded-sm" style={{ background: PRODUCTS[p].color, opacity: 0.35 }} /> board
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="inline-block h-1.5 w-4 rounded-full bg-ink" /> paid last 14 days{paid ? `: ${paid.min}–${paid.max}, average ${paid.avg} (${paid.deliveries})` : ': none'}
                    </span>
                  </div>
                </div>
              )}
              {edit?.product === p ? (
                <div className="mt-3 flex flex-wrap items-end gap-2">
                  <Field label="Lowest रु/kg">
                    <input inputMode="decimal" value={edit.min} onChange={(e) => setEdit({ ...edit, min: e.target.value.replace(/[^0-9.]/g, '') })} className={`${inp} w-28`} />
                  </Field>
                  <Field label="Highest रु/kg">
                    <input inputMode="decimal" value={edit.max} onChange={(e) => setEdit({ ...edit, max: e.target.value.replace(/[^0-9.]/g, '') })} className={`${inp} w-28`} />
                  </Field>
                  <Field label="Why (optional)">
                    <input value={edit.note} onChange={(e) => setEdit({ ...edit, note: e.target.value })} className={`${inp} w-48`} />
                  </Field>
                  <button type="button" onClick={save} className="gold-fill min-h-11 rounded-xl px-4 text-sm font-semibold">
                    Set from today
                  </button>
                  <button type="button" onClick={() => setEdit(null)} className="min-h-11 rounded-xl border border-line bg-white px-3 text-sm">
                    Cancel
                  </button>
                </div>
              ) : (
                <button type="button" onClick={() => setEdit({ product: p, min: String(c?.min ?? ''), max: String(c?.max ?? ''), note: '' })} className="mt-3 rounded-lg border border-line bg-white px-3 py-1.5 text-xs">
                  {c ? 'Change board price' : 'Set board price'}
                </button>
              )}
            </section>
          );
        })}
      </div>
      {err && <p className="mt-3 rounded-xl bg-cherry-soft px-3 py-2 text-sm text-cherry">{err}</p>}
      {d.history.length > 0 && (
        <section className="glass mt-4 rounded-2xl p-4">
          <h3 className="font-display text-lg text-ink">Board changes</h3>
          <table className="mt-2 w-full text-sm">
            <tbody>
              {d.history.map((h, i) => (
                <tr key={i} className="border-t border-line">
                  <td className="py-1.5 text-muted">{day(h.from)}</td>
                  <td className="py-1.5">
                    <span className="inline-flex items-center gap-1.5">
                      <ProductDot p={h.product} /> {PRODUCTS[h.product].label}
                    </span>
                  </td>
                  <td className="tabular py-1.5">
                    रु {h.min}–{h.max}/kg
                  </td>
                  <td className="py-1.5 text-muted">{h.note}</td>
                  <td className="py-1.5 text-right text-muted">{h.set_by}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ page */

type Tab = 'season' | 'suppliers' | 'purchases' | 'prices';

export default function ProcurementPage() {
  const [tab, setTab] = useState<Tab>('season');
  const [season, setSeason] = useState<Season | null>(null);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [flash, setFlash] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api<Season>('/api/procurement/hub/season').then(setSeason).catch((e) => setError(e.message));
    api<{ suppliers: Supplier[] }>('/api/procurement/hub/suppliers').then((x) => setSuppliers(x.suppliers)).catch(() => {});
  }, []);
  useEffect(() => {
    load();
    const t = new URLSearchParams(window.location.search).get('tab') as Tab | null;
    if (t) setTab(t);
  }, [load]);
  const onFlash = useCallback(
    (m: string) => {
      setFlash(m);
      load();
    },
    [load],
  );
  const tabs: [Tab, string][] = useMemo(
    () => [
      ['season', 'Season'],
      ['suppliers', 'Suppliers'],
      ['purchases', 'Bulk purchases'],
      ['prices', 'Price board'],
    ],
    [],
  );

  return (
    <div className="xi-stage min-h-screen">
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <div className="glass-night relative overflow-hidden rounded-3xl px-6 py-5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/ximalaya-mark.png" alt="" aria-hidden className="pointer-events-none absolute -bottom-8 -right-6 w-64 opacity-[0.16]" />
          <div className="relative flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="text-[11px] uppercase tracking-[0.22em] text-night-muted">Ximalaya · Sourcing</div>
              <h1 className="gold-text mt-1 font-display text-4xl">Procurement</h1>
              <p className="mt-1 text-sm text-night-text">Who we buy from, what we pay, and the coffee on its way</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Link href="/intake/mobile" className="inline-flex min-h-11 items-center rounded-xl border border-white/20 bg-white/5 px-4 text-sm text-night-text">
                Field intake
              </Link>
              <Link href="/procurement/payments" className="inline-flex min-h-11 items-center rounded-xl border border-white/20 bg-white/5 px-4 text-sm text-night-text">
                Farmer payments
              </Link>
            </div>
          </div>
          <div className="relative mt-4 flex flex-wrap gap-1.5">
            {tabs.map(([k, l]) => (
              <button key={k} type="button" onClick={() => setTab(k)} aria-pressed={tab === k} className={`min-h-10 rounded-xl px-4 text-sm ${tab === k ? 'gold-fill font-semibold' : 'bg-white/5 text-night-text'}`}>
                {l}
              </button>
            ))}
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

        {tab === 'season' && season && <SeasonTab s={season} />}
        {tab === 'suppliers' && <SuppliersTab onFlash={onFlash} />}
        {tab === 'purchases' && <PurchasesTab suppliers={suppliers} prices={season?.prices ?? []} onFlash={onFlash} />}
        {tab === 'prices' && <PricesTab onFlash={onFlash} />}
      </div>
    </div>
  );
}
