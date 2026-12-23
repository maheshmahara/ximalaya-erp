'use client';

/**
 * Store room: walk through the store as a tree and do the job right where the coffee is.
 *
 *   Arriving → Not placed → In the store (rack → side → box → batch) → Going out (milling, roasting, packing)
 *
 * Left: the tree. Right: the rack in 3D (tap a box) and the job for what is chosen: receive a delivery,
 * put away or move, take moisture, count, or send it out. Every action uses the same rules as the
 * rest of the system (store place first, approvals above the admin's limits).
 */
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useMapFullscreen } from '@/components/map/useMapFullscreen';
import RackRoom3D from '@/components/store/RackRoom3D';
import { rackUnits, type RackFace } from '@/components/store/Rack3D';
import StoreBoard, { type BoardOpen, type CountDue, type DoneMove } from '@/components/store/StoreBoard';
import { PRODUCT_COLOR } from '@/components/store/colors';
import { FORMS, IMG, PNAME, Go, Stepper, Txt, PlaceChips, kg, post, ref, useBusy } from '@/components/workspace/jobForms';
import type { Task, Work, PlaceOpt } from '@/components/workspace/jobForms';

/* ------------------------------------------------------------------ data */

interface Batch {
  id: string;
  code: string;
  kind: string;
  product: string;
  kg: number;
  age_days: number;
  bag_count: number | null;
  last_moisture_pct: number | null;
  arrival_moisture_pct: number | null;
  moisture_flag: string | null;
  check_due: boolean;
  position_id: string | null;
  position: string | null;
  grade: string | null;
  process_method: string | null;
  farmers: number | null;
  shelf_level: number | null;
}
interface Pos {
  id: string;
  code: string;
  label: string | null;
  active: boolean;
  capacity_kg: number | null;
  kg: number;
  batches: number;
  zone: string | null;
  pos_type: string;
  levels: number;
  bays: number;
  rack_unit: string | null;
  rack_face: string | null;
  rack_level: number | null;
  grid_row: number | null;
  grid_col: number | null;
  products: { product: string; kg: number; bags?: number }[];
  flag: string | null;
}
interface Overview {
  location_id: string;
  stores: { id: string; name: string }[];
  total_kg: number;
  positions: Pos[];
  batches: Batch[];
  limits: Record<string, [number, number]>;
}

type Sel =
  | { k: 'section'; id: 'arriving' | 'loose' | 'store' | 'out' }
  | { k: 'con'; id: string }
  | { k: 'rack'; id: string }
  | { k: 'side'; id: string; rack: string; face: RackFace }
  | { k: 'area'; id: string }
  | { k: 'box'; id: string }
  | { k: 'batch'; id: string }
  | { k: 'out'; id: OutKey };
type OutKey = 'mill' | 'roast' | 'sample' | 'pack';

const SIDES: [RackFace, string][] = [
  ['LEFT', 'Left wall'],
  ['FRONT_A', 'Back wall, left'],
  ['FRONT_B', 'Back wall, right'],
  ['RIGHT', 'Right wall'],
];
const OUT: [OutKey, string, Task['type'][]][] = [
  ['mill', 'To milling', ['mill_start']],
  ['roast', 'To roasting', ['roast']],
  ['sample', 'To cupping', ['sample']],
  ['pack', 'To packing', ['pack']],
];
const FLAG: Record<string, [string, string]> = {
  REDRY: ['re-dry', 'bg-cherry-soft text-cherry'],
  WATCH: ['watch moisture', 'bg-honey-soft text-honey'],
  DUE: ['check due', 'bg-line text-muted'],
};
const same = (a: Sel | null, b: Sel) => !!a && a.k === b.k && a.id === b.id;

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

/* ------------------------------------------------------------------ tree pieces */

function Dot({ product }: { product: string }) {
  return <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: PRODUCT_COLOR[product] ?? '#999' }} />;
}

/** A box drawn as a small crate, filled in product colours. */
function Crate({ p }: { p: Pos }) {
  const cap = p.capacity_kg ?? 240;
  return (
    <span className="relative inline-flex h-6 w-8 shrink-0 items-end overflow-hidden rounded-[5px] border-2 border-[#6b2a22] bg-[#f3e9dc]" aria-hidden>
      {p.products.map((x) => (
        <span key={x.product} style={{ height: `${Math.min(100, (x.kg / cap) * 100)}%`, background: PRODUCT_COLOR[x.product] ?? '#999' }} className="w-full" />
      ))}
    </span>
  );
}

function Node({
  depth,
  icon,
  label,
  sub,
  right,
  open,
  onToggle,
  selected,
  onSelect,
  warn,
  children,
}: {
  depth: number;
  icon: ReactNode;
  label: ReactNode;
  sub?: ReactNode;
  right?: ReactNode;
  open?: boolean;
  onToggle?: () => void;
  selected: boolean;
  onSelect: () => void;
  warn?: boolean;
  children?: ReactNode;
}) {
  return (
    <li className="relative">
      {depth > 0 && <span className="absolute -left-3 top-[22px] h-px w-3 bg-[#c9b79c]" aria-hidden />}
      <div className={`flex items-center gap-1 rounded-xl transition ${selected ? 'bg-[#1e1d21] text-white shadow-md' : 'hover:bg-white/70'}`}>
        {onToggle ? (
          <button type="button" onClick={onToggle} aria-label={open ? 'Fold' : 'Open'} aria-expanded={open} className={`grid h-11 w-7 shrink-0 place-items-center text-xs ${selected ? 'text-gold-bright' : 'text-muted'}`}>
            <span className={`transition-transform ${open ? 'rotate-90' : ''}`}>▸</span>
          </button>
        ) : (
          <span className="w-7 shrink-0" />
        )}
        <button type="button" onClick={onSelect} aria-current={selected ? 'true' : undefined} className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 py-1.5 pr-2 text-left">
          <span className="shrink-0">{icon}</span>
          <span className="min-w-0 flex-1">
            <span className={`block truncate text-sm font-semibold ${selected ? 'text-white' : 'text-ink'}`}>{label}</span>
            {sub && <span className={`block truncate text-[11px] ${selected ? 'text-white/70' : 'text-muted'}`}>{sub}</span>}
          </span>
          {warn && <span className="h-2 w-2 shrink-0 rounded-full bg-honey" aria-label="needs attention" />}
          {right && <span className={`tabular shrink-0 text-xs ${selected ? 'text-gold-bright' : 'text-muted'}`}>{right}</span>}
        </button>
      </div>
      {open && children && <ul className="relative ml-[13px] border-l border-[#c9b79c] pl-3">{children}</ul>}
    </li>
  );
}

const Icon = ({ c, children }: { c: string; children: ReactNode }) => (
  <span className={`grid h-8 w-8 place-items-center rounded-lg text-sm ${c}`} aria-hidden>
    {children}
  </span>
);

