'use client';

/**
 * Master dashboard: the whole business as a board. One column per topic (sourcing, logistics, store,
 * processing, roastery, packing & sales, control), one glass card per branch with its live number,
 * the last two weeks, the next-week forecast and what sits there. Refreshes every 15 seconds.
 */
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Spark, fmt } from '@/components/insights/charts';

interface Item {
  code: string;
  title: string;
  sub: string;
  kg: number | null;
  warn: string | null;
  units?: number;
}
interface Branch {
  key: string;
  title: string;
  value: number;
  unit: string;
  sub: string;
  tone: string;
  items: Item[];
  count: number;
  href: string;
  spark: string | null;
  alert: number;
}
interface Topic {
  key: string;
  title: string;
  hint: string;
  tone: string;
  branches: Branch[];
}
interface Board {
  as_of: string;
  topics: Topic[];
  sparks: Record<string, number[]>;
  attention: number;
}
interface Fc {
  series: { key: string; unit: string; kind: string; summary: Record<string, number | null> }[];
  insights: Record<string, number | string | null>;
}

const TONE: Record<string, string> = {
  gold: '#d49c3d',
  honey: '#e0a020',
  teal: '#2bb3a0',
  green: '#3fae6a',
  roast: '#c4703c',
  red: '#e0645c',
  grey: '#a39a90',
};
const REFRESH = 15000;

function useCountUp(v: number) {
  const [shown, setShown] = useState(v);
  const prev = useRef(v);
  useEffect(() => {
    const from = prev.current;
    prev.current = v;
    if (from === v) return;
    if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setShown(v);
      return;
    }
    const t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / 700);
      setShown(from + (v - from) * (1 - Math.pow(1 - k, 3)));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [v]);
  return shown;
}

function BranchCard({ b, spark, fc, open, onOpen }: { b: Branch; spark?: number[]; fc?: Fc['series'][number]; open: boolean; onOpen: () => void }) {
  const v = useCountUp(b.value);
  const [flash, setFlash] = useState(false);
  const last = useRef(b.value);
  useEffect(() => {
    if (last.current !== b.value) {
      setFlash(true);
      const t = setTimeout(() => setFlash(false), 1200);
      last.current = b.value;
      return () => clearTimeout(t);
    }
  }, [b.value]);
  const color = TONE[b.tone] ?? TONE.gold;
  const s = fc?.summary;
  const next = fc ? (fc.kind === 'sum' ? s?.next_7 : s?.in_7) : null;
  const ch = s?.change_pct;
  return (
    <article className={`aglass relative overflow-hidden rounded-2xl transition ${flash ? 'ring-2 ring-[#d49c3d]/70' : ''} ${open ? 'aglass-strong' : ''}`}>
      <span className="absolute inset-x-0 top-0 h-[3px]" style={{ background: color }} aria-hidden />
      <button type="button" onClick={onOpen} aria-expanded={open} className="block w-full px-4 pb-3 pt-3.5 text-left">
        <div className="flex items-center gap-2">
          <h3 className="flex-1 truncate text-[13px] font-semibold uppercase tracking-[0.12em] text-[#ece7df]/75">{b.title}</h3>
          {b.alert > 0 && (
            <span className="rounded-full bg-[#e0645c]/25 px-2 py-0.5 text-[11px] font-semibold text-[#ffb3ad]" title="needs attention">
              {b.alert}
            </span>
          )}
        </div>
        <div className="mt-1 flex items-end justify-between gap-2">
          <div className="min-w-0">
            <div className="tabular font-display text-[30px] leading-none text-white">
              {b.unit === 'रु' ? fmt(v, 'रु') : fmt(v)}
              {b.unit !== 'रु' && <span className="ml-1.5 text-sm font-normal text-[#ece7df]/60">{b.unit}</span>}
            </div>
            <div className="mt-1 truncate text-xs text-[#ece7df]/65">{b.sub}</div>
          </div>
          {spark && <Spark values={spark} color={color} w={96} h={32} />}
        </div>
        {fc && next != null && (
          <div className="mt-2 flex items-center gap-2 rounded-lg bg-black/20 px-2.5 py-1.5 text-[11px] text-[#ece7df]/75">
            <span aria-hidden>◷</span>
            <span className="flex-1 truncate">
              {fc.kind === 'sum' ? 'Next 7 days' : 'In 7 days'}: <b className="text-white">{fmt(next, fc.unit)}</b>
            </span>
            {ch != null && (
              <span className={ch >= 0 ? 'text-[#7fd6a0]' : 'text-[#ffb3ad]'}>
                {ch >= 0 ? '▲' : '▼'} {Math.abs(ch).toFixed(0)} %
              </span>
            )}
          </div>
        )}
      </button>
      {b.items.length > 0 && (
        <ul className={`space-y-1 px-3 pb-3 ${open ? '' : 'max-h-[118px] overflow-hidden'}`}>
          {(open ? b.items : b.items.slice(0, 3)).map((i, n) => (
            <li key={`${i.code}${n}`} className="flex items-center gap-2 rounded-lg bg-white/[0.06] px-2.5 py-1.5">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12px] font-semibold text-white">
                  {i.code} <span className="font-normal text-[#ece7df]/70">· {i.title}</span>
                </span>
                {(i.warn || i.sub) && <span className={`block truncate text-[11px] ${i.warn ? 'text-[#ffcf8a]' : 'text-[#ece7df]/55'}`}>{i.warn ?? i.sub}</span>}
              </span>
              {i.kg != null && <span className="tabular shrink-0 text-[11px] text-[#ece7df]/75">{fmt(i.kg, 'kg')}</span>}
              {i.units != null && <span className="tabular shrink-0 text-[11px] text-[#ece7df]/75">{i.units} packs</span>}
            </li>
          ))}
          {!open && b.count > 3 && <li className="px-2 text-[11px] text-[#ece7df]/50">+ {b.count - 3} more</li>}
        </ul>
      )}
      {open && (
        <div className="border-t border-white/10 px-4 py-2.5">
          <Link href={b.href} className="text-xs font-semibold text-[#f3c97a] hover:underline">
            Open {b.title.toLowerCase()} ›
          </Link>
        </div>
      )}
    </article>
  );
}

