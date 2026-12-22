'use client';

import Link from 'next/link';
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';

/* ------------------------------------------------------------------ types */

type Kind = 'COLLECTION_POINT' | 'WET_MILL' | 'STORE' | 'DRY_MILL';
interface Location {
  id: string;
  name: string;
  kind: Kind;
  district: string | null;
  active: boolean;
  stock_kg: number;
}
interface ReadyLot {
  id: string;
  master_lot_code: string;
  intake_timestamp: string;
  raw_variety: string;
  net_weight_kg: number;
  assigned_grade: string;
  moisture_pct: number | null;
  full_name: string;
  supplier_code: string;
  delivery_mode?: 'OPERATOR_PICKUP' | 'FARMER_TO_POINT' | 'FARMER_TO_STORE';
  sacks?: number | null;
}
interface Item {
  lot_id: string;
  lot_code: string;
  product: string;
  farmer: string;
  supplier_code: string;
  grade: string;
  sent_kg: number;
  keep_separate: boolean;
  received_kg: number | null;
  intake_moisture_pct: number | null;
  received_moisture_pct: number | null;
}
interface PlaceOption {
  id: string;
  code: string;
  label: string;
  type: string;
  capacity_kg: number | null;
  used_kg: number;
  free_kg: number | null;
  fits: boolean;
}
interface PlaceGroups {
  needs_place: boolean;
  groups: { key: string; product: string; kind: string; kg: number; lots: string[]; options: PlaceOption[]; suggested: string | null }[];
}
interface Consignment {
  id: string;
  code: string;
  status: 'DISPATCHED' | 'RECEIVED' | 'CANCELLED';
  from_name: string;
  to_name: string;
  vehicle_no: string | null;
  driver_name: string | null;
  driver_phone: string | null;
  seal_no: string | null;
  notes: string | null;
  dispatched_at: string;
  received_at: string | null;
  received_by: string | null;
  sent_kg: number;
  received_kg: number | null;
  loss_kg: number | null;
  items: Item[];
  kind?: 'TRUCK' | 'DIRECT';
  carrier?: string | null;
  sacks?: number | null;
  expected_at?: string | null;
}
interface Batch {
  id: string;
  code: string;
  kind: 'MIXED' | 'MICRO';
  product: string;
  kg: number;
  moisture_pct: number | null;
  status: string;
  created_at: string;
  location: string;
  consignment_code: string | null;
  deliveries: number;
  farmers: number;
}
interface Source {
  master_lot_code: string;
  intake_timestamp: string;
  assigned_grade: string;
  moisture_pct: number | null;
  kg: number;
  full_name: string;
  supplier_code: string;
  district: string;
  plot_label: string | null;
}

/* -------------------------------------------------------------- helpers */

