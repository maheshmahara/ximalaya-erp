'use client';

/**
 * Workspace: every open job along the chain, one under the other, with the form already filled.
 * Check it, change a number with − / + if needed, press the button. The coffee then moves to its
 * next step, and the workspace opens that next job by itself (follow the coffee).
 */
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { IMG, PNAME, GRADE, LEVELS, METHODS, USES, GRINDS, STEP_NO, r1, kg, ago, ref, post, Stepper, Chips, Go, Txt, useBusy, DispatchForm, ReceiveForm, PlaceChips, PutAwayForm, MillStartForm, ProcessForm, CheckForm, FinishForm, RoastForm, SampleForm, FinalForm, PackForm, FORMS } from '@/components/workspace/jobForms';
import type { Stage, Task, Loc, Sku, Work, Done, FormProps, PlaceOpt, PlaceGroup } from '@/components/workspace/jobForms';
import { SignOffPanel, useWaiting } from '@/components/workspace/SignOff';
import { IntakePanel, type IntakeSaved } from '@/components/workspace/IntakePanel';

/* ------------------------------------------------------------------ a job card */

function Card({ t, w, open, onToggle, done, highlight, onSign }: { t: Task; w: Work; open: boolean; onToggle: () => void; done: Done; highlight: boolean; onSign: (code: string) => void }) {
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
          {t.data.approval && <span className="block text-xs font-semibold text-cherry">● Waits for a manager: {t.data.approval.title}</span>}
        </span>
        <span className="hidden shrink-0 text-right sm:block">
          <span className="tabular block text-sm text-ink">{t.kg != null ? kg(t.kg) : ''}</span>
          <span className="block text-xs text-muted">{ago(t.age_days)}</span>
        </span>
        {t.action ? (
          <span className={`shrink-0 rounded-xl px-3 py-2 text-sm font-semibold ${open ? 'bg-line text-ink' : 'gold-fill'}`}>{open ? 'Close' : t.action}</span>
        ) : (
          <span className={`shrink-0 rounded-xl px-3 py-2 text-xs ${t.data.approval ? 'bg-cherry-soft font-semibold text-cherry' : t.type === 'sell' ? 'bg-leaf-soft font-semibold text-leaf' : 'bg-line text-muted'}`}>
            {t.data.approval ? 'sign-off' : t.type === 'sell' ? 'for sales' : t.type === 'rejected' ? 'decide' : 'waiting'}
          </span>
        )}
      </button>
      {open && (
        <div className="border-t border-line bg-cream/60 px-4 pb-4 pt-3">
          {t.data.approval && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-cherry/30 bg-cherry-soft/60 px-3 py-2 text-sm text-cherry">
              <span>Held for a manager: {t.data.approval.title}</span>
              <button type="button" onClick={() => onSign(t.data.approval.code)} className="rounded-xl bg-[#1e1d21] px-4 py-2 font-semibold text-gold-bright">
                Manager signs off here
              </button>
            </div>
          )}
          {t.type === 'sell' ? (
            <p className="text-sm text-muted">
              {t.data.units} packs labelled and in stock. Sales takes them from here: invoices with 13 % VAT draw these packs down, oldest best-before first.
            </p>
          ) : Form ? (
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
            <p className="text-sm text-muted">The cupping result is in. Once a manager signs it off, it comes back here ready to pack.</p>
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
  // opened from the Process roadmap with ?stage=…: start on that step
  useEffect(() => {
    const st = new URLSearchParams(window.location.search).get('stage');
    if (st && st in STEP_NO) setStage(st as Stage);
  }, []);
  const [flash, setFlash] = useState<{ msg: string; next: string | null } | null>(null);
  const [hl, setHl] = useState<string | null>(null);
  const followCodes = useRef<string[]>([]);
  const waiting = useWaiting();
  const [sign, setSign] = useState<string | null | false>(false);
  const [intake, setIntake] = useState(false);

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
    // something got held for a manager just now: open the sign-off so it is done on the spot
    const before = new Set(waiting.list.map((a) => a.code));
    waiting.reload().then((l) => {
      const fresh = l?.find((a) => !before.has(a.code) && a.mode === 'HOLD');
      if (fresh) setSign(fresh.code);
    });
  };
  const signed = (m: string) => {
    setSign(false);
    setFlash({ msg: m, next: null });
    waiting.reload();
    load();
  };
  const intakeSaved = useCallback((s: IntakeSaved) => {
    waiting.reload();
    if (s.consignment && s.mode === 'FARMER_TO_STORE') {
      // the farmer is at the store desk: next is weighing it in and putting it in a box
      followCodes.current = [s.consignment];
      setFlash({ msg: `${s.lot} saved. Now weigh it in and put it in a box.`, next: null });
      setIntake(false);
    } else {
      setFlash({ msg: `${s.lot} saved at the collection point. It goes on the delivery schedule.`, next: null });
    }
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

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
              <button type="button" onClick={() => setIntake(true)} className="gold-fill inline-flex min-h-11 items-center rounded-xl px-4 text-sm font-semibold">
                + Farmer intake
              </button>
              <button type="button" onClick={() => setSign(null)} className={`inline-flex min-h-11 items-center gap-2 rounded-xl border px-4 text-sm ${waiting.list.length ? 'border-cherry/60 bg-cherry/20 text-white' : 'border-white/20 bg-white/5 text-night-text'}`}>
                Manager sign-off
                <span className={`tabular rounded-full px-1.5 text-xs font-semibold ${waiting.list.length ? 'bg-cherry text-white' : 'bg-white/10'}`}>{waiting.list.length}</span>
              </button>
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
                      {n > 0 ? <span className="tabular rounded-full bg-gold px-1.5 text-xs font-semibold text-[#1e1d21]">{n}</span> : waiting ? <span className="text-xs">{waiting} {s.key === 'packed' ? 'for sales' : 'waiting'}</span> : null}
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
              <Card key={focused.id} t={focused} w={w} open highlight={false} onToggle={() => openJob(null)} done={done} onSign={setSign} />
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
                    onToggle={() => openJob(t.action || t.type === 'wait' || t.type === 'rejected' || t.type === 'sell' || t.data.approval ? t.id : null)}
                    done={done}
                    onSign={setSign}
                  />
                ))}
              {w && !focused && tasks.length === 0 && <div className="glass rounded-2xl px-5 py-10 text-center text-sm text-muted">Nothing to do in this step right now.</div>}
            </div>
            {w && (
              <p className="mt-4 text-xs text-muted">
                From the farmer to the packed bag on this one page: farmer intake, the store, milling, roasting, cupping, grinding and packing. Held work is signed off here by a manager. Packed coffee goes on to Sales.
              </p>
            )}
            {sign !== false && <SignOffPanel list={waiting.list} focus={sign} onClose={() => setSign(false)} onDone={signed} />}
            {intake && <IntakePanel onClose={() => { setIntake(false); load(); }} onSaved={intakeSaved} />}
          </main>
        </div>
      </div>
    </div>
  );
}
