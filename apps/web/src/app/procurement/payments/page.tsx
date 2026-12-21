'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';

/* ------------------------------------------------------------------ types */

type Method = 'CASH' | 'ESEWA' | 'KHALTI' | 'BANK';

interface UnpaidLot {
  lot_id: string;
  lot_code: string;
  intake_timestamp: string;
  product: string;
  net_kg: number;
  rate: number;
  payout: number;
  paid: number;
  due: number;
  held_for_approval?: string | null;
}
interface UnpaidSupplier {
  supplier_id: string;
  full_name: string;
  supplier_code: string;
  phone_number: string;
  supplier_type: string;
  payment_method_pref: string | null;
  advance_outstanding: number;
  total_due: number;
  oldest: string;
  lots: UnpaidLot[];
}
interface Advance {
  supplier_id: string;
  full_name: string;
  supplier_code: string;
  phone_number: string;
  outstanding: number;
  last_advance_at: string | null;
}
interface LedgerRow {
  id: string;
  paid_at: string;
  kind: 'DELIVERY' | 'ADVANCE' | 'ADVANCE_RECOVERY';
  method: string;
  amount_npr: number;
  reference: string | null;
  note: string | null;
  voided_at: string | null;
  voided_reason: string | null;
  full_name: string;
  supplier_code: string;
  master_lot_code: string | null;
}
interface Supplier {
  id: string;
  full_name: string;
  supplier_code: string;
  phone_number: string;
  advance_outstanding?: number;
}

/* -------------------------------------------------------------- helpers */

const METHODS: { value: Method; label: string }[] = [
  { value: 'CASH', label: 'Cash' },
  { value: 'ESEWA', label: 'eSewa' },
  { value: 'KHALTI', label: 'Khalti' },
  { value: 'BANK', label: 'Bank' },
];
const METHOD_LABEL: Record<string, string> = { CASH: 'Cash', ESEWA: 'eSewa', KHALTI: 'Khalti', BANK: 'Bank', ADVANCE: 'From advance' };
const KIND_LABEL: Record<string, string> = { DELIVERY: 'Delivery payment', ADVANCE: 'Advance given', ADVANCE_RECOVERY: 'Taken from advance' };
const PRODUCT_LABEL: Record<string, string> = {
  RED_CHERRY: 'Red cherry',
  DRY_CHERRY: 'Dry cherry',
  PARCHMENT: 'Parchment',
  GREEN_BEANS: 'Green bean',
};

