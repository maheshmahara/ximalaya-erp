'use client';

/**
 * One glass sheet for the whole process, the same size for every step: 01 Field intake to
 * 11 Packed. The rail at the top shows the eleven steps; the body holds the step's form; the
 * footer has Back, Do it later and Next. Save a job and the next one of the same step comes up;
 * when a step is clear, Next moves on. A job set aside stays marked on the rail until it is done.
 */
import Link from 'next/link';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FORMS, IMG, kg } from '@/components/workspace/jobForms';
import type { Task, Work } from '@/components/workspace/jobForms';
import { RULES, type StageKey } from './routes';
import { GreenPurchase } from './GreenPurchase';
import { DeliveryFlow } from './DeliveryFlow';

export const ORDER: StageKey[] = ['intake', 'transit', 'store', 'raw', 'wet', 'dry', 'green', 'rest', 'cupping', 'ready', 'packed'];
const EASE = 'cubic-bezier(0.32, 0.72, 0, 1)';
const nn = (n: number) => String(n + 1).padStart(2, '0');
const MODE_NAME = { farmer: 'Farmer', point: 'Collection point', green: 'Green bean' } as const;

const inStep = (k: StageKey, t: Task) => !!FORMS[t.type] && RULES[k].routes.some((r) => r.job && r.job.stages.includes(t.stage) && r.job.types.includes(t.type));
const routeOf = (k: StageKey, t: Task) => RULES[k].routes.find((r) => r.job && r.job.stages.includes(t.stage) && r.job.types.includes(t.type));

export interface SheetOpen {
  step: StageKey;
  /** open on this branch's first job (e.g. "receive"), or the intake mode */
  route?: string;
  mode?: 'farmer' | 'point' | 'green';
  from?: DOMRect | null;
}

