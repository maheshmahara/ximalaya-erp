'use client';

/**
 * 02 Delivery & schedule, in four small steps like a field intake:
 * lots (what goes on the truck), truck (vehicle and driver), arrival (when it reaches the store),
 * confirm (send). Sending puts the lots on the road; the store receives them next.
 */
import { useMemo, useState } from 'react';
import type { Task, Work } from '@/components/workspace/jobForms';
import { IMG } from '@/components/workspace/jobForms';

type Lot = { id: string; code: string; farmer: string; product: string; kg: number; grade: string; age_days: number };

const STEPS = ['Lots', 'Truck', 'Arrival', 'Confirm'];
const DAYS = ['Today', 'Tomorrow', 'In 2 days'];
const PART = [
  ['morning', 'Morning', 9],
  ['noon', 'Midday', 13],
  ['evening', 'Evening', 17],
] as const;
const kgs = (n: number) => `${n.toLocaleString('en-IN', { maximumFractionDigits: 1 })} kg`;
const ago = (d: number) => (d <= 0 ? 'today' : d === 1 ? '1 d' : `${d} d`);
const ref = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `d-${Date.now()}-${Math.random().toString(36).slice(2)}`);

export function DeliveryFlow({ t, w, onSent }: { t: Task; w: Work; onSent: (msg: string) => void }) {
  const lots: Lot[] = t.data.lots ?? [];
  const points = w.locations.filter((l) => l.kind === 'COLLECTION_POINT');
  const dests = w.locations.filter((l) => l.kind !== 'COLLECTION_POINT');
  const [step, setStep] = useState(0);
  const [sel, setSel] = useState<Set<string>>(new Set(t.prefill.lot_ids?.length ? t.prefill.lot_ids : lots.map((l) => l.id)));
  const [from, setFrom] = useState<string | null>(t.prefill.from_location_id ?? points[0]?.id ?? null);
  const [to, setTo] = useState<string | null>(t.prefill.to_location_id ?? dests[0]?.id ?? null);
  const [veh, setVeh] = useState<string>(t.prefill.vehicle_no ?? '');
  const [drv, setDrv] = useState<string>(t.prefill.driver_name ?? '');
  const [ph, setPh] = useState<string>(t.prefill.driver_phone ?? '');
  const [day, setDay] = useState(0);
  const [part, setPart] = useState<(typeof PART)[number][0]>('noon');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [key] = useState(ref);

  const list = useMemo(() => [...lots].sort((a, b) => a.age_days - b.age_days), [lots]);
  const chosen = lots.filter((l) => sel.has(l.id));
  const total = chosen.reduce((a, l) => a + l.kg, 0);
  const name = (id: string | null) => w.locations.find((l) => l.id === id)?.name ?? '—';
  const ok = [chosen.length > 0, !!from && !!to, true, true][step];

  const flip = (id: string) => {
    const n = new Set(sel);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    setSel(n);
  };
  const when = () => {
    const at = new Date();
    at.setDate(at.getDate() + day);
    at.setHours(PART.find((p) => p[0] === part)![2], 0, 0, 0);
    return at;
  };

  const send = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch('/api/procurement/transfers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_ref: key,
          from_location_id: from,
          to_location_id: to,
          vehicle_no: veh.trim() || null,
          driver_name: drv.trim() || null,
          driver_phone: ph.trim() || null,
          expected_at: when().toISOString(),
          items: chosen.map((l) => ({ lot_id: l.id, keep_separate: false })),
        }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(typeof d?.detail === 'string' ? d.detail : `HTTP ${r.status}`);
      onSent(`${d.code} is on the road · ${chosen.length} lots, ${kgs(total)}`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not send');
      setBusy(false);
    }
  };

  const field = 'h-12 w-full rounded-xl border border-black/10 bg-white/90 px-4 text-[16px] text-[#1d1d1f] focus:border-[#0a84ff] focus:outline-none focus:ring-[3px] focus:ring-[#0a84ff]/20';
  const pill = (on: boolean) => `min-h-10 rounded-full border px-4 text-[14px] transition ${on ? 'border-[#1d1d1f] bg-[#1d1d1f] font-semibold text-white' : 'border-black/10 bg-white/80 text-[#1d1d1f]'}`;
  const row = 'flex items-center justify-between text-[14px]';

  return (
    <div className="gp mx-auto w-full max-w-xl">
      <ol className="grid grid-cols-4 gap-2" aria-label="Steps">
        {STEPS.map((s, i) => (
          <li key={s}>
            <button type="button" disabled={i > step} onClick={() => setStep(i)} className="w-full text-left" aria-current={i === step ? 'step' : undefined}>
              <span className={`block h-1 rounded-full ${i <= step ? 'bg-[#0a84ff]' : 'bg-black/10'}`} />
              <span className={`mt-1.5 block text-[12px] ${i === step ? 'font-semibold text-[#1d1d1f]' : 'text-[#86868b]'}`}>
                {i + 1}. {s}
              </span>
            </button>
          </li>
        ))}
      </ol>

      <div className="ps-card mt-4">
        {step === 0 && (
          <>
            <div className="mb-2 flex items-center justify-between text-[13px]">
              <span className="font-semibold text-[#1d1d1f]">
                {chosen.length} of {lots.length} · {kgs(total)}
              </span>
              <button type="button" onClick={() => setSel(chosen.length === lots.length ? new Set() : new Set(lots.map((l) => l.id)))} className="font-semibold text-[#0a66c2]">
                {chosen.length === lots.length ? 'None' : 'All'}
              </button>
            </div>
            <ul className="max-h-72 divide-y divide-black/5 overflow-y-auto rounded-xl bg-white/70">
              {list.map((l) => (
                <li key={l.id}>
                  <label className="flex min-h-12 cursor-pointer items-center gap-3 px-3">
                    <input type="checkbox" checked={sel.has(l.id)} onChange={() => flip(l.id)} className="h-5 w-5 accent-[#1d1d1f]" />
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {IMG[l.product] && <img src={IMG[l.product]} alt="" className="h-7 w-7 rounded-full" />}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] text-[#1d1d1f]">{l.farmer}</span>
                      <span className="block truncate text-[12px] text-[#86868b]">{l.code}</span>
                    </span>
                    <span className="text-[12px] text-[#86868b]">{ago(l.age_days)}</span>
                    <span className="w-16 text-right text-[15px] font-medium tabular-nums text-[#1d1d1f]">{kgs(l.kg)}</span>
                  </label>
                </li>
              ))}
            </ul>
          </>
        )}

        {step === 1 && (
          <div className="space-y-3">
            {(points.length > 1 || dests.length > 1) && (
              <div className="flex flex-wrap items-center gap-2">
                {points.map((l) => (
                  <button key={l.id} type="button" onClick={() => setFrom(l.id)} aria-pressed={from === l.id} className={pill(from === l.id)}>
                    {l.name}
                  </button>
                ))}
                <span className="text-[#86868b]" aria-hidden>
                  →
                </span>
                {dests.map((l) => (
                  <button key={l.id} type="button" onClick={() => setTo(l.id)} aria-pressed={to === l.id} className={pill(to === l.id)}>
                    {l.name}
                  </button>
                ))}
              </div>
            )}
            <input value={veh} onChange={(e) => setVeh(e.target.value.slice(0, 32))} placeholder="Vehicle no." aria-label="Vehicle number" className={field} />
            <div className="grid grid-cols-2 gap-2">
              <input value={drv} onChange={(e) => setDrv(e.target.value.slice(0, 80))} placeholder="Driver" aria-label="Driver" className={field} />
              <input value={ph} inputMode="tel" onChange={(e) => setPh(e.target.value.replace(/[^0-9+]/g, '').slice(0, 16))} placeholder="Driver phone" aria-label="Driver phone" className={field} />
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2" role="group" aria-label="Day">
              {DAYS.map((d, i) => (
                <button key={d} type="button" onClick={() => setDay(i)} aria-pressed={day === i} className={pill(day === i)}>
                  {d}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Time of day">
              {PART.map(([k, l]) => (
                <button key={k} type="button" onClick={() => setPart(k)} aria-pressed={part === k} className={pill(part === k)}>
                  {l}
                </button>
              ))}
            </div>
            <p className="text-[15px] font-medium text-[#1d1d1f]">
              {when().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' })}
            </p>
          </div>
        )}

        {step === 3 && (
          <dl className="space-y-2">
            <div className={row}>
              <dt className="text-[#6e6e73]">Lots</dt>
              <dd className="font-medium tabular-nums">{chosen.length} · {kgs(total)}</dd>
            </div>
            <div className={row}>
              <dt className="text-[#6e6e73]">Route</dt>
              <dd className="font-medium">{name(from)} → {name(to)}</dd>
            </div>
            <div className={row}>
              <dt className="text-[#6e6e73]">Truck</dt>
              <dd className="font-medium">{[veh, drv, ph].filter(Boolean).join(' · ') || '—'}</dd>
            </div>
            <div className={`${row} border-t border-black/5 pt-2`}>
              <dt className="text-[#6e6e73]">Reaches the store</dt>
              <dd className="font-semibold">
                {DAYS[day]}, {PART.find((p) => p[0] === part)![1].toLowerCase()}
              </dd>
            </div>
          </dl>
        )}
      </div>

      {err && <p className="ps-error mt-3">{err}</p>}

      <button
        type="button"
        disabled={!ok || busy}
        onClick={() => (step < 3 ? setStep(step + 1) : send())}
        className="mt-4 min-h-14 w-full rounded-2xl bg-[#1d1d1f] text-[16px] font-semibold text-white transition active:scale-[0.98] disabled:opacity-35"
      >
        {busy ? 'Sending…' : step < 3 ? `Next: ${STEPS[step + 1]}` : `Send ${chosen.length} · ${kgs(total)}`}
      </button>
    </div>
  );
}