const PRODUCTS: Record<string, { label: string; color: string }> = {
  RED_CHERRY: { label: 'Red cherry', color: '#c8453b' },
  DRY_CHERRY: { label: 'Dry cherry', color: '#257de0' },
  PARCHMENT: { label: 'Parchment', color: '#e0a020' },
  GREEN_BEANS: { label: 'Green bean', color: '#2e8b57' },
};
const KIND_LABEL: Record<Kind, string> = {
  COLLECTION_POINT: 'Collection point',
  WET_MILL: 'Wet mill',
  STORE: 'Store',
  DRY_MILL: 'Dry mill',
};
const isDry = (p: string) => p !== 'RED_CHERRY';
const kg = (n: number, d = 1) => `${n.toLocaleString('en-IN', { maximumFractionDigits: d })} kg`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const when = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Kathmandu', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const ageH = (iso: string) => Math.round((Date.now() - new Date(iso).getTime()) / 3600_000);
const newRef = (p: string) => `${p}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const field = 'h-11 w-full rounded-xl border border-line bg-paper px-3 text-ink focus:border-gold focus:outline-none';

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

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-2xl border border-line bg-paper p-4 sm:p-5">
      <div className="text-sm text-muted">{label}</div>
      <div className="tabular mt-2 font-display text-2xl text-ink sm:text-3xl">{value}</div>
      {sub && <div className="mt-1 text-xs text-muted">{sub}</div>}
    </div>
  );
}

/** Printable delivery note for the driver and the receiving store. */
function printManifest(c: Consignment) {
  const w = window.open('', '_blank', 'width=820,height=1000');
  if (!w) return;
  const esc = (s: string | null | undefined) => (s ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);
  const rows = c.items
    .map(
      (i) =>
        `<tr><td>${esc(i.lot_code)}</td><td>${esc(i.farmer)}<br><small>${esc(i.supplier_code)}</small></td><td>${esc(PRODUCTS[i.product]?.label ?? i.product)}${
          i.keep_separate ? ' <b>(keep separate)</b>' : ''
        }</td><td class="r">${i.sent_kg.toFixed(1)}</td><td class="r"></td></tr>`,
    )
    .join('');
  w.document.write(`<!doctype html><html><head><title>${esc(c.code)}</title><style>
    body{font:13px system-ui,sans-serif;color:#1e1d21;margin:28px}h1{font:600 22px Georgia,serif;margin:0}
    table{width:100%;border-collapse:collapse;margin-top:14px}th,td{border:1px solid #ccc;padding:6px;text-align:left;vertical-align:top}
    th{background:#f6ecd6}.r{text-align:right}.meta{display:grid;grid-template-columns:1fr 1fr;gap:4px 24px;margin-top:12px}
    .sign{display:grid;grid-template-columns:1fr 1fr;gap:40px;margin-top:48px}.sign div{border-top:1px solid #1e1d21;padding-top:4px}
  </style></head><body>
    <div style="display:flex;justify-content:space-between;align-items:center">
      <div><h1>Delivery note ${esc(c.code)}</h1><div>Ximalaya Coffee</div></div>
      <img src="${window.location.origin}/brand/ximalaya-logo.png" style="height:56px;background:#1e1d21;padding:6px;border-radius:6px">
    </div>
    <div class="meta">
      <div><b>From:</b> ${esc(c.from_name)}</div><div><b>To:</b> ${esc(c.to_name)}</div>
      <div><b>Dispatched:</b> ${esc(when(c.dispatched_at))}</div><div><b>Seal no.:</b> ${esc(c.seal_no)}</div>
      <div><b>Vehicle:</b> ${esc(c.vehicle_no)}</div><div><b>Driver:</b> ${esc(c.driver_name)} ${esc(c.driver_phone)}</div>
    </div>
    <table><thead><tr><th>Lot</th><th>Farmer</th><th>Product</th><th class="r">Sent kg</th><th class="r">Arrived kg</th></tr></thead>
    <tbody>${rows}<tr><th colspan="3">Total (${plural(c.items.length, 'delivery', 'deliveries')})</th><th class="r">${c.sent_kg.toFixed(1)}</th><th></th></tr></tbody></table>
    ${c.notes ? `<p><b>Notes:</b> ${esc(c.notes)}</p>` : ''}
    <div class="sign"><div>Dispatched by</div><div>Received by</div></div>
    <script>window.onload=()=>window.print()</script></body></html>`);
  w.document.close();
}

/* ----------------------------------------------------------- receive form */

function ReceivePanel({ c, onDone }: { c: Consignment; onDone: (msg: string) => void }) {
  const [rows, setRows] = useState(() =>
    Object.fromEntries(c.items.map((i) => [i.lot_id, { kg: String(i.sent_kg), moist: '' }])),
  );
  const [by, setBy] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // where each batch goes in the store: coffee is placed as it arrives, nothing moves on from an unplaced batch
  const [pl, setPl] = useState<PlaceGroups | null>(null);
  const [places, setPlaces] = useState<Record<string, string>>({});
  useEffect(() => {
    api<PlaceGroups>(`/api/procurement/transfers/${c.id}/places`)
      .then((d) => {
        setPl(d);
        setPlaces(Object.fromEntries(d.groups.filter((g) => g.suggested).map((g) => [g.key, g.suggested as string])));
      })
      .catch(() => setPl({ needs_place: false, groups: [] }));
  }, [c.id]);
  const placesOk = !pl || !pl.needs_place || pl.groups.every((g) => places[g.key]);

  const parsed = c.items.map((i) => {
    const r = rows[i.lot_id];
    const got = parseFloat(r.kg);
    const readings = r.moist
      .split(/[\s,]+/)
      .map((x) => parseFloat(x))
      .filter((x) => Number.isFinite(x));
    return { i, got: Number.isFinite(got) ? got : NaN, readings };
  });
  const sent = c.sent_kg;
  const recv = parsed.reduce((a, p) => a + (Number.isFinite(p.got) ? p.got : 0), 0);
  // Matches the server: arrival may not be more than 5% above what was sent (scale check)
  const tooHigh = parsed.filter((p) => Number.isFinite(p.got) && p.got > p.i.sent_kg * 1.05);
  const ok = parsed.every((p) => Number.isFinite(p.got) && p.got >= 0) && tooHigh.length === 0 && placesOk && pl !== null;

  async function submit() {
    setBusy(true);
    setErr(null);
    try {
      const d = await api<{ loss_kg: number; loss_pct: number; batches: { code: string; kind: string; product: string; kg: number; place?: string | null }[] }>(
        `/api/procurement/transfers/${c.id}/receive`,
        {
          method: 'POST',
          body: JSON.stringify({
            received_by: by.trim() || null,
            note: note.trim() || null,
            places: pl?.needs_place ? places : null,
            items: parsed.map((p) => ({
              lot_id: p.i.lot_id,
              received_kg: Math.round(p.got * 1000) / 1000,
              moisture_readings: p.readings.length ? p.readings : null,
            })),
          }),
        },
      );
      onDone(
        `${c.code} received: ${kg(recv)} arrived, ${kg(d.loss_kg)} lost (${d.loss_pct}%). New stock: ${d.batches
          .map((b) => `${b.code} ${PRODUCTS[b.product]?.label ?? b.product}${b.kind === 'MICRO' ? ' micro-lot' : ''}${b.place ? ` in ${b.place}` : ''}`)
          .join(', ')}.`,
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 rounded-xl border border-gold/40 bg-gold-soft/40 p-4">
      <p className="text-sm text-muted">
        Weigh each delivery on arrival. For dry cherry, parchment and green bean also enter the moisture readings
        (separate them with commas).
      </p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="text-left text-xs text-muted">
            <tr>
              <th className="py-1 pr-3 font-normal">Delivery</th>
              <th className="py-1 pr-3 font-normal">Product</th>
              <th className="py-1 pr-3 text-right font-normal">Sent</th>
              <th className="py-1 pr-3 font-normal">Arrived (kg)</th>
              <th className="py-1 pr-3 font-normal">Moisture readings (%)</th>
              <th className="py-1 text-right font-normal">Loss</th>
            </tr>
          </thead>
          <tbody className="tabular">
            {parsed.map(({ i, got, readings }) => {
              const loss = Number.isFinite(got) ? i.sent_kg - got : NaN;
              const lossPct = Number.isFinite(loss) && i.sent_kg ? (loss / i.sent_kg) * 100 : 0;
              const avg = readings.length ? readings.reduce((a, b) => a + b, 0) / readings.length : null;
              return (
                <tr key={i.lot_id} className="border-t border-line align-top">
                  <td className="py-2 pr-3">
                    {i.lot_code}
                    <div className="text-xs text-muted">
                      {i.farmer}
                      {i.keep_separate && <span className="ml-1 rounded bg-gold-soft px-1 text-gold-deep">keep separate</span>}
                    </div>
                  </td>
                  <td className="py-2 pr-3">
                    <Product p={i.product} />
                  </td>
                  <td className="py-2 pr-3 text-right">{kg(i.sent_kg, 3)}</td>
                  <td className="py-2 pr-3">
                    <input
                      inputMode="decimal"
                      value={rows[i.lot_id].kg}
                      onChange={(e) => setRows({ ...rows, [i.lot_id]: { ...rows[i.lot_id], kg: e.target.value.replace(/[^0-9.]/g, '') } })}
                      aria-label={`Arrival weight of ${i.lot_code}`}
                      className="h-10 w-28 rounded-lg border border-line bg-paper px-2 text-right focus:border-gold focus:outline-none"
                    />
                  </td>
                  <td className="py-2 pr-3">
                    {isDry(i.product) ? (
                      <>
                        <input
                          value={rows[i.lot_id].moist}
                          onChange={(e) => setRows({ ...rows, [i.lot_id]: { ...rows[i.lot_id], moist: e.target.value.replace(/[^0-9., ]/g, '') } })}
                          placeholder="e.g. 11.8, 12.1, 12.0"
                          aria-label={`Moisture readings of ${i.lot_code}`}
                          className="h-10 w-48 rounded-lg border border-line bg-paper px-2 focus:border-gold focus:outline-none"
                        />
                        <div className="text-xs text-muted">
                          {avg != null ? `avg ${avg.toFixed(1)}%` : ''}
                          {i.intake_moisture_pct != null ? ` · at intake ${i.intake_moisture_pct}%` : ''}
                        </div>
                      </>
                    ) : (
                      <span className="text-xs text-muted">not needed for red cherry</span>
                    )}
                  </td>
                  <td className={`py-2 text-right ${lossPct > 3 || lossPct < -5 ? 'text-cherry' : 'text-ink'}`}>
                    {!Number.isFinite(loss)
                      ? '–'
                      : lossPct < -5
                        ? 'more than sent: check the scale'
                        : loss < 0
                          ? `+${kg(-loss, 2)} gained`
                          : `${kg(loss, 2)} (${lossPct.toFixed(1)}%)`}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {pl?.needs_place && (
        <div className="mt-4 rounded-xl border border-line bg-paper p-3">
          <div className="text-sm font-semibold text-ink">Put it in the store</div>
          <p className="text-xs text-muted">Each batch goes into a store place as it arrives. Coffee only moves on (milling, roasting) from a store place.</p>
          <div className="mt-2 space-y-2">
            {pl.groups.map((g) => {
              const chosen = g.options.find((o) => o.id === places[g.key]);
              return (
                <div key={g.key} className="grid items-center gap-2 sm:grid-cols-[1fr_260px]">
                  <div className="text-sm">
                    <Product p={g.product} /> {g.kind === 'MICRO' ? 'micro-lot ' : ''}
                    <span className="tabular text-muted">· about {kg(g.kg)} · {g.lots.length} deliveries</span>
                  </div>
                  <div>
                    <select
                      value={places[g.key] ?? ''}
                      onChange={(e) => setPlaces({ ...places, [g.key]: e.target.value })}
                      aria-label={`Store place for ${g.product}`}
                      className={field}
                    >
                      <option value="">— choose a place —</option>
                      {g.options.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.code}
                          {o.label && o.label !== o.code ? ` · ${o.label}` : ''}
                          {o.free_kg != null ? ` · ${o.free_kg} kg free` : ' · open floor'}
                          {o.used_kg > 0 ? ` (has ${o.used_kg} kg)` : ' (empty)'}
                        </option>
                      ))}
                    </select>
                    {chosen && !chosen.fits && <div className="mt-0.5 text-xs text-honey">Only {chosen.free_kg} kg free there: use another place or split later.</div>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="text-sm text-muted">
          Received by
          <input value={by} onChange={(e) => setBy(e.target.value.slice(0, 80))} className={`${field} mt-1`} />
        </label>
        <label className="text-sm text-muted">
          Note (seal intact, wet bags…)
          <input value={note} onChange={(e) => setNote(e.target.value.slice(0, 300))} className={`${field} mt-1`} />
        </label>
      </div>
      <div className="mt-3 flex flex-wrap items-baseline justify-between gap-3 border-t border-gold/25 pt-3">
        <span className="tabular text-sm text-ink">
          Sent {kg(sent)} · arrived {kg(recv)} ·{' '}
          <b className={sent && ((sent - recv) / sent) * 100 > 3 ? 'text-cherry' : ''}>
            loss {kg(sent - recv)} ({sent ? (((sent - recv) / sent) * 100).toFixed(1) : 0}%)
          </b>
        </span>
      </div>
      {tooHigh.length > 0 && (
        <p className="mt-2 rounded-lg bg-cherry-soft px-3 py-2 text-sm text-cherry">
          {tooHigh.map((p) => p.i.lot_code).join(', ')}: arrival weight is more than 5% above what was sent. Re-weigh.
        </p>
      )}
      {err && <p className="mt-2 rounded-lg bg-cherry-soft px-3 py-2 text-sm text-cherry">{err}</p>}
      <button type="button" disabled={!ok || busy} onClick={submit} className="gold-fill mt-3 min-h-12 w-full rounded-xl font-semibold disabled:opacity-50">
        {busy ? 'Saving…' : pl?.needs_place ? 'Confirm arrival and put it in the store' : 'Confirm arrival and add to stock'}
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------- page */

export default function TransfersPage() {
  const [tab, setTab] = useState<'ready' | 'transit' | 'received' | 'stock' | 'places'>('ready');
  const [locations, setLocations] = useState<Location[]>([]);
  const [ready, setReady] = useState<ReadyLot[]>([]);
  const [transfers, setTransfers] = useState<Consignment[]>([]);
  const [stock, setStock] = useState<Batch[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  // ready-to-send selection
  const [product, setProduct] = useState<string | null>(null);
  const [picked, setPicked] = useState<Record<string, boolean>>({}); // lot id -> keep separate
  const [form, setForm] = useState({ from: '', to: '', vehicle: '', driver: '', phone: '', seal: '', notes: '' });
  const [busy, setBusy] = useState(false);
  const [openC, setOpenC] = useState<string | null>(null);
  const [openB, setOpenB] = useState<string | null>(null);
  const [sources, setSources] = useState<Source[]>([]);
  const [newPlace, setNewPlace] = useState({ name: '', kind: 'STORE' as Kind, district: '' });
  const [editing, setEditing] = useState<Record<string, Location>>({});

  const load = useCallback(async () => {
    try {
      const [l, r, t, s] = await Promise.all([
        api<Location[]>('/api/procurement/locations'),
        api<ReadyLot[]>('/api/procurement/transfers/ready'),
        api<Consignment[]>('/api/procurement/transfers?days=90'),
        api<Batch[]>('/api/procurement/stock'),
      ]);
      setLocations(l);
      setReady(r);
      setTransfers(t);
      setStock(s);
      setError(null);
      setForm((f) => ({
        ...f,
        from: f.from || l.find((x) => x.kind === 'COLLECTION_POINT' && x.active)?.id || '',
        to: f.to || l.find((x) => x.kind !== 'COLLECTION_POINT' && x.active)?.id || '',
      }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'failed');
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  function done(msg: string) {
    setFlash(msg);
    setOpenC(null);
    load();
  }

  const shown = ready.filter((r) => !product || r.raw_variety === product);
  const pickedLots = ready.filter((r) => r.id in picked);
  const pickedKg = pickedLots.reduce((a, r) => a + r.net_weight_kg, 0);
  const pickedBy = useMemo(() => {
    const m: Record<string, number> = {};
    pickedLots.forEach((r) => (m[r.raw_variety] = (m[r.raw_variety] ?? 0) + r.net_weight_kg));
    return m;
  }, [pickedLots]);
  const inTransit = transfers.filter((t) => t.status === 'DISPATCHED');
  const received = transfers.filter((t) => t.status === 'RECEIVED');
  const recv30 = received.filter((t) => t.received_at && Date.now() - new Date(t.received_at).getTime() < 30 * 86400_000);
  const s30 = recv30.reduce((a, t) => a + t.sent_kg, 0);
  const l30 = recv30.reduce((a, t) => a + (t.loss_kg ?? 0), 0);
  const stockKg = stock.filter((b) => b.status === 'IN_STOCK').reduce((a, b) => a + b.kg, 0);

  async function dispatch() {
    setBusy(true);
    setError(null);
    try {
      const d = await api<{ id: string; code: string; sent_kg: number }>('/api/procurement/transfers', {
        method: 'POST',
        body: JSON.stringify({
          client_ref: newRef('con'),
          from_location_id: form.from,
          to_location_id: form.to,
          vehicle_no: form.vehicle.trim() || null,
          driver_name: form.driver.trim() || null,
          driver_phone: form.phone.trim() || null,
          seal_no: form.seal.trim() || null,
          notes: form.notes.trim() || null,
          items: pickedLots.map((r) => ({ lot_id: r.id, keep_separate: !!picked[r.id] })),
        }),
      });
      setPicked({});
      setForm((f) => ({ ...f, vehicle: '', driver: '', phone: '', seal: '', notes: '' }));
      await load();
      setFlash(`${d.code} dispatched: ${pickedLots.length} deliveries, ${kg(d.sent_kg)}. Print the delivery note from In transit.`);
      setTab('transit');
      setOpenC(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'failed');
    } finally {
      setBusy(false);
    }
  }

  async function cancel(c: Consignment) {
    try {
      await api(`/api/procurement/transfers/${c.id}/cancel`, { method: 'POST' });
      done(`${c.code} cancelled: its deliveries are back at ${c.from_name}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'failed');
    }
  }

  async function showSources(code: string) {
    if (openB === code) return setOpenB(null);
    setOpenB(code);
    setSources([]);
    try {
      setSources(await api<Source[]>(`/api/procurement/stock/${code}/sources`));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'failed');
    }
  }

  async function savePlace(l: Location | null) {
    try {
      if (l) {
        await api(`/api/procurement/locations/${l.id}`, {
          method: 'PUT',
          body: JSON.stringify({ name: l.name, kind: l.kind, district: l.district || null, active: l.active }),
        });
        const { [l.id]: _, ...rest } = editing;
        setEditing(rest);
      } else {
        await api('/api/procurement/locations', {
          method: 'POST',
          body: JSON.stringify({ name: newPlace.name, kind: newPlace.kind, district: newPlace.district || null, active: true }),
        });
        setNewPlace({ name: '', kind: 'STORE', district: '' });
      }
      done('Places saved.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'failed');
    }
  }

  const fromOpts = locations.filter((l) => l.kind === 'COLLECTION_POINT' && l.active);
  const toOpts = locations.filter((l) => l.kind !== 'COLLECTION_POINT' && l.active);

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl text-ink">Delivery schedule</h1>
          <p className="mt-1 text-sm text-muted">From the collection point to the wet mill, store and dry mill</p>
        </div>
        <Link href="/intake" className="inline-flex min-h-11 items-center rounded-xl border border-line bg-paper px-4 text-sm text-ink">
          Intake dashboard
        </Link>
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

      <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="At collection points" value={kg(ready.reduce((a, r) => a + r.net_weight_kg, 0))} sub={`${ready.length} deliveries waiting`} />
        <Stat label="In transit" value={kg(inTransit.reduce((a, t) => a + t.sent_kg, 0))} sub={`${inTransit.length} consignment${inTransit.length === 1 ? '' : 's'}`} />
        <Stat label="In stock" value={kg(stockKg)} sub={`${stock.filter((b) => b.status === 'IN_STOCK').length} batches`} />
        <Stat label="Loss in transit" value={s30 ? `${((l30 / s30) * 100).toFixed(1)}%` : '–'} sub={s30 ? `${kg(l30)} of ${kg(s30)}, last 30 days` : 'last 30 days'} />
      </div>

      <div className="mt-5 flex flex-wrap gap-2">
        <Chip on={tab === 'ready'} onClick={() => setTab('ready')}>
          Ready to send ({ready.length})
        </Chip>
        <Chip on={tab === 'transit'} onClick={() => setTab('transit')}>
          In transit ({inTransit.length})
        </Chip>
        <Chip on={tab === 'received'} onClick={() => setTab('received')}>
          Received
        </Chip>
        <Chip on={tab === 'stock'} onClick={() => setTab('stock')}>
          Stock
        </Chip>
        <Chip on={tab === 'places'} onClick={() => setTab('places')}>
          Places
        </Chip>
      </div>

      {/* ------------------------------------------------ Ready to send */}
      {tab === 'ready' && (
        <div className="mt-4 grid gap-6 lg:grid-cols-[1fr_22rem]">
          <section className="rounded-2xl border border-line bg-paper p-4 sm:p-5">
            <div className="flex flex-wrap items-center gap-2">
              <Chip on={!product} onClick={() => setProduct(null)}>
                All
              </Chip>
              {Object.entries(PRODUCTS).map(([k, v]) => (
                <Chip key={k} on={product === k} onClick={() => setProduct(k)}>
                  {v.label}
                </Chip>
              ))}
              <button
                type="button"
                onClick={() => {
                  const all = shown.every((r) => r.id in picked);
                  const next = { ...picked };
                  shown.forEach((r) => (all ? delete next[r.id] : (next[r.id] = next[r.id] ?? false)));
                  setPicked(next);
                }}
                className="ml-auto text-sm text-gold-deep underline"
              >
                {shown.length && shown.every((r) => r.id in picked) ? 'Clear shown' : 'Select all shown'}
              </button>
            </div>
            {shown.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted">Nothing waiting at the collection points.</p>
            ) : (
              <div className="mt-3 max-h-[34rem] overflow-auto">
                <table className="w-full min-w-[620px] text-sm">
                  <thead className="sticky top-0 bg-paper text-left text-xs text-muted">
                    <tr>
                      <th className="w-8 py-2" />
                      <th className="py-2 pr-3 font-normal">Delivery</th>
                      <th className="py-2 pr-3 font-normal">Product</th>
                      <th className="py-2 pr-3 text-right font-normal">Net</th>
                      <th className="py-2 pr-3 font-normal">Waiting</th>
                      <th className="py-2 font-normal">Keep separate</th>
                    </tr>
                  </thead>
                  <tbody className="tabular">
                    {shown.map((r) => {
                      const on = r.id in picked;
                      const h = ageH(r.intake_timestamp);
                      return (
                        <tr key={r.id} className={`border-t border-line ${on ? 'bg-gold-soft/40' : ''}`}>
                          <td className="py-2">
                            <input
                              type="checkbox"
                              checked={on}
                              aria-label={`Send ${r.master_lot_code}`}
                              onChange={() => {
                                const next = { ...picked };
                                on ? delete next[r.id] : (next[r.id] = false);
                                setPicked(next);
                              }}
                              className="h-5 w-5 accent-[#1e1d21]"
                            />
                          </td>
                          <td className="py-2 pr-3">
                            {r.master_lot_code}
                            <div className="text-xs text-muted">
                              {r.full_name} · {r.supplier_code}
                            </div>
                            {(r.delivery_mode || r.sacks) && (
                              <div className="text-xs text-muted">
                                {r.sacks ? `${r.sacks} sacks · ` : ''}
                                {r.delivery_mode === 'OPERATOR_PICKUP' ? 'our operator brings them' : 'farmer brings them'}
                              </div>
                            )}
                          </td>
                          <td className="py-2 pr-3">
                            <Product p={r.raw_variety} />
                            <div className="text-xs text-muted">
                              {r.assigned_grade?.replace('GRADE_', 'Grade ')}
                              {r.moisture_pct != null ? ` · ${r.moisture_pct}%` : ''}
                            </div>
                          </td>
                          <td className="py-2 pr-3 text-right">{kg(r.net_weight_kg)}</td>
                          <td className={`py-2 pr-3 ${r.raw_variety === 'RED_CHERRY' && h > 8 ? 'text-cherry' : 'text-muted'}`}>
                            {h < 48 ? `${h} h` : `${Math.round(h / 24)} d`}
                          </td>
                          <td className="py-2">
                            {on && (
                              <label className="inline-flex items-center gap-2 text-xs text-ink">
                                <input
                                  type="checkbox"
                                  checked={!!picked[r.id]}
                                  onChange={(e) => setPicked({ ...picked, [r.id]: e.target.checked })}
                                  className="h-4 w-4 accent-[#d49c3d]"
                                />
                                micro-lot
                              </label>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <p className="mt-2 text-xs text-muted">
              Red cherry waiting more than 8 hours is shown in red: send it to the wet mill first.
            </p>
          </section>

          <aside className="h-fit space-y-3 rounded-2xl border border-line bg-paper p-5 lg:sticky lg:top-20">
            <h2 className="font-display text-xl text-ink">Dispatch</h2>
            <label className="block text-sm text-muted">
              From
              <select value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value })} className={`${field} mt-1`}>
                {fromOpts.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm text-muted">
              To
              <select value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} className={`${field} mt-1`}>
                {toOpts.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}{l.name !== KIND_LABEL[l.kind] ? ` (${KIND_LABEL[l.kind]})` : ''}
                  </option>
                ))}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="block text-sm text-muted">
                Vehicle no.
                <input value={form.vehicle} onChange={(e) => setForm({ ...form, vehicle: e.target.value.slice(0, 32) })} className={`${field} mt-1`} />
              </label>
              <label className="block text-sm text-muted">
                Seal no.
                <input value={form.seal} onChange={(e) => setForm({ ...form, seal: e.target.value.slice(0, 32) })} className={`${field} mt-1`} />
              </label>
              <label className="block text-sm text-muted">
                Driver
                <input value={form.driver} onChange={(e) => setForm({ ...form, driver: e.target.value.slice(0, 80) })} className={`${field} mt-1`} />
              </label>
              <label className="block text-sm text-muted">
                Driver phone
                <input
                  inputMode="tel"
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value.replace(/[^0-9+]/g, '').slice(0, 16) })}
                  className={`${field} mt-1`}
                />
              </label>
            </div>
            <label className="block text-sm text-muted">
              Notes
              <input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value.slice(0, 300) })} className={`${field} mt-1`} />
            </label>
            <div className="rounded-xl bg-cream px-3 py-2 text-sm">
              <div className="flex justify-between">
                <span className="text-muted">Selected</span>
                <span className="tabular font-semibold text-ink">
                  {pickedLots.length} · {kg(pickedKg)}
                </span>
              </div>
              {Object.entries(pickedBy).map(([p, w]) => (
                <div key={p} className="mt-1 flex justify-between text-xs">
                  <Product p={p} />
                  <span className="tabular">{kg(w)}</span>
                </div>
              ))}
              {Object.values(picked).some(Boolean) && (
                <div className="mt-1 text-xs text-gold-deep">{Object.values(picked).filter(Boolean).length} kept separate as micro-lots</div>
              )}
            </div>
            <button
              type="button"
              disabled={busy || !pickedLots.length || !form.from || !form.to}
              onClick={dispatch}
              className="gold-fill min-h-12 w-full rounded-xl font-semibold disabled:opacity-50"
            >
              {busy ? 'Saving…' : `Dispatch ${pickedLots.length || ''} deliveries`}
            </button>
          </aside>
        </div>
      )}

      {/* ------------------------------------------------ In transit */}
      {tab === 'transit' && (
        <div className="mt-4 space-y-3">
          {inTransit.length === 0 && <p className="rounded-2xl border border-dashed border-line-strong bg-paper py-10 text-center text-sm text-muted">Nothing on the road.</p>}
          {inTransit.map((c) => (
            <article key={c.id} className="rounded-2xl border border-line bg-paper p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="font-semibold text-ink">
                    {c.code} · {c.kind === 'DIRECT' ? `${c.driver_name ?? 'Farmer'} (sent directly)` : c.from_name} → {c.to_name}
                    {c.kind === 'DIRECT' && <span className="ml-2 rounded-full bg-gold-soft px-2 py-0.5 text-xs font-normal text-gold-deep">public vehicle</span>}
                  </div>
                  <div className="text-xs text-muted">
                    {c.kind === 'DIRECT' && (
                      <span className="block text-ink">
                        {c.sacks ? `${c.sacks} sacks` : ''}
                        {c.carrier ? ` · ${c.carrier}` : ''}
                        {c.expected_at ? ` · expected ${new Date(c.expected_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : ''}
                        {' · ask for the lot code on the sacks'}
                      </span>
                    )}
                    Sent {when(c.dispatched_at)} ({ageH(c.dispatched_at)} h ago) · {plural(c.items.length, 'delivery', 'deliveries')}
                    {c.vehicle_no ? ` · ${c.vehicle_no}` : ''}
                    {c.driver_name && c.kind !== 'DIRECT' ? ` · ${c.driver_name}` : ''}
                    {c.driver_phone ? ` · ${c.driver_phone}` : ''}
                    {c.seal_no ? ` · seal ${c.seal_no}` : ''}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="tabular font-display text-2xl text-ink">{kg(c.sent_kg)}</span>
                  <button type="button" onClick={() => printManifest(c)} className="min-h-10 rounded-xl border border-line bg-paper px-3 text-sm text-ink">
                    Print note
                  </button>
                  <button type="button" onClick={() => setOpenC(openC === c.id ? null : c.id)} className="min-h-10 rounded-xl bg-roast px-4 text-sm font-semibold text-cream">
                    {openC === c.id ? 'Close' : 'Receive'}
                  </button>
                </div>
              </div>
              {openC === c.id && (
                <>
                  <ReceivePanel c={c} onDone={done} />
                  <button type="button" onClick={() => cancel(c)} className="mt-3 text-xs text-muted underline">
                    {c.kind === 'DIRECT' ? 'Cancel (the farmer did not send it): it goes back to the collection list' : 'Cancel this dispatch (the truck did not leave)'}
                  </button>
                </>
              )}
            </article>
          ))}
        </div>
      )}

      {/* ------------------------------------------------ Received */}
      {tab === 'received' && (
        <section className="mt-4 overflow-x-auto rounded-2xl border border-line bg-paper p-5">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="text-left text-xs text-muted">
              <tr>
                <th className="py-2 pr-3 font-normal">Consignment</th>
                <th className="py-2 pr-3 font-normal">Route</th>
                <th className="py-2 pr-3 font-normal">Arrived</th>
                <th className="py-2 pr-3 text-right font-normal">Sent</th>
                <th className="py-2 pr-3 text-right font-normal">Arrived</th>
                <th className="py-2 text-right font-normal">Loss</th>
              </tr>
            </thead>
            <tbody className="tabular">
              {received.map((c) => {
                const pct = c.sent_kg ? ((c.loss_kg ?? 0) / c.sent_kg) * 100 : 0;
                return (
                  <tr key={c.id} className="border-t border-line">
                    <td className="py-2 pr-3">
                      {c.code}
                      <div className="text-xs text-muted">{plural(c.items.length, 'delivery', 'deliveries')}</div>
                    </td>
                    <td className="py-2 pr-3">
                      {c.from_name} → {c.to_name}
                    </td>
                    <td className="py-2 pr-3">
                      {c.received_at ? when(c.received_at) : ''}
                      <div className="text-xs text-muted">{c.received_by}</div>
                    </td>
                    <td className="py-2 pr-3 text-right">{kg(c.sent_kg)}</td>
                    <td className="py-2 pr-3 text-right">{kg(c.received_kg ?? 0)}</td>
                    <td className={`py-2 text-right ${pct > 3 ? 'text-cherry' : ''}`}>
                      {kg(c.loss_kg ?? 0)} ({pct.toFixed(1)}%)
                    </td>
                  </tr>
                );
              })}
              {received.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-muted">
                    No consignments received yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>
      )}

      {/* ------------------------------------------------ Stock */}
      {tab === 'stock' && (
        <div className="mt-4 space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {locations
              .filter((l) => l.kind !== 'COLLECTION_POINT')
              .map((l) => (
                <div key={l.id} className="rounded-xl border border-line bg-paper px-4 py-3">
                  <div className="text-xs text-muted">{KIND_LABEL[l.kind]}</div>
                  <div className="text-ink">{l.name}</div>
                  <div className="tabular font-display text-xl text-ink">{kg(l.stock_kg)}</div>
                </div>
              ))}
          </div>
          <section className="overflow-x-auto rounded-2xl border border-line bg-paper p-5">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="text-left text-xs text-muted">
                <tr>
                  <th className="py-2 pr-3 font-normal">Batch</th>
                  <th className="py-2 pr-3 font-normal">Product</th>
                  <th className="py-2 pr-3 font-normal">Where</th>
                  <th className="py-2 pr-3 text-right font-normal">Weight</th>
                  <th className="py-2 pr-3 text-right font-normal">Moisture</th>
                  <th className="py-2 pr-3 font-normal">From</th>
                  <th className="py-2 font-normal" />
                </tr>
              </thead>
              <tbody className="tabular">
                {stock.map((b) => (
                  <Fragment key={b.id}>
                    <tr className="border-t border-line">
                      <td className="py-2 pr-3">
                        {b.code}
                        <div className="text-xs">
                          {b.kind === 'MICRO' ? (
                            <span className="rounded bg-gold-soft px-1 text-gold-deep">micro-lot</span>
                          ) : (
                            <span className="text-muted">mixed</span>
                          )}
                        </div>
                      </td>
                      <td className="py-2 pr-3">
                        <Product p={b.product} />
                      </td>
                      <td className="py-2 pr-3">
                        {b.location}
                        <div className="text-xs text-muted">{when(b.created_at)}</div>
                      </td>
                      <td className="py-2 pr-3 text-right">{kg(b.kg)}</td>
                      <td className="py-2 pr-3 text-right">{b.moisture_pct != null ? `${b.moisture_pct}%` : '–'}</td>
                      <td className="py-2 pr-3">
                        {plural(b.deliveries, 'delivery', 'deliveries')} · {plural(b.farmers, 'farmer', 'farmers')}
                        <div className="text-xs text-muted">{b.consignment_code}</div>
                      </td>
                      <td className="py-2 text-right">
                        <button type="button" onClick={() => showSources(b.code)} className="text-xs text-gold-deep underline">
                          {openB === b.code ? 'Hide' : 'Trace'}
                        </button>
                      </td>
                    </tr>
                    {openB === b.code && (
                      <tr className="bg-cream/60">
                        <td colSpan={7} className="px-3 py-2">
                          {sources.length === 0 ? (
                            <span className="text-xs text-muted">Loading…</span>
                          ) : (
                            <ul className="max-w-2xl space-y-1 text-xs">
                              {sources.map((s) => (
                                <li key={s.master_lot_code} className="flex justify-between gap-3">
                                  <span>
                                    <Link href={`/lot/${s.master_lot_code}`} className="text-gold-deep underline">
                                      {s.master_lot_code}
                                    </Link>{' '}
                                    {s.full_name} · {s.district}
                                    {s.plot_label ? ` · ${s.plot_label}` : ''}
                                  </span>
                                  <span>{kg(s.kg)}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
                {stock.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-muted">
                      No stock yet: it appears when a consignment is received.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </section>
        </div>
      )}

      {/* ------------------------------------------------ Places */}
      {tab === 'places' && (
        <section className="mt-4 rounded-2xl border border-line bg-paper p-5">
          <h2 className="font-display text-xl text-ink">Places</h2>
          <p className="mt-1 text-sm text-muted">Rename these to your real collection points, mills and stores, or add more.</p>
          <ul className="mt-3 space-y-2">
            {locations.map((l) => {
              const e = editing[l.id];
              return (
                <li key={l.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-line px-3 py-2">
                  {e ? (
                    <>
                      <input value={e.name} onChange={(x) => setEditing({ ...editing, [l.id]: { ...e, name: x.target.value } })} className="h-10 flex-1 rounded-lg border border-line px-2" />
                      <select value={e.kind} onChange={(x) => setEditing({ ...editing, [l.id]: { ...e, kind: x.target.value as Kind } })} className="h-10 rounded-lg border border-line px-2">
                        {Object.entries(KIND_LABEL).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </select>
                      <input
                        value={e.district ?? ''}
                        placeholder="District"
                        onChange={(x) => setEditing({ ...editing, [l.id]: { ...e, district: x.target.value } })}
                        className="h-10 w-32 rounded-lg border border-line px-2"
                      />
                      <label className="flex items-center gap-1 text-sm">
                        <input type="checkbox" checked={e.active} onChange={(x) => setEditing({ ...editing, [l.id]: { ...e, active: x.target.checked } })} />
                        in use
                      </label>
                      <button type="button" onClick={() => savePlace(e)} className="min-h-10 rounded-lg bg-roast px-3 text-sm text-cream">
                        Save
                      </button>
                    </>
                  ) : (
                    <>
                      <span className={`flex-1 ${l.active ? 'text-ink' : 'text-muted line-through'}`}>
                        {l.name}
                        <span className="ml-2 text-xs text-muted">
                          {KIND_LABEL[l.kind]}
                          {l.district ? ` · ${l.district}` : ''}
                        </span>
                      </span>
                      <button type="button" onClick={() => setEditing({ ...editing, [l.id]: l })} className="text-sm text-gold-deep underline">
                        Edit
                      </button>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-4">
            <input value={newPlace.name} onChange={(e) => setNewPlace({ ...newPlace, name: e.target.value })} placeholder="New place, e.g. Tamghas collection point" className="h-11 flex-1 rounded-xl border border-line px-3" />
            <select value={newPlace.kind} onChange={(e) => setNewPlace({ ...newPlace, kind: e.target.value as Kind })} className="h-11 rounded-xl border border-line px-2">
              {Object.entries(KIND_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <input value={newPlace.district} onChange={(e) => setNewPlace({ ...newPlace, district: e.target.value })} placeholder="District" className="h-11 w-32 rounded-xl border border-line px-3" />
            <button type="button" disabled={newPlace.name.trim().length < 2} onClick={() => savePlace(null)} className="min-h-11 rounded-xl bg-roast px-4 text-sm font-semibold text-cream disabled:opacity-40">
              Add place
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
