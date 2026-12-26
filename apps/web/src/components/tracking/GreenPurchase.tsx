'use client';

/**
 * Buying green bean (Procurement), in the same four steps as a field intake:
 * supplier, weigh, quality, confirm. Saving makes the purchase order and receives it into the
 * Central store in one go; the amount owed shows in Farmer payments.
 */
import { useEffect, useMemo, useRef, useState } from 'react';

interface Supplier {
  id: string;
  code: string;
  name: string;
  phone: string | null;
  district: string | null;
  type: string;
  vat_registered: boolean;
  active: boolean;
}
interface Place {
  id: string;
  code: string;
  label: string;
  free_kg: number;
  fits: boolean;
}

const STEPS = ['Supplier', 'Weigh', 'Quality', 'Confirm'];
const num = (s: string) => (s.trim() === '' || Number.isNaN(Number(s)) ? 0 : Number(s));
const rs = (n: number) => `रु ${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const ref = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `g-${Date.now()}-${Math.random().toString(36).slice(2)}`);

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(typeof d?.detail === 'string' ? d.detail : `HTTP ${r.status}`);
  return d as T;
}

export function GreenPurchase({ onSaved }: { onSaved: (msg: string) => void }) {
  const [step, setStep] = useState(0);
  const [all, setAll] = useState<Supplier[]>([]);
  const [q, setQ] = useState('');
  const [sup, setSup] = useState<Supplier | null>(null);
  const [gross, setGross] = useState('');
  const [tare, setTare] = useState('');
  const [bags, setBags] = useState(1);
  const [mIn, setMIn] = useState('');
  const [moist, setMoist] = useState<number[]>([]);
  const [defect, setDefect] = useState('');
  const [rate, setRate] = useState('');
  const [invoice, setInvoice] = useState('');
  const [by, setBy] = useState('');
  const [places, setPlaces] = useState<{ needs_place: boolean; options: Place[] } | null>(null);
  const [place, setPlace] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const keys = useRef({ po: ref(), grn: ref() });

  useEffect(() => {
    call<{ suppliers: Supplier[] }>('/api/procurement/hub/suppliers')
      .then((x) => setAll(x.suppliers.filter((s) => s.active)))
      .catch(() => setAll([]));
    try {
      setBy(localStorage.getItem('xi_received_by') ?? '');
    } catch {
      /* no storage */
    }
  }, []);

  const net = Math.max(0, num(gross) - num(tare));
  const avg = moist.length ? Math.round((moist.reduce((a, b) => a + b, 0) / moist.length) * 10) / 10 : null;
  const total = net * num(rate);
  const matches = useMemo(() => {
    const t = q.trim().toLowerCase();
    const list = t ? all.filter((s) => `${s.name} ${s.phone ?? ''} ${s.code}`.toLowerCase().includes(t)) : all;
    return list.slice(0, t ? 8 : 5);
  }, [all, q]);

  useEffect(() => {
    if (step !== 3 || net <= 0) return;
    call<{ needs_place: boolean; options: Place[] }>(`/api/procurement/hub/places?kg=${net}`)
      .then((p) => {
        setPlaces(p);
        setPlace((cur) => cur ?? p.options.find((o) => o.fits)?.id ?? null);
      })
      .catch(() => setPlaces({ needs_place: false, options: [] }));
  }, [step, net]);

  const ok = [!!sup, net > 0, moist.length >= 3, num(rate) > 0 && (!places?.needs_place || !!place) && by.trim() !== ''][step];
  const addM = () => {
    const v = num(mIn);
    if (v >= 5 && v <= 30) setMoist((m) => [...m, v].slice(0, 12));
    setMIn('');
  };

  const save = async () => {
    if (!sup) return;
    setBusy(true);
    setErr(null);
    try {
      try {
        localStorage.setItem('xi_received_by', by.trim());
      } catch {
        /* no storage */
      }
      const po = await call<{ code: string }>('/api/procurement/hub/purchases', {
        method: 'POST',
        body: JSON.stringify({ client_ref: keys.current.po, supplier_id: sup.id, product: 'GREEN_BEANS', kg: Math.round(net * 1000) / 1000, rate: num(rate), created_by: by.trim() }),
      });
      const g = await call<{ code: string; batch: string; npr: number }>(`/api/procurement/hub/purchases/${po.code}/receive`, {
        method: 'POST',
        body: JSON.stringify({
          client_ref: keys.current.grn,
          gross_kg: num(gross),
          tare_kg: num(tare),
          bags,
          moisture_readings: moist,
          defect_pct: defect ? num(defect) : null,
          invoice_no: invoice.trim() || null,
          received_by: by.trim(),
          position_id: place,
        }),
      });
      onSaved(`Green bean bought · ${g.code} · ${net} kg into ${g.batch}. ${rs(g.npr)} owed in Farmer payments.`);
      keys.current = { po: ref(), grn: ref() };
      setStep(0);
      setSup(null);
      setQ('');
      setGross('');
      setTare('');
      setBags(1);
      setMoist([]);
      setDefect('');
      setRate('');
      setInvoice('');
      setPlaces(null);
      setPlace(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save');
    } finally {
      setBusy(false);
    }
  };

  const field = 'h-12 w-full rounded-xl border border-black/10 bg-white/90 px-4 text-[16px] text-[#1d1d1f] focus:border-[#0a84ff] focus:outline-none focus:ring-[3px] focus:ring-[#0a84ff]/20';

  return (
    <div className="gp mx-auto w-full max-w-xl">
      <ol className="grid grid-cols-4 gap-2" aria-label="Steps">
        {STEPS.map((s, i) => (
          <li key={s}>
            <button type="button" disabled={i > step} onClick={() => setStep(i)} className="w-full text-left" aria-current={i === step ? 'step' : undefined}>
              <span className={`block h-1 rounded-full ${i <= step ? 'bg-[#0a84ff]' : 'bg-black/10'}`} />
              <span className={`mt-1.5 block text-[12px] ${i === step ? 'font-semibold text-[#1d1d1f]' : 'text-[#86868b]'}`}>{i + 1}. {s}</span>
            </button>
          </li>
        ))}
      </ol>

      <div className="ps-card mt-4">
        {step === 0 &&
          (sup ? (
            <div className="flex items-center gap-3">
              <span className="ps-avatar">{sup.name.slice(0, 2).toUpperCase()}</span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[16px] font-semibold">{sup.name}</div>
                <div className="ps-muted truncate">{[sup.phone, sup.district, sup.code].filter(Boolean).join(' · ')}</div>
              </div>
              <button type="button" onClick={() => setSup(null)} className="ps-btn-quiet !min-h-9 !px-3 text-[13px]">
                Change
              </button>
            </div>
          ) : (
            <>
              <label htmlFor="gp-q" className="sr-only">
                Supplier
              </label>
              <input id="gp-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Supplier name or phone" autoComplete="off" className={field} />
              <ul className="mt-2 divide-y divide-black/5">
                {matches.map((s) => (
                  <li key={s.id}>
                    <button type="button" onClick={() => setSup(s)} className="flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-left hover:bg-black/[0.03]">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-medium">{s.name}</span>
                        <span className="ps-muted block truncate">{[s.phone, s.district].filter(Boolean).join(' · ')}</span>
                      </span>
                      <span className="ps-muted">{s.code}</span>
                    </button>
                  </li>
                ))}
                {q.trim() && matches.length === 0 && <li className="ps-muted px-2 py-3">No supplier called “{q}”.</li>}
              </ul>
              <a href="/procurement" className="mt-2 block text-[14px] font-semibold text-[#0a66c2]">
                + New supplier
              </a>
            </>
          ))}

        {step === 1 && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="ps-muted">Gross kg</span>
                <input inputMode="decimal" value={gross} onChange={(e) => setGross(e.target.value.replace(/[^0-9.]/g, ''))} className={`${field} mt-1 text-[20px] tabular-nums`} placeholder="0" />
              </label>
              <label className="block">
                <span className="ps-muted">Bags kg</span>
                <input inputMode="decimal" value={tare} onChange={(e) => setTare(e.target.value.replace(/[^0-9.]/g, ''))} className={`${field} mt-1 text-[20px] tabular-nums`} placeholder="0" />
              </label>
            </div>
            <div className="flex items-center justify-between">
              <span className="ps-muted">Bags</span>
              <span className="flex items-center gap-3">
                <button type="button" onClick={() => setBags((b) => Math.max(0, b - 1))} className="ps-btn-quiet !min-h-10 !w-10 !justify-center !px-0" aria-label="One bag less">
                  −
                </button>
                <span className="w-8 text-center text-[18px] font-semibold tabular-nums">{bags}</span>
                <button type="button" onClick={() => setBags((b) => b + 1)} className="ps-btn-quiet !min-h-10 !w-10 !justify-center !px-0" aria-label="One bag more">
                  +
                </button>
              </span>
            </div>
            <div className="flex items-baseline justify-between border-t border-black/5 pt-3">
              <span className="text-[15px] font-medium">Net</span>
              <span className="text-[30px] font-semibold tabular-nums tracking-tight">
                {net.toLocaleString('en-IN', { maximumFractionDigits: 3 })} <span className="text-[15px] text-[#86868b]">kg</span>
              </span>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-3">
            <span className="ps-muted">Moisture %</span>
            <div className="flex gap-2">
              <input inputMode="decimal" value={mIn} onChange={(e) => setMIn(e.target.value.replace(/[^0-9.]/g, ''))} onKeyDown={(e) => e.key === 'Enter' && addM()} placeholder="11.2" aria-label="Moisture reading" className={`${field} text-[20px] tabular-nums`} />
              <button type="button" onClick={addM} disabled={!mIn} className="ps-btn shrink-0 disabled:opacity-40">
                Add
              </button>
            </div>
            {moist.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {moist.map((m, i) => (
                  <button key={i} type="button" onClick={() => setMoist(moist.filter((_, j) => j !== i))} className="ps-job" aria-label={`Remove ${m}%`}>
                    {m}% <span className="opacity-50">×</span>
                  </button>
                ))}
              </div>
            )}
            <div className="flex items-baseline justify-between border-t border-black/5 pt-3">
              <span className="text-[15px] font-medium">Average</span>
              <span className={`text-[26px] font-semibold tabular-nums ${avg != null && avg > 12.5 ? 'text-[#b3261e]' : ''}`}>{avg != null ? `${avg}%` : '–'}</span>
            </div>
            <label className="flex items-center justify-between gap-3">
              <span className="ps-muted">Defects %</span>
              <input inputMode="decimal" value={defect} onChange={(e) => setDefect(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="0" className={`${field} !w-28 text-right tabular-nums`} />
            </label>
          </div>
        )}

        {step === 3 && sup && (
          <div className="space-y-3">
            <dl className="space-y-1.5 text-[14px]">
              <div className="flex justify-between"><dt className="text-[#6e6e73]">{sup.name}</dt><dd className="font-medium tabular-nums">{net} kg · {bags} bag{bags === 1 ? '' : 's'}</dd></div>
              <div className="flex justify-between"><dt className="text-[#6e6e73]">Moisture</dt><dd className="tabular-nums">{avg}%{defect ? ` · defects ${defect}%` : ''}</dd></div>
            </dl>
            <label className="block">
              <span className="ps-muted">Rate रु / kg</span>
              <input inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="0" className={`${field} mt-1 h-14 text-[26px] font-semibold tabular-nums`} />
            </label>
            {sup.vat_registered && (
              <input value={invoice} onChange={(e) => setInvoice(e.target.value.slice(0, 40))} placeholder="Invoice no." aria-label="Supplier invoice number" className={field} />
            )}
            {places?.needs_place && (
              <div>
                <span className="ps-muted">Store place</span>
                <div className="mt-1 flex flex-wrap gap-2">
                  {places.options.map((o) => (
                    <button key={o.id} type="button" disabled={!o.fits} onClick={() => setPlace(o.id)} aria-pressed={place === o.id} className={`ps-job ${place === o.id ? 'is-on' : ''} disabled:opacity-35`}>
                      {o.code}
                      <span className="ps-job-code">{Math.round(o.free_kg)} kg free</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            <input value={by} onChange={(e) => setBy(e.target.value.slice(0, 80))} placeholder="Received by" aria-label="Received by" className={field} />
            <div className="flex items-baseline justify-between border-t border-black/5 pt-3">
              <span className="text-[15px] font-medium">Amount</span>
              <span className="text-[26px] font-semibold tabular-nums">{rs(total)}</span>
            </div>
          </div>
        )}
      </div>

      {err && <p className="ps-error mt-3">{err}</p>}

      <button
        type="button"
        disabled={!ok || busy}
        onClick={() => (step < 3 ? setStep(step + 1) : save())}
        className="mt-4 min-h-14 w-full rounded-2xl bg-[#1d1d1f] text-[16px] font-semibold text-white transition active:scale-[0.98] disabled:opacity-35"
      >
        {busy ? 'Saving…' : step < 3 ? `Next: ${STEPS[step + 1]}` : 'Save purchase'}
      </button>
    </div>
  );
}
