'use client';

/**
 * Analytics & forecasts: each topic's main measures, what happened and what is likely next.
 * Presets per topic; range and horizon can be changed. Forecasts learn from this company's own days.
 */
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ForecastChart, Spark, fmt, type Point } from '@/components/insights/charts';

interface Series {
  key: string;
  topic: string;
  title: string;
  unit: string;
  kind: 'sum' | 'level';
  history: Point[];
  forecast: Point[];
  method: string;
  trend_per_day: number;
  summary: Record<string, number | null>;
}
interface Fc {
  as_of: string;
  days: number;
  horizon: number;
  series: Series[];
  insights: Record<string, number | string | null>;
}

const PRESETS: { key: string; title: string; series: string[]; hint: string }[] = [
  { key: 'all', title: 'All topics', series: [], hint: 'every measure at a glance' },
  { key: 'sourcing', title: 'Sourcing', series: ['intake_kg', 'payments_npr'], hint: 'coffee bought and money paid to farmers' },
  { key: 'logistics', title: 'Logistics', series: ['received_kg'], hint: 'what reaches the store' },
  { key: 'store', title: 'Store', series: ['store_kg'], hint: 'how much coffee sits in the store' },
  { key: 'processing', title: 'Processing', series: ['green_kg'], hint: 'green coffee out of milling (screens 17 · 16 · 15)' },
  { key: 'roastery', title: 'Roastery', series: ['roasted_kg'], hint: 'roasted coffee per day' },
  { key: 'packing', title: 'Packing', series: ['packed_units'], hint: 'packs made per day' },
];
const COLOR: Record<string, string> = {
  sourcing: '#d49c3d',
  logistics: '#e0a020',
  store: '#2bb3a0',
  processing: '#3fae6a',
  roastery: '#c4703c',
  packing: '#7fb0ff',
};

function Tile({ label, value, note, tone }: { label: string; value: string; note?: string; tone?: 'up' | 'down' }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-black/20 px-4 py-3">
      <div className="text-[11px] uppercase tracking-[0.14em] text-[#ece7df]/60">{label}</div>
      <div className="tabular font-display text-2xl text-white">
        {value}
        {tone && <span className="ml-1.5 text-sm text-[#ece7df]/60">{tone === 'up' ? '▲' : '▼'}</span>}
      </div>
      {note && <div className="text-[11px] text-[#ece7df]/55">{note}</div>}
    </div>
  );
}

function sentence(s: Series): string {
  const m = s.summary;
  if (s.kind === 'sum') {
    const dir = m.change_pct == null ? '' : m.change_pct > 5 ? `about ${Math.round(m.change_pct)} % more than` : m.change_pct < -5 ? `about ${Math.round(-m.change_pct)} % less than` : 'about the same as';
    return `Next 7 days: around ${fmt(m.next_7, s.unit)} (likely ${fmt(m.next_7_low, s.unit)} – ${fmt(m.next_7_high, s.unit)}), ${dir} the last 7 days (${fmt(m.last_7, s.unit)}).`;
  }
  return `In 7 days: around ${fmt(m.in_7, s.unit)} (likely ${fmt(m.in_7_low, s.unit)} – ${fmt(m.in_7_high, s.unit)}), now ${fmt(m.now, s.unit)}.`;
}