const rs = (n: number) => `रु ${n.toLocaleString('en-IN', { maximumFractionDigits: 2, minimumFractionDigits: n % 1 ? 2 : 0 })}`;
const when = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Kathmandu', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { timeZone: 'Asia/Kathmandu', day: 'numeric', month: 'short' });
const daysAgo = (iso: string) => Math.floor((Date.now() - new Date(iso).getTime()) / 86400_000);
const newRef = (p: string) => `${p}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...init });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof d.detail === 'string' ? d.detail : `HTTP ${res.status}`);
  return d as T;
}

/* ----------------------------------------------------------- components */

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

function MethodPicker({ value, onChange }: { value: Method; onChange: (m: Method) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {METHODS.map((m) => (
        <button
          key={m.value}
          type="button"
          onClick={() => onChange(m.value)}
          aria-pressed={value === m.value}
          className={`min-h-10 rounded-xl border px-3 text-sm ${
            value === m.value ? 'border-gold bg-gold-soft font-semibold text-ink' : 'border-line bg-paper text-ink'
          }`}
        >
          {m.label}
        </button>
      ))}
    </div>
  );
}

const field =
  'h-11 w-full rounded-xl border border-line bg-paper px-3 text-ink focus:border-gold focus:outline-none';

/** Pay one farmer: cash/digital, or settle from their advance. */
function PayPanel({ s, onDone }: { s: UnpaidSupplier; onDone: (msg: string) => void }) {
  const pref = (s.payment_method_pref || 'CASH').toUpperCase() as Method;
  const [mode, setMode] = useState<'PAY' | 'ADVANCE'>('PAY');
  const [method, setMethod] = useState<Method>(METHODS.some((m) => m.value === pref) ? pref : 'CASH');
  const [amount, setAmount] = useState(String(s.total_due));
  const [ref, setRef] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const max = mode === 'ADVANCE' ? Math.min(s.advance_outstanding, s.total_due) : s.total_due;
  const amt = parseFloat(amount) || 0;

  useEffect(() => setAmount(String(Math.round(max * 100) / 100)), [mode]); // eslint-disable-line react-hooks/exhaustive-deps

  async function submit() {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ status: string; message?: string }>('/api/procurement/payments', {
        method: 'POST',
        body: JSON.stringify({
          client_ref: newRef('pay'),
          supplier_id: s.supplier_id,
          kind: mode === 'ADVANCE' ? 'ADVANCE_RECOVERY' : 'DELIVERY',
          method: mode === 'ADVANCE' ? 'ADVANCE' : method,
          amount_npr: Math.round(amt * 100) / 100,
          reference: mode === 'PAY' && method !== 'CASH' ? ref.trim() || null : null,
          note: note.trim() || null,
        }),
      });
      if (r.status === 'pending_approval') {
        onDone(r.message ?? 'Sent to the admin for approval.');
        return;
      }
      onDone(
        mode === 'ADVANCE'
          ? `${rs(amt)} of ${s.full_name}'s advance set against deliveries.`
          : `${rs(amt)} paid to ${s.full_name} (${METHOD_LABEL[method]}).`,
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 space-y-3 rounded-xl border border-gold/40 bg-gold-soft/40 p-4">
      {s.advance_outstanding > 0 && (
        <div className="flex gap-2">
          <Chip on={mode === 'PAY'} onClick={() => setMode('PAY')}>
            Pay money
          </Chip>
          <Chip on={mode === 'ADVANCE'} onClick={() => setMode('ADVANCE')}>
            Take from advance ({rs(s.advance_outstanding)})
          </Chip>
        </div>
      )}
      {mode === 'PAY' && <MethodPicker value={method} onChange={setMethod} />}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm text-muted">
          Amount (रु) · up to {rs(max)}
          <input
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))}
            className={`${field} tabular mt-1 text-lg`}
          />
        </label>
        {mode === 'PAY' && method !== 'CASH' && (
          <label className="block text-sm text-muted">
            Transaction ID
            <input value={ref} onChange={(e) => setRef(e.target.value.slice(0, 64))} className={`${field} mt-1`} />
          </label>
        )}
      </div>
      <label className="block text-sm text-muted">
        Note (optional)
        <input value={note} onChange={(e) => setNote(e.target.value.slice(0, 200))} className={`${field} mt-1`} />
      </label>
      <p className="text-xs text-muted">Paid against the oldest deliveries first.</p>
      {err && <p className="rounded-lg bg-cherry-soft px-3 py-2 text-sm text-cherry">{err}</p>}
      <button
        type="button"
        disabled={busy || amt <= 0 || amt > max + 0.001}
        onClick={submit}
        className="gold-fill min-h-12 w-full rounded-xl font-semibold disabled:opacity-50"
      >
        {busy ? 'Saving…' : mode === 'ADVANCE' ? `Take ${rs(amt)} from the advance` : `Record ${rs(amt)} paid`}
      </button>
    </div>
  );
}

