'use client';

/**
 * Roasting: green beans from the Central store -> one roast on the 2 kg roaster (numbers from an
 * Artisan .alog file or typed in) -> roasted coffee back to the store, resting 5 days before packing.
 */
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import RoastCurve, { Curve, mmss, Phases } from '@/components/roasting/RoastCurve';
import { printBatchLabels } from '@/lib/storeLabel';

/* ------------------------------------------------------------------ types */

interface Green {
  code: string;
  kind: 'MIXED' | 'MICRO';
  kg: number;
  grade: string | null;
  process_method: string | null;
  moisture: number | null;
  position: string | null;
  mill_run: string | null;
  farmers: number;
  districts: string | null;
}
interface Roast {
  id: string;
  code: string;
  roasted_at: string;
  roaster: string;
  level: string;
  profile: string | null;
  green_kg: number;
  roasted_kg: number;
  loss_pct: number;
  charge_temp: number | null;
  tp_time: number | null;
  tp_temp: number | null;
  dry_time: number | null;
  fc_time: number | null;
  fc_temp: number | null;
  drop_time: number | null;
  drop_temp: number | null;
  dev_time: number | null;
  dtr_pct: number | null;
  agtron: number | null;
  source: string;
  file_name: string | null;
  operator: string | null;
  note: string | null;
  rest_days: number;
  inputs?: string;
  output?: string | null;
  spark?: (number | null)[];
}
interface Detail extends Omit<Roast, 'inputs' | 'output'> {
  curve: Curve | null;
  inputs: { code: string; grade: string | null; kind: string; kg: number; mill_run: string | null }[];
  output: { code: string; kg: number; status: string; position: string | null; rest_until: string | null } | null;
  farmers: { name: string; district: string; altitude: number | null; kg: number }[];
  previous: { code: string; curve: Curve } | null;
}
interface Resting {
  code: string;
  kg: number;
  kind: string;
  level: string;
  roast: string;
  profile: string | null;
  position: string | null;
  roasted_at: string;
  rest_until: string | null;
  days: number;
  ready: boolean;
}
interface Overview {
  roaster: { name: string; capacity_kg: number; max_charge_kg: number };
  levels: Record<string, string>;
  rest_days: number;
  profiles: string[];
  green: Green[];
  roasts: Roast[];
  resting: Resting[];
  stats: { roasts_today: number; green_week_kg: number; roasted_week_kg: number; avg_loss_pct: number | null; resting_kg: number; ready_kg: number };
}
interface Parsed {
  title: string | null;
  roasted_on: string | null;
  green_kg: number | null;
  roasted_kg: number | null;
  charge_temp: number | null;
  tp_time: number | null;
  tp_temp: number | null;
  dry_time: number | null;
  fc_time: number | null;
  fc_temp: number | null;
  drop_time: number | null;
  drop_temp: number | null;
  curve: Curve;
  file_name: string | null;
}

/* ------------------------------------------------------------------ helpers */