function BatchImg({ product }: { product: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return IMG[product] ? <img src={IMG[product]} alt="" className="h-8 w-8 rounded-full object-cover" /> : <Dot product={product} />;
}

/* ------------------------------------------------------------------ the forms of the store itself */

type Saved = (message: string, select?: Sel | null) => void;

/** The store operator's name, remembered on this tablet so every record says who did it. */
function useOperator(): [string, (v: string) => void, () => void] {
  const [by, setBy] = useState('');
  useEffect(() => {
    try {
      setBy(localStorage.getItem('xi.storeOperator') ?? '');
    } catch {
      /* private mode */
    }
  }, []);
  const keep = () => {
    try {
      if (by.trim()) localStorage.setItem('xi.storeOperator', by.trim());
    } catch {
      /* private mode */
    }
  };
  return [by, setBy, keep];
}

/** Free places for a batch, best first: fits, already holds the same coffee, already in use, then by code. */
function rankPlaces(positions: Pos[], b: { kg: number; product: string; position_id?: string | null }): PlaceOpt[] {
  const list = positions
    .filter((p) => p.active && p.id !== b.position_id)
    .map((p) => {
      const free = p.capacity_kg != null ? Math.max(0, Math.round((p.capacity_kg - p.kg) * 10) / 10) : null;
      return {
        id: p.id,
        code: p.code,
        label: p.label ?? '',
        free_kg: free,
        used_kg: Math.round(p.kg * 10) / 10,
        fits: free == null || free >= b.kg,
        same: p.products.some((x) => x.product === b.product),
        empty: p.kg < 0.001,
      };
    });
  list.sort((x, y) => Number(y.fits) - Number(x.fits) || Number(y.same) - Number(x.same) || Number(x.empty) - Number(y.empty) || x.code.localeCompare(y.code));
  return list;
}

/** Put away or move: pick a box, best fits first. */
function MoveForm({ b, positions, saved, fail }: { b: Batch; positions: Pos[]; saved: Saved; fail: (m: string) => void }) {
  const opts: PlaceOpt[] = useMemo(() => rankPlaces(positions, b).slice(0, 12), [positions, b]);
  const [pos, setPos] = useState<string | null>(opts.find((o) => o.fits)?.id ?? null);
  const [by, setBy, keepBy] = useOperator();
  const { busy, run } = useBusy();
  const chosen = opts.find((o) => o.id === pos);
  return (
    <>
      <p className="mb-2 text-xs text-muted">{b.position_id ? `Now in ${b.position}. Pick the new box.` : 'Not in a store place yet: it cannot move on until it is placed.'}</p>
      <PlaceChips options={opts} value={pos} onChange={setPos} />
      {chosen && !chosen.fits && <p className="mt-2 text-xs text-honey">Only {chosen.free_kg} kg free in {chosen.code}.</p>}
      <div className="mt-3 max-w-xs">
        <Txt label="Done by" value={by} onChange={setBy} />
      </div>
      <Go
        busy={busy}
        disabled={!pos}
        onClick={() =>
          run(async () => {
            keepBy();
            await post(`/api/procurement/store/batches/${b.code}/put-away`, { client_ref: ref(), position_id: pos, recorded_by: by || null });
            saved(`${b.code} ${b.position_id ? 'moved' : 'placed'} in ${chosen?.code}.`, { k: 'batch', id: b.code });
          }, fail)
        }
      >
        {b.position_id ? 'Move' : 'Place'} it in {chosen?.code ?? '…'}
      </Go>
    </>
  );
}

function MoistureForm({ b, limits, saved, fail }: { b: Batch; limits: Record<string, [number, number]>; saved: Saved; fail: (m: string) => void }) {
  const [txt, setTxt] = useState('');
  const [list, setList] = useState<number[]>([]);
  const [by, setBy, keepBy] = useOperator();
  const { busy, run } = useBusy();
  const add = () => {
    const v = parseFloat(txt.replace(',', '.'));
    if (v > 0 && v < 60) {
      setList([...list, v]);
      setTxt('');
    }
  };
  const avg = list.length ? Math.round((list.reduce((a, x) => a + x, 0) / list.length) * 10) / 10 : null;
  const lim = limits[b.product];
  return (
    <>
      <p className="mb-2 text-xs text-muted">
        Take readings from different bags. {lim ? `Fine up to ${lim[0]} %, re-dry above ${lim[1]} %.` : ''}
        {b.last_moisture_pct != null ? ` Last: ${b.last_moisture_pct} %.` : ''}
      </p>
      <div className="flex gap-2">
        <input
          inputMode="decimal"
          value={txt}
          onChange={(e) => setTxt(e.target.value.replace(/[^0-9.,]/g, ''))}
          onKeyDown={(e) => e.key === 'Enter' && add()}
          placeholder="e.g. 11.8"
          aria-label="Moisture reading"
          className="h-12 min-w-0 flex-1 rounded-xl border border-line bg-white px-3 text-lg text-ink"
        />
        <button type="button" onClick={add} className="min-h-12 rounded-xl bg-roast px-5 text-sm font-semibold text-white">
          Add
        </button>
      </div>
      {list.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {list.map((v, i) => (
            <button key={i} type="button" onClick={() => setList(list.filter((_, j) => j !== i))} className="rounded-full bg-white px-3 py-1 text-sm text-ink" aria-label={`Remove ${v}`}>
              {v} % ×
            </button>
          ))}
          <span className="ml-1 text-sm text-muted">
            average <b className={`tabular ${lim && avg! > lim[1] ? 'text-cherry' : lim && avg! > lim[0] ? 'text-honey' : 'text-ink'}`}>{avg} %</b>
          </span>
        </div>
      )}
      <div className="mt-3 max-w-xs">
        <Txt label="Checked by" value={by} onChange={setBy} />
      </div>
      <Go
        busy={busy}
        disabled={!list.length}
        onClick={() =>
          run(async () => {
            keepBy();
            const r = await post<{ moisture_pct: number; flag: string | null }>(`/api/procurement/store/batches/${b.code}/moisture`, { client_ref: ref(), readings: list, recorded_by: by || null });
            saved(`${b.code}: ${r.moisture_pct} % moisture${r.flag === 'REDRY' ? ' — re-dry it' : r.flag === 'WATCH' ? ' — keep an eye on it' : ''}.`, { k: 'batch', id: b.code });
          }, fail)
        }
      >
        Save {list.length || ''} reading{list.length === 1 ? '' : 's'}
      </Go>
    </>
  );
}

