'use client';

/** Job forms shared by the Workspace and the Store room: each form comes filled and does one step. */
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

export type Stage = 'intake' | 'transit' | 'store' | 'raw' | 'wet' | 'dry' | 'green' | 'rest' | 'cupping' | 'ready' | 'packed';
export interface Task {
  id: string;
  type: 'dispatch' | 'receive' | 'put_away' | 'mill_start' | 'process' | 'check' | 'finish' | 'roast' | 'sample' | 'final' | 'pack' | 'wait' | 'rejected' | 'sell' | 'mill_receive' | 'moisture';
  stage: Stage;
  codes: string[];
  title: string;
  sub: string;
  kg: number | null;
  since: string | null;
  age_days: number | null;
  product: string | null;
  urgent: string | null;
  action: string | null;
  prefill: Record<string, any>;
  data: Record<string, any>;
}
export interface Loc {
  id: string;
  name: string;
  kind: string;
}
export interface Sku {
  code: string;
  name: string;
  grams: number;
  kind: string;
}
export interface Work {
  as_of: string;
  tasks: Task[];
  counts: Record<string, number>;
  locations: Loc[];
  skus: Sku[];
  stages: { key: Stage; title: string }[];
}

export const IMG: Record<string, string> = {
  RED_CHERRY: '/products/red-cherry.png',
  DRY_CHERRY: '/products/dry-cherry.png',
  PARCHMENT: '/products/parchment.png',
  GREEN_BEANS: '/products/green-bean.png',
  ROASTED_BEANS: '/products/roasted-bean.png',
};
export const PNAME: Record<string, string> = {
  RED_CHERRY: 'Red cherry',
  DRY_CHERRY: 'Dry cherry',
  PARCHMENT: 'Parchment',
  GREEN_BEANS: 'Green beans',
  ROASTED_BEANS: 'Roasted',
};
export const GRADE: Record<string, string> = {
  SCREEN_17: 'Screen 17',
  SCREEN_16: 'Screen 16',
  SCREEN_15: 'Screen 15',
  SCREEN_18: 'Screen 18+',
  SCREEN_14: 'Screen 14–15',
  SCREEN_LOW: 'Below 14',
  REJECT: 'Below 15 & rejects',
  HUSK: 'Husk',
  PARCHMENT: 'Parchment',
  DRY_CHERRY: 'Dry cherry',
  PULP: 'Pulp',
};
export const LEVELS: [string, string][] = [
  ['LIGHT', 'Light'],
  ['MEDIUM_LIGHT', 'Medium-light'],
  ['MEDIUM', 'Medium'],
  ['MEDIUM_DARK', 'Medium-dark'],
  ['DARK', 'Dark'],
];
export const METHODS: [string, string][] = [
  ['WASHED', 'Washed'],
  ['NATURAL', 'Natural'],
  ['HONEY', 'Honey'],
  ['ANAEROBIC', 'Anaerobic'],
];
export const USES: [string, string][] = [
  ['FILTER', 'Filter'],
  ['ESPRESSO', 'Espresso'],
  ['OMNI', 'Filter & espresso'],
  ['DRIP_BAG', 'Drip bags'],
  ['BLEND', 'Blend'],
];
export const GRINDS: [string, string][] = [
  ['WHOLE', 'Whole bean'],
  ['FILTER', 'Filter'],
  ['ESPRESSO', 'Espresso'],
  ['FRENCH_PRESS', 'French press'],
];
export const STEP_NO: Record<Stage, string> = { intake: '01', transit: '02', store: '03', raw: '04', wet: '05', dry: '06', green: '07', rest: '08', cupping: '09', ready: '10', packed: '11' };