function GiveAdvance({ onDone }: { onDone: (msg: string) => void }) {
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [q, setQ] = useState('');
  const [who, setWho] = useState<Supplier | null>(null);
  const [method, setMethod] = useState<Method>('CASH');
  const [amount, setAmount] = useState('');
  const [ref, setRef] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    api<Supplier[]>('/api/procurement/suppliers').then(setSuppliers).catch(() => setSuppliers([]));
  }, []);
  const matches = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return [];
    return suppliers
      .filter((s) => `${s.full_name} ${s.supplier_code} ${s.phone_number}`.toLowerCase().includes(t))
      .slice(0, 6);
  }, [q, suppliers]);
  const amt = parseFloat(amount) || 0;

  async function submit() {
    if (!who) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ status: string; message?: string }>('/api/procurement/payments', {
        method: 'POST',
        body: JSON.stringify({
          client_ref: newRef('adv'),
          supplier_id: who.id,
          kind: 'ADVANCE',
          method,
          amount_npr: Math.round(amt * 100) / 100,
          reference: method !== 'CASH' ? ref.trim() || null : null,
          note: note.trim() || null,
        }),
      });
      onDone(r.status === 'pending_approval' ? r.message ?? 'Sent to the admin for approval.' : `Advance of ${rs(amt)} given to ${who.full_name}.`);
      setWho(null);
      setQ('');
      setAmount('');
      setRef('');
      setNote('');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl border border-line bg-paper p-5">
      <h2 className="font-display text-xl text-ink">Give an advance</h2>
      <p className="mt-1 text-sm text-muted">It is deducted from the farmer&apos;s later deliveries, at the field or here.</p>
      {!who ? (
        <div className="mt-3">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search farmer by name, code or phone" className={field} />
          {matches.length > 0 && (
            <ul className="mt-2 divide-y divide-line rounded-xl border border-line">
              {matches.map((s) => (
                <li key={s.id}>
                  <button type="button" onClick={() => setWho(s)} className="block w-full px-3 py-2 text-left hover:bg-gold-soft/50">
                    <span className="text-ink">{s.full_name}</span>
                    <span className="ml-2 text-xs text-muted">
                      {s.supplier_code} · {s.phone_number}
                      {s.advance_outstanding ? ` · advance ${rs(s.advance_outstanding)}` : ''}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          <div className="flex items-center justify-between rounded-xl border-l-4 border-gold bg-gold-soft/40 px-3 py-2">
            <span>
              <span className="font-semibold text-ink">{who.full_name}</span>
              <span className="ml-2 text-xs text-muted">{who.supplier_code}</span>
            </span>
            <button type="button" onClick={() => setWho(null)} className="text-sm text-gold-deep underline">
              Change
            </button>
          </div>
          <MethodPicker value={method} onChange={setMethod} />
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm text-muted">
              Amount (रु)
              <input
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))}
                className={`${field} tabular mt-1 text-lg`}
              />
            </label>
            {method !== 'CASH' && (
              <label className="block text-sm text-muted">
                Transaction ID
                <input value={ref} onChange={(e) => setRef(e.target.value.slice(0, 64))} className={`${field} mt-1`} />
              </label>
            )}
          </div>
          <label className="block text-sm text-muted">
            Note (optional, e.g. for fertiliser)
            <input value={note} onChange={(e) => setNote(e.target.value.slice(0, 200))} className={`${field} mt-1`} />
          </label>
          {err && <p className="rounded-lg bg-cherry-soft px-3 py-2 text-sm text-cherry">{err}</p>}
          <button type="button" disabled={busy || amt <= 0} onClick={submit} className="gold-fill min-h-12 w-full rounded-xl font-semibold disabled:opacity-50">
            {busy ? 'Saving…' : `Give ${rs(amt)} advance`}
          </button>
        </div>
      )}
    </section>
  );
}