/** Count one batch, or everything in a box, side or rack: the book is set to the count. */
function CountForm({ batches, what, saved, fail }: { batches: Batch[]; what: string; saved: Saved; fail: (m: string) => void }) {
  const [vals, setVals] = useState<Record<string, number>>(() => Object.fromEntries(batches.map((b) => [b.code, b.kg])));
  const [by, setBy, keepBy] = useOperator();
  const { busy, run } = useBusy();
  useEffect(() => setVals(Object.fromEntries(batches.map((b) => [b.code, b.kg]))), [batches]);
  if (!batches.length) return <p className="text-sm text-muted">Nothing in {what} to count.</p>;
  const diff = Math.round(batches.reduce((a, b) => a + ((vals[b.code] ?? b.kg) - b.kg), 0) * 10) / 10;
  return (
    <>
      <p className="mb-2 text-xs text-muted">Weigh what is in {what}. Numbers start at what the book says; change only what is different.</p>
      <div className="space-y-2">
        {batches.map((b) => (
          <div key={b.code} className="grid grid-cols-[minmax(0,1fr)_170px] items-end gap-2">
            <div className="min-w-0 pb-2 text-sm">
              <span className="flex items-center gap-1.5 font-semibold text-ink">
                <Dot product={b.product} /> {b.code}
              </span>
              <span className="block truncate text-xs text-muted">
                {PNAME[b.product]} · book {kg(b.kg)}
                {b.position ? ` · ${b.position}` : ''}
              </span>
            </div>
            <Stepper value={vals[b.code]} step={0.5} min={0} unit="kg" onChange={(v) => setVals({ ...vals, [b.code]: v })} />
          </div>
        ))}
      </div>
      <div className="mt-3 max-w-xs">
        <Txt label="Counted by" value={by} onChange={setBy} />
      </div>
      <Go
        busy={busy}
        onClick={() =>
          run(async () => {
            keepBy();
            const r = await post<{ held_for_approval: { batch_code: string; approval: string }[]; total_difference_kg: number }>(`/api/procurement/store/stock-count`, {
              client_ref: ref(),
              lines: batches.map((b) => ({ batch_code: b.code, counted_kg: vals[b.code] ?? b.kg })),
              note: `Count of ${what}`,
              recorded_by: by || null,
            });
            const held = r.held_for_approval.length ? ` ${r.held_for_approval.length} difference${r.held_for_approval.length > 1 ? 's' : ''} wait for an admin (${r.held_for_approval.map((h) => h.approval).join(', ')}).` : '';
            saved(`Count of ${what} saved: ${r.total_difference_kg >= 0 ? '+' : ''}${r.total_difference_kg} kg booked.${held}`);
          }, fail)
        }
      >
        Save count{diff ? ` (${diff > 0 ? '+' : ''}${diff} kg)` : ' — all as booked'}
      </Go>
    </>
  );
}

/* ------------------------------------------------------------------ page */

