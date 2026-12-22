'use client';

/**
 * Workspace: every open job along the chain, one under the other, with the form already filled.
 * Check it, change a number with − / + if needed, press the button. The coffee then moves to its
 * next step, and the workspace opens that next job by itself (follow the coffee).
 */
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

type Stage = 'intake' | 'transit' | 'store' | 'raw' | 'wet' | 'dry' | 'green' | 'rest' | 'cupping' | 'ready' | 'packed';
interface Task {
  id: string;
  type: 'dispatch' | 'receive' | 'put_away' | 'mill_start' | 'process' | 'check' | 'finish' | 'roast' | 'sample' | 'final' | 'pack' | 'wait' | 'rejected';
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
interface Loc {
  id: string;
  name: string;
  kind: string;
}
interface Sku {
  code: string;
  name: string;
  grams: number;
  kind: string;
}
interface Work {
  as_of: string;
  tasks: Task[];
  counts: Record<string, number>;
  locations: Loc[];
  skus: Sku[];
  stages: { key: Stage; title: string }[];
}

const IMG: Record<string, string> = {
  RED_CHERRY: '/products/red-cherry.png',
  DRY_CHERRY: '/products/dry-cherry.png',
  PARCHMENT: '/products/parchment.png',
  GREEN_BEANS: '/products/green-bean.png',
  ROASTED_BEANS: '/products/roasted-bean.png',
};
const PNAME: Record<string, string> = {
  RED_CHERRY: 'Red cherry',
  DRY_CHERRY: 'Dry cherry',
  PARCHMENT: 'Parchment',
  GREEN_BEANS: 'Green beans',
  ROASTED_BEANS: 'Roasted',
};
const GRADE: Record<string, string> = {
  SCREEN_18: 'Screen 18+',
  SCREEN_16: 'Screen 16–17',
  SCREEN_14: 'Screen 14–15',
  SCREEN_LOW: 'Below 14',
  REJECT: 'Rejects',
  HUSK: 'Husk',
  PARCHMENT: 'Parchment',
  DRY_CHERRY: 'Dry cherry',
  PULP: 'Pulp',
};
const LEVELS: [string, string][] = [
  ['LIGHT', 'Light'],
  ['MEDIUM_LIGHT', 'Medium-light'],
  ['MEDIUM', 'Medium'],
  ['MEDIUM_DARK', 'Medium-dark'],
  ['DARK', 'Dark'],
];
const METHODS: [string, string][] = [
  ['WASHED', 'Washed'],
  ['NATURAL', 'Natural'],
  ['HONEY', 'Honey'],
  ['ANAEROBIC', 'Anaerobic'],
];
const USES: [string, string][] = [
  ['FILTER', 'Filter'],
  ['ESPRESSO', 'Espresso'],
  ['OMNI', 'Filter & espresso'],
  ['DRIP_BAG', 'Drip bags'],
  ['BLEND', 'Blend'],
];
const GRINDS: [string, string][] = [
  ['WHOLE', 'Whole bean'],
  ['FILTER', 'Filter'],
  ['ESPRESSO', 'Espresso'],
  ['FRENCH_PRESS', 'French press'],
];
const STEP_NO: Record<Stage, string> = { intake: '01', transit: '02', store: '03', raw: '04', wet: '05', dry: '06', green: '07', rest: '08', cupping: '09', ready: '10', packed: '11' };

const r1 = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;
const kg = (n: number | null | undefined, d = 1) => (n == null ? '–' : `${n.toLocaleString('en-IN', { maximumFractionDigits: d })} kg`);
const ago = (d: number | null) => (d == null ? '' : d < 1 ? `${Math.max(1, Math.round(d * 24))} h ago` : `${Math.round(d)} d ago`);
const ref = () => `ws-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

async function post<T = any>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(typeof d.detail === 'string' ? d.detail : Array.isArray(d.detail) ? d.detail[0]?.msg ?? `HTTP ${r.status}` : `HTTP ${r.status}`);
  return d as T;
}

/* ------------------------------------------------------------------ small controls */

function Stepper({ value, onChange, step = 1, min = 0, max, unit, label, digits = 1, big }: {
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
function Chips<T extends string | number>({ options, value, onChange, label }: { options: [T, string][]; value: T | null; onChange: (v: any) => void; label?: string }) {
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

function Go({ children, disabled, onClick, busy }: { children: ReactNode; disabled?: boolean; onClick: () => void; busy?: boolean }) {
  return (
    <button type="button" disabled={disabled || busy} onClick={onClick} className="gold-fill mt-4 min-h-14 w-full rounded-2xl text-base font-semibold disabled:opacity-40">
      {busy ? 'Saving…' : children}
    </button>
  );
}

function Txt({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="block text-xs text-muted">
      {label}
      <input value={value} onChange={(e) => onChange(e.target.value)} className="mt-0.5 h-11 w-full rounded-xl border border-line bg-white px-3 text-base text-ink" />
    </label>
  );
}

/* ------------------------------------------------------------------ the forms, one per kind of job */

type Done = (message: string, next: string[]) => void;
interface FormProps {
  t: Task;
  w: Work;
  done: Done;
  fail: (m: string) => void;
}

function useBusy() {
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

function DispatchForm({ t, w, done, fail }: FormProps) {
  const lots: { id: string; code: string; farmer: string; product: string; kg: number; grade: string; age_days: number }[] = t.data.lots;
  const [from, setFrom] = useState<string | null>(t.prefill.from_location_id);
  const [to, setTo] = useState<string | null>(t.prefill.to_location_id);
  const [sel, setSel] = useState<Set<string>>(new Set(t.prefill.lot_ids));
  const [veh, setVeh] = useState(t.prefill.vehicle_no ?? '');
  const [drv, setDrv] = useState(t.prefill.driver_name ?? '');
  const [ph, setPh] = useState(t.prefill.driver_phone ?? '');
  const [show, setShow] = useState<string | null>(null);
  const { busy, run } = useBusy();
  const products = Array.from(new Set(lots.map((l) => l.product)));
  const chosen = lots.filter((l) => sel.has(l.id));
  const toggle = (ids: string[], on: boolean) => {
    const n = new Set(sel);
    ids.forEach((i) => (on ? n.add(i) : n.delete(i)));
    setSel(n);
  };
  return (
    <>
      <Chips label="From" options={w.locations.filter((l) => l.kind === 'COLLECTION_POINT').map((l) => [l.id, l.name] as [string, string])} value={from} onChange={setFrom} />
      <div className="mt-3">
        <Chips label="To" options={w.locations.filter((l) => l.kind !== 'COLLECTION_POINT').map((l) => [l.id, l.name] as [string, string])} value={to} onChange={setTo} />
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-xs text-muted">Pick</span>
        <button type="button" onClick={() => setSel(new Set(lots.filter((l) => l.age_days <= 3).map((l) => l.id)))} className="min-h-9 rounded-full border border-line bg-white px-3">
          Last 3 days
        </button>
        <button type="button" onClick={() => setSel(new Set(lots.map((l) => l.id)))} className="min-h-9 rounded-full border border-line bg-white px-3">
          All {lots.length}
        </button>
        <button type="button" onClick={() => setSel(new Set())} className="min-h-9 rounded-full border border-line bg-white px-3">
          None
        </button>
      </div>
      <div className="mt-2 space-y-2">
        {products.map((p) => {
          const ls = lots.filter((l) => l.product === p);
          const on = ls.filter((l) => sel.has(l.id));
          return (
            <div key={p} className="rounded-xl border border-line bg-white">
              <div className="flex items-center gap-2 px-3 py-2">
                <input type="checkbox" checked={on.length === ls.length} ref={(el) => { if (el) el.indeterminate = on.length > 0 && on.length < ls.length; }} onChange={(e) => toggle(ls.map((l) => l.id), e.target.checked)} className="h-5 w-5" />
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={IMG[p]} alt="" className="h-7 w-7 rounded-full" />
                <span className="flex-1 text-sm font-semibold text-ink">
                  {PNAME[p]} <span className="font-normal text-muted">· {on.length} of {ls.length} · {kg(on.reduce((a, l) => a + l.kg, 0))}</span>
                </span>
                <button type="button" onClick={() => setShow(show === p ? null : p)} className="text-xs text-gold-deep underline">
                  {show === p ? 'hide' : 'choose'}
                </button>
              </div>
              {show === p && (
                <ul className="max-h-64 overflow-y-auto border-t border-line text-sm">
                  {ls.map((l) => (
                    <li key={l.id}>
                      <label className="flex items-center gap-2 px-3 py-1.5">
                        <input type="checkbox" checked={sel.has(l.id)} onChange={(e) => toggle([l.id], e.target.checked)} className="h-4 w-4" />
                        <span className="flex-1 truncate">{l.farmer}</span>
                        <span className="tabular text-muted">{kg(l.kg)}</span>
                        <span className="w-14 text-right text-xs text-muted">{ago(l.age_days)}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
      <div className="mt-3 grid gap-2 sm:grid-cols-3">
        <Txt label="Vehicle no." value={veh} onChange={setVeh} />
        <Txt label="Driver" value={drv} onChange={setDrv} />
        <Txt label="Driver phone" value={ph} onChange={setPh} />
      </div>
      <Go
        busy={busy}
        disabled={!from || !to || chosen.length === 0}
        onClick={() =>
          run(async () => {
            const r = await post('/api/procurement/transfers', {
              client_ref: ref(),
              from_location_id: from,
              to_location_id: to,
              vehicle_no: veh || null,
              driver_name: drv || null,
              driver_phone: ph || null,
              items: chosen.map((l) => ({ lot_id: l.id, keep_separate: false })),
            });
            done(`${r.code} is on the road with ${chosen.length} deliveries (${kg(chosen.reduce((a, l) => a + l.kg, 0))}).`, [r.code]);
          }, fail)
        }
      >
        Send {chosen.length} deliveries · {kg(chosen.reduce((a, l) => a + l.kg, 0), 0)}
      </Go>
    </>
  );
}

function ReceiveForm({ t, done, fail }: FormProps) {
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
            <Stepper key={i.lot_id} label={`${i.farmer} · ${PNAME[i.product]} · sent ${i.sent_kg}`} value={wt[i.lot_id]} step={0.5} max={i.sent_kg * 1.05} onChange={(v) => setWt({ ...wt, [i.lot_id]: v })} unit="kg" />
          ))}
        </div>
      )}
      {t.data.needs_place && (
        <div className="mt-3 space-y-2">
          <div className="text-xs text-muted">Put it in the store (filled with the best free places)</div>
          {groups.map((g) => (
            <div key={g.key}>
              <div className="mb-1 text-sm text-ink">
                {PNAME[g.product]}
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

interface PlaceOpt {
  id: string;
  code: string;
  label: string;
  free_kg: number | null;
  used_kg: number;
  fits: boolean;
}
interface PlaceGroup {
  key: string;
  product: string;
  kind: string;
  kg: number;
  options: PlaceOpt[];
}

/** Store places as tap targets: best free places first */
function PlaceChips({ options, value, onChange }: { options: PlaceOpt[]; value: string | null; onChange: (v: string) => void }) {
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

function PutAwayForm({ t, done, fail }: FormProps) {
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

function MillStartForm({ t, done, fail }: FormProps) {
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
            const r = await post('/api/procurement/milling/runs', { client_ref: ref(), kind: t.prefill.kind, method: wet ? method : null, inputs: [{ batch_code: t.codes[0], kg: amount }] });
            done(`${r.code} started with ${kg(amount)}.`, [r.code]);
          }, fail)
        }
      >
        {t.action} · {kg(amount)}
      </Go>
    </>
  );
}

function ProcessForm({ t, done, fail }: FormProps) {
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

function CheckForm({ t, done, fail }: FormProps) {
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

function FinishForm({ t, done, fail }: FormProps) {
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

function RoastForm({ t, done, fail }: FormProps) {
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

function SampleForm({ t, done, fail }: FormProps) {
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

function FinalForm({ t, done, fail }: FormProps) {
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

function PackForm({ t, w, done, fail }: FormProps) {
  const skus: Sku[] = t.data.skus ?? w.skus;
  const [lines, setLines] = useState<Record<string, number>>(Object.fromEntries(skus.map((s) => [s.code, t.prefill.lines?.[s.code] ?? 0])));
  const [grind, setGrind] = useState<string>(t.prefill.grind);
  const [op, setOp] = useState('');
  const { busy, run } = useBusy();
  const max = t.data.max_kg as number;
  const need = skus.reduce((a, s) => a + (lines[s.code] || 0) * s.grams, 0) / 1000;
  return (
    <>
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
      <div className="mt-3 max-w-xs">
        <Txt label="Packed by" value={op} onChange={setOp} />
      </div>
      <Go
        busy={busy}
        disabled={need <= 0 || need > max}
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

const FORMS: Partial<Record<Task['type'], (p: FormProps) => JSX.Element>> = {
  dispatch: DispatchForm,
  receive: ReceiveForm,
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

/* ------------------------------------------------------------------ a job card */

function Card({ t, w, open, onToggle, done, highlight }: { t: Task; w: Work; open: boolean; onToggle: () => void; done: Done; highlight: boolean }) {
  const [err, setErr] = useState<string | null>(null);
  const Form = FORMS[t.type];
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (highlight && el.current) el.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [highlight]);
  const stageTitle = w.stages.find((s) => s.key === t.stage)?.title;
  return (
    <div ref={el} id={`task-${t.id}`} className={`scroll-mt-24 rounded-2xl border bg-white/80 transition ${highlight ? 'border-gold shadow-[0_0_0_4px_rgba(212,156,61,0.3)]' : t.urgent ? 'border-honey/40' : 'border-line'}`}>
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex w-full items-center gap-3 px-4 py-3 text-left">
        {t.product && IMG[t.product] ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={IMG[t.product]} alt="" className="h-11 w-11 shrink-0 rounded-full object-cover" />
        ) : (
          <span className="h-11 w-11 shrink-0 rounded-full bg-line" />
        )}
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 text-[11px] uppercase tracking-[0.14em] text-muted">
            <span>
              {STEP_NO[t.stage]} · {stageTitle}
            </span>
            {highlight && <span className="rounded-full bg-gold-soft px-2 normal-case tracking-normal text-gold-deep">next step for this coffee</span>}
          </span>
          <span className="block truncate font-semibold text-ink">{t.title}</span>
          <span className="block truncate text-xs text-muted">{t.sub}</span>
          {t.urgent && <span className="block text-xs font-semibold text-honey">● {t.urgent}</span>}
        </span>
        <span className="hidden shrink-0 text-right sm:block">
          <span className="tabular block text-sm text-ink">{t.kg != null ? kg(t.kg) : ''}</span>
          <span className="block text-xs text-muted">{ago(t.age_days)}</span>
        </span>
        {t.action ? (
          <span className={`shrink-0 rounded-xl px-3 py-2 text-sm font-semibold ${open ? 'bg-line text-ink' : 'gold-fill'}`}>{open ? 'Close' : t.action}</span>
        ) : (
          <span className="shrink-0 rounded-xl bg-line px-3 py-2 text-xs text-muted">{t.type === 'rejected' ? 'decide' : 'waiting'}</span>
        )}
      </button>
      {open && (
        <div className="border-t border-line bg-cream/60 px-4 pb-4 pt-3">
          {Form ? (
            <Form
              t={t}
              w={w}
              done={(m, n) => {
                setErr(null);
                done(m, n);
              }}
              fail={setErr}
            />
          ) : t.type === 'wait' && t.data.admin ? (
            <p className="text-sm text-muted">The cupping result is in. An admin approves it in the Admin panel, then it comes back here ready to pack.</p>
          ) : t.type === 'wait' ? (
            <p className="text-sm text-muted">
              Resting until{' '}
              {t.data.until ? new Date(t.data.until).toLocaleString('en-GB', { timeZone: 'Asia/Kathmandu', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '–'}. It comes back here by
              itself when it is ready.
            </p>
          ) : (
            <p className="text-sm text-muted">
              Decide what to do with it in the <Link href="/store" className="text-gold-deep underline">Central store</Link>.
            </p>
          )}
          {err && <p className="mt-3 rounded-xl bg-cherry-soft px-3 py-2 text-sm text-cherry">{err}</p>}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ focus: one job, with where it sits on the road */

const ORDER: Stage[] = ['intake', 'transit', 'store', 'raw', 'wet', 'dry', 'green', 'rest', 'cupping', 'ready', 'packed'];

function FocusBar({ t, w, onBack, onNext, nextTitle }: { t: Task; w: Work; onBack: () => void; onNext: (() => void) | null; nextTitle?: string }) {
  const at = ORDER.indexOf(t.stage);
  // red cherry goes through wet processing; parchment and dry cherry skip it
  const skip = (k: Stage) => k === 'wet' && t.product !== 'RED_CHERRY' && t.stage !== 'wet' && at < ORDER.indexOf('wet');
  return (
    <div className="mb-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" onClick={onBack} className="inline-flex min-h-11 items-center gap-1 rounded-xl border border-line bg-white px-4 text-sm text-ink">
          ‹ All jobs
        </button>
        {onNext && (
          <button type="button" onClick={onNext} className="inline-flex min-h-11 max-w-[60%] items-center gap-1 truncate rounded-xl border border-line bg-white px-4 text-sm text-muted">
            Skip to next job: <span className="truncate text-ink">{nextTitle}</span> ›
          </button>
        )}
      </div>
      <ol className="mt-3 flex items-center overflow-x-auto rounded-2xl bg-white/70 px-3 py-3" aria-label="Where this job is on the road">
        {ORDER.map((k, i) => {
          const s = w.stages.find((x) => x.key === k);
          const state = i < at ? 'done' : i === at ? 'now' : 'next';
          if (skip(k)) return null;
          return (
            <li key={k} className="flex shrink-0 items-center">
              {i > 0 && <span className={`mx-1 h-0.5 w-4 sm:w-8 ${i <= at ? 'bg-gold' : 'bg-line'}`} />}
              <span
                title={s?.title}
                className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs ${
                  state === 'now' ? 'bg-[#1e1d21] font-semibold text-gold-bright' : state === 'done' ? 'text-gold-deep' : 'text-muted'
                }`}
                aria-current={state === 'now' ? 'step' : undefined}
              >
                <span className={`grid h-5 w-5 place-items-center rounded-full text-[10px] ${state === 'now' ? 'bg-gold text-[#1e1d21]' : state === 'done' ? 'bg-gold-soft' : 'bg-line'}`}>
                  {state === 'done' ? '✓' : STEP_NO[k].replace(/^0/, '')}
                </span>
                {state === 'now' ? <span>{s?.title}</span> : <span className="sr-only">{s?.title}</span>}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/* ------------------------------------------------------------------ page */