// roast colour: one brown hue, light -> dark
const LEVEL: Record<string, { label: string; color: string }> = {
  LIGHT: { label: 'Light', color: '#c8955a' },
  MEDIUM_LIGHT: { label: 'Medium-light', color: '#a8703e' },
  MEDIUM: { label: 'Medium', color: '#86532b' },
  MEDIUM_DARK: { label: 'Medium-dark', color: '#5f3a1f' },
  DARK: { label: 'Dark', color: '#3b2414' },
};
const GRADE: Record<string, string> = { SCREEN_17: 'Screen 17', SCREEN_16: 'Screen 16', SCREEN_15: 'Screen 15', SCREEN_18: 'Screen 18+', SCREEN_14: 'Screen 14–15', SCREEN_LOW: 'Below 14', REJECT: 'Below 15 & rejects' };
const METHOD: Record<string, string> = { WASHED: 'Washed', NATURAL: 'Natural', HONEY: 'Honey', ANAEROBIC: 'Anaerobic' };
const kg = (n: number | null | undefined, d = 2) => (n == null ? '–' : `${n.toLocaleString('en-IN', { maximumFractionDigits: d })} kg`);
const when = (s: string) => new Date(s).toLocaleString('en-GB', { timeZone: 'Asia/Kathmandu', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const ref = () => `roast-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
/** "8:45", "8.45" or "525" (seconds) -> seconds */
function secs(v: string): number | null {
  const s = v.trim();
  if (!s) return null;
  const m = s.match(/^(\d{1,2})[:.](\d{1,2})$/);
  if (m) return parseInt(m[1]) * 60 + parseInt(m[2]);
  return /^\d+$/.test(s) ? parseInt(s) : null;
}
const num = (v: string) => (v.trim() === '' || isNaN(parseFloat(v)) ? null : parseFloat(v));

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...init });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof d.detail === 'string' ? d.detail : Array.isArray(d.detail) ? d.detail[0]?.msg ?? `HTTP ${res.status}` : `HTTP ${res.status}`);
  return d as T;
}

function Level({ l }: { l: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span className="inline-block h-3 w-3 rounded-full border border-black/10" style={{ background: LEVEL[l]?.color }} />
      {LEVEL[l]?.label ?? l}
    </span>
  );
}
function greenLabel(g: Pick<Green, 'grade' | 'process_method'>) {
  return [g.grade ? GRADE[g.grade] ?? g.grade : 'Green', g.process_method ? METHOD[g.process_method] : null].filter(Boolean).join(' · ');
}
function Spark({ v }: { v: (number | null)[] }) {
  const xs = v.filter((x): x is number => x != null);
  if (xs.length < 3) return null;
  const hi = Math.max(...xs), lo = Math.min(...xs);
  const pts = v.map((y, i) => (y == null ? null : `${(i / (v.length - 1)) * 80},${22 - ((y - lo) / (hi - lo || 1)) * 20}`)).filter(Boolean);
  return (
    <svg viewBox="0 0 80 24" className="h-6 w-20" aria-hidden>
      <polyline points={pts.join(' ')} fill="none" stroke="#8a3b12" strokeWidth={1.6} />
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
      <div role="dialog" aria-label={title} className="h-full w-full max-w-3xl overflow-y-auto bg-cream shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-line bg-cream/95 px-5 py-4 backdrop-blur">
          <div>
            <h2 className="font-display text-2xl text-ink">{title}</h2>
            {sub}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="h-10 w-10 rounded-full border border-line bg-white text-lg text-muted">
            ×
          </button>
        </div>
        <div className="px-5 py-5">{children}</div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ new roast */

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="block text-xs text-muted">{label}</span>
      {children}
      {hint && <span className="block text-[11px] text-muted">{hint}</span>}
    </label>
  );
}
const inp = 'tabular mt-0.5 h-11 w-full rounded-xl border border-line bg-white px-3 text-base';

function NewRoast({ o, preset, initial, onClose, onDone }: { o: Overview; preset?: string | null; initial?: Parsed | null; onClose: () => void; onDone: (code: string, msg: string) => void }) {
  const last = o.roasts[0];
  const [lines, setLines] = useState<{ code: string; kg: string }[]>([{ code: preset ?? o.green[0]?.code ?? '', kg: String(Math.min(o.roaster.capacity_kg, o.green.find((g) => g.code === (preset ?? o.green[0]?.code))?.kg ?? o.roaster.capacity_kg)) }]);
  const [level, setLevel] = useState(last?.level ?? 'MEDIUM');
  const [profile, setProfile] = useState(last?.profile ?? '');
  const [v, setV] = useState<Record<string, string>>({ roasted: '', charge: '', tp: '', tpT: '', dry: '', fc: '', fcT: '', drop: '', dropT: '', agtron: '', operator: last?.operator ?? '', note: '' });
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setV((s) => ({ ...s, [k]: e.target.value }));

  const green = lines.reduce((a, l) => a + (parseFloat(l.kg) || 0), 0);
  const roasted = num(v.roasted);
  const loss = roasted && green ? ((green - roasted) / green) * 100 : null;
  const fc = secs(v.fc), drop = secs(v.drop);
  const dev = fc != null && drop != null ? drop - fc : null;
  const dtr = dev != null && drop ? (dev / drop) * 100 : null;
  const over = green > o.roaster.max_charge_kg + 1e-9;

  function apply(p: Parsed) {
      setParsed(p);
      const t = (s: number | null) => (s == null ? '' : mmss(s));
      setV((s) => ({
        ...s,
        roasted: p.roasted_kg ? String(p.roasted_kg) : s.roasted,
        charge: p.charge_temp?.toString() ?? '',
        tp: t(p.tp_time),
        tpT: p.tp_temp?.toString() ?? '',
        dry: t(p.dry_time),
        fc: t(p.fc_time),
        fcT: p.fc_temp?.toString() ?? '',
        drop: t(p.drop_time),
        dropT: p.drop_temp?.toString() ?? '',
      }));
      if (p.green_kg && lines.length === 1) setLines([{ ...lines[0], kg: String(p.green_kg) }]);
      if (p.title && !profile) setProfile(p.title.slice(0, 60));
  }
  useEffect(() => {
    if (initial) apply(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  async function readFile(f: File) {
    setErr(null);
    if (f.size > 6_000_000) return setErr('That file is too big for a roast file.');
    try {
      const text = await f.text();
      apply(await api<Parsed>('/api/procurement/roasting/parse-alog', { method: 'POST', body: JSON.stringify({ content: text, file_name: f.name }) }));
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not read the file.');
    }
  }

  async function save() {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ code: string; batch: string; loss_pct: number }>('/api/procurement/roasting/roasts', {
        method: 'POST',
        body: JSON.stringify({
          client_ref: ref(),
          inputs: lines.filter((l) => l.code && parseFloat(l.kg) > 0).map((l) => ({ batch_code: l.code, kg: parseFloat(l.kg) })),
          level,
          profile: profile || null,
          roasted_kg: roasted,
          charge_temp: num(v.charge),
          tp_time: secs(v.tp),
          tp_temp: num(v.tpT),
          dry_time: secs(v.dry),
          fc_time: fc,
          fc_temp: num(v.fcT),
          drop_time: drop,
          drop_temp: num(v.dropT),
          agtron: num(v.agtron),
          curve: parsed?.curve ?? null,
          source: parsed ? (parsed.file_name === 'live' ? 'XROS' : 'ARTISAN') : 'MANUAL',
          file_name: parsed?.file_name === 'live' ? null : parsed?.file_name ?? null,
          operator: v.operator || null,
          note: v.note || null,
        }),
      });
      onDone(r.code, `${r.code} saved: ${kg(roasted)} roasted (${r.loss_pct} % loss) is resting in the store as ${r.batch}.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet title="New roast" sub={<p className="text-sm text-muted">{o.roaster.name} · up to {o.roaster.capacity_kg} kg a charge</p>} onClose={onClose}>
      {/* Artisan file */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          const f = e.dataTransfer.files[0];
          if (f) readFile(f);
        }}
        className={`rounded-2xl border-2 border-dashed p-4 text-center transition ${drag ? 'border-gold bg-gold-soft' : 'border-line-strong bg-white'}`}
      >
        {parsed ? (
          <div className="text-left">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-sm font-semibold text-ink">
                ✓ {parsed.file_name === 'live' ? 'Recorded live from the roaster' : parsed.file_name ?? 'Artisan roast'}
                {parsed.title ? ` — ${parsed.title}` : ''}
              </span>
              <button type="button" onClick={() => setParsed(null)} className="text-xs text-muted underline">
                remove
              </button>
            </div>
            <div className="mt-2">
              <RoastCurve curve={parsed.curve} events={{ tp_time: secs(v.tp), dry_time: secs(v.dry), fc_time: fc, drop_time: drop }} height={200} />
            </div>
          </div>
        ) : (
          <>
            <p className="text-sm text-ink">
              Drop the Artisan roast file (<b>.alog</b>) here, or{' '}
              <button type="button" onClick={() => fileRef.current?.click()} className="font-semibold text-gold-deep underline">
                choose it
              </button>
            </p>
            <p className="mt-1 text-xs text-muted">The curve, temperatures and times fill in by themselves. No file? Type the numbers below.</p>
          </>
        )}
        <input ref={fileRef} type="file" accept=".alog,text/plain" className="hidden" onChange={(e) => e.target.files?.[0] && readFile(e.target.files[0])} />
      </div>

      {/* green in */}
      <h3 className="mt-5 text-sm font-semibold text-ink">Green beans from the store</h3>
      {o.green.length === 0 && <p className="mt-1 rounded-xl bg-honey-soft px-3 py-2 text-sm text-honey">No green beans in the store. Mill some first.</p>}
      <div className="mt-2 space-y-2">
        {lines.map((l, i) => {
          const g = o.green.find((x) => x.code === l.code);
          return (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <select
                value={l.code}
                onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, code: e.target.value } : x)))}
                className="h-11 min-w-0 flex-1 rounded-xl border border-line bg-white px-3 text-sm"
              >
                {o.green.map((g2) => (
                  <option key={g2.code} value={g2.code} disabled={lines.some((x, j) => j !== i && x.code === g2.code)}>
                    {g2.code} · {greenLabel(g2)} · {kg(g2.kg, 1)}
                    {g2.position ? ` · ${g2.position}` : ''}
                  </option>
                ))}
              </select>
              <input inputMode="decimal" value={l.kg} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, kg: e.target.value.replace(/[^0-9.]/g, '') } : x)))} aria-label="Green kg" className="tabular h-11 w-24 rounded-xl border border-line bg-white px-3 text-right" />
              <span className="text-sm text-muted">kg</span>
              {lines.length > 1 && (
                <button type="button" onClick={() => setLines(lines.filter((_, j) => j !== i))} className="h-11 rounded-xl border border-line px-3 text-sm text-muted" aria-label="Remove">
                  ×
                </button>
              )}
              {g && <span className="w-full text-xs text-muted">{g.districts ? `From ${g.districts}` : ''}{g.farmers ? ` · ${g.farmers} farmer${g.farmers > 1 ? 's' : ''}` : ''}{g.moisture != null ? ` · moisture ${g.moisture} %` : ''}</span>}
            </div>
          );
        })}
      </div>
      {lines.length < Math.min(6, o.green.length) && (
        <button type="button" onClick={() => setLines([...lines, { code: o.green.find((g) => !lines.some((l) => l.code === g.code))?.code ?? '', kg: '' }])} className="mt-2 text-sm text-gold-deep underline">
          + blend in another green batch
        </button>
      )}
      <div className="mt-3">
        <div className="flex justify-between text-xs text-muted">
          <span>
            Charge <b className="tabular text-ink">{kg(green)}</b>
          </span>
          <span>roaster {o.roaster.capacity_kg} kg</span>
        </div>
        <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-line">
          <div className={`h-full ${over ? 'bg-cherry' : 'gold-fill'}`} style={{ width: `${Math.min(100, (green / o.roaster.capacity_kg) * 100)}%` }} />
        </div>
        {over && <p className="mt-1 text-sm text-cherry">More than the roaster holds. Split it into several roasts.</p>}
      </div>

      {/* level + profile */}
      <h3 className="mt-5 text-sm font-semibold text-ink">Roast</h3>
      <div className="mt-2 flex flex-wrap gap-2">
        {Object.keys(LEVEL).map((k) => (
          <button key={k} type="button" onClick={() => setLevel(k)} aria-pressed={level === k} className={`inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm ${level === k ? 'border-roast bg-roast text-white' : 'border-line bg-white text-ink'}`}>
            <span className="inline-block h-4 w-4 rounded-full border border-white/40" style={{ background: LEVEL[k].color }} />
            {LEVEL[k].label}
          </button>
        ))}
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Field label="Profile name">
          <input list="roast-profiles" value={profile} onChange={(e) => setProfile(e.target.value)} placeholder="e.g. Filter house, Espresso" className={inp} />
          <datalist id="roast-profiles">
            {o.profiles.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
        </Field>
        <Field label="Roasted weight (after cooling)" hint={loss != null ? `${loss.toFixed(1)} % weight loss` : undefined}>
          <input inputMode="decimal" value={v.roasted} onChange={set('roasted')} placeholder="kg" className={inp} />
        </Field>
      </div>
      {loss != null && (loss < 11 || loss > 22) && (
        <p className="mt-2 rounded-xl bg-honey-soft px-3 py-2 text-sm text-honey">
          {loss.toFixed(1)} % loss is unusual (most roasts lose 12–20 %). Check the green and roasted weights.
        </p>
      )}

      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Field label="Charge °C">
          <input inputMode="decimal" value={v.charge} onChange={set('charge')} className={inp} />
        </Field>
        <Field label="Turning point m:ss">
          <input value={v.tp} onChange={set('tp')} placeholder="1:00" className={inp} />
        </Field>
        <Field label="Dry end m:ss">
          <input value={v.dry} onChange={set('dry')} placeholder="4:30" className={inp} />
        </Field>
        <Field label="Agtron (optional)">
          <input inputMode="decimal" value={v.agtron} onChange={set('agtron')} className={inp} />
        </Field>
        <Field label="First crack m:ss">
          <input value={v.fc} onChange={set('fc')} placeholder="8:00" className={inp} />
        </Field>
        <Field label="First crack °C">
          <input inputMode="decimal" value={v.fcT} onChange={set('fcT')} className={inp} />
        </Field>
        <Field label="Drop m:ss">
          <input value={v.drop} onChange={set('drop')} placeholder="10:00" className={inp} />
        </Field>
        <Field label="Drop °C">
          <input inputMode="decimal" value={v.dropT} onChange={set('dropT')} className={inp} />
        </Field>
      </div>
      {(dev != null || drop) && (
        <div className="mt-3 grid grid-cols-3 gap-2 text-center">
          {[
            ['Total time', mmss(drop)],
            ['Development', mmss(dev)],
            ['Dev. ratio', dtr != null ? `${dtr.toFixed(1)} %` : '–'],
          ].map(([a, b]) => (
            <div key={a} className="rounded-xl bg-white px-2 py-2">
              <div className="text-xs text-muted">{a}</div>
              <div className="tabular font-display text-xl text-ink">{b}</div>
            </div>
          ))}
        </div>
      )}
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Field label="Roasted by">
          <input value={v.operator} onChange={set('operator')} className={inp} />
        </Field>
        <Field label="Note">
          <input value={v.note} onChange={set('note')} placeholder="Taste, smell, anything odd" className={inp} />
        </Field>
      </div>

      {err && <p className="mt-3 rounded-xl bg-cherry-soft px-3 py-2 text-sm text-cherry">{err}</p>}
      <button
        type="button"
        disabled={busy || !green || over || !roasted || roasted >= green || !lines.every((l) => l.code)}
        onClick={save}
        className="gold-fill mt-4 min-h-12 w-full rounded-xl font-semibold disabled:opacity-40"
      >
        {busy ? 'Saving…' : `Save roast — ${o.rest_days} days resting in the store`}
      </button>
    </Sheet>
  );
}