export default function StoreRoomPage() {
  const [ov, setOv] = useState<Overview | null>(null);
  const [w, setW] = useState<Work | null>(null);
  const [store, setStore] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sel, setSel] = useState<Sel | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set(['arriving', 'loose', 'store', 'out']));
  const [tab, setTab] = useState<string>('');
  const [popup, setPopup] = useState(false);
  const [view, setViewState] = useState<'board' | 'room'>('board');
  const [jobOnly, setJobOnly] = useState(false);
  const [today, setToday] = useState<{ done: DoneMove[]; count_due: CountDue[]; count_every_days: number } | null>(null);
  const setView = (v: 'board' | 'room') => {
    setViewState(v);
    try {
      localStorage.setItem('xi.storeView', v);
    } catch {
      /* private mode */
    }
  };
  useEffect(() => {
    try {
      const v = localStorage.getItem('xi.storeView');
      if (v === 'room' || v === 'board') setViewState(v);
    } catch {
      /* private mode */
    }
  }, []);
  const [treeOpen, setTreeOpen] = useState(true);
  const [full, setFull] = useState(false);
  const [resetKey, setResetKey] = useState(0);
  const wrap = useRef<HTMLDivElement>(null);
  useMapFullscreen(full, setFull, wrap);
  useEffect(() => {
    if (window.innerWidth < 1600) setTreeOpen(false);
  }, []);
  const [flash, setFlash] = useState<string | null>(null);
  const [formErr, setFormErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [o, wk] = await Promise.all([
        getJson<Overview>(`/api/procurement/store/overview${store ? `?location_id=${store}` : ''}`),
        getJson<Work>('/api/procurement/flow/work'),
      ]);
      setOv(o);
      setW(wk);
      setErr(null);
      getJson<{ done: DoneMove[]; count_due: CountDue[]; count_every_days: number }>(`/api/procurement/store/today?location_id=${o.location_id}`)
        .then(setToday)
        .catch(() => setToday(null));
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not load the store');
    }
  }, [store]);
  useEffect(() => {
    load();
    const t = setInterval(load, 60000);
    return () => clearInterval(t);
  }, [load]);

  /* ---- shape the tree ---- */
  const units = useMemo(() => (ov ? rackUnits(ov.positions as any) : []), [ov]);
  const boxIds = useMemo(() => new Set(units.flatMap((u) => u.boxes.map((b) => b.id))), [units]);
  const areas = useMemo(() => {
    const m = new Map<string, Pos[]>();
    (ov?.positions ?? []).filter((p) => !boxIds.has(p.id) && (p.active || p.batches)).forEach((p) => {
      const k = p.zone || 'Floor & bays';
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(p);
    });
    return Array.from(m.entries());
  }, [ov, boxIds]);
  const posById = useMemo(() => new Map((ov?.positions ?? []).map((p) => [p.id, p])), [ov]);
  const byPos = useMemo(() => {
    const m = new Map<string, Batch[]>();
    (ov?.batches ?? []).forEach((b) => {
      if (!b.position_id) return;
      if (!m.has(b.position_id)) m.set(b.position_id, []);
      m.get(b.position_id)!.push(b);
    });
    return m;
  }, [ov]);
  const loose = useMemo(() => (ov?.batches ?? []).filter((b) => !b.position_id), [ov]);
  const codes = useMemo(() => new Set((ov?.batches ?? []).map((b) => b.code)), [ov]);
  const arriving = useMemo(() => (w?.tasks ?? []).filter((t) => t.type === 'receive' && (!ov || t.data.location_id === ov.location_id)), [w, ov]);
  const outTasks = useMemo(() => (w?.tasks ?? []).filter((t) => t.action && t.codes.some((c) => codes.has(c)) && OUT.some(([, , ty]) => ty.includes(t.type))), [w, codes]);
  const outOf = (k: OutKey) => outTasks.filter((t) => OUT.find(([x]) => x === k)![2].includes(t.type));
  const tasksFor = (code: string) => (w?.tasks ?? []).filter((t) => t.action && t.codes[0] === code && OUT.some(([, , ty]) => ty.includes(t.type)));
  const batchesIn = (ids: string[]) => ids.flatMap((id) => byPos.get(id) ?? []);
  const sideBoxes = (rack: string, face: RackFace) => (units.find((u) => u.name === rack)?.boxes ?? []).filter((b) => b.face === face).sort((a, b) => a.level - b.level);
  const batch = sel?.k === 'batch' ? ov?.batches.find((b) => b.code === sel.id) ?? null : null;
  const box = sel?.k === 'box' ? posById.get(sel.id) ?? null : batch?.position_id ? posById.get(batch.position_id) ?? null : null;
  const rackName = sel?.k === 'rack' || sel?.k === 'side' ? (sel.k === 'rack' ? sel.id : sel.rack) : box ? units.find((u) => u.boxes.some((b) => b.id === box.id))?.name : null;
  const unit = units.find((u) => u.name === rackName) ?? units[0];

  const toggle = (k: string) => setOpen((s) => {
    const n = new Set(s);
    n.has(k) ? n.delete(k) : n.add(k);
    return n;
  });
  /** choose a node, and unfold the branches down to it */
  const choose = (s: Sel, also: string[] = [], t = '', only = false) => {
    setSel(s);
    setTab(t);
    setJobOnly(only);
    setPopup(true);
    setFormErr(null);
    setOpen((o) => new Set([...Array.from(o), ...also]));
  };
  const pathTo = (posId: string | null): string[] => {
    if (!posId) return ['loose'];
    const u = units.find((x) => x.boxes.some((b) => b.id === posId));
    if (u) {
      const bx = u.boxes.find((b) => b.id === posId)!;
      return ['store', `rack:${u.name}`, `side:${u.name}:${bx.face}`, `box:${posId}`];
    }
    const a = areas.find(([, ps]) => ps.some((p) => p.id === posId));
    return ['store', a ? `area:${a[0]}` : '', `box:${posId}`];
  };
  const saved: Saved = (m, next) => {
    setFlash(m);
    setFormErr(null);
    setTab('');
    if (jobOnly) {
      setJobOnly(false);
      setPopup(false);
    }
    load().then(() => {
      if (next !== undefined) setSel(next);
    });
  };
  // keep the chosen batch visible in the tree after it moved
  useEffect(() => {
    if (batch) setOpen((o) => new Set([...Array.from(o), ...pathTo(batch.position_id)]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [batch?.position_id]);
  // a batch that is gone (milled, used) drops back to its section
  useEffect(() => {
    if (ov && sel?.k === 'batch' && !ov.batches.some((b) => b.code === sel.id)) setSel({ k: 'section', id: 'out' });
  }, [ov, sel]);

  const totalCap = (ov?.positions ?? []).filter((p) => p.active).reduce((a, p) => a + (p.capacity_kg ?? 0), 0);
  const placedKg = (ov?.batches ?? []).filter((b) => b.position_id).reduce((a, b) => a + b.kg, 0);
  const arrivingKg = arriving.reduce((a, t) => a + (t.kg ?? 0), 0);
  const looseKg = loose.reduce((a, b) => a + b.kg, 0);
  const usedBoxes = (ov?.positions ?? []).filter((p) => p.kg > 0.001).length;

  /* ---- the tree ---- */
  const batchNode = (b: Batch, depth: number) => (
    <Node
      key={b.code}
      depth={depth}
      icon={<BatchImg product={b.product} />}
      label={b.code}
      sub={[PNAME[b.product], b.grade && b.grade.replace(/_/g, ' ').toLowerCase(), b.last_moisture_pct != null && `${b.last_moisture_pct} %`, b.bag_count && `${b.bag_count} bags`].filter(Boolean).join(' · ')}
      right={kg(b.kg)}
      warn={!!b.moisture_flag && b.moisture_flag !== 'OK' || b.check_due}
      selected={same(sel, { k: 'batch', id: b.code })}
      onSelect={() => choose({ k: 'batch', id: b.code })}
    />
  );
  const boxNode = (p: Pos, depth: number, title?: string) => {
    const k = `box:${p.id}`;
    const bs = byPos.get(p.id) ?? [];
    return (
      <Node
        key={p.id}
        depth={depth}
        icon={<Crate p={p} />}
        label={title ?? `Box ${p.code}`}
        sub={bs.length ? bs.map((b) => PNAME[b.product]).filter((x, i, a) => a.indexOf(x) === i).join(' + ') : p.active ? 'empty' : 'not in use'}
        right={`${Math.round(p.kg)}/${p.capacity_kg ?? '–'}`}
        warn={!!p.flag}
        open={open.has(k)}
        onToggle={bs.length ? () => toggle(k) : undefined}
        selected={same(sel, { k: 'box', id: p.id })}
        onSelect={() => choose({ k: 'box', id: p.id }, [k])}
      >
        {bs.map((b) => batchNode(b, depth + 1))}
      </Node>
    );
  };

  /* ---- the panel ---- */
  const tabs = (list: [string, string][], el: (t: string) => ReactNode) => {
    const cur = list.some(([k]) => k === tab) ? tab : list[0]?.[0];
    if (jobOnly && list.some(([k]) => k === tab)) {
      const label = list.find(([k]) => k === tab)![1];
      return (
        <>
          <div className="mb-3 flex items-center justify-between gap-2">
            <span className="rounded-full bg-[#1e1d21] px-4 py-2 text-sm font-semibold text-gold-bright">{label}</span>
            {list.length > 1 && (
              <button type="button" onClick={() => setJobOnly(false)} className="text-xs font-semibold text-gold-deep underline">
                Other jobs for this
              </button>
            )}
          </div>
          {el(tab)}
        </>
      );
    }
    return (
      <>
        {list.length > 1 && (
          <div className="mb-3 flex flex-wrap gap-1.5" role="tablist">
            {list.map(([k, l]) => (
              <button key={k} type="button" role="tab" aria-selected={cur === k} onClick={() => { setTab(k); setFormErr(null); }} className={`min-h-10 rounded-full px-4 text-sm font-semibold ${cur === k ? 'bg-[#1e1d21] text-gold-bright' : 'border border-white/60 bg-white/55 text-ink'}`}>
                {l}
              </button>
            ))}
          </div>
        )}
        {cur && el(cur)}
      </>
    );
  };
  const taskForm = (t: Task) => {
    const F = FORMS[t.type];
    return F && w ? (
      <F
        key={t.id}
        t={t}
        w={w}
        fail={setFormErr}
        done={(m, next) => saved(m, next[0] && t.type === 'receive' ? { k: 'batch', id: next[0] } : next[0] ? null : undefined)}
      />
    ) : null;
  };

  /** everything there is to do in a part of the store (null = the whole store) */
  interface Todo {
    key: string;
    topic: string;
    title: string;
    sub: string;
    tone: string;
    go: () => void;
  }
  const todosIn = (ids: string[] | null): Todo[] => {
    const inScope = (ov?.batches ?? []).filter((b) => (ids ? !!b.position_id && ids.includes(b.position_id) : true));
    const out: Todo[] = [];
    if (!ids) {
      arriving.forEach((t) => out.push({ key: t.id, topic: 'Receive', title: `Receive ${t.codes[0]}`, sub: t.sub, tone: 'bg-[#e0a020]', go: () => choose({ k: 'con', id: t.id }, ['arriving']) }));
      loose.forEach((b) => out.push({ key: `p:${b.code}`, topic: 'Put in a box', title: `${b.code} · ${PNAME[b.product]}`, sub: `${kg(b.kg)} · not in a box yet`, tone: 'bg-honey', go: () => choose({ k: 'batch', id: b.code }, ['loose'], 'place') }));
    }
    inScope
      .filter((b) => b.position_id && (b.moisture_flag === 'REDRY' || b.moisture_flag === 'WATCH' || b.check_due))
      .forEach((b) => out.push({
        key: `m:${b.code}`,
        topic: 'Take moisture',
        title: `${b.code} · ${PNAME[b.product]}`,
        sub: `${b.position}${b.last_moisture_pct != null ? ` · last ${b.last_moisture_pct} %` : ''} · ${b.moisture_flag === 'REDRY' ? 're-dry' : b.moisture_flag === 'WATCH' ? 'watch' : 'check due'}`,
        tone: b.moisture_flag === 'REDRY' ? 'bg-cherry' : 'bg-honey',
        go: () => choose({ k: 'batch', id: b.code }, pathTo(b.position_id), 'moist'),
      }));
    inScope.forEach((b) => {
      if (!b.position_id) return;
      tasksFor(b.code).forEach((t) => out.push({ key: t.id, topic: 'Send out', title: `${t.action}: ${b.code}`, sub: `${PNAME[b.product]} · ${kg(b.kg)} · ${b.position}`, tone: 'bg-[#2e8b57]', go: () => choose({ k: 'batch', id: b.code }, pathTo(b.position_id), `t:${t.id}`) }));
    });
    return out;
  };
  const TodoList = ({ items, empty }: { items: Todo[]; empty: string }) => {
    if (!items.length) return <p className="rounded-xl border border-white/60 bg-white/40 px-3 py-3 text-sm text-muted">{empty}</p>;
    const topics = items.map((x) => x.topic).filter((x, i, a) => a.indexOf(x) === i);
    return (
      <div className="space-y-3">
        {topics.map((tp) => (
          <div key={tp}>
            <div className="mb-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-ink/60">
              {tp} · {items.filter((x) => x.topic === tp).length}
            </div>
            <ul className="space-y-1">
              {items.filter((x) => x.topic === tp).map((x) => (
                <li key={x.key}>
                  <button type="button" onClick={x.go} className="flex min-h-11 w-full items-center gap-2.5 rounded-xl border border-white/60 bg-white/55 px-3 py-1.5 text-left transition hover:bg-white/80">
                    <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${x.tone}`} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-ink">{x.title}</span>
                      <span className="block truncate text-xs text-muted">{x.sub}</span>
                    </span>
                    <span className="shrink-0 text-xs font-semibold text-gold-deep">Do it ›</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    );
  };
  const allTodos = todosIn(null);

  let panel: ReactNode = null;
  let title = '';
  let sub = '';
  if (!sel || (sel.k === 'section' && sel.id === 'store')) {
    title = 'Jobs in the store';
    sub = `${allTodos.length} things to do · ${kg(placedKg, 0)} in ${usedBoxes} places`;
    panel = <TodoList items={allTodos} empty="Nothing waiting. Every batch is in a box and checked." />;
  } else if (sel.k === 'section') {
    const id = sel.id;
    title = { arriving: 'Arriving', loose: 'Not placed', store: 'In the store', out: 'Going out' }[id];
    sub = {
      arriving: `${arriving.length} deliveries on the road to this store · ${kg(arrivingKg, 0)}`,
      loose: `${loose.length} batches waiting for a box · ${kg(looseKg, 0)}`,
      store: `${kg(placedKg, 0)} in ${usedBoxes} of ${ov?.positions.filter((p) => p.active).length ?? 0} places`,
      out: `${outTasks.length} batches ready to go to the next step`,
    }[id];
    const list = id === 'arriving' ? arriving.map((t) => ({ key: t.id, s: { k: 'con', id: t.id } as Sel, a: t.title, b: t.sub, c: kg(t.kg, 0) }))
      : id === 'loose' ? loose.map((b) => ({ key: b.code, s: { k: 'batch', id: b.code } as Sel, a: `${b.code} · ${PNAME[b.product]}`, b: 'not in a box yet', c: kg(b.kg) }))
      : id === 'out' ? outTasks.map((t) => ({ key: t.id, s: { k: 'batch', id: t.codes[0] } as Sel, a: t.title, b: t.sub, c: t.action ?? '' }))
      : [
          ...units.map((u) => ({ key: u.name, s: { k: 'rack', id: u.name } as Sel, a: u.name, b: `${u.boxes.filter((b) => b.kg > 0.001).length} of ${u.boxes.length} boxes in use`, c: kg(u.boxes.reduce((a, b) => a + b.kg, 0), 0) })),
          ...areas.map(([n, ps]) => ({ key: `a:${n}`, s: { k: 'area', id: n } as Sel, a: n, b: `${ps.filter((p) => p.kg > 0.001).length} of ${ps.length} places in use`, c: kg(ps.reduce((a, p) => a + p.kg, 0), 0) })),
        ];
    panel = list.length ? (
      <ul className="space-y-1.5">
        {list.map((x) => (
          <li key={x.key}>
            <button type="button" onClick={() => choose(x.s, x.s.k === 'batch' ? pathTo(ov?.batches.find((b) => b.code === x.s.id)?.position_id ?? null) : [])} className="flex min-h-12 w-full items-center gap-3 rounded-xl border border-white/60 bg-white/55 px-3 py-2 text-left transition hover:bg-white/80">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-ink">{x.a}</span>
                <span className="block truncate text-xs text-muted">{x.b}</span>
              </span>
              <span className="shrink-0 text-xs font-semibold text-gold-deep">{x.c} ›</span>
            </button>
          </li>
        ))}
      </ul>
    ) : (
      <p className="text-sm text-muted">Nothing here right now.</p>
    );
  } else if (sel.k === 'con') {
    const t = arriving.find((x) => x.id === sel.id);
    title = t?.title ?? 'Delivery';
    sub = t?.sub ?? 'Already received';
    panel = t ? (
      <>
        <p className="mb-3 text-xs text-muted">Weigh each lot in and put it straight into a box. Coffee only moves on from a store place.</p>
        {taskForm(t)}
      </>
    ) : (
      <p className="text-sm text-muted">This delivery is no longer on the road.</p>
    );
  } else if (sel.k === 'batch' && batch) {
    title = `${batch.code} · ${PNAME[batch.product]}${batch.kind === 'MICRO' ? ' (micro-lot)' : ''}`;
    sub = [kg(batch.kg), batch.position ? `in ${batch.position}` : 'not in a box yet', batch.bag_count && `${batch.bag_count} bags`, batch.farmers && `${batch.farmers} farmer${batch.farmers === 1 ? '' : 's'}`, `${batch.age_days} d in store`].filter(Boolean).join(' · ');
    const out = tasksFor(batch.code);
    const list: [string, string][] = [
      ...(batch.position_id ? out.map((t) => [`t:${t.id}`, t.action ?? 'Send out'] as [string, string]) : []),
      [batch.position_id ? 'move' : 'place', batch.position_id ? 'Move box' : 'Put in a box'],
      ...(ov?.limits[batch.product] ? [['moist', 'Moisture'] as [string, string]] : []),
      ['count', 'Count'],
    ];
    panel = (
      <>
        <div className="mb-3 flex flex-wrap gap-1.5 text-xs">
          {batch.moisture_flag && FLAG[batch.moisture_flag] && <span className={`rounded-full px-2.5 py-1 font-semibold ${FLAG[batch.moisture_flag][1]}`}>{FLAG[batch.moisture_flag][0]}</span>}
          {batch.check_due && <span className={`rounded-full px-2.5 py-1 font-semibold ${FLAG.DUE[1]}`}>moisture check due</span>}
          {batch.last_moisture_pct != null && <span className="rounded-full bg-white px-2.5 py-1 text-muted">moisture {batch.last_moisture_pct} %</span>}
          {batch.grade && <span className="rounded-full bg-white px-2.5 py-1 text-muted">{batch.grade.replace(/_/g, ' ').toLowerCase()}</span>}
          {!batch.position_id && <span className="rounded-full bg-honey-soft px-2.5 py-1 font-semibold text-honey">put it in a box before it can move on</span>}
          {batch.position_id && !out.length && <span className="rounded-full bg-white px-2.5 py-1 text-muted">no next step waiting</span>}
        </div>
        {tabs(list, (k) =>
          k.startsWith('t:') ? (
            batch.moisture_flag === 'REDRY' ? (
              <p className="rounded-xl bg-cherry-soft px-4 py-3 text-sm text-cherry">🔒 Too wet to send out. Re-dry it, then take a new moisture reading; it unlocks when the reading is fine.</p>
            ) : (
              taskForm(out.find((t) => `t:${t.id}` === k)!)
            )
          ) : k === 'move' || k === 'place' ? (
            <MoveForm key={batch.code} b={batch} positions={ov!.positions} saved={saved} fail={setFormErr} />
          ) : k === 'moist' ? (
            <MoistureForm key={batch.code} b={batch} limits={ov!.limits} saved={saved} fail={setFormErr} />
          ) : (
            <CountForm batches={[batch]} what={batch.code} saved={saved} fail={setFormErr} />
          ),
        )}
        <p className="mt-4 text-xs text-muted">
          History, labels and corrections: <Link href="/store" className="text-gold-deep underline">Central store</Link>.
        </p>
      </>
    );
  } else if (sel.k === 'box' && box) {
    const bs = byPos.get(box.id) ?? [];
    title = `Box ${box.code}`;
    sub = `${Math.round(box.kg)} of ${box.capacity_kg ?? '–'} kg${box.rack_level ? ` · shelf ${box.rack_level}` : ''}${box.label ? ` · ${box.label}` : ''}`;
    const todo = todosIn([box.id]);
    panel = tabs(
      [
        ['todo', `To do here (${todo.length})`],
        ['in', `In this box (${bs.length})`],
        ['count', 'Count the box'],
      ],
      (k) =>
        k === 'todo' ? (
          <TodoList items={todo} empty={bs.length ? 'Nothing to do in this box right now. Count it or open a batch.' : 'Empty box. Put coffee from “Not placed” here.'} />
        ) : k === 'in' ? (
          bs.length ? (
            <ul className="space-y-1.5">
              {bs.map((b) => (
                <li key={b.code}>
                  <button type="button" onClick={() => choose({ k: 'batch', id: b.code })} className="flex min-h-12 w-full items-center gap-3 rounded-xl border border-white/60 bg-white/55 px-3 py-2 text-left transition hover:bg-white/80">
                    <BatchImg product={b.product} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-ink">{b.code}</span>
                      <span className="block truncate text-xs text-muted">
                        {PNAME[b.product]}
                        {tasksFor(b.code)[0] ? ` · ready: ${tasksFor(b.code)[0].action}` : ''}
                      </span>
                    </span>
                    <span className="tabular text-sm text-ink">{kg(b.kg)}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">Empty. Choose a batch under “Not placed” to put it here.</p>
          )
        ) : (
          <CountForm batches={bs} what={`box ${box.code}`} saved={saved} fail={setFormErr} />
        ),
    );
  } else if (sel.k === 'side' || sel.k === 'rack' || sel.k === 'area') {
    const ids =
      sel.k === 'side' ? sideBoxes(sel.rack, sel.face).map((b) => b.id)
      : sel.k === 'rack' ? (units.find((u) => u.name === sel.id)?.boxes ?? []).map((b) => b.id)
      : (areas.find(([a]) => a === sel.id)?.[1] ?? []).map((p) => p.id);
    const bs = batchesIn(ids);
    title = sel.k === 'side' ? `${sel.rack} · ${SIDES.find(([f]) => f === sel.face)?.[1]}` : sel.id;
    sub = `${kg(bs.reduce((a, b) => a + b.kg, 0), 0)} in ${ids.filter((i) => (posById.get(i)?.kg ?? 0) > 0.001).length} of ${ids.length} places`;
    const todo = todosIn(ids);
    const what = title;
    panel = tabs(
      [
        ['todo', `To do here (${todo.length})`],
        ['count', sel.k === 'rack' ? 'Count the rack' : sel.k === 'side' ? 'Count this wall' : 'Count it all'],
      ],
      (k) => (k === 'todo' ? <TodoList items={todo} empty="Nothing waiting here. All checked and nothing ready to go." /> : <CountForm batches={bs} what={what} saved={saved} fail={setFormErr} />),
    );
  } else if (sel.k === 'out') {
    const ts = outOf(sel.id);
    title = OUT.find(([k]) => k === sel.id)![1];
    sub = `${ts.length} ready`;
    panel = ts.length ? (
      tabs(ts.map((t) => [`t:${t.id}`, t.codes[0]]), (k) => {
        const t = ts.find((x) => `t:${x.id}` === k)!;
        return (
          <>
            <p className="mb-2 text-sm text-ink">
              <b>{t.title}</b> <span className="text-muted">· {t.sub}</span>
            </p>
            {taskForm(t)}
          </>
        );
      })
    ) : (
      <p className="text-sm text-muted">Nothing ready to go this way right now.</p>
    );
  }

  const chip = (id: 'arriving' | 'loose' | 'store', label: string, value: string, tone: string) => (
    <button type="button" onClick={() => choose({ k: 'section', id }, [id])} aria-pressed={same(sel, { k: 'section', id })} className={`flex min-h-10 items-center gap-2 rounded-xl border px-3 text-left text-xs transition ${same(sel, { k: 'section', id }) ? 'border-gold bg-white/80' : 'border-white/60 bg-white/40 hover:bg-white/70'}`}>
      <span className={`h-2 w-2 rounded-full ${tone}`} />
      <span className="text-ink/70">{label}</span>
      <span className="tabular font-semibold text-ink">{value}</span>
    </button>
  );

  /** the best free place for a batch (same coffee first, then the emptiest that fits) */
  const bestBox = (b: { kg: number; product: string }) => {
    const c = rankPlaces(ov?.positions ?? [], b).find((o) => o.fits);
    return c ? `${c.code}${c.free_kg != null ? ` (${Math.round(c.free_kg)} kg free)` : ''}` : null;
  };
  const openCard = (o: BoardOpen) => {
    if (o.k === 'con') choose({ k: 'con', id: o.id }, [], '', true);
    else if (o.k === 'batch') choose({ k: 'batch', id: o.code }, [], o.tab, true);
    else choose({ k: 'box', id: o.id }, [], o.tab, true);
  };

  return (
    <div ref={wrap} className={`${full ? 'fixed inset-0 z-[60]' : 'relative h-[calc(100dvh-65px)] min-h-[560px]'} overflow-hidden ${view === 'board' ? 'bg-[#f1ebe2]' : 'bg-[#2c2a27]'}`}>
      {/* the board: every job as a card */}
      {view === 'board' && ov && (
        <div className="absolute inset-x-0 bottom-0 top-[140px] md:top-[84px]">
          <StoreBoard
            arriving={arriving}
            loose={loose}
            batches={ov.batches}
            outTasks={outTasks}
            countDue={today?.count_due ?? []}
            countEvery={today?.count_every_days ?? 30}
            done={today?.done ?? []}
            bestBox={bestBox}
            onOpen={openCard}
          />
        </div>
      )}
      {/* the room fills the page */}
      {view === 'room' && (
      <div className="absolute inset-0">
        {unit ? (
          <RackRoom3D
            bare
            resetKey={resetKey}
            height="h-full"
            title={unit.name}
            boxes={unit.boxes}
            levels={unit.levels}
            selectedId={box?.id ?? null}
            dimIds={sel?.k === 'side' ? new Set(unit.boxes.filter((b) => b.face !== sel.face).map((b) => b.id)) : undefined}
            onBox={(b) => choose({ k: 'box', id: b.id }, pathTo(b.id), 'todo')}
          />
        ) : (
          <div className="grid h-full place-items-center text-sm text-night-muted">{ov ? 'No rack set up yet: add one in Central store → Edit layout.' : 'Opening the store room…'}</div>
        )}
      </div>
      )}

      {/* top bar */}
      <div className={`absolute inset-x-3 top-3 z-10 flex flex-wrap items-center gap-2 rounded-2xl px-4 py-2.5 room-glass border border-white/50 bg-[rgba(255,250,242,0.42)] shadow-[0_10px_40px_rgba(20,10,5,0.35)] backdrop-blur-2xl backdrop-saturate-150`}>
        <div className="mr-2 min-w-0 shrink-0">
          <h1 className="font-display text-2xl leading-tight text-ink">Store room</h1>
          <p className="truncate text-xs text-ink/70">
            {ov ? `${kg(ov.total_kg, 0)} in store${totalCap ? ` · ${Math.round((placedKg / totalCap) * 100)} % full` : ''}${unit ? ` · ${unit.name}` : ''}` : 'Loading…'}
          </p>
        </div>
        {view === 'board' && <p className="hidden flex-1 text-sm text-ink/70 md:block">Each card is one job, oldest first. Press its button, do it, done.</p>}
        <div className={`hidden flex-1 flex-wrap items-center gap-1.5 ${view === 'room' ? 'md:flex' : ''}`}>
          {chip('arriving', 'Arriving', String(arriving.length), 'bg-[#e0a020]')}
          <span className="text-ink/40" aria-hidden>›</span>
          {chip('loose', 'Not placed', String(loose.length), loose.length ? 'bg-honey' : 'bg-[#2e8b57]')}
          <span className="text-ink/40" aria-hidden>›</span>
          {chip('store', 'In boxes', kg(placedKg, 0), 'bg-[#2e8b57]')}
          <span className="text-ink/40" aria-hidden>›</span>
          <button type="button" onClick={() => choose({ k: 'section', id: 'out' }, ['out'])} title={OUT.map(([k, l]) => `${l}: ${outOf(k).length}`).join(' · ')} className={`flex min-h-10 items-center gap-2 rounded-xl border px-3 text-xs transition ${same(sel, { k: 'section', id: 'out' }) ? 'border-gold bg-white/80' : 'border-white/60 bg-white/40 hover:bg-white/70'}`}>
            <span className="h-2 w-2 rounded-full bg-[#c8453b]" />
            <span className="text-ink/70">Going out</span> <span className="tabular font-semibold text-ink">{outTasks.length}</span>
          </button>
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          <div role="group" aria-label="View" className="flex rounded-xl border border-white/60 bg-white/40 p-0.5">
            {(['board', 'room'] as const).map((v) => (
              <button key={v} type="button" aria-pressed={view === v} onClick={() => { setView(v); setPopup(v === 'room'); setJobOnly(false); if (v === 'room') setSel(null); }} className={`min-h-9 rounded-[10px] px-3 text-sm font-semibold ${view === v ? 'bg-[#1e1d21] text-gold-bright' : 'text-ink'}`}>
                {v === 'board' ? 'Jobs board' : '3D room'}
              </button>
            ))}
          </div>
          {ov && ov.stores.length > 1 && (
            <select value={ov.location_id} onChange={(e) => { setStore(e.target.value); setSel(null); }} aria-label="Store" className="min-h-10 rounded-xl border border-white/60 bg-white/50 px-2 text-sm text-ink">
              {ov.stores.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          )}
          {view === 'room' && (
          <>
          <button type="button" onClick={() => { setSel(null); setPopup(true); setTab(''); setJobOnly(false); }} className="gold-fill min-h-10 rounded-xl px-3 text-sm font-semibold">
            Jobs {allTodos.length ? `(${allTodos.length})` : ''}
          </button>
          <button type="button" onClick={() => setTreeOpen((v) => !v)} aria-pressed={treeOpen} className="min-h-10 rounded-xl border border-white/60 bg-white/40 px-3 text-sm text-ink hover:bg-white/70">
            Tree
          </button>
          <button type="button" onClick={() => setResetKey((n) => n + 1)} className="hidden min-h-10 rounded-xl border border-white/60 bg-white/40 px-3 text-sm text-ink hover:bg-white/70 sm:block">
            Reset view
          </button>
          </>
          )}
          <button type="button" onClick={() => setFull((v) => !v)} aria-label={full ? 'Leave full screen' : 'Full screen'} title={full ? 'Leave full screen' : 'Full screen'} className="grid min-h-10 w-10 place-items-center rounded-xl border border-white/60 bg-white/40 text-ink hover:bg-white/70">
            {full ? '⤡' : '⤢'}
          </button>
        </div>
      </div>

      {/* the tree, floating on the left */}
      {treeOpen && view === 'room' && (
        <nav aria-label="Store tree" className={`absolute bottom-3 left-3 top-[140px] z-10 md:top-[84px] w-[min(330px,calc(100%-1.5rem))] overflow-y-auto rounded-3xl p-2.5 room-glass border border-white/50 bg-[rgba(255,250,242,0.42)] shadow-[0_10px_40px_rgba(20,10,5,0.35)] backdrop-blur-2xl backdrop-saturate-150`}>
            <ul className="space-y-0.5">
              <Node depth={0} icon={<Icon c="bg-[#fbe9c4] text-[#8a5a00]">🚚</Icon>} label="Arriving" sub={arriving.length ? `${arriving.length} on the road` : 'nothing on the road'} right={arriving.length ? kg(arrivingKg, 0) : ''} open={open.has('arriving')} onToggle={arriving.length ? () => toggle('arriving') : undefined} selected={same(sel, { k: 'section', id: 'arriving' })} onSelect={() => choose({ k: 'section', id: 'arriving' }, ['arriving'])}>
                {arriving.map((t) => (
                  <Node key={t.id} depth={1} icon={<Icon c="bg-white text-ink">📦</Icon>} label={t.codes[0]} sub={t.sub} right={kg(t.kg, 0)} warn={!!t.urgent} selected={same(sel, { k: 'con', id: t.id })} onSelect={() => choose({ k: 'con', id: t.id })} />
                ))}
              </Node>
              <Node depth={0} icon={<Icon c={loose.length ? 'bg-honey-soft text-honey' : 'bg-[#e6f3ea] text-[#1f5e3a]'}>⤓</Icon>} label="Not placed" sub={loose.length ? 'put these in a box first' : 'everything is in a box'} right={loose.length ? String(loose.length) : ''} warn={loose.length > 0} open={open.has('loose')} onToggle={loose.length ? () => toggle('loose') : undefined} selected={same(sel, { k: 'section', id: 'loose' })} onSelect={() => choose({ k: 'section', id: 'loose' }, ['loose'])}>
                {loose.map((b) => batchNode(b, 1))}
              </Node>
              <Node depth={0} icon={<Icon c="bg-[#6b2a22] text-[#f3e9dc]">▤</Icon>} label="In the store" sub={`${usedBoxes} places in use`} right={kg(placedKg, 0)} open={open.has('store')} onToggle={() => toggle('store')} selected={same(sel, { k: 'section', id: 'store' })} onSelect={() => choose({ k: 'section', id: 'store' }, ['store'])}>
                {units.map((u) => {
                  const rk = `rack:${u.name}`;
                  return (
                    <Node key={u.name} depth={1} icon={<Icon c="bg-[#2c2a27] text-gold-bright">▦</Icon>} label={u.name} sub={`${u.boxes.filter((b) => b.kg > 0.001).length} of ${u.boxes.length} boxes in use`} right={kg(u.boxes.reduce((a, b) => a + b.kg, 0), 0)} warn={u.boxes.some((b) => b.flag)} open={open.has(rk)} onToggle={() => toggle(rk)} selected={same(sel, { k: 'rack', id: u.name })} onSelect={() => choose({ k: 'rack', id: u.name }, [rk])}>
                      {SIDES.map(([face, name]) => {
                        const bx = sideBoxes(u.name, face);
                        if (!bx.length) return null;
                        const sk = `side:${u.name}:${face}`;
                        return (
                          <Node key={face} depth={2} icon={<Icon c="bg-[#0f6e5f]/15 text-[#0f6e5f]">┃</Icon>} label={name} sub={bx.map((b) => b.code).join(' · ')} right={kg(bx.reduce((a, b) => a + b.kg, 0), 0)} warn={bx.some((b) => b.flag)} open={open.has(sk)} onToggle={() => toggle(sk)} selected={same(sel, { k: 'side', id: sk, rack: u.name, face })} onSelect={() => choose({ k: 'side', id: sk, rack: u.name, face }, [sk])}>
                            {bx.slice().reverse().map((b) => boxNode(posById.get(b.id)!, 3, `${b.code} · shelf ${b.level}`))}
                          </Node>
                        );
                      })}
                    </Node>
                  );
                })}
                {areas.map(([name, ps]) => {
                  const ak = `area:${name}`;
                  return (
                    <Node key={name} depth={1} icon={<Icon c="bg-white text-ink">▭</Icon>} label={name} sub={`${ps.filter((p) => p.kg > 0.001).length} of ${ps.length} places in use`} right={kg(ps.reduce((a, p) => a + p.kg, 0), 0)} warn={ps.some((p) => p.flag)} open={open.has(ak)} onToggle={() => toggle(ak)} selected={same(sel, { k: 'area', id: name })} onSelect={() => choose({ k: 'area', id: name }, [ak])}>
                      {ps.map((p) => boxNode(p, 2, `${p.code}${p.label ? ` · ${p.label}` : ''}`))}
                    </Node>
                  );
                })}
              </Node>
              <Node depth={0} icon={<Icon c="bg-cherry-soft text-cherry">⇥</Icon>} label="Going out" sub="ready for the next step" right={outTasks.length ? String(outTasks.length) : ''} open={open.has('out')} onToggle={() => toggle('out')} selected={same(sel, { k: 'section', id: 'out' })} onSelect={() => choose({ k: 'section', id: 'out' }, ['out'])}>
                {OUT.map(([k, l]) => {
                  const ts = outOf(k);
                  const ok = `out:${k}`;
                  return (
                    <Node key={k} depth={1} icon={<Icon c="bg-white text-ink">→</Icon>} label={l} sub={ts.length ? ts.map((t) => t.codes[0]).join(' · ') : 'nothing ready'} right={ts.length ? String(ts.length) : ''} open={open.has(ok)} onToggle={ts.length ? () => toggle(ok) : undefined} selected={same(sel, { k: 'out', id: k })} onSelect={() => choose({ k: 'out', id: k }, [ok])}>
                      {ts.map((t) => {
                        const b = ov?.batches.find((x) => x.code === t.codes[0]);
                        return b ? <Node key={t.id} depth={2} icon={<BatchImg product={b.product} />} label={b.code} sub={`${t.action} · ${b.position ?? 'not placed'}`} right={kg(b.kg)} selected={same(sel, { k: 'batch', id: b.code })} onSelect={() => { choose({ k: 'batch', id: b.code }, pathTo(b.position_id)); setTab(`t:${t.id}`); }} /> : null;
                      })}
                    </Node>
                  );
                })}
              </Node>
            </ul>
        </nav>
      )}

      {/* messages */}
      {(flash || err) && (
        <div role="status" className={`absolute left-1/2 top-[84px] z-20 flex max-w-[min(560px,90%)] -translate-x-1/2 items-center gap-3 rounded-2xl px-4 py-2.5 text-sm ${err ? 'bg-cherry-soft/90 text-cherry' : 'bg-[#e6f3ea]/90 text-[#1f5e3a]'} shadow-lg backdrop-blur`}>
          <span>{err ?? `✓ ${flash}`}</span>
          <button type="button" onClick={() => { setFlash(null); setErr(null); }} className="text-xs underline">
            hide
          </button>
        </div>
      )}

      {/* the job pop-up, on the right */}
      {view === 'board' && popup && <button type="button" aria-label="Close the job" onClick={() => setPopup(false)} className="absolute inset-0 z-10 bg-[#1e1d21]/25 backdrop-blur-[2px]" />}
      {popup ? (
        <section aria-live="polite" aria-label="Jobs" className={`absolute bottom-3 right-3 top-[42%] z-20 flex md:top-[84px] w-[min(460px,calc(100%-1.5rem))] flex-col rounded-3xl room-glass border border-white/50 bg-[rgba(255,250,242,0.42)] shadow-[0_10px_40px_rgba(20,10,5,0.35)] backdrop-blur-2xl backdrop-saturate-150`}>
          <div className="flex items-start gap-3 border-b border-white/50 px-5 pb-3 pt-4">
            {batch && IMG[batch.product] && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={IMG[batch.product]} alt="" className="h-12 w-12 shrink-0 rounded-full object-cover shadow" />
            )}
            {sel?.k === 'box' && box && <span className="mt-1 scale-125"><Crate p={box} /></span>}
            <div className="min-w-0 flex-1">
              <h2 className="font-display text-xl leading-tight text-ink">{title}</h2>
              <p className="text-xs text-ink/70">{sub}</p>
            </div>
            <button type="button" onClick={() => setPopup(false)} aria-label="Close" className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-white/60 bg-white/50 text-ink hover:bg-white/80">
              ×
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5 pt-3">
            {!ov ? <p className="text-sm text-muted">Loading the store…</p> : panel}
            {formErr && <p className="mt-3 rounded-xl bg-cherry-soft px-3 py-2 text-sm text-cherry">{formErr}</p>}
          </div>
        </section>
      ) : view === 'board' ? null : (
        <button type="button" onClick={() => setPopup(true)} className={`absolute bottom-4 right-4 z-10 rounded-2xl px-4 py-3 text-sm font-semibold text-ink room-glass border border-white/50 bg-[rgba(255,250,242,0.42)] shadow-[0_10px_40px_rgba(20,10,5,0.35)] backdrop-blur-2xl backdrop-saturate-150`}>
          {title} · open jobs
        </button>
      )}

      {view === 'room' && <p className="pointer-events-none absolute bottom-4 left-1/2 z-0 -translate-x-1/2 rounded-full bg-[#1e1d21]/60 px-3 py-1 text-xs text-night-text backdrop-blur">
        Drag to look around · tap a box for its jobs
      </p>}
    </div>
  );
}