export default function WorkspacePage() {
  const [w, setW] = useState<Work | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [stage, setStage] = useState<Stage | 'all'>('all');
  const [open, setOpen] = useState<string | null>(null);
  const [follow, setFollow] = useState(true);
  const [flash, setFlash] = useState<{ msg: string; next: string | null } | null>(null);
  const [hl, setHl] = useState<string | null>(null);
  const followCodes = useRef<string[]>([]);

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/procurement/flow/work');
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail ?? `HTTP ${r.status}`);
      setW(d);
      setErr(null);
      // follow the coffee: open the job that came out of what was just done
      if (followCodes.current.length) {
        const codes = followCodes.current;
        followCodes.current = [];
        const next = (d.tasks as Task[]).find((t) => t.codes.some((c) => codes.includes(c)));
        if (next) {
          setStage('all');
          setOpen(next.id);
          window.scrollTo({ top: 0, behavior: 'smooth' });
          setFlash((f) => (f ? { ...f, next: `${(d as Work).stages.find((s) => s.key === next.stage)?.title ?? next.stage}: ${next.title}` } : f));
        } else {
          setFlash((f) => (f ? { ...f, next: null } : f));
        }
      } else {
        // stay on the list; an opened job stays open only if it still exists
        setOpen((cur) => (cur && (d.tasks as Task[]).some((t) => t.id === cur) ? cur : null));
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'failed');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const done: Done = (msg, next) => {
    setFlash({ msg, next: null });
    setOpen(null);
    setHl(null);
    followCodes.current = follow ? next : [];
    load();
  };

  const tasks = useMemo(() => (w ? w.tasks.filter((t) => stage === 'all' || t.stage === stage) : []), [w, stage]);
  const focused = w && open ? w.tasks.find((t) => t.id === open) ?? null : null;
  const openJob = (id: string | null) => {
    setOpen(id);
    setHl(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  // the next job in the list after this one, to move on without going back
  const jobs = tasks.filter((t) => t.action);
  const idx = focused ? jobs.findIndex((t) => t.id === focused.id) : -1;
  const after = focused ? jobs.filter((t) => t.id !== focused.id)[idx < 0 ? 0 : idx] ?? null : null;
  const total = w ? w.tasks.filter((t) => t.action).length : 0;
  const urgent = w ? w.tasks.filter((t) => t.action && t.urgent).length : 0;

  return (
    <div className="xi-stage min-h-screen">
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <div className="glass-night relative overflow-hidden rounded-3xl px-6 py-5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/ximalaya-mark.png" alt="" aria-hidden className="pointer-events-none absolute -bottom-8 -right-6 w-64 opacity-[0.16]" />
          <div className="relative flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="text-[11px] uppercase tracking-[0.22em] text-night-muted">Ximalaya · One place for the work</div>
              <h1 className="gold-text mt-1 font-display text-4xl">Workspace</h1>
              <p className="mt-1 text-sm text-night-text">
                {w ? `${total} jobs open${urgent ? ` · ${urgent} urgent` : ''}` : 'Loading…'} · forms come filled in — check, adjust with − / +, press the button
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/20 bg-white/5 px-3 text-sm text-night-text">
                <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} className="h-4 w-4" /> Follow the coffee to its next step
              </label>
              <Link href="/tracking" className="inline-flex min-h-11 items-center rounded-xl border border-white/20 bg-white/5 px-4 text-sm text-night-text">
                Roadmap
              </Link>
            </div>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-[230px_minmax(0,1fr)]">
          {/* the road, as a filter */}
          <nav aria-label="Steps" className="min-w-0 lg:sticky lg:top-4 lg:self-start">
            <ol className="flex gap-1.5 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible">
              <li>
                <button type="button" onClick={() => { setStage('all'); setOpen(null); }} className={`flex w-full items-center justify-between gap-3 whitespace-nowrap rounded-xl px-3 py-2 text-sm ${stage === 'all' ? 'bg-[#1e1d21] text-gold-bright' : 'bg-white/70 text-ink'}`}>
                  All jobs <span className="tabular">{total}</span>
                </button>
              </li>
              {w?.stages.map((s) => {
                const n = w.counts[s.key] ?? 0;
                const waiting = w.tasks.filter((t) => t.stage === s.key && !t.action).length;
                return (
                  <li key={s.key}>
                    <button
                      type="button"
                      onClick={() => {
                        setStage(s.key);
                        setOpen(null);
                      }}
                      className={`flex w-full items-center gap-2 whitespace-nowrap rounded-xl px-3 py-2 text-left text-sm ${stage === s.key ? 'bg-[#1e1d21] text-gold-bright' : n ? 'bg-white/70 text-ink' : 'bg-white/30 text-muted'}`}
                    >
                      <span className="tabular w-5 text-[11px] opacity-70">{STEP_NO[s.key]}</span>
                      <span className="flex-1">{s.title}</span>
                      {n > 0 ? <span className="tabular rounded-full bg-gold px-1.5 text-xs font-semibold text-[#1e1d21]">{n}</span> : waiting ? <span className="text-xs">{waiting} waiting</span> : null}
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>

          <main className="min-w-0">
            {flash && (
              <div className="sticky top-2 z-20 mb-3 rounded-2xl border border-leaf/30 bg-leaf-soft px-4 py-3 text-sm text-leaf shadow">
                <div className="flex items-start justify-between gap-3">
                  <span>
                    ✓ {flash.msg}
                    {flash.next && (
                      <span className="mt-0.5 block font-semibold">
                        → Next: {flash.next}
                      </span>
                    )}
                  </span>
                  <button type="button" onClick={() => setFlash(null)} className="text-xs underline">
                    close
                  </button>
                </div>
              </div>
            )}
            {err && <div className="mb-3 rounded-2xl border border-cherry/30 bg-cherry-soft px-4 py-3 text-sm text-cherry">{err}</div>}
            {w && focused && (
              <FocusBar
                t={focused}
                w={w}
                onBack={() => openJob(null)}
                onNext={after ? () => openJob(after.id) : null}
                nextTitle={after?.title}
              />
            )}
            {w && focused && (
              <Card key={focused.id} t={focused} w={w} open highlight={false} onToggle={() => openJob(null)} done={done} />
            )}
            <div className={`space-y-2.5 ${focused ? 'hidden' : ''}`}>
              {w &&
                tasks.map((t) => (
                  <Card
                    key={t.id}
                    t={t}
                    w={w}
                    open={open === t.id}
                    highlight={hl === t.id}
                    onToggle={() => openJob(t.action || t.type === 'wait' || t.type === 'rejected' ? t.id : null)}
                    done={done}
                  />
                ))}
              {w && !focused && tasks.length === 0 && <div className="glass rounded-2xl px-5 py-10 text-center text-sm text-muted">Nothing to do in this step right now.</div>}
            </div>
            {w && (
              <p className="mt-4 text-xs text-muted">
                Packed coffee goes on to Sales. Anything unusual (cancelling a run, splitting a batch, moving boxes) is still on each module&apos;s own page.
              </p>
            )}
          </main>
        </div>
      </div>
    </div>
  );
}