/* ------------------------------------------------------------------ roast detail */

function RoastPanel({ code, onClose }: { code: string; onClose: () => void }) {
  const [d, setD] = useState<Detail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api<Detail>(`/api/procurement/roasting/roasts/${code}`).then(setD).catch((e) => setErr(e.message));
  }, [code]);
  if (!d) return <Sheet title={code} onClose={onClose}>{err ? <p className="text-cherry">{err}</p> : <p className="text-muted">Loading…</p>}</Sheet>;
  return (
    <Sheet
      title={d.profile ?? 'Roast'}
      sub={
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm text-muted">
          <span className="font-mono">{d.code}</span> · {when(d.roasted_at)} · <Level l={d.level} />
          {d.operator ? ` · ${d.operator}` : ''}
          {d.source === 'ARTISAN' ? ' · from Artisan' : d.source === 'XROS' ? ' · from XROS' : ''}
        </p>
      }
      onClose={onClose}
    >
      <div className="grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
        {[
          ['Green → roasted', `${kg(d.green_kg)} → ${kg(d.roasted_kg)}`],
          ['Weight loss', `${d.loss_pct} %`],
          ['Total time', mmss(d.drop_time)],
          ['Dev. ratio', d.dtr_pct != null ? `${d.dtr_pct} %` : '–'],
        ].map(([a, b]) => (
          <div key={a} className="glass rounded-xl px-2 py-2.5">
            <div className="text-xs text-muted">{a}</div>
            <div className="tabular font-display text-lg text-ink">{b}</div>
          </div>
        ))}
      </div>

      <section className="glass mt-4 rounded-2xl p-4">
        {d.curve ? (
          <RoastCurve curve={d.curve} events={d} previous={d.previous?.curve} />
        ) : (
          <p className="text-sm text-muted">No curve for this roast (typed in). Upload Artisan files to see the curve next time.</p>
        )}
        <div className="mt-3">
          <Phases dry={d.dry_time} fc={d.fc_time} drop={d.drop_time} />
        </div>
        <table className="mt-3 w-full text-sm">
          <tbody>
            {[
              ['Charge', d.charge_temp != null ? `${d.charge_temp}°` : '–', ''],
              ['Turning point', d.tp_temp != null ? `${d.tp_temp}°` : '–', mmss(d.tp_time)],
              ['Dry end', '', mmss(d.dry_time)],
              ['First crack', d.fc_temp != null ? `${d.fc_temp}°` : '–', mmss(d.fc_time)],
              ['Drop', d.drop_temp != null ? `${d.drop_temp}°` : '–', mmss(d.drop_time)],
              ['Development', '', mmss(d.dev_time)],
            ].map(([a, b, c]) => (
              <tr key={a} className="border-t border-line">
                <td className="py-1.5 text-muted">{a}</td>
                <td className="tabular py-1.5 text-right">{b}</td>
                <td className="tabular py-1.5 text-right">{c}</td>
              </tr>
            ))}
            {d.agtron != null && (
              <tr className="border-t border-line">
                <td className="py-1.5 text-muted">Agtron</td>
                <td className="tabular py-1.5 text-right">{d.agtron}</td>
                <td />
              </tr>
            )}
          </tbody>
        </table>
        {d.previous && <p className="mt-2 text-xs text-muted">Dashed line: {d.previous.code}, the last roast of this profile.</p>}
        {d.note && <p className="mt-2 text-sm text-ink">“{d.note}”</p>}
      </section>

      <section className="glass mt-4 rounded-2xl p-4">
        <h3 className="font-semibold text-ink">Green in</h3>
        <ul className="mt-2 flex flex-wrap gap-2 text-sm">
          {d.inputs.map((i) => (
            <li key={i.code} className="rounded-full border border-line bg-white px-3 py-1">
              <span className="font-mono">{i.code}</span> · {i.grade ? GRADE[i.grade] ?? i.grade : 'Green'} · <span className="tabular">{kg(i.kg)}</span>
              {i.mill_run && (
                <>
                  {' · '}
                  <Link href={`/milling?run=${i.mill_run}`} className="font-mono text-gold-deep underline">
                    {i.mill_run}
                  </Link>
                </>
              )}
            </li>
          ))}
        </ul>
        {d.farmers.length > 0 && (
          <>
            <h3 className="mt-4 font-semibold text-ink">Grown by</h3>
            <ul className="mt-1 text-sm">
              {d.farmers.map((f) => (
                <li key={f.name} className="flex justify-between border-t border-line py-1.5">
                  <span>
                    {f.name} <span className="text-muted">· {f.district}{f.altitude ? ` · ${f.altitude.toLocaleString('en-IN')} m` : ''}</span>
                  </span>
                  <span className="tabular text-muted">{kg(f.kg)} of the roast</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      {d.output && (
        <section className="glass mt-4 rounded-2xl p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold text-ink">In the store</h3>
            <button
              type="button"
              onClick={() =>
                printBatchLabels({ code: d.output!.code, product: 'ROASTED_BEANS', kind: 'MIXED', kg: d.output!.kg, created_at: d.roasted_at, position: d.output!.position })
              }
              className="rounded-lg border border-line bg-white px-3 py-1 text-xs"
            >
              Print label
            </button>
          </div>
          <p className="mt-1 text-sm text-muted">
            <span className="font-mono text-ink">{d.output.code}</span> · {kg(d.output.kg)} · {d.output.position ?? 'not placed'} ·{' '}
            {d.output.rest_until && new Date(d.output.rest_until) > new Date() ? `resting until ${when(d.output.rest_until)}` : 'rested, ready to pack'}
          </p>
        </section>
      )}
    </Sheet>
  );
}

/* ------------------------------------------------------------------ page */

export default function RoastingPage() {
  const [o, setO] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [newRoast, setNewRoast] = useState<string | null | false>(false);
  const [fromLive, setFromLive] = useState<Parsed | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(() => {
    api<Overview>('/api/procurement/roasting/overview')
      .then((x) => {
        setO(x);
        setError(null);
      })
      .catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    load();
    const q = new URLSearchParams(window.location.search);
    if (q.get('roast')) setOpen(q.get('roast'));
    if (q.get('batch')) setNewRoast(q.get('batch'));
    if (q.get('from') === 'live') {
      try {
        const x = JSON.parse(sessionStorage.getItem('xcc_live_roast') ?? 'null');
        if (x) {
          setFromLive(x);
          setNewRoast(null);
        }
      } catch {
        /* nothing saved */
      }
    }
  }, [load]);

  const greenByGrade = useMemo(() => {
    const m = new Map<string, { label: string; kg: number; codes: string[] }>();
    (o?.green ?? []).forEach((g) => {
      const k = greenLabel(g);
      const x = m.get(k) ?? { label: k, kg: 0, codes: [] };
      x.kg += g.kg;
      x.codes.push(g.code);
      m.set(k, x);
    });
    return Array.from(m.values());
  }, [o]);

  return (
    <div className="xi-stage min-h-screen">
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        <div className="glass-night relative overflow-hidden rounded-3xl px-6 py-5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/ximalaya-mark.png" alt="" aria-hidden className="pointer-events-none absolute -bottom-8 -right-6 w-64 opacity-[0.16]" />
          <div className="relative flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="text-[11px] uppercase tracking-[0.22em] text-night-muted">Ximalaya · Roastery</div>
              <h1 className="gold-text mt-1 font-display text-4xl">Roasting</h1>
              <p className="mt-1 text-sm text-night-text">
                Green beans from the store → {o?.roaster.name ?? 'the roaster'} → resting {o?.rest_days ?? 5} days → packing
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Link href="/store" className="inline-flex min-h-11 items-center rounded-xl border border-white/20 bg-white/5 px-4 text-sm text-night-text">
                Central store
              </Link>
              <button type="button" disabled={!o?.green.length} onClick={() => setNewRoast(null)} className="gold-fill min-h-11 rounded-xl px-5 text-sm font-semibold disabled:opacity-40">
                + New roast
              </button>
            </div>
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
            <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
              {[
                ['Roasts today', String(o.stats.roasts_today), `${o.roaster.capacity_kg} kg a charge`],
                ['Roasted this week', kg(o.stats.roasted_week_kg, 1), `from ${kg(o.stats.green_week_kg, 1)} green`],
                ['Weight loss', o.stats.avg_loss_pct != null ? `${o.stats.avg_loss_pct} %` : '–', 'average this week'],
                ['Resting', kg(o.stats.resting_kg, 1), `${o.rest_days} days to degas`],
                ['Ready to pack', kg(o.stats.ready_kg, 1), 'rested'],
              ].map(([a, b, c]) => (
                <div key={a} className="glass rounded-2xl px-4 py-3">
                  <div className="text-xs text-muted">{a}</div>
                  <div className="tabular font-display text-2xl text-ink">{b}</div>
                  <div className="text-xs text-muted">{c}</div>
                </div>
              ))}
            </div>

            {/* green available */}
            <section className="glass mt-4 rounded-2xl px-5 py-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="font-display text-xl text-ink">Green beans in the store</h2>
                <span className="text-xs text-muted">tap to roast</span>
              </div>
              {greenByGrade.length === 0 ? (
                <p className="mt-2 text-sm text-muted">
                  None yet. <Link href="/milling" className="text-gold-deep underline">Mill some parchment →</Link>
                </p>
              ) : (
                <div className="mt-3 flex flex-wrap gap-2">
                  {greenByGrade.map((g) => (
                    <button key={g.label} type="button" onClick={() => setNewRoast(g.codes[0])} className="flex items-center gap-2 rounded-xl border border-line bg-white px-3 py-2 text-left">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src="/products/green-bean.png" alt="" className="h-8 w-8 rounded-full object-cover" />
                      <span>
                        <span className="block text-sm font-semibold text-ink">{g.label}</span>
                        <span className="tabular block text-xs text-muted">
                          {kg(g.kg, 1)} · {g.codes.length} batch{g.codes.length > 1 ? 'es' : ''}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* resting shelf */}
            {o.resting.length > 0 && (
              <section className="glass mt-4 rounded-2xl px-5 py-4">
                <h2 className="font-display text-xl text-ink">Resting</h2>
                <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {o.resting.map((r) => {
                    const pct = Math.min(100, (r.days / o.rest_days) * 100);
                    return (
                      <button key={r.code} type="button" onClick={() => setOpen(r.roast)} className={`rounded-2xl p-3 text-left ${r.ready ? 'glass-night text-night-text' : 'bg-white text-ink shadow-sm'}`}>
                        <div className="flex items-center gap-3">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src="/products/roasted-bean.png" alt="" className="h-10 w-10 rounded-full object-cover" />
                          <span className="min-w-0 flex-1">
                            <span className={`block truncate text-sm font-semibold ${r.ready ? 'text-gold-bright' : ''}`}>{r.profile ?? 'Roast'}</span>
                            <span className={`block font-mono text-xs ${r.ready ? 'text-night-muted' : 'text-muted'}`}>
                              {r.code} · {r.position ?? 'not placed'}
                            </span>
                          </span>
                          <span className="tabular text-lg">{kg(r.kg)}</span>
                        </div>
                        <div className="mt-2 flex items-center justify-between text-xs">
                          <Level l={r.level} />
                          <span className={r.ready ? 'font-semibold text-[#8fd6a8]' : 'text-muted'}>
                            {r.ready ? '✓ ready to pack' : `day ${Math.max(1, Math.ceil(r.days))} of ${o.rest_days}`}
                          </span>
                        </div>
                        <div className={`mt-1.5 h-1.5 overflow-hidden rounded-full ${r.ready ? 'bg-white/15' : 'bg-line'}`}>
                          <div className="h-full rounded-full" style={{ width: `${pct}%`, background: r.ready ? '#8fd6a8' : '#d49c3d' }} />
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {/* roast log */}
            <section className="glass mt-4 rounded-2xl px-5 py-4">
              <h2 className="font-display text-xl text-ink">Roast log</h2>
              {o.roasts.length === 0 ? (
                <p className="mt-2 text-sm text-muted">No roasts in the last 60 days.</p>
              ) : (
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full min-w-[760px] text-sm">
                    <thead>
                      <tr className="text-left text-xs text-muted">
                        <th className="py-2 pr-3 font-normal">When</th>
                        <th className="py-2 pr-3 font-normal">Profile</th>
                        <th className="py-2 pr-3 font-normal">Level</th>
                        <th className="py-2 pr-3 text-right font-normal">Green → roasted</th>
                        <th className="py-2 pr-3 text-right font-normal">Loss</th>
                        <th className="py-2 pr-3 text-right font-normal">First crack</th>
                        <th className="py-2 pr-3 text-right font-normal">Drop</th>
                        <th className="py-2 pr-3 text-right font-normal">Dev.</th>
                        <th className="py-2 font-normal">Curve</th>
                      </tr>
                    </thead>
                    <tbody>
                      {o.roasts.map((r) => (
                        <tr key={r.code} onClick={() => setOpen(r.code)} className="cursor-pointer border-t border-line hover:bg-white/70">
                          <td className="py-2 pr-3">
                            <span className="block">{when(r.roasted_at)}</span>
                            <span className="block font-mono text-xs text-muted">{r.code}</span>
                          </td>
                          <td className="py-2 pr-3">
                            <span className="block font-semibold text-ink">{r.profile ?? '–'}</span>
                            <span className="block font-mono text-xs text-muted">{r.inputs}</span>
                          </td>
                          <td className="py-2 pr-3">
                            <Level l={r.level} />
                          </td>
                          <td className="tabular py-2 pr-3 text-right">
                            {kg(r.green_kg)} → {kg(r.roasted_kg)}
                          </td>
                          <td className={`tabular py-2 pr-3 text-right ${r.loss_pct < 11 || r.loss_pct > 22 ? 'text-honey' : ''}`}>{r.loss_pct} %</td>
                          <td className="tabular py-2 pr-3 text-right">
                            {mmss(r.fc_time)}
                            {r.fc_temp != null && <span className="block text-xs text-muted">{r.fc_temp}°</span>}
                          </td>
                          <td className="tabular py-2 pr-3 text-right">
                            {mmss(r.drop_time)}
                            {r.drop_temp != null && <span className="block text-xs text-muted">{r.drop_temp}°</span>}
                          </td>
                          <td className="tabular py-2 pr-3 text-right">{r.dtr_pct != null ? `${r.dtr_pct} %` : '–'}</td>
                          <td className="py-2">{r.spark && r.spark.length > 2 ? <Spark v={r.spark} /> : <span className="text-xs text-muted">typed</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </div>

      {o && newRoast !== false && (
        <NewRoast
          o={o}
          preset={newRoast}
          initial={fromLive}
          onClose={() => {
            setNewRoast(false);
            setFromLive(null);
          }}
          onDone={(code, msg) => {
            setNewRoast(false);
            if (fromLive) sessionStorage.removeItem('xcc_live_roast');
            setFromLive(null);
            setFlash(msg);
            load();
            setOpen(code);
          }}
        />
      )}
      {open && <RoastPanel code={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