export const r1 = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;
export const kg = (n: number | null | undefined, d = 1) => (n == null ? '–' : `${n.toLocaleString('en-IN', { maximumFractionDigits: d })} kg`);
export const ago = (d: number | null) => (d == null ? '' : d < 1 ? `${Math.max(1, Math.round(d * 24))} h ago` : `${Math.round(d)} d ago`);
export const ref = () => `ws-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export async function post<T = any>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(typeof d.detail === 'string' ? d.detail : Array.isArray(d.detail) ? d.detail[0]?.msg ?? `HTTP ${r.status}` : `HTTP ${r.status}`);
  return d as T;
}

/* ------------------------------------------------------------------ small controls */

export function Stepper({ value, onChange, step = 1, min = 0, max, unit, label, digits = 1, big }: {
  value: number | null;
  onChange: (v: number) => void;
  step?: number;
  min?: number;
  max?: number;
  unit?: string;
  label?: string;
  digits?: number;
  big?: boolean;
}) {
  const clamp = (v: number) => r1(Math.min(max ?? Infinity, Math.max(min, v)), digits);
  const [text, setText] = useState<string>(value == null ? '' : String(value));
  useEffect(() => setText(value == null ? '' : String(value)), [value]);
  return (
    <div className="min-w-0">
      {label && <div className="mb-0.5 truncate text-xs text-muted">{label}</div>}
      <div className={`flex items-stretch overflow-hidden rounded-xl border border-line bg-white ${big ? 'h-14' : 'h-11'}`}>
        <button type="button" aria-label={`less ${label ?? ''}`} onClick={() => onChange(clamp((value ?? min) - step))} className="w-11 shrink-0 bg-cream text-xl text-ink active:bg-line">
          −
        </button>
        <input
          inputMode="decimal"
          value={text}
          onChange={(e) => setText(e.target.value.replace(/[^0-9.]/g, ''))}
          onBlur={() => {
            const v = parseFloat(text);
            if (!isNaN(v)) onChange(clamp(v));
            else setText(value == null ? '' : String(value));
          }}
          className={`tabular w-full min-w-0 text-center text-ink outline-none ${big ? 'font-display text-2xl' : 'text-base'}`}
        />
        {unit && <span className="grid place-items-center pr-2 text-xs text-muted">{unit}</span>}
        <button type="button" aria-label={`more ${label ?? ''}`} onClick={() => onChange(clamp((value ?? min) + step))} className="w-11 shrink-0 bg-cream text-xl text-ink active:bg-line">
          +
        </button>
      </div>
    </div>
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function Chips<T extends string | number>({ options, value, onChange, label }: { options: [T, string][]; value: T | null; onChange: (v: any) => void; label?: string }) {
  return (
    <div>
      {label && <div className="mb-1 text-xs text-muted">{label}</div>}
      <div className="flex flex-wrap gap-1.5">
        {options.map(([v, l]) => (
          <button
            key={String(v)}
            type="button"
            onClick={() => onChange(v)}
            aria-pressed={value === v}
            className={`min-h-10 rounded-full border px-3.5 text-sm ${value === v ? 'border-roast bg-roast text-white' : 'border-line bg-white text-ink'}`}
          >
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Go({ children, disabled, onClick, busy }: { children: ReactNode; disabled?: boolean; onClick: () => void; busy?: boolean }) {
  return (
    <button type="button" disabled={disabled || busy} onClick={onClick} className="gold-fill mt-4 min-h-14 w-full rounded-2xl text-base font-semibold disabled:opacity-40">
      {busy ? 'Saving…' : children}
    </button>
  );
}

export function Txt({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="block text-xs text-muted">
      {label}
      <input value={value} onChange={(e) => onChange(e.target.value)} className="mt-0.5 h-11 w-full rounded-xl border border-line bg-white px-3 text-base text-ink" />
    </label>
  );
}

/* ------------------------------------------------------------------ the forms, one per kind of job */

export type Done = (message: string, next: string[]) => void;
export interface FormProps {
  t: Task;
  w: Work;
  done: Done;
  fail: (m: string) => void;
}

export function useBusy() {
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>, fail: (m: string) => void) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      fail(e instanceof Error ? e.message : 'failed');
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}

export function DispatchForm({ t, w, done, fail }: FormProps) {
  const lots: { id: string; code: string; farmer: string; product: string; kg: number; grade: string; age_days: number }[] = t.data.lots;
  const points = w.locations.filter((l) => l.kind === 'COLLECTION_POINT');
  const dests = w.locations.filter((l) => l.kind !== 'COLLECTION_POINT');
  const [from, setFrom] = useState<string | null>(t.prefill.from_location_id ?? points[0]?.id ?? null);
  const [to, setTo] = useState<string | null>(t.prefill.to_location_id ?? dests[0]?.id ?? null);
  const [sel, setSel] = useState<Set<string>>(new Set(t.prefill.lot_ids?.length ? t.prefill.lot_ids : lots.map((l) => l.id)));
  const [veh, setVeh] = useState(t.prefill.vehicle_no ?? '');
  const [drv, setDrv] = useState(t.prefill.driver_name ?? '');
  const [ph, setPh] = useState(t.prefill.driver_phone ?? '');
  const [day, setDay] = useState(0); // reaches the store: today, tomorrow, in 2 days
  const { busy, run } = useBusy();
  const list = [...lots].sort((a, b) => a.age_days - b.age_days);
  const chosen = lots.filter((l) => sel.has(l.id));
  const total = chosen.reduce((a, l) => a + l.kg, 0);
  const flip = (id: string) => {
    const n = new Set(sel);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    setSel(n);
  };
  const pill = (on: boolean) => `min-h-9 rounded-full border px-3 text-[13px] ${on ? 'border-[#1d1d1f] bg-[#1d1d1f] font-semibold text-white' : 'border-black/10 bg-white/80 text-[#1d1d1f]'}`;
  const field = 'h-11 w-full rounded-xl border border-black/10 bg-white/90 px-3 text-[15px] text-[#1d1d1f] focus:border-[#0a84ff] focus:outline-none';
  return (
    <div className="space-y-4">
      {(points.length > 1 || dests.length > 1) && (
        <div className="flex flex-wrap items-center gap-2">
          {points.length > 1 && points.map((l) => (
            <button key={l.id} type="button" onClick={() => setFrom(l.id)} className={pill(from === l.id)} aria-pressed={from === l.id}>{l.name}</button>
          ))}
          <span className="text-[#86868b]" aria-hidden>→</span>
          {dests.map((l) => (
            <button key={l.id} type="button" onClick={() => setTo(l.id)} className={pill(to === l.id)} aria-pressed={to === l.id}>{l.name}</button>
          ))}
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-black/5 bg-white/80">
        <div className="flex items-center justify-between border-b border-black/5 px-3 py-2 text-[13px]">
          <span className="font-semibold text-[#1d1d1f]">{chosen.length} of {lots.length}</span>
          <button type="button" onClick={() => setSel(chosen.length === lots.length ? new Set() : new Set(lots.map((l) => l.id)))} className="font-semibold text-[#0a66c2]">
            {chosen.length === lots.length ? 'None' : 'All'}
          </button>
        </div>
        <ul className="max-h-60 divide-y divide-black/5 overflow-y-auto">
          {list.map((l) => (
            <li key={l.id}>
              <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3">
                <input type="checkbox" checked={sel.has(l.id)} onChange={() => flip(l.id)} className="h-5 w-5 accent-[#1d1d1f]" />
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={IMG[l.product]} alt="" className="h-6 w-6 rounded-full" />
                <span className="min-w-0 flex-1 truncate text-[14px] text-[#1d1d1f]">{l.farmer}</span>
                <span className="text-[12px] text-[#86868b]">{ago(l.age_days)}</span>
                <span className="w-16 text-right text-[14px] font-medium tabular-nums text-[#1d1d1f]">{kg(l.kg)}</span>
              </label>
            </li>
          ))}
        </ul>
      </div>

      <div className="grid gap-2 sm:grid-cols-3">
        <input value={veh} onChange={(e) => setVeh(e.target.value.slice(0, 32))} placeholder="Vehicle no." aria-label="Vehicle number" className={field} />
        <input value={drv} onChange={(e) => setDrv(e.target.value.slice(0, 80))} placeholder="Driver" aria-label="Driver" className={field} />
        <input value={ph} inputMode="tel" onChange={(e) => setPh(e.target.value.replace(/[^0-9+]/g, '').slice(0, 16))} placeholder="Driver phone" aria-label="Driver phone" className={field} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-1 text-[13px] text-[#6e6e73]">Reaches the store</span>
        {['Today', 'Tomorrow', 'In 2 days'].map((l, i) => (
          <button key={l} type="button" onClick={() => setDay(i)} className={pill(day === i)} aria-pressed={day === i}>{l}</button>
        ))}
      </div>

      <Go
        busy={busy}
        disabled={!from || !to || chosen.length === 0}
        onClick={() =>
          run(async () => {
            const at = new Date();
            at.setDate(at.getDate() + day);
            if (day > 0) at.setHours(12, 0, 0, 0);
            const r = await post('/api/procurement/transfers', {
              client_ref: ref(),
              from_location_id: from,
              to_location_id: to,
              vehicle_no: veh || null,
              driver_name: drv || null,
              driver_phone: ph || null,
              expected_at: at.toISOString(),
              items: chosen.map((l) => ({ lot_id: l.id, keep_separate: false })),
            });
            done(`${r.code} is on the road · ${chosen.length} deliveries, ${kg(total)}. The store receives it next.`, [r.code]);
          }, fail)
        }
      >
        Send {chosen.length} · {kg(total, 0)}
      </Go>
    </div>
  );
}

export function ReceiveForm({ t, done, fail }: FormProps) {
  const items: { lot_id: string; code: string; product: string; farmer: string; sent_kg: number }[] = t.data.items;
  const [wt, setWt] = useState<Record<string, number>>(t.prefill.weights);
  const [places, setPlaces] = useState<Record<string, string>>(t.prefill.places ?? {});
  const groups: PlaceGroup[] = t.data.groups ?? [];
  const placesOk = !t.data.needs_place || groups.every((g) => places[g.key]);
  const [by, setBy] = useState('');
  const [edit, setEdit] = useState(false);
  const { busy, run } = useBusy();
  const sent = items.reduce((a, i) => a + i.sent_kg, 0);
  const got = items.reduce((a, i) => a + (wt[i.lot_id] ?? 0), 0);
  return (
    <>
      <div className="flex items-baseline justify-between rounded-xl bg-white px-3 py-2 text-sm">
        <span>
          Sent <b className="tabular">{kg(sent)}</b> · arrived <b className="tabular">{kg(got)}</b>
        </span>
        <span className={`tabular ${sent - got > 0.05 ? 'text-honey' : 'text-leaf'}`}>{sent - got > 0.05 ? `${kg(sent - got)} less` : 'all arrived'}</span>
      </div>
      <button type="button" onClick={() => setEdit(!edit)} className="mt-2 text-sm text-gold-deep underline">
        {edit ? 'Hide weights' : `Change a weight (${items.length} deliveries)`}
      </button>
      {edit && (
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {items.map((i) => (
            <Stepper key={i.lot_id} label={`${i.farmer} · ${(PNAME[i.product] ?? i.product)} · sent ${i.sent_kg}`} value={wt[i.lot_id]} step={0.5} max={i.sent_kg * 1.05} onChange={(v) => setWt({ ...wt, [i.lot_id]: v })} unit="kg" />
          ))}
        </div>
      )}
      {t.data.needs_place && (
        <div className="mt-3 space-y-2">
          <div className="text-xs text-muted">Put it in the store (filled with the best free places)</div>
          {groups.map((g) => (
            <div key={g.key}>
              <div className="mb-1 text-sm text-ink">
                {(PNAME[g.product] ?? g.product)}
                {g.kind === 'MICRO' ? ' micro-lot' : ''} <span className="text-muted">· about {kg(g.kg)}</span>
              </div>
              <PlaceChips options={g.options} value={places[g.key] ?? null} onChange={(v) => setPlaces({ ...places, [g.key]: v })} />
            </div>
          ))}
        </div>
      )}
      <div className="mt-3">
        <Txt label="Received by" value={by} onChange={setBy} />
      </div>
      <Go
        busy={busy}
        disabled={!placesOk}
        onClick={() =>
          run(async () => {
            const r = await post(`/api/procurement/transfers/${t.data.id}/receive`, {
              received_by: by || null,
              places: t.data.needs_place ? places : null,
              items: items.map((i) => ({ lot_id: i.lot_id, received_kg: wt[i.lot_id] ?? i.sent_kg })),
            });
            const bs: { code: string; product: string; kg: number; place?: string | null }[] = r.batches ?? [];
            done(`${r.code} received: ${kg(r.received_kg)} into ${bs.map((b) => `${b.code}${b.place ? ` in ${b.place}` : ''}`).join(', ')}.`, bs.map((b) => b.code));
          }, fail)
        }
      >
        Receive {kg(got)}
      </Go>
    </>
  );
}

export interface PlaceOpt {
  id: string;
  code: string;
  label: string;
  free_kg: number | null;
  used_kg: number;
  fits: boolean;
}
export interface PlaceGroup {
  key: string;
  product: string;
  kind: string;
  kg: number;
  options: PlaceOpt[];
}

/** Store places as tap targets: best free places first */
export function PlaceChips({ options, value, onChange }: { options: PlaceOpt[]; value: string | null; onChange: (v: string) => void }) {
  if (!options.length) return <p className="text-sm text-cherry">No store places set up yet: add them in Central store → Layout.</p>;
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          onClick={() => onChange(o.id)}
          aria-pressed={value === o.id}
          className={`min-h-11 rounded-xl border px-3 text-left text-sm ${value === o.id ? 'border-roast bg-roast text-white' : o.fits ? 'border-line bg-white text-ink' : 'border-honey/40 bg-honey-soft text-honey'}`}
        >
          <span className="block font-semibold">{o.code}</span>
          <span className={`block text-[11px] ${value === o.id ? 'text-white/80' : 'text-muted'}`}>
            {o.free_kg != null ? `${o.free_kg} kg free` : 'open floor'}
            {o.used_kg > 0 ? ` · has ${o.used_kg}` : ' · empty'}
          </span>
        </button>
      ))}
    </div>
  );
}

export function PutAwayForm({ t, done, fail }: FormProps) {
  const [pos, setPos] = useState<string | null>(t.prefill.position_id);
  const [by, setBy] = useState('');
  const { busy, run } = useBusy();
  const opts: PlaceOpt[] = t.data.options ?? [];
  const chosen = opts.find((o) => o.id === pos);
  return (
    <>
      <p className="mb-2 text-xs text-muted">Coffee only moves on from a store place. Pick where it is stored (best free places first).</p>
      <PlaceChips options={opts} value={pos} onChange={setPos} />
      {chosen && !chosen.fits && <p className="mt-2 text-xs text-honey">Only {chosen.free_kg} kg free in {chosen.code}.</p>}
      <div className="mt-3 max-w-xs">
        <Txt label="Put away by" value={by} onChange={setBy} />
      </div>
      <Go
        busy={busy}
        disabled={!pos}
        onClick={() =>
          run(async () => {
            await post(`/api/procurement/store/batches/${t.codes[0]}/put-away`, { client_ref: ref(), position_id: pos, recorded_by: by || null });
            done(`${t.codes[0]} is in ${chosen?.code ?? 'the store'}.`, [t.codes[0]]);
          }, fail)
        }
      >
        Place it in {chosen?.code ?? '…'}
      </Go>
    </>
  );
}

export function MillStartForm({ t, done, fail }: FormProps) {
  const [method, setMethod] = useState<string | null>(t.prefill.method);
  const [amount, setAmount] = useState<number>(t.prefill.kg);
  const { busy, run } = useBusy();
  const max = t.data.max_kg as number;
  const wet = t.prefill.kind === 'WET';
  return (
    <>
      {wet && <Chips label="Process" options={METHODS.filter(([k]) => !t.data.methods || (t.data.methods as string[]).includes(k))} value={method} onChange={setMethod} />}
      <div className="mt-3 grid grid-cols-[1fr_auto] items-end gap-2">
        <Stepper big label="Kilograms to mill" value={amount} step={1} max={max} min={0.1} unit="kg" onChange={setAmount} />
        <div className="flex gap-1">
          {[
            [max, 'All'],
            [r1(max / 2), 'Half'],
          ].map(([v, l]) => (
            <button key={l as string} type="button" onClick={() => setAmount(v as number)} className="h-14 rounded-xl border border-line bg-white px-3 text-sm">
              {l}
            </button>
          ))}
        </div>
      </div>
      <p className="mt-2 text-xs text-muted">
        {wet ? 'Pulping and fermentation, then drying.' : 'Next: weigh it and take 3 moisture readings. At 11 % or below it is hulled; above, it dries first.'}
      </p>
      <Go
        busy={busy}
        disabled={wet && !method}
        onClick={() =>
          run(async () => {
            // the store hands it over; milling starts once the mill has received it
            const r = await post('/api/procurement/milling/runs', { client_ref: ref(), kind: t.prefill.kind, method: wet ? method : null, inputs: [{ batch_code: t.codes[0], kg: amount }], handover: true });
            done(`${r.code}: ${kg(amount)} sent to the mill. The mill receives it next.`, [r.code]);
          }, fail)
        }
      >
        {t.action} · {kg(amount)}
      </Go>
    </>
  );
}

export function ProcessForm({ t, done, fail }: FormProps) {
  const [h, setH] = useState<number>(t.prefill.fermentation_hours);
  const { busy, run } = useBusy();
  return (
    <>
      <Chips label="Fermentation hours" options={[12, 24, 36, 48, 72].map((x) => [x, `${x} h`] as [number, string])} value={h} onChange={setH} />
      <div className="mt-2 w-48">
        <Stepper value={h} step={1} max={500} unit="h" onChange={setH} />
      </div>
      <Go
        busy={busy}
        onClick={() =>
          run(async () => {
            await post(`/api/procurement/milling/runs/${t.data.run}/process`, { fermentation_hours: h });
            done(`${t.data.run} is drying now.`, [t.data.run]);
          }, fail)
        }
      >
        Fermentation done · start drying
      </Go>
    </>
  );
}

export function CheckForm({ t, done, fail }: FormProps) {
  const [rd, setRd] = useState<number[]>(t.prefill.readings);
  const [w, setW] = useState<number | null>(t.prefill.kg);
  const { busy, run } = useBusy();
  const avg = r1(rd.reduce((a, b) => a + b, 0) / rd.length);
  const ok = avg <= (t.data.target as number);
  return (
    <>
      {t.data.first && (
        <div className="mb-3 max-w-xs">
          <Stepper big label="Weight on the scale" value={w} step={0.5} max={(t.data.input_kg as number) * 1.03} unit="kg" onChange={setW} />
        </div>
      )}
      <div className="text-xs text-muted">Moisture from 3 different bags</div>
      <div className="mt-1 grid grid-cols-3 gap-2">
        {rd.map((v, i) => (
          <Stepper key={i} value={v} step={0.1} min={5} max={70} unit="%" onChange={(x) => setRd(rd.map((y, j) => (j === i ? x : y)))} />
        ))}
      </div>
      <div className={`mt-3 rounded-xl px-3 py-2 text-sm font-semibold ${ok ? 'bg-leaf-soft text-leaf' : 'bg-honey-soft text-honey'}`}>
        Average {avg} % — {ok ? (t.data.kind === 'DRY' ? 'ready to hull' : 'dry enough for the store') : `too wet, keep drying to ${t.data.target} %`}
      </div>
      <Go
        busy={busy}
        onClick={() =>
          run(async () => {
            const r = await post(`/api/procurement/milling/runs/${t.data.run}/check`, { client_ref: ref(), readings: rd, kg: t.data.first ? w : null });
            done(`${t.data.run}: ${r.decision}.`, [t.data.run]);
          }, fail)
        }
      >
        Save moisture {avg} %
      </Go>
    </>
  );
}

export function FinishForm({ t, done, fail }: FormProps) {
  const [out, setOut] = useState<Record<string, number>>(t.prefill.outputs);
  const { busy, run } = useBusy();
  const base = t.data.base_kg as number;
  const total = Object.values(out).reduce((a, b) => a + (b || 0), 0);
  const saleable = Object.entries(out)
    .filter(([g]) => !['HUSK', 'PULP', 'REJECT'].includes(g))
    .reduce((a, [, v]) => a + (v || 0), 0);
  return (
    <>
      <p className="text-xs text-muted">
        Filled from {t.data.learned ? 'your earlier runs of this kind' : 'typical yields'} for {kg(base)} in. Put each pile on the scale and correct the number.
      </p>
      <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
        {Object.keys(GRADE).filter((g) => g in out).map((g) => (
          <Stepper key={g} label={GRADE[g] ?? g} value={out[g]} step={0.5} unit="kg" onChange={(v) => setOut({ ...out, [g]: v })} />
        ))}
      </div>
      <div className="mt-3 flex flex-wrap justify-between gap-2 rounded-xl bg-white px-3 py-2 text-sm">
        <span>
          Coffee out <b className="tabular">{kg(saleable)}</b> · yield <b className="tabular">{base ? r1((saleable / base) * 100) : 0} %</b>
        </span>
        <span className={`tabular ${total > base * 1.02 ? 'text-cherry' : 'text-muted'}`}>
          weighed {kg(total)} of {kg(base)}
        </span>
      </div>
      <Go
        busy={busy}
        disabled={total <= 0 || total > base * 1.02}
        onClick={() =>
          run(async () => {
            const r = await post(`/api/procurement/milling/runs/${t.data.run}/finish`, {
              client_ref: ref(),
              outputs: Object.entries(out)
                .filter(([, v]) => v > 0)
                .map(([grade, v]) => ({ grade, kg: v })),
            });
            const bs: { code: string; product: string; kg: number }[] = r.batches ?? [];
            done(`${t.data.run} finished: ${kg(r.output_kg)} out (${r.yield_pct} % yield) into ${bs.length} batches.`, bs.map((b) => b.code));
          }, fail)
        }
      >
        Finish · {kg(saleable)} to the store
      </Go>
    </>
  );
}

export function RoastForm({ t, done, fail }: FormProps) {
  const max = t.data.max_kg as number;
  const lossBy = t.data.loss_by_level as Record<string, number>;
  const [green, setGreen] = useState<number>(t.prefill.kg);
  const [level, setLevel] = useState<string>(t.prefill.level);
  const [out, setOut] = useState<number>(r1(t.prefill.kg * (1 - t.prefill.loss_pct / 100), 2));
  const [op, setOp] = useState<string>(t.prefill.operator ?? '');
  const { busy, run } = useBusy();
  const refill = (g: number, l: string) => setOut(r1(g * (1 - (lossBy[l] ?? 15) / 100), 2));
  return (
    <>
      <Chips
        label="Roast level"
        options={LEVELS}
        value={level}
        onChange={(l) => {
          setLevel(l);
          refill(green, l);
        }}
      />
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Stepper
          big
          label="Green in"
          value={green}
          step={0.1}
          min={0.1}
          max={max}
          digits={2}
          unit="kg"
          onChange={(v) => {
            setGreen(v);
            refill(v, level);
          }}
        />
        <Stepper big label="Roasted out" value={out} step={0.01} min={0.05} max={green - 0.01} digits={2} unit="kg" onChange={setOut} />
      </div>
      <p className="mt-1 text-xs text-muted">
        Loss {green ? r1(((green - out) / green) * 100) : 0} % (usual for {LEVELS.find((x) => x[0] === level)?.[1].toLowerCase()}: {lossBy[level]} %). Weigh the roasted coffee and correct it.
      </p>
      <div className="mt-3 max-w-xs">
        <Txt label="Roasted by" value={op} onChange={setOp} />
      </div>
      <p className="mt-2 text-xs text-muted">
        Roasting with the ESP32 roaster? <Link href="/roasting/live" className="text-gold-deep underline">Live roast</Link> saves the full curve.
      </p>
      <Go
        busy={busy}
        disabled={out >= green}
        onClick={() =>
          run(async () => {
            const r = await post('/api/procurement/roasting/roasts', { client_ref: ref(), inputs: [{ batch_code: t.codes[0], kg: green }], level, roasted_kg: out, operator: op || null });
            done(`${r.code}: ${kg(r.roasted_kg, 2)} roasted into ${r.batch}, resting 5 days.`, [r.batch]);
          }, fail)
        }
      >
        Save roast · {kg(green, 2)} → {kg(out, 2)}
      </Go>
    </>
  );
}

export function SampleForm({ t, done, fail }: FormProps) {
  const [g, setG] = useState<number>(t.prefill.grams);
  const [to, setTo] = useState<string>(t.prefill.sent_to ?? '');
  const { busy, run } = useBusy();
  return (
    <>
      {t.data.resting && <p className="mb-2 rounded-xl bg-honey-soft px-3 py-2 text-sm text-honey">Still resting until {new Date(t.data.until).toLocaleString('en-GB', { timeZone: 'Asia/Kathmandu', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}. Cupping is usually after the rest.</p>}
      <Chips label="Sample size" options={[100, 150, 250].map((x) => [x, `${x} g`] as [number, string])} value={g} onChange={setG} />
      <div className="mt-3 max-w-sm">
        <Txt label="To (QC grader)" value={to} onChange={setTo} />
      </div>
      <Go
        busy={busy}
        onClick={() =>
          run(async () => {
            const r = await post('/api/procurement/cupping/samples', { client_ref: ref(), batch_code: t.codes[0], grams: g, sent_to: to || null });
            done(`${r.code}: ${g} g sent${to ? ` to ${to}` : ''}. Cupping session and score sheets are in Cupping.`, [r.code]);
          }, fail)
        }
      >
        Send {g} g sample
      </Go>
    </>
  );
}

export function FinalForm({ t, done, fail }: FormProps) {
  const [score, setScore] = useState<number | null>(t.prefill.final_score);
  const [ok, setOk] = useState<boolean>(t.prefill.approved);
  const [use, setUse] = useState<string>(t.prefill.use);
  const [by, setBy] = useState('');
  const { busy, run } = useBusy();
  const has = t.data.grader != null || t.data.class_avg != null;
  return (
    <>
      <div className="flex flex-wrap gap-2 text-sm">
        <span className="rounded-xl bg-white px-3 py-2">Grader {t.data.grader != null ? <b>{r1(t.data.grader, 2)}</b> : <span className="text-muted">not scored yet</span>}</span>
        <span className="rounded-xl bg-white px-3 py-2">
          Class {t.data.class_avg != null ? <b>{r1(t.data.class_avg, 2)}</b> : <span className="text-muted">no sheets</span>}
          {t.data.cuppers ? <span className="text-muted"> · {t.data.cuppers} cuppers</span> : null}
        </span>
        <Link href="/roasting/cupping" className="rounded-xl border border-line bg-white px-3 py-2 text-gold-deep">
          {t.data.session ? `Open session ${t.data.session}` : 'Open Cupping to start a session'} →
        </Link>
      </div>
      {!has && <p className="mt-2 text-xs text-muted">No score sheets yet. The grader and the class score in Cupping; you can also type the final score here.</p>}
      <div className="mt-3 grid gap-3 sm:grid-cols-[220px_1fr]">
        <Stepper
          big
          label="Final score"
          value={score}
          step={0.25}
          min={60}
          max={100}
          digits={2}
          onChange={(v) => {
            setScore(v);
            setOk(v >= 80);
          }}
        />
        <div>
          <div className="mb-1 text-xs text-muted">Decision</div>
          <div className="flex gap-1.5">
            <button type="button" onClick={() => setOk(true)} aria-pressed={ok} className={`min-h-14 flex-1 rounded-xl border text-sm font-semibold ${ok ? 'border-leaf bg-leaf text-white' : 'border-line bg-white'}`}>
              Approve for packing
            </button>
            <button type="button" onClick={() => setOk(false)} aria-pressed={!ok} className={`min-h-14 flex-1 rounded-xl border text-sm font-semibold ${!ok ? 'border-cherry bg-cherry text-white' : 'border-line bg-white'}`}>
              Not approved
            </button>
          </div>
        </div>
      </div>
      <div className="mt-3">
        <Chips label="Best used for" options={USES} value={use} onChange={setUse} />
      </div>
      {t.prefill.notes?.length > 0 && <p className="mt-2 text-xs text-muted">Grader&apos;s notes: {t.prefill.notes.join(', ')}</p>}
      <div className="mt-3 max-w-xs">
        <Txt label="Decided by" value={by} onChange={setBy} />
      </div>
      <Go
        busy={busy}
        disabled={score == null}
        onClick={() =>
          run(async () => {
            const r = await post(`/api/procurement/cupping/samples/${t.codes[0]}/final`, {
              session_code: t.data.session ?? null,
              final_score: score,
              notes: t.prefill.notes ?? [],
              recommended_use: use,
              approved: ok,
              decided_by: by || null,
            });
            done(
              `${t.codes[1]} scored ${score}${ok ? ', approved' : ', not approved'}.` +
                (r.pending_approval ? ` It is released for packing when an admin approves it (${r.pending_approval}).` : ''),
              [t.codes[1]],
            );
          }, fail)
        }
      >
        Save result {score ?? ''}
      </Go>
    </>
  );
}

export function PackForm({ t, w, done, fail }: FormProps) {
  const skus: Sku[] = t.data.skus ?? w.skus;
  const [lines, setLines] = useState<Record<string, number>>(Object.fromEntries(skus.map((s) => [s.code, t.prefill.lines?.[s.code] ?? 0])));
  const [grind, setGrind] = useState<string>(t.prefill.grind);
  const [op, setOp] = useState('');
  const { busy, run } = useBusy();
  const max = t.data.max_kg as number;
  const need = skus.reduce((a, s) => a + (lines[s.code] || 0) * s.grams, 0) / 1000;
  // what has to be ground before packing: drip bags always filter grind, bags in the grind chosen
  const dripKg = skus.filter((s) => s.kind === 'DRIP').reduce((a, s) => a + (lines[s.code] || 0) * s.grams, 0) / 1000;
  const bagKg = need - dripKg;
  const grindJobs: [string, number][] = [
    ...(dripKg > 0 ? [[`Filter grind for drip bags`, dripKg] as [string, number]] : []),
    ...(bagKg > 0 && grind !== 'WHOLE' ? [[`${GRINDS.find(([v]) => v === grind)?.[1] ?? grind} grind for bags`, bagKg] as [string, number]] : []),
  ];
  const [ground, setGround] = useState(false);
  const key = grindJobs.map(([l, k]) => `${l}${k}`).join('|');
  useEffect(() => setGround(false), [key]);
  return (
    <>
      <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">1 · What to pack</div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {skus.map((s) => (
          <Stepper key={s.code} label={s.name} value={lines[s.code]} step={1} digits={0} onChange={(v) => setLines({ ...lines, [s.code]: v })} />
        ))}
      </div>
      <div className="mt-3">
        <Chips label="Grind for bags (drip bags are always filter)" options={GRINDS} value={grind} onChange={setGrind} />
      </div>
      <div className={`mt-3 rounded-xl px-3 py-2 text-sm ${need > max ? 'bg-cherry-soft text-cherry' : 'bg-white'}`}>
        Uses <b className="tabular">{kg(need, 2)}</b> of {kg(max, 2)} · {need > max ? 'more than there is' : `${kg(max - need, 2)} stays in the store`}
      </div>
      <div className="mb-2 mt-4 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">2 · Grind</div>
      {grindJobs.length ? (
        <div className={`rounded-xl border px-3 py-3 ${ground ? 'border-leaf/40 bg-leaf-soft' : 'border-gold/40 bg-white'}`}>
          <ul className="space-y-1 text-sm text-ink">
            {grindJobs.map(([l, k]) => (
              <li key={l}>
                ⚙ {l}: <b className="tabular">{kg(k, 2)}</b>
              </li>
            ))}
          </ul>
          <label className="mt-2 flex min-h-11 items-center gap-3 text-sm font-semibold text-ink">
            <input type="checkbox" checked={ground} onChange={(e) => setGround(e.target.checked)} className="h-5 w-5" /> Ground and checked: ready to pack
          </label>
        </div>
      ) : (
        <p className="rounded-xl bg-white px-3 py-2 text-sm text-muted">Whole bean: nothing to grind.</p>
      )}
      <div className="mb-1 mt-4 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">3 · Pack and label</div>
      <div className="mt-3 max-w-xs">
        <Txt label="Packed by" value={op} onChange={setOp} />
      </div>
      <Go
        busy={busy}
        disabled={need <= 0 || need > max || (grindJobs.length > 0 && !ground)}
        onClick={() =>
          run(async () => {
            const r = await post('/api/procurement/packing/runs', {
              client_ref: ref(),
              batch_code: t.codes[0],
              operator: op || null,
              lines: skus.filter((s) => lines[s.code] > 0).map((s) => ({ sku: s.code, grind, units: lines[s.code] })),
            });
            done(`${r.code}: ${r.packs.map((p: { units: number; name: string }) => `${p.units} × ${p.name}`).join(', ')}. Print the labels in Packaging.`, r.packs.map((p: { code: string }) => p.code));
          }, fail)
        }
      >
        Pack {skus.filter((s) => lines[s.code] > 0).map((s) => `${lines[s.code]} × ${s.name}`).join(' + ') || '—'}
      </Go>
    </>
  );
}

/* ------------------------------------------------------------------ store receive, moisture, mill handover */

/** Moisture readings as tap-to-add chips with their average. */
export function Readings({ value, onChange, limits }: { value: number[]; onChange: (v: number[]) => void; limits?: [number, number] }) {
  const [txt, setTxt] = useState('');
  const add = () => {
    const v = parseFloat(txt.replace(',', '.'));
    if (v > 0 && v < 60) {
      onChange([...value, v]);
      setTxt('');
    }
  };
  const avg = value.length ? Math.round((value.reduce((a, x) => a + x, 0) / value.length) * 10) / 10 : null;
  const tone = avg == null || !limits ? 'text-ink' : avg > limits[1] ? 'text-cherry' : avg > limits[0] ? 'text-honey' : 'text-leaf';
  return (
    <div>
      <div className="flex gap-2">
        <input inputMode="decimal" value={txt} onChange={(e) => setTxt(e.target.value.replace(/[^0-9.,]/g, ''))} onKeyDown={(e) => e.key === 'Enter' && add()} placeholder="e.g. 11.8" aria-label="Moisture reading %" className="h-12 min-w-0 flex-1 rounded-xl border border-line bg-white px-3 text-lg text-ink" />
        <button type="button" onClick={add} className="min-h-12 rounded-xl bg-[#1e1d21] px-5 text-sm font-semibold text-white">
          Add
        </button>
      </div>
      {value.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {value.map((v, i) => (
            <button key={i} type="button" onClick={() => onChange(value.filter((_, j) => j !== i))} aria-label={`Remove ${v}`} className="rounded-full bg-line/60 px-3 py-1 text-sm text-ink">
              {v} % ×
            </button>
          ))}
          <span className="ml-1 text-sm text-muted">
            average <b className={`tabular ${tone}`}>{avg} %</b>
            {limits && avg != null && <span className="ml-1">{avg > limits[1] ? '· too wet, re-dry' : avg > limits[0] ? '· getting damp' : '· fine'}</span>}
          </span>
        </div>
      )}
    </div>
  );
}

const STORE_LIMITS: Record<string, [number, number]> = { DRY_CHERRY: [12.5, 14.0], PARCHMENT: [12.5, 13.5], GREEN_BEANS: [12.5, 13.0] };

/** Store receive, in the order the store works: 1 moisture, 2 sacks, 3 free place, 4 place it. */
export function StoreReceiveForm({ t, done, fail }: FormProps) {
  const items: { lot_id: string; code: string; product: string; farmer: string; sent_kg: number }[] = t.data.items;
  const groups: PlaceGroup[] = t.data.groups ?? [];
  const [step, setStep] = useState(0);
  const [wt, setWt] = useState<Record<string, number>>(t.prefill.weights);
  const [moist, setMoist] = useState<Record<string, number[]>>({});
  const [bags, setBags] = useState<Record<string, number>>(() => Object.fromEntries(groups.map((g) => [g.key, Math.max(1, Math.round(g.kg / 50))])));
  const [places, setPlaces] = useState<Record<string, string>>(t.prefill.places ?? {});
  const [by, setBy] = useState('');
  const { busy, run } = useBusy();
  const steps = ['Moisture', 'Sacks', 'Free place', 'Place it'];
  const avg = (l: number[]) => (l.length ? Math.round((l.reduce((a, x) => a + x, 0) / l.length) * 10) / 10 : null);
  const moistOk = items.every((i) => (moist[i.lot_id]?.length ?? 0) >= 1);
  const placesOk = !t.data.needs_place || groups.every((g) => places[g.key]);
  const got = items.reduce((a, i) => a + (wt[i.lot_id] ?? 0), 0);
  const sent = items.reduce((a, i) => a + i.sent_kg, 0);
  const canNext = [moistOk, groups.every((g) => (bags[g.key] ?? 0) > 0), placesOk, true][step];
  return (
    <>
      <ol className="mb-4 grid grid-cols-4 gap-1.5" aria-label="Steps">
        {steps.map((l, i) => (
          <li key={l}>
            <button type="button" onClick={() => i < step && setStep(i)} className="w-full text-left" aria-current={i === step ? 'step' : undefined}>
              <span className={`block h-1.5 rounded-full ${i <= step ? 'bg-[#1e1d21]' : 'bg-line'}`} />
              <span className={`mt-1 block truncate text-[11px] ${i === step ? 'font-semibold text-ink' : 'text-muted'}`}>
                {i + 1}. {l}
              </span>
            </button>
          </li>
        ))}
      </ol>

      {step === 0 && (
        <div className="space-y-4">
          <p className="text-sm text-muted">First check the moisture of what arrived: a reading from a few sacks of each delivery.</p>
          {items.map((i) => (
            <div key={i.lot_id}>
              <div className="mb-1 flex items-baseline justify-between gap-2 text-sm">
                <span className="truncate font-semibold text-ink">
                  {i.farmer} · {(PNAME[i.product] ?? i.product)}
                </span>
                <span className="shrink-0 text-xs text-muted">{i.code}</span>
              </div>
              <Readings value={moist[i.lot_id] ?? []} onChange={(v) => setMoist({ ...moist, [i.lot_id]: v })} limits={STORE_LIMITS[i.product]} />
            </div>
          ))}
        </div>
      )}

      {step === 1 && (
        <div className="space-y-3">
          <p className="text-sm text-muted">Weigh it in and fill the sacks. Change a weight only if it is different from what was sent.</p>
          {items.map((i) => (
            <Stepper key={i.lot_id} label={`${i.farmer} · sent ${kg(i.sent_kg)}`} value={wt[i.lot_id]} step={0.5} max={i.sent_kg * 1.05} onChange={(v) => setWt({ ...wt, [i.lot_id]: v })} unit="kg" />
          ))}
          <div className={`rounded-xl px-3 py-2 text-sm ${sent - got > 0.05 ? 'bg-honey-soft text-honey' : 'bg-white text-ink'}`}>
            Arrived {kg(got)} of {kg(sent)}
            {sent - got > 0.05 ? ` · ${kg(sent - got)} less` : ' · all arrived'}
          </div>
          {groups.map((g) => (
            <Stepper key={g.key} label={`Sacks for ${(PNAME[g.product] ?? g.product)}${g.kind === 'MICRO' ? ' micro-lot' : ''} (about ${kg(g.kg)})`} value={bags[g.key] ?? 1} step={1} min={1} onChange={(v) => setBags({ ...bags, [g.key]: Math.round(v) })} unit="sacks" digits={0} />
          ))}
        </div>
      )}

      {step === 2 && (
        <div className="space-y-4">
          <p className="text-sm text-muted">Free places in the store, best fit first. The bar shows how full each place already is.</p>
          {groups.map((g) => (
            <div key={g.key}>
              <div className="mb-1.5 text-sm font-semibold text-ink">
                {(PNAME[g.product] ?? g.product)}
                {g.kind === 'MICRO' ? ' micro-lot' : ''} <span className="font-normal text-muted">· {kg(g.kg)} · {bags[g.key]} sacks</span>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {g.options.slice(0, 9).map((o) => {
                  const cap = (o.free_kg ?? 0) + o.used_kg;
                  const pct = cap ? Math.round((o.used_kg / cap) * 100) : 0;
                  const on = places[g.key] === o.id;
                  return (
                    <button key={o.id} type="button" disabled={!o.fits} onClick={() => setPlaces({ ...places, [g.key]: o.id })} aria-pressed={on} className={`rounded-xl border p-2.5 text-left transition disabled:opacity-40 ${on ? 'border-[#1e1d21] bg-[#1e1d21] text-white' : 'border-line bg-white text-ink'}`}>
                      <span className="block text-sm font-semibold">{o.code}</span>
                      <span className={`mt-1 block h-1.5 overflow-hidden rounded-full ${on ? 'bg-white/25' : 'bg-line'}`}>
                        <span className={`block h-full ${pct > 80 ? 'bg-honey' : on ? 'bg-white' : 'bg-leaf'}`} style={{ width: `${pct}%` }} />
                      </span>
                      <span className={`mt-1 block text-[11px] ${on ? 'text-white/75' : 'text-muted'}`}>{o.free_kg != null ? `${Math.round(o.free_kg)} kg free` : 'open space'}{o.fits ? '' : ' · too small'}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          {!t.data.needs_place && <p className="text-sm text-muted">This store has no places set up: it goes in as it is.</p>}
        </div>
      )}

      {step === 3 && (
        <div className="space-y-2 text-sm">
          {groups.map((g) => {
            const o = g.options.find((x) => x.id === places[g.key]);
            const ms = items.filter((i) => (g.kind === 'MICRO' ? i.lot_id === g.key : i.product === g.product)).flatMap((i) => moist[i.lot_id] ?? []);
            return (
              <div key={g.key} className="flex items-center justify-between gap-3 rounded-xl bg-white px-3 py-2.5">
                <span className="min-w-0">
                  <span className="block font-semibold text-ink">{(PNAME[g.product] ?? g.product)}</span>
                  <span className="block text-xs text-muted">
                    {kg(g.kg)} · {bags[g.key]} sacks · moisture {avg(ms) ?? '—'} %
                  </span>
                </span>
                <span className="shrink-0 rounded-full bg-[#1e1d21] px-3 py-1 text-xs font-semibold text-white">{o?.code ?? 'no place'}</span>
              </div>
            );
          })}
          <div className="pt-1">
            <Txt label="Received by" value={by} onChange={setBy} />
          </div>
        </div>
      )}

      {step < 3 ? (
        <Go disabled={!canNext} onClick={() => setStep(step + 1)}>
          Next: {steps[step + 1]}
        </Go>
      ) : (
        <Go
          busy={busy}
          disabled={!placesOk || !moistOk}
          onClick={() =>
            run(async () => {
              const r = await post(`/api/procurement/transfers/${t.data.id}/receive`, {
                received_by: by || null,
                places: t.data.needs_place ? places : null,
                bags,
                items: items.map((i) => ({ lot_id: i.lot_id, received_kg: wt[i.lot_id] ?? i.sent_kg, moisture_readings: moist[i.lot_id] ?? null })),
              });
              const bs: { code: string; place?: string | null }[] = r.batches ?? [];
              done(`${r.code} received: ${kg(r.received_kg)} into ${bs.map((b) => `${b.code}${b.place ? ` in ${b.place}` : ''}`).join(', ')}.`, bs.map((b) => b.code));
            }, fail)
          }
        >
          Place in the store · {kg(got)}
        </Go>
      )}
    </>
  );
}

/** A moisture check on a stored batch, and how often the store checks. */
export function MoistureCheckForm({ t, done, fail }: FormProps) {
  const [list, setList] = useState<number[]>([]);
  const [by, setBy] = useState('');
  const [every, setEvery] = useState<number>(t.data.every_days ?? 14);
  const { busy, run } = useBusy();
  const lim = t.data.limits as [number, number] | undefined;
  const setSchedule = async (d: number) => {
    setEvery(d);
    try {
      const r = await fetch('/api/procurement/store/moisture-schedule', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ days: d }) });
      if (!r.ok) throw new Error('Could not save the schedule');
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Could not save the schedule');
    }
  };
  return (
    <>
      <p className="mb-2 text-sm text-muted">Take readings from different sacks.{lim ? ` Fine up to ${lim[0]} %, re-dry above ${lim[1]} %.` : ''}</p>
      <Readings value={list} onChange={setList} limits={lim} />
      <div className="mt-3">
        <Txt label="Checked by" value={by} onChange={setBy} />
      </div>
      <Go
        busy={busy}
        disabled={!list.length}
        onClick={() =>
          run(async () => {
            const r = await post<{ moisture_pct: number; flag: string | null }>(`/api/procurement/store/batches/${t.codes[0]}/moisture`, { client_ref: ref(), readings: list, recorded_by: by || null });
            done(`${t.codes[0]}: ${r.moisture_pct} % moisture${r.flag === 'REDRY' ? ', re-dry it' : r.flag === 'WATCH' ? ', keep an eye on it' : ', fine'}.`, []);
          }, fail)
        }
      >
        Save {list.length || ''} reading{list.length === 1 ? '' : 's'}
      </Go>
      <div className="mt-4 rounded-xl bg-white px-3 py-3">
        <div className="text-xs font-semibold text-ink">Check every stored batch</div>
        <div className="mt-2 grid grid-cols-4 gap-1.5" role="radiogroup" aria-label="Moisture check schedule">
          {[
            [7, 'Weekly'],
            [14, '2 weeks'],
            [30, 'Monthly'],
            [90, '3 months'],
          ].map(([d, l]) => (
            <button key={d} type="button" role="radio" aria-checked={every === d} onClick={() => setSchedule(d as number)} className={`min-h-10 rounded-lg text-xs font-semibold ${every === d ? 'bg-[#1e1d21] text-white' : 'bg-line/60 text-ink'}`}>
              {l}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

/** The mill confirms what the store sent, then milling starts. */
export function MillReceiveForm({ t, done, fail }: FormProps) {
  const [got, setGot] = useState<number>(t.prefill.received_kg ?? t.data.sent_kg);
  const [by, setBy] = useState('');
  const { busy, run } = useBusy();
  const sent = t.data.sent_kg as number;
  const diff = Math.round((sent - got) * 100) / 100;
  return (
    <>
      <p className="mb-3 text-sm text-muted">The store sent {kg(sent)}. Weigh what reached the mill.</p>
      <Stepper label="Received at the mill" value={got} step={0.5} min={0} max={sent * 1.02} onChange={setGot} unit="kg" big />
      <div className={`mt-2 rounded-xl px-3 py-2 text-sm ${Math.abs(diff) > sent * 0.01 ? 'bg-honey-soft text-honey' : 'bg-white text-ink'}`}>
        {Math.abs(diff) < 0.01 ? 'Same as sent' : `${kg(Math.abs(diff))} ${diff > 0 ? 'less' : 'more'} than sent`}
        {Math.abs(diff) > sent * 0.01 ? ' · noted for the manager' : ''}
      </div>
      <div className="mt-3">
        <Txt label="Received by" value={by} onChange={setBy} />
      </div>
      <Go
        busy={busy}
        disabled={got <= 0}
        onClick={() =>
          run(async () => {
            const r = await post(`/api/procurement/milling/runs/${t.codes[0]}/receive`, { received_kg: got, received_by: by || null });
            done(`${r.code} received at the mill: ${kg(r.received_kg)}. ${t.data.kind === 'DRY' ? 'Next: moisture check before hulling.' : 'Next: pulping and fermentation.'}`, [r.code]);
          }, fail)
        }
      >
        Receive {kg(got)}
      </Go>
    </>
  );
}

export const FORMS: Partial<Record<Task['type'], (p: FormProps) => JSX.Element>> = {
  dispatch: DispatchForm,
  receive: StoreReceiveForm,
  mill_receive: MillReceiveForm,
  moisture: MoistureCheckForm,
  put_away: PutAwayForm,
  mill_start: MillStartForm,
  process: ProcessForm,
  check: CheckForm,
  finish: FinishForm,
  roast: RoastForm,
  sample: SampleForm,
  final: FinalForm,
  pack: PackForm,
};