export default function MasterDashboard() {
  const [board, setBoard] = useState<Board | null>(null);
  const [fc, setFc] = useState<Fc | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [ago, setAgo] = useState(0);
  const [paused, setPaused] = useState(false);
  const stamp = useRef(Date.now());

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/procurement/insights/board', { cache: 'no-store' });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      setBoard(await r.json());
      stamp.current = Date.now();
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not load');
    }
  }, []);
  const loadFc = useCallback(async () => {
    try {
      const r = await fetch('/api/procurement/insights/forecast?days=90&horizon=14', { cache: 'no-store' });
      if (r.ok) setFc(await r.json());
    } catch {
      /* keep the last forecast */
    }
  }, []);
  useEffect(() => {
    load();
    loadFc();
    const a = setInterval(() => !paused && document.visibilityState === 'visible' && load(), REFRESH);
    const b = setInterval(() => !paused && loadFc(), 300000);
    const c = setInterval(() => setAgo(Math.round((Date.now() - stamp.current) / 1000)), 1000);
    return () => {
      clearInterval(a);
      clearInterval(b);
      clearInterval(c);
    };
  }, [load, loadFc, paused]);

  const fcBy = new Map((fc?.series ?? []).map((s) => [s.key, s]));
  const ins = fc?.insights;

  return (
    <div className="admin-stage min-h-screen">
      <div className="mx-auto max-w-[1800px] px-4 py-5 sm:px-6">
        <header className="aglass-strong relative overflow-hidden rounded-3xl px-6 py-5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/ximalaya-mark.png" alt="" aria-hidden className="pointer-events-none absolute -bottom-10 -right-8 w-72 opacity-[0.12]" />
          <div className="relative flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="text-[11px] uppercase tracking-[0.22em] text-[#ece7df]/60">Ximalaya · the whole business</div>
              <h1 className="gold-text mt-1 font-display text-4xl">Master dashboard</h1>
              <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-[#ece7df]/75">
                <span className="inline-flex items-center gap-1.5">
                  <span className={`h-2 w-2 rounded-full ${err ? 'bg-[#e0645c]' : paused ? 'bg-[#a39a90]' : 'dfd-pulse bg-[#3fae6a]'}`} />
                  {err ? `Offline (${err})` : paused ? 'Paused' : `Live · updated ${ago < 5 ? 'just now' : `${ago} s ago`}`}
                </span>
                {board && <span>{board.attention} things need attention</span>}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => setPaused((p) => !p)} className="min-h-11 rounded-xl border border-white/20 bg-white/5 px-4 text-sm text-[#ece7df]">
                {paused ? 'Resume live' : 'Pause'}
              </button>
              <Link href="/analytics/overview" className="gold-fill inline-flex min-h-11 items-center rounded-xl px-4 text-sm font-semibold">
                Analytics & forecasts
              </Link>
              <Link href="/workspace" className="inline-flex min-h-11 items-center rounded-xl border border-white/20 bg-white/5 px-4 text-sm text-[#ece7df]">
                Workspace
              </Link>
            </div>
          </div>
          {ins && (
            <div className="relative mt-4 grid grid-cols-2 gap-2 md:grid-cols-4">
              {[
                ['Bought this season', fmt(ins.season_bought_kg as number, 'kg'), `since ${new Date(String(ins.season_from)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`],
                ['Owed to farmers', fmt(ins.unpaid_npr as number, 'रु'), `forecast to pay next 7 days ${fmt(ins.payments_next_7_npr as number, 'रु')}`],
                ['Green coffee cover', ins.green_days_cover != null ? `${Math.round(ins.green_days_cover as number)} days` : '—', `${fmt(ins.green_stock_kg as number, 'kg')} at ${fmt(ins.green_need_per_day_kg as number, 'kg')}/day roasting`],
                ['Packs in stock', String(ins.packs_in_stock), `roast loss ${ins.roast_loss_pct} %`],
              ].map(([t, v, s]) => (
                <div key={t} className="rounded-2xl border border-white/10 bg-black/20 px-4 py-3">
                  <div className="text-[11px] uppercase tracking-[0.14em] text-[#ece7df]/60">{t}</div>
                  <div className="tabular font-display text-2xl text-white">{v}</div>
                  <div className="truncate text-[11px] text-[#ece7df]/55">{s}</div>
                </div>
              ))}
            </div>
          )}
        </header>

        {!board ? (
          <p className="mt-8 text-center text-sm text-[#ece7df]/70">{err ? `Could not load the dashboard: ${err}` : 'Loading the business…'}</p>
        ) : (
          <div className="mt-5 flex snap-x gap-4 overflow-x-auto pb-6">
            {board.topics.map((t) => (
              <section key={t.key} aria-label={t.title} className="flex w-[300px] shrink-0 snap-start flex-col gap-3">
                <header className="aglass flex items-center gap-3 rounded-2xl px-4 py-3">
                  <span className="h-8 w-1.5 rounded-full" style={{ background: TONE[t.tone] }} aria-hidden />
                  <div className="min-w-0 flex-1">
                    <h2 className="font-display text-xl text-white">{t.title}</h2>
                    <p className="truncate text-xs text-[#ece7df]/60">{t.hint}</p>
                  </div>
                  <span className="tabular rounded-full bg-white/10 px-2 py-0.5 text-xs text-[#ece7df]/80">{t.branches.length}</span>
                </header>
                {t.branches.map((b) => (
                  <BranchCard
                    key={b.key}
                    b={b}
                    spark={b.spark ? board.sparks[b.spark] : undefined}
                    fc={b.spark ? fcBy.get(b.spark) : undefined}
                    open={open === b.key}
                    onOpen={() => setOpen(open === b.key ? null : b.key)}
                  />
                ))}
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