function SeriesPanel({ s, big }: { s: Series; big: boolean }) {
  const [table, setTable] = useState(false);
  const m = s.summary;
  const color = COLOR[s.topic] ?? '#d49c3d';
  return (
    <section className="aglass rounded-3xl p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-[11px] uppercase tracking-[0.16em] text-[#ece7df]/55">{s.topic}</div>
          <h2 className="font-display text-2xl text-white">{s.title}</h2>
          <p className="mt-0.5 text-sm text-[#ece7df]/75">{sentence(s)}</p>
        </div>
        <button type="button" onClick={() => setTable((t) => !t)} className="min-h-10 rounded-xl border border-white/15 bg-white/5 px-3 text-xs text-[#ece7df]">
          {table ? 'Chart' : 'Table'}
        </button>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 lg:grid-cols-4">
        {s.kind === 'sum' ? (
          <>
            <Tile label="Last 7 days" value={fmt(m.last_7, s.unit)} note={`week before ${fmt(m.prev_7, s.unit)}`} />
            <Tile label="Next 7 days" value={fmt(m.next_7, s.unit)} note={`likely ${fmt(m.next_7_low)} – ${fmt(m.next_7_high)}`} tone={(m.change_pct ?? 0) > 5 ? 'up' : (m.change_pct ?? 0) < -5 ? 'down' : undefined} />
            <Tile label="Per day (4 weeks)" value={fmt(m.per_day, s.unit)} />
            <Tile label={`Last ${s.history.length} days`} value={fmt(m.period, s.unit)} />
          </>
        ) : (
          <>
            <Tile label="Now" value={fmt(m.now, s.unit)} note={m.week_ago != null ? `a week ago ${fmt(m.week_ago, s.unit)}` : undefined} />
            <Tile label="In 7 days" value={fmt(m.in_7, s.unit)} note={`likely ${fmt(m.in_7_low)} – ${fmt(m.in_7_high)}`} tone={(m.change_pct ?? 0) > 5 ? 'up' : (m.change_pct ?? 0) < -5 ? 'down' : undefined} />
            <Tile label="Trend" value={`${s.trend_per_day >= 0 ? '+' : ''}${fmt(s.trend_per_day, s.unit)}`} note="per day" />
            <Tile label="Change in 7 days" value={m.change_pct != null ? `${m.change_pct >= 0 ? '+' : ''}${m.change_pct} %` : '—'} />
          </>
        )}
      </div>
      <div className="mt-4">
        {table ? (
          <div className="max-h-[320px] overflow-y-auto rounded-xl border border-white/10">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-[#1e1d21] text-left text-[11px] uppercase tracking-[0.12em] text-[#ece7df]/60">
                <tr>
                  <th className="px-3 py-2">Day</th>
                  <th className="px-3 py-2 text-right">{s.unit}</th>
                  <th className="px-3 py-2">Kind</th>
                  <th className="px-3 py-2 text-right">Likely range</th>
                </tr>
              </thead>
              <tbody>
                {[...s.history.map((p) => ({ ...p, f: false })), ...s.forecast.map((p) => ({ ...p, f: true }))].reverse().map((p) => (
                  <tr key={p.d} className="border-t border-white/5 text-[#ece7df]/85">
                    <td className="px-3 py-1.5">{p.d}</td>
                    <td className="tabular px-3 py-1.5 text-right">{fmt(p.v)}</td>
                    <td className="px-3 py-1.5 text-xs text-[#ece7df]/60">{p.f ? 'forecast' : 'actual'}</td>
                    <td className="tabular px-3 py-1.5 text-right text-xs text-[#ece7df]/60">{p.f ? `${fmt(p.lo)} – ${fmt(p.hi)}` : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <ForecastChart history={s.history} forecast={s.forecast} unit={s.unit} color={color} height={big ? 280 : 200} title={s.title} />
        )}
      </div>
      <p className="mt-2 text-[11px] text-[#ece7df]/45">
        Dashed line: forecast · shaded: 80 % likely range · method: {s.method.replace(/\+/g, ' + ')}
      </p>
    </section>
  );
}

export default function AnalyticsPage() {
  const [preset, setPreset] = useState('all');
  const [days, setDays] = useState(90);
  const [horizon, setHorizon] = useState(14);
  const [fc, setFc] = useState<Fc | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/procurement/insights/forecast?days=${days}&horizon=${horizon}`, { cache: 'no-store' });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      setFc(await r.json());
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not load');
    }
  }, [days, horizon]);
  useEffect(() => {
    load();
    const t = setInterval(() => document.visibilityState === 'visible' && load(), 60000);
    return () => clearInterval(t);
  }, [load]);

  const p = PRESETS.find((x) => x.key === preset)!;
  const shown = useMemo(() => (fc ? (preset === 'all' ? fc.series : fc.series.filter((s) => p.series.includes(s.key))) : []), [fc, preset, p]);
  const ins = fc?.insights;

  return (
    <div className="admin-stage min-h-screen">
      <div className="mx-auto max-w-[1500px] px-4 py-5 sm:px-6">
        <header className="aglass-strong rounded-3xl px-6 py-5">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="text-[11px] uppercase tracking-[0.22em] text-[#ece7df]/60">Ximalaya · what happened and what comes next</div>
              <h1 className="gold-text mt-1 font-display text-4xl">Analytics & forecasts</h1>
              <p className="mt-1 flex items-center gap-2 text-sm text-[#ece7df]/75">
                <span className={`h-2 w-2 rounded-full ${err ? 'bg-[#e0645c]' : 'dfd-pulse bg-[#3fae6a]'}`} />
                {err ? `Offline (${err})` : fc ? `Live · ${new Date(fc.as_of).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'Loading…'} · {p.hint}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs text-[#ece7df]/70">
                History{' '}
                <select value={days} onChange={(e) => setDays(Number(e.target.value))} className="ainput ml-1 min-h-10 rounded-xl px-2 text-sm">
                  {[30, 60, 90, 180, 365].map((d) => (
                    <option key={d} value={d} className="text-ink">
                      {d} days
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-xs text-[#ece7df]/70">
                Forecast{' '}
                <select value={horizon} onChange={(e) => setHorizon(Number(e.target.value))} className="ainput ml-1 min-h-10 rounded-xl px-2 text-sm">
                  {[7, 14, 30].map((d) => (
                    <option key={d} value={d} className="text-ink">
                      {d} days ahead
                    </option>
                  ))}
                </select>
              </label>
              <Link href="/dashboard" className="inline-flex min-h-10 items-center rounded-xl border border-white/20 bg-white/5 px-4 text-sm text-[#ece7df]">
                Master dashboard
              </Link>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-1.5" role="tablist" aria-label="Topic">
            {PRESETS.map((x) => (
              <button key={x.key} type="button" role="tab" aria-selected={preset === x.key} onClick={() => setPreset(x.key)} className={`min-h-10 rounded-full px-4 text-sm font-semibold transition ${preset === x.key ? 'gold-fill' : 'border border-white/15 bg-white/5 text-[#ece7df]'}`}>
                {x.title}
              </button>
            ))}
          </div>
        </header>

        {ins && (preset === 'all' || preset === 'sourcing' || preset === 'roastery' || preset === 'processing' || preset === 'packing') && (
          <div className="mt-4 grid grid-cols-2 gap-2 lg:grid-cols-4">
            {(preset === 'all' || preset === 'sourcing') && (
              <>
                <Tile label="Season so far" value={fmt(ins.season_bought_kg as number, 'kg')} note={`next ${fc!.horizon} days ≈ ${fmt(ins.season_next_14_kg as number, 'kg')} more`} />
                <Tile label="Owed to farmers" value={fmt(ins.unpaid_npr as number, 'रु')} note={`payments forecast next 7 days ${fmt(ins.payments_next_7_npr as number, 'रु')}`} />
              </>
            )}
            {(preset === 'all' || preset === 'processing' || preset === 'roastery') && (
              <Tile label="Green coffee cover" value={ins.green_days_cover != null ? `${Math.round(ins.green_days_cover as number)} days` : '—'} note={`${fmt(ins.green_stock_kg as number, 'kg')} green · roasting needs ${fmt(ins.green_need_per_day_kg as number, 'kg')}/day`} />
            )}
            {(preset === 'all' || preset === 'packing' || preset === 'roastery') && <Tile label="Packs in stock" value={String(ins.packs_in_stock)} note={`roast loss ${ins.roast_loss_pct} % (90 days)`} />}
          </div>
        )}

        {preset === 'all' && fc && (
          <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            {fc.series.map((s) => (
              <button key={s.key} type="button" onClick={() => setPreset(PRESETS.find((x) => x.series.includes(s.key))?.key ?? 'all')} className="aglass rounded-2xl p-4 text-left transition hover:bg-white/10">
                <div className="text-[11px] uppercase tracking-[0.14em] text-[#ece7df]/55">{s.topic}</div>
                <div className="font-semibold text-white">{s.title}</div>
                <div className="mt-2 flex items-end justify-between gap-2">
                  <div>
                    <div className="tabular font-display text-2xl text-white">{fmt(s.kind === 'sum' ? s.summary.next_7 : s.summary.in_7, s.unit)}</div>
                    <div className="text-[11px] text-[#ece7df]/60">{s.kind === 'sum' ? 'forecast next 7 days' : 'forecast in 7 days'}</div>
                  </div>
                  <Spark values={[...s.history.slice(-21).map((p) => p.v), ...s.forecast.slice(0, 7).map((p) => p.v)]} color={COLOR[s.topic]} w={110} h={36} />
                </div>
              </button>
            ))}
          </div>
        )}

        <div className="mt-4 grid gap-4 xl:grid-cols-2">
          {shown.map((s) => (
            <SeriesPanel key={s.key} s={s} big={preset !== 'all'} />
          ))}
        </div>
        {!fc && <p className="mt-8 text-center text-sm text-[#ece7df]/70">{err ? `Could not load: ${err}` : 'Loading the numbers…'}</p>}
        <p className="mt-6 text-center text-xs text-[#ece7df]/45">
          Forecasts use this company&apos;s own days: a level-and-trend method with the weekday pattern once there are four weeks, blended with the 4-week average. They get better as the season goes on.
        </p>
      </div>
    </div>
  );
}