export function ProcessSheet({ open, titles, onClose, onSaved, onIntakeDone }: { open: SheetOpen; titles: Record<string, string>; onClose: () => void; onSaved: () => void; onIntakeDone?: (next: StageKey) => void }) {
  const [w, setW] = useState<Work | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [i, setI] = useState(Math.max(0, ORDER.indexOf(open.step)));
  const [openId, setOpenId] = useState<string | null>(null);
  const [later, setLater] = useState<string[]>([]);
  const [done, setDone] = useState<string | null>(null);
  const [mode, setMode] = useState<'farmer' | 'point' | 'green'>(() => {
    if (open.mode) return open.mode;
    try {
      const m = localStorage.getItem('xi_intake_mode');
      if (m === 'farmer' || m === 'point') return m;
    } catch {
      /* no storage */
    }
    return 'farmer';
  });
  const [pickMode, setPickMode] = useState(false);
  const [frame, setFrame] = useState(0); // a fresh intake form after each save
  const [wantRoute, setWantRoute] = useState<string | undefined>(open.route);
  const [frameH, setFrameH] = useState<number | null>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const sheet = useRef<HTMLDivElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const closing = useRef(false);
  const reduce = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/procurement/flow/work', { cache: 'no-store' });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const d: Work = await r.json();
      setW(d);
      setErr(null);
      return d;
    } catch (e) {
      setErr('Could not load the jobs from the server.');
      return null;
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const k = ORDER[i];
  const all = useMemo(() => w?.tasks ?? [], [w]);
  const per = useMemo(() => Object.fromEntries(ORDER.map((s) => [s, all.filter((t) => inStep(s, t))])) as Record<StageKey, Task[]>, [all]);
  const jobs = per[k] ?? [];
  const pending = jobs.filter((t) => !later.includes(t.id));
  const wanted = wantRoute ? pending.find((t) => routeOf(k, t)?.key === wantRoute) : undefined;
  const current = jobs.find((t) => t.id === openId) ?? wanted ?? pending[0] ?? null;
  const Form = current ? FORMS[current.type] : null;
  const isIntake = k === 'intake';
  const isDelivery = k === 'transit';
  const focused = isIntake || isDelivery; // a step of its own: no 01-11 rail, no Back/Next, sheet fits the form
  const dispatch = isDelivery ? (per.transit ?? []).find((t) => t.type === 'dispatch') ?? null : null;
  const onroad = isDelivery ? all.filter((t) => t.type === 'receive' && t.stage === 'transit') : [];
  const isEnd = k === 'packed';

  const closeToRef = useRef<(k: StageKey) => void>(() => undefined);
  // the intake form is on the same site: measure it directly too, so the sheet always fits it
  useEffect(() => {
    if (ORDER[i] !== 'intake' || mode === 'green') return;
    const t = window.setInterval(() => {
      const d = frameRef.current?.contentDocument;
      const el = d?.querySelector<HTMLElement>('.ui-glass');
      if (!d || !el) return;
      // where the lowest thing in the form ends (the root's own height is not reliable here)
      let bottom = 0;
      el.querySelectorAll<HTMLElement>('*').forEach((x) => {
        const r = x.getBoundingClientRect();
        if (r.height > 0 && r.bottom > bottom) bottom = r.bottom;
      });
      const n = Math.min(2000, Math.max(200, Math.ceil(bottom + (d.defaultView?.scrollY ?? 0)) + 8));
      setFrameH((h) => (h === n ? h : n));
    }, 250);
    return () => window.clearInterval(t);
  }, [i, mode]);
  // a new intake saved inside the form
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.origin !== window.location.origin) return;
      if (e.data?.type === 'xi:open-green') {
        setMode('green');
        return;
      }
      if (e.data?.type !== 'xi:intake-saved') return;
      onSaved();
      // saved: leave the sheet and point at where the coffee goes next on the roadmap
      // (collection point: the delivery; store desk: the store receives it)
      // farmer or collection point: either way the trip to the store is planned next
      closeToRef.current('transit');
    };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, [load, onSaved]);

  // grow out of the station that opened it, and go back into it
  const fromTransform = useCallback(() => {
    const el = sheet.current;
    const from = open.from;
    if (!el || !from) return 'translateY(28px) scale(0.98)';
    const r = el.getBoundingClientRect();
    return `translate(${from.left + from.width / 2 - (r.left + r.width / 2)}px, ${from.top + from.height / 2 - (r.top + r.height / 2)}px) scale(0.12)`;
  }, [open.from]);
  useLayoutEffect(() => {
    const el = sheet.current;
    if (!el) return;
    el.animate(reduce ? [{ opacity: 0 }, { opacity: 1 }] : [{ transform: fromTransform(), opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: reduce ? 160 : 460, easing: EASE });
    scrim.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, fill: 'both' });
  }, [fromTransform, reduce]);
  const closeTo = useCallback(
    (next: StageKey) => {
      const el = sheet.current;
      if (!el || closing.current) return;
      closing.current = true;
      const target = Array.from(document.querySelectorAll<HTMLElement>(`[data-station="${next}"]`)).find((x) => x.offsetParent !== null);
      const t = target?.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      const to = t ? `translate(${t.left + t.width / 2 - (r.left + r.width / 2)}px, ${t.top + Math.min(t.height, 90) / 2 - (r.top + r.height / 2)}px) scale(0.06)` : 'translateY(28px) scale(0.98)';
      scrim.current?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 380, fill: 'both' });
      const a = el.animate(reduce ? [{ opacity: 1 }, { opacity: 0 }] : [{ transform: 'none', opacity: 1 }, { transform: to, opacity: 0.2 }], { duration: reduce ? 140 : 480, easing: EASE, fill: 'both' });
      a.onfinish = () => {
        onClose();
        onIntakeDone?.(next);
      };
    },
    [onClose, onIntakeDone, reduce],
  );
  closeToRef.current = closeTo;
  const close = useCallback(() => {
    const el = sheet.current;
    if (!el || closing.current) return;
    closing.current = true;
    scrim.current?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 280, fill: 'both' });
    const a = el.animate(reduce ? [{ opacity: 1 }, { opacity: 0 }] : [{ transform: 'none', opacity: 1 }, { transform: fromTransform(), opacity: 0 }], { duration: reduce ? 140 : 340, easing: EASE, fill: 'both' });
    a.onfinish = onClose;
  }, [fromTransform, onClose, reduce]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', esc);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', esc);
      document.body.style.overflow = prev;
    };
  }, [close]);

  const go = (n: number) => {
    const to = Math.max(0, Math.min(ORDER.length - 1, n));
    if (to === i) return;
    const dir = to > i ? 1 : -1;
    setI(to);
    setOpenId(null);
    setWantRoute(undefined);
    setFormErr(null);
    setDone(null);
    body.current?.scrollTo({ top: 0 });
    if (!reduce) body.current?.animate([{ opacity: 0, transform: `translateX(${dir * 24}px)` }, { opacity: 1, transform: 'none' }], { duration: 280, easing: EASE });
  };
  const finished = (msg: string) => {
    setDone(msg);
    setFormErr(null);
    const was = current?.id;
    setLater((l) => l.filter((x) => x !== was));
    setOpenId(null);
    setWantRoute(undefined);
    onSaved();
    load();
    body.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const setAside = () => {
    if (!current) return;
    setLater((l) => (l.includes(current.id) ? l : [...l, current.id]));
    setOpenId(null);
    setWantRoute(undefined);
    setFormErr(null);
  };
  const title = titles[k] ?? k;
  const nextTitle = titles[ORDER[i + 1]] ?? ORDER[i + 1];

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-label={`Step ${nn(i)}: ${title}`}>
      <div ref={scrim} className="ps-scrim absolute inset-0" onClick={close} />
      <div ref={sheet} onPointerDown={(e) => { if (pickMode && !(e.target as HTMLElement).closest('.ps-modemenu, .ps-mode')) setPickMode(false); }} className={`ps-shell relative flex w-full flex-col overflow-hidden ${focused ? 'is-compact' : ''}`}>
        <div className="mx-auto mt-2 h-1.5 w-10 shrink-0 rounded-full bg-black/15 sm:hidden" aria-hidden />

        {/* title bar */}
        {focused ? (
          <header className="ps-head is-center">
            <h2 className="ps-title">{title}</h2>
            {isIntake && (
              <div className="relative">
                <button type="button" onClick={() => setPickMode((v) => !v)} aria-haspopup="menu" aria-expanded={pickMode} className="ps-mode">
                  {MODE_NAME[mode]}
                  <span aria-hidden className="ps-chev">⌄</span>
                </button>
                {pickMode && (
                  <div role="menu" className="ps-modemenu">
                    {(['farmer', 'point'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        role="menuitemradio"
                        aria-checked={mode === m}
                        onClick={() => {
                          setMode(m);
                          setDone(null);
                          setPickMode(false);
                          try {
                            localStorage.setItem('xi_intake_mode', m);
                          } catch {
                            /* no storage */
                          }
                        }}
                        className={mode === m ? 'is-on' : ''}
                      >
                        {MODE_NAME[m]}
                        {mode === m && <span aria-hidden>✓</span>}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </header>
        ) : (
          <header className="ps-head">
            <button type="button" onClick={close} aria-label="Close" className="ps-icon">
              ✕
            </button>
            <div className="min-w-0 flex-1">
              <div className="ps-eyebrow">
                Step {nn(i)} of {ORDER.length}
                {!isEnd && w ? ` · ${pending.length ? `${pending.length} to do` : 'clear'}` : ''}
              </div>
              <h2 className="ps-title">{title}</h2>
            </div>
            {current && jobs.length > 1 && <span className="ps-pill">Job {jobs.indexOf(current) + 1} of {jobs.length}</span>}
          </header>
        )}

        {/* the eleven steps */}
        {!focused && (
        <ol className="ps-rail" aria-label="Steps">
          {ORDER.map((s, n) => {
            const c = per[s]?.length ?? 0;
            const held = (per[s] ?? []).some((t) => later.includes(t.id));
            return (
              <li key={s} className="contents">
                <button
                  type="button"
                  onClick={() => go(n)}
                  title={`${nn(n)} ${titles[s] ?? s}${c ? ` · ${c} to do` : ''}`}
                  aria-label={`Step ${nn(n)} ${titles[s] ?? s}${c ? `, ${c} to do` : ''}`}
                  aria-current={n === i ? 'step' : undefined}
                  className={`ps-node ${n === i ? 'is-now' : ''} ${c ? 'has-work' : ''} ${held ? 'is-held' : ''}`}
                >
                  {nn(n)}
                </button>
                {n < ORDER.length - 1 && <span className={`ps-link ${n < i ? 'is-past' : ''}`} aria-hidden />}
              </li>
            );
          })}
        </ol>
        )}

        {/* the step */}
        <div ref={body} className="ps-body" aria-live="polite">
          {done && (
            <div className="ps-done" role="status">
              <span className="ps-tick">✓</span>
              <span className="min-w-0 flex-1">{done}</span>
            </div>
          )}
          {err && (
            <p className="ps-error flex items-center justify-between gap-3">
              {err}
              <button type="button" onClick={() => load()} className="font-semibold underline">
                Try again
              </button>
            </p>
          )}

          {isIntake && mode === 'green' && (
            <GreenPurchase
              onSaved={(m) => {
                setDone(m);
                onSaved();
                load();
                body.current?.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            />
          )}
          {isIntake && mode !== 'green' && (
            <iframe
              key={`${mode}-${frame}`}
              title="Field intake"
              src={`/intake/embed?mode=${mode}&theme=glass`}
              ref={frameRef}
              className="ps-frame"
              // the form's own background is clear, so the glass shows through; it tells us its height
              style={{ colorScheme: 'light', height: frameH ?? 420 }}
            />
          )}

          {!isIntake && !w && !err && <p className="ps-muted py-16 text-center">Loading…</p>}

          {isDelivery && w && (dispatch || onroad.length > 0) && (
            <DeliveryFlow key={dispatch?.id ?? 'road'} t={dispatch} onroad={onroad} w={w} onSent={() => { onSaved(); closeTo('store'); }} />
          )}
          {isDelivery && w && !dispatch && onroad.length === 0 && (
            <div className="ps-empty !py-10">
              <span className="ps-tick h-11 w-11 text-[18px]">✓</span>
              <p className="mt-3 text-[17px] font-semibold text-[#1d1d1f]">Nothing to send, nothing on the way</p>
              <button type="button" onClick={close} className="ps-btn-quiet mt-5">
                Close
              </button>
            </div>
          )}
          {!focused && w && current && Form && (
            <>
              {jobs.length > 1 && (
                <div className="ps-jobs" role="tablist" aria-label="Jobs at this step">
                  {jobs.map((t) => (
                    <button key={t.id} type="button" role="tab" aria-selected={t.id === current.id} onClick={() => { setOpenId(t.id); setFormErr(null); }} className={`ps-job ${t.id === current.id ? 'is-on' : ''} ${later.includes(t.id) ? 'is-held' : ''}`}>
                      {routeOf(k, t)?.label ?? t.title}
                      <span className="ps-job-code">{t.codes[0]?.replace(/^([A-Z]+)-\d{4}-0*/, '$1-')}</span>
                    </button>
                  ))}
                </div>
              )}
              <section className="ps-card">
                <div className="ps-cardhead">
                  {current.product && IMG[current.product] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={IMG[current.product]} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover" />
                  ) : (
                    <span className="ps-avatar">{current.codes[0]?.slice(0, 3)}</span>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[15px] font-semibold text-[#1d1d1f]">{routeOf(k, current)?.label ?? current.title}</div>
                    <div className="ps-muted truncate">{current.codes[0]} · {current.sub}</div>
                  </div>
                  {current.kg != null && <span className="text-[15px] font-semibold tabular-nums text-[#1d1d1f]">{kg(current.kg)}</span>}
                </div>
                {current.urgent && <p className="ps-warn">{current.urgent}</p>}
                <div className="step-body apple-ui ps-form">
                  <Form key={current.id} t={current} w={w} done={(m) => finished(m)} fail={setFormErr} />
                </div>
                {formErr && <p className="ps-error mt-3">{formErr}</p>}
              </section>
            </>
          )}

          {!focused && w && !current && (
            <div className="ps-empty">
              <span className="ps-tick h-11 w-11 text-[18px]">✓</span>
              <p className="mt-3 text-[17px] font-semibold text-[#1d1d1f]">{isEnd ? 'Packed, ready for sales' : jobs.length ? 'Set aside for later' : 'Nothing waiting here'}</p>
              <p className="ps-muted mt-1 max-w-[320px]">{isEnd ? 'Every pack in stock, by size and grind.' : jobs.length ? 'It stays marked on the steps above until it is done.' : RULES[k].rule}</p>
              {isEnd && (
                <Link href="/dashboard" className="ps-btn-quiet mt-5">
                  Open the stock
                </Link>
              )}
            </div>
          )}
        </div>

        {/* back, later, next */}
        {!focused && (
        <footer className="ps-foot">
          <button type="button" onClick={() => go(i - 1)} disabled={i === 0} className="ps-btn-quiet">
            ‹ Back
          </button>
          {isIntake && done && mode !== 'green' && (
            <button type="button" onClick={() => { setDone(null); setFrame((f) => f + 1); }} className="ps-link-btn">
              + Another intake
            </button>
          )}
          {!isIntake && current && (
            <button type="button" onClick={setAside} className="ps-link-btn">
              Do it later
            </button>
          )}
          <span className="flex-1" />
          {!isEnd ? (
            <button type="button" onClick={() => go(i + 1)} className={`ps-btn ${current && !isIntake ? 'is-quiet' : ''}`} title={current && !isIntake ? 'Save the job above first, or set it aside' : undefined}>
              Next<span className="ps-full">: {nextTitle}</span> ›
            </button>
          ) : (
            <button type="button" onClick={close} className="ps-btn">
              Done
            </button>
          )}
        </footer>
        )}
      </div>
    </div>
  );
}