/** One-time: deliveries before the payments module were already paid outside the system. */
function OpeningBalance({ count, onDone, onHide }: { count: number; onDone: (msg: string) => void; onHide: () => void }) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kathmandu' }).format(new Date());
  const [date, setDate] = useState(today);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function submit() {
    setBusy(true);
    setErr(null);
    try {
      const d = await api<{ deliveries: number; amount_npr: number }>('/api/procurement/payments/opening-balance', {
        method: 'POST',
        body: JSON.stringify({ before: `${date}T00:00:00+05:45`, method: 'CASH' }),
      });
      try {
        localStorage.setItem('xcc_opening_done', '1');
      } catch {}
      onDone(`${d.deliveries} earlier deliveries (${rs(d.amount_npr)}) marked as already paid.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="rounded-2xl border border-dashed border-line-strong bg-paper p-5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-display text-lg text-ink">Earlier deliveries already paid?</h2>
        <button type="button" onClick={onHide} className="text-xs text-muted underline">
          Hide
        </button>
      </div>
      <p className="mt-1 text-sm text-muted">
        Deliveries recorded before this page existed show as unpaid ({count} farmer{count === 1 ? '' : 's'} listed). If you already
        paid them in cash, mark everything recorded before a date as paid. Do this once.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <label className="text-sm text-muted">
          Recorded before
          <input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} className={`${field} mt-1 w-44`} />
        </label>
        <label className="mt-5 flex items-center gap-2 text-sm text-ink">
          <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} className="h-5 w-5 accent-[#1e1d21]" />
          Yes, these were paid in cash
        </label>
        <button
          type="button"
          disabled={!sure || busy}
          onClick={submit}
          className="mt-5 min-h-11 rounded-xl bg-roast px-4 text-sm font-semibold text-cream disabled:opacity-40"
        >
          {busy ? 'Saving…' : 'Mark as paid'}
        </button>
      </div>
      {err && <p className="mt-2 text-sm text-cherry">{err}</p>}
    </section>
  );
}

/* ------------------------------------------------------------------- page */

export default function FarmerPaymentsPage() {
  const [tab, setTab] = useState<'pay' | 'advances' | 'book'>('pay');
  const [unpaid, setUnpaid] = useState<UnpaidSupplier[] | null>(null);
  const [advances, setAdvances] = useState<Advance[]>([]);
  const [ledger, setLedger] = useState<{ totals: Record<string, number>; rows: LedgerRow[] } | null>(null);
  const [today, setToday] = useState<Record<string, number>>({});
  const [bookDays, setBookDays] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [flash, setFlash] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [voiding, setVoiding] = useState<string | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [openingHidden, setOpeningHidden] = useState(true);
  useEffect(() => {
    try {
      setOpeningHidden(localStorage.getItem('xcc_opening_done') === '1');
    } catch {
      setOpeningHidden(false);
    }
  }, []);

  const load = useCallback(async () => {
    try {
      const [u, a, l, t] = await Promise.all([
        api<UnpaidSupplier[]>('/api/procurement/payments/unpaid'),
        api<Advance[]>('/api/procurement/payments/advances'),
        api<{ totals: Record<string, number>; rows: LedgerRow[] }>(`/api/procurement/payments/ledger?days=${bookDays}`),
        api<{ totals: Record<string, number> }>('/api/procurement/payments/ledger?days=1'),
      ]);
      setUnpaid(u);
      setAdvances(a);
      setLedger(l);
      setToday(t.totals);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'failed');
    }
  }, [bookDays]);

  useEffect(() => {
    load();
  }, [load]);

  function done(msg: string) {
    setFlash(msg);
    setOpen(null);
    load();
    setTimeout(() => setFlash(null), 6000);
  }

  async function voidRow(id: string) {
    try {
      await api(`/api/procurement/payments/${id}/void`, { method: 'POST', body: JSON.stringify({ reason: voidReason.trim() }) });
      setVoiding(null);
      setVoidReason('');
      done('Payment cancelled. It stays in the cash book, marked void.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'failed');
    }
  }

  const totalDue = unpaid?.reduce((a, s) => a + s.total_due, 0) ?? 0;
  const totalAdv = advances.reduce((a, s) => a + s.outstanding, 0);
  const paidToday = Object.entries(today)
    .filter(([k]) => k.startsWith('DELIVERY:'))
    .reduce((a, [, v]) => a + v, 0);
  const cashToday = (today['DELIVERY:CASH'] ?? 0) + (today['ADVANCE:CASH'] ?? 0);
  const oldest = unpaid?.length ? Math.max(...unpaid.map((s) => daysAgo(s.oldest))) : 0;
  const shown = (unpaid ?? []).filter((s) =>
    `${s.full_name} ${s.supplier_code} ${s.phone_number}`.toLowerCase().includes(q.trim().toLowerCase()),
  );
  const earlierCount = (unpaid ?? []).filter((s) => daysAgo(s.oldest) >= 1).length;

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl text-ink">Farmer payments</h1>
          <p className="mt-1 text-sm text-muted">What is owed for deliveries, advances, and the cash book</p>
        </div>
        <Link href="/intake/mobile" className="inline-flex min-h-11 items-center rounded-xl bg-roast px-5 text-sm font-semibold text-cream">
          Record intake
        </Link>
      </div>

      {flash && <div className="mt-4 rounded-2xl border border-leaf/30 bg-leaf-soft px-5 py-3 text-sm text-leaf">✓ {flash}</div>}
      {error && <div className="mt-4 rounded-2xl border border-cherry/30 bg-cherry-soft px-5 py-3 text-sm text-cherry">{error}</div>}

      <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Owed to farmers" value={rs(Math.round(totalDue))} sub={`${unpaid?.length ?? 0} farmers`} />
        <Stat label="Advances outstanding" value={rs(Math.round(totalAdv))} sub={`${advances.length} farmers`} />
        <Stat label="Paid for deliveries today" value={rs(Math.round(paidToday))} sub={`cash out today ${rs(Math.round(cashToday))}`} />
        <Stat label="Oldest unpaid" value={unpaid?.length ? `${oldest} day${oldest === 1 ? '' : 's'}` : '–'} />
      </div>

      <div className="mt-5 flex flex-wrap gap-2">
        <Chip on={tab === 'pay'} onClick={() => setTab('pay')}>
          To pay ({unpaid?.length ?? 0})
        </Chip>
        <Chip on={tab === 'advances'} onClick={() => setTab('advances')}>
          Advances ({advances.length})
        </Chip>
        <Chip on={tab === 'book'} onClick={() => setTab('book')}>
          Cash book
        </Chip>
      </div>

      {tab === 'pay' && (
        <div className="mt-4 space-y-3">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search farmer by name, code or phone" className={`${field} max-w-md`} />
          {unpaid && unpaid.length === 0 && (
            <div className="rounded-2xl border border-dashed border-line-strong bg-paper px-6 py-10 text-center">
              <p className="font-display text-xl text-ink">Everyone is paid</p>
              <p className="mt-1 text-sm text-muted">Deliveries marked “Pay later” at the field appear here.</p>
            </div>
          )}
          {shown.map((s) => (
            <article key={s.supplier_id} className="rounded-2xl border border-line bg-paper p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="font-semibold text-ink">{s.full_name}</div>
                  <div className="text-xs text-muted">
                    {s.supplier_code} · {s.phone_number} · {s.lots.length} deliver{s.lots.length === 1 ? 'y' : 'ies'} · oldest{' '}
                    {day(s.oldest)} ({daysAgo(s.oldest)} d)
                  </div>
                  {s.advance_outstanding > 0 && (
                    <div className="mt-1 inline-block rounded-full bg-honey-soft px-2 py-0.5 text-xs text-honey">
                      Advance outstanding {rs(s.advance_outstanding)}
                    </div>
                  )}
                </div>
                <div className="text-right">
                  <div className="tabular font-display text-2xl text-ink">{rs(s.total_due)}</div>
                  <button
                    type="button"
                    onClick={() => setOpen(open === s.supplier_id ? null : s.supplier_id)}
                    className="mt-1 min-h-10 rounded-xl bg-roast px-4 text-sm font-semibold text-cream"
                  >
                    {open === s.supplier_id ? 'Close' : 'Pay'}
                  </button>
                </div>
              </div>
              {open === s.supplier_id && (
                <>
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full min-w-[520px] text-sm">
                      <thead className="text-left text-xs text-muted">
                        <tr>
                          <th className="py-1 pr-3 font-normal">Delivery</th>
                          <th className="py-1 pr-3 font-normal">Product</th>
                          <th className="py-1 pr-3 text-right font-normal">Net</th>
                          <th className="py-1 pr-3 text-right font-normal">Rate</th>
                          <th className="py-1 pr-3 text-right font-normal">Value</th>
                          <th className="py-1 text-right font-normal">Still due</th>
                        </tr>
                      </thead>
                      <tbody className="tabular">
                        {s.lots.map((l) => (
                          <tr key={l.lot_id} className="border-t border-line">
                            <td className="py-1.5 pr-3">
                              <Link href={`/lot/${l.lot_code}`} className="text-gold-deep underline">
                                {l.lot_code}
                              </Link>
                              <div className="text-xs text-muted">{when(l.intake_timestamp)}</div>
                              {l.held_for_approval && <div className="text-xs font-semibold text-honey">rate waits for admin approval</div>}
                            </td>
                            <td className="py-1.5 pr-3">{PRODUCT_LABEL[l.product] ?? l.product}</td>
                            <td className="py-1.5 pr-3 text-right">{l.net_kg} kg</td>
                            <td className="py-1.5 pr-3 text-right">{rs(l.rate)}</td>
                            <td className="py-1.5 pr-3 text-right">{rs(l.payout)}</td>
                            <td className="py-1.5 text-right font-semibold">{rs(l.due)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <PayPanel s={s} onDone={done} />
                </>
              )}
            </article>
          ))}
          {earlierCount > 0 && !openingHidden && (
            <OpeningBalance
              count={earlierCount}
              onDone={(m) => {
                setOpeningHidden(true);
                done(m);
              }}
              onHide={() => {
                try {
                  localStorage.setItem('xcc_opening_done', '1');
                } catch {}
                setOpeningHidden(true);
              }}
            />
          )}
        </div>
      )}

      {tab === 'advances' && (
        <div className="mt-4 grid gap-6 lg:grid-cols-2">
          <GiveAdvance onDone={done} />
          <section className="rounded-2xl border border-line bg-paper p-5">
            <h2 className="font-display text-xl text-ink">Outstanding advances</h2>
            {advances.length === 0 ? (
              <p className="mt-3 text-sm text-muted">No advances outstanding.</p>
            ) : (
              <ul className="mt-3 divide-y divide-line">
                {advances.map((a) => (
                  <li key={a.supplier_id} className="flex items-baseline justify-between gap-3 py-2">
                    <span>
                      <span className="text-ink">{a.full_name}</span>
                      <span className="ml-2 text-xs text-muted">
                        {a.supplier_code}
                        {a.last_advance_at ? ` · last given ${day(a.last_advance_at)}` : ''}
                      </span>
                    </span>
                    <span className="tabular font-semibold text-ink">{rs(a.outstanding)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {tab === 'book' && ledger && (
        <section className="mt-4 rounded-2xl border border-line bg-paper p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-xl text-ink">Cash book</h2>
            <div className="flex gap-2">
              {[
                [1, 'Today'],
                [7, '7 days'],
                [30, '30 days'],
              ].map(([d, label]) => (
                <Chip key={d} on={bookDays === d} onClick={() => setBookDays(d as number)}>
                  {label}
                </Chip>
              ))}
            </div>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {[
              ['DELIVERY:CASH', 'Cash paid'],
              ['DELIVERY:ESEWA', 'eSewa paid'],
              ['DELIVERY:KHALTI', 'Khalti paid'],
              ['DELIVERY:BANK', 'Bank paid'],
              ['ADVANCE', 'Advances given'],
              ['ADVANCE_RECOVERY:ADVANCE', 'Taken from advances'],
            ].map(([k, label]) => {
              const v =
                k === 'ADVANCE'
                  ? Object.entries(ledger.totals)
                      .filter(([x]) => x.startsWith('ADVANCE:'))
                      .reduce((a, [, n]) => a + n, 0)
                  : ledger.totals[k] ?? 0;
              return (
                <div key={k} className="rounded-xl bg-cream px-3 py-2">
                  <div className="text-xs text-muted">{label}</div>
                  <div className="tabular font-display text-lg text-ink">{rs(Math.round(v))}</div>
                </div>
              );
            })}
          </div>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="text-left text-xs text-muted">
                <tr>
                  <th className="py-2 pr-3 font-normal">When</th>
                  <th className="py-2 pr-3 font-normal">Farmer</th>
                  <th className="py-2 pr-3 font-normal">What</th>
                  <th className="py-2 pr-3 font-normal">How</th>
                  <th className="py-2 pr-3 text-right font-normal">Amount</th>
                  <th className="py-2 font-normal" />
                </tr>
              </thead>
              <tbody>
                {ledger.rows.map((r) => (
                  <tr key={r.id} className={`border-t border-line align-top ${r.voided_at ? 'text-muted line-through' : 'text-ink'}`}>
                    <td className="whitespace-nowrap py-2 pr-3">{when(r.paid_at)}</td>
                    <td className="py-2 pr-3">
                      {r.full_name}
                      <div className="text-xs text-muted no-underline">{r.supplier_code}</div>
                    </td>
                    <td className="py-2 pr-3">
                      {KIND_LABEL[r.kind]}
                      <div className="text-xs text-muted">
                        {r.master_lot_code ?? ''}
                        {r.note ? ` · ${r.note}` : ''}
                      </div>
                    </td>
                    <td className="py-2 pr-3">
                      {METHOD_LABEL[r.method] ?? r.method}
                      {r.reference && <div className="text-xs text-muted">{r.reference}</div>}
                    </td>
                    <td className="tabular py-2 pr-3 text-right">{rs(r.amount_npr)}</td>
                    <td className="py-2 text-right">
                      {r.voided_at ? (
                        <span className="text-xs no-underline">void: {r.voided_reason}</span>
                      ) : voiding === r.id ? (
                        <span className="flex items-center justify-end gap-2">
                          <input
                            value={voidReason}
                            onChange={(e) => setVoidReason(e.target.value)}
                            placeholder="Reason"
                            className="h-9 w-36 rounded-lg border border-line px-2 text-xs"
                          />
                          <button
                            type="button"
                            disabled={voidReason.trim().length < 3}
                            onClick={() => voidRow(r.id)}
                            className="rounded-lg bg-cherry px-2 py-1 text-xs text-white disabled:opacity-40"
                          >
                            Cancel it
                          </button>
                          <button type="button" onClick={() => setVoiding(null)} className="text-xs text-muted underline">
                            Keep
                          </button>
                        </span>
                      ) : (
                        <button type="button" onClick={() => setVoiding(r.id)} className="text-xs text-muted underline">
                          Cancel…
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {ledger.rows.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-sm text-muted">
                      No payments in this period.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
