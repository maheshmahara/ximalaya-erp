'use client';

/**
 * Step by step: the whole process on one desk. Steps 01 to 11 run along the top; the desk opens
 * each step's jobs one after another with the form already filled in. Save a job and the next one
 * comes up; when a step is clear, "Next step" moves on. A job can be set aside, but it stays on the
 * "Left to do" list until it is done, so nothing is forgotten.
 */
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FORMS, IMG, kg } from '@/components/workspace/jobForms';
import type { Task, Work } from '@/components/workspace/jobForms';
import { RULES, type StageKey } from './routes';

export const ORDER: StageKey[] = ['intake', 'transit', 'store', 'raw', 'wet', 'dry', 'green', 'rest', 'cupping', 'ready', 'packed'];

const inStep = (k: StageKey, t: Task) => RULES[k].routes.some((r) => r.job && r.job.stages.includes(t.stage) && r.job.types.includes(t.type)) && !!FORMS[t.type];
const routeOf = (k: StageKey, t: Task) => RULES[k].routes.find((r) => r.job && r.job.stages.includes(t.stage) && r.job.types.includes(t.type));

export function GuidedDesk({ titles, start, onSaved }: { titles: Record<string, string>; start?: StageKey | null; onSaved: () => void }) {
  const [w, setW] = useState<Work | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [i, setI] = useState(Math.max(0, ORDER.indexOf(start ?? 'intake')));
  const [openId, setOpenId] = useState<string | null>(null);
  const [later, setLater] = useState<string[]>([]);
  const [done, setDone] = useState<{ step: number; msg: string }[]>([]);
  const [intakes, setIntakes] = useState(0);
  const [intakeOpen, setIntakeOpen] = useState(true);

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/procurement/flow/work', { cache: 'no-store' });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const d: Work = await r.json();
      setW(d);
      setErr(null);
      return d;
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not load the jobs');
      return null;
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    if (start) setI(Math.max(0, ORDER.indexOf(start)));
  }, [start]);

  // a new intake saved in the form below
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.data?.type !== 'xi:intake-saved') return;
      setIntakes((n) => n + 1);
      setDone((d) => [...d, { step: 0, msg: `Intake saved${e.data?.lot ? ` · ${e.data.lot}` : ''}` }]);
      setIntakeOpen(false);
      onSaved();
      load();
    };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, [load, onSaved]);

  const k = ORDER[i];
  const all = useMemo(() => w?.tasks ?? [], [w]);
  const per = useMemo(() => Object.fromEntries(ORDER.map((s) => [s, all.filter((t) => inStep(s, t))])) as Record<StageKey, Task[]>, [all]);
  const jobs = per[k] ?? [];
  const pending = jobs.filter((t) => !later.includes(t.id));
  const current = jobs.find((t) => t.id === openId) ?? pending[0] ?? null;
  const Form = current ? FORMS[current.type] : null;
  const leftBehind = all.filter((t) => later.includes(t.id));
  const isIntake = k === 'intake';
  const isEnd = k === 'packed';

  const go = (n: number) => {
    setI(Math.max(0, Math.min(ORDER.length - 1, n)));
    setOpenId(null);
    setFormErr(null);
    setIntakeOpen(true);
    window.scrollTo({ top: (document.getElementById('guided-desk')?.offsetTop ?? 0) - 12, behavior: 'smooth' });
  };
  const finished = (msg: string) => {
    setDone((d) => [...d, { step: i, msg }]);
    setFormErr(null);
    const was = current?.id;
    setLater((l) => l.filter((x) => x !== was));
    setOpenId(null);
    onSaved();
    load();
  };
  const setAside = () => {
    if (!current) return;
    setLater((l) => (l.includes(current.id) ? l : [...l, current.id]));
    setOpenId(null);
    setFormErr(null);
  };
  const stepDone = done.filter((d) => d.step === i);

  return (
    <div id="guided-desk" className="desk">
      {/* steps 01 to 11 */}
      <ol className="desk-steps" aria-label="Steps">
        {ORDER.map((s, n) => {
          const c = per[s]?.length ?? 0;
          const state = n === i ? 'is-now' : c === 0 && n < i ? 'is-clear' : c > 0 ? 'has-work' : '';
          return (
            <li key={s}>
              <button type="button" onClick={() => go(n)} className={`desk-step ${state}`} aria-current={n === i ? 'step' : undefined} aria-label={`Step ${String(n + 1).padStart(2, '0')} ${titles[s] ?? s}${c ? `, ${c} to do` : ''}`}>
                <span className="desk-num">{c === 0 && n < i ? '✓' : String(n + 1).padStart(2, '0')}</span>
                <span className="desk-name">{titles[s] ?? s}</span>
                {c > 0 && <span className="desk-count">{c}</span>}
              </button>
            </li>
          );
        })}
      </ol>

      <div className="desk-grid">
        {/* the step */}
        <section className="desk-card" aria-live="polite">
          <header className="desk-head">
            <div className="min-w-0">
              <div className="desk-eyebrow">
                Step {String(i + 1).padStart(2, '0')} of {ORDER.length}
                {!isIntake && !isEnd && ` · ${pending.length ? `${pending.length} to do` : 'clear'}`}
              </div>
              <h2 className="desk-title">{titles[k] ?? k}</h2>
              <p className="desk-rule">{RULES[k].rule}</p>
            </div>
            {current && !isIntake && (
              <span className="desk-of">
                Job {jobs.indexOf(current) + 1} of {jobs.length}
              </span>
            )}
          </header>

          {err && <p className="desk-error">{err}</p>}
          {!w && !err && <p className="desk-muted py-10 text-center">Loading the jobs…</p>}

          {stepDone.length > 0 && (
            <div className="desk-done" role="status">
              <span className="desk-tick">✓</span>
              <span className="min-w-0 flex-1 truncate">{stepDone[stepDone.length - 1].msg}</span>
              {stepDone.length > 1 && <span className="desk-muted">{stepDone.length} done</span>}
            </div>
          )}

          {/* 01: the intake form right here */}
          {isIntake && (
            intakeOpen ? (
              <iframe title="New intake" src="/intake/embed?mode=store&theme=apple" className="desk-frame" />
            ) : (
              <div className="desk-empty">
                <p className="text-[15px] font-semibold text-[#1d1d1f]">{intakes} intake{intakes === 1 ? '' : 's'} saved</p>
                <p className="desk-muted mt-1">Another farmer, or move on to the delivery.</p>
                <button type="button" onClick={() => setIntakeOpen(true)} className="desk-btn-quiet mt-4">
                  + Another intake
                </button>
              </div>
            )
          )}

          {/* a job's form */}
          {w && !isIntake && current && Form && (
            <div className="desk-job">
              <div className="desk-jobhead">
                {current.product && IMG[current.product] ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={IMG[current.product]} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover" />
                ) : (
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#f2f2f7] text-[11px] font-semibold text-[#3a3a3c]">{current.codes[0]?.slice(0, 3)}</span>
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[15px] font-semibold text-[#1d1d1f]">
                    {routeOf(k, current)?.label ?? current.title} · {current.codes[0]}
                  </div>
                  <div className="desk-muted truncate">{current.sub}</div>
                </div>
                {current.kg != null && <span className="text-[14px] font-semibold tabular-nums text-[#1d1d1f]">{kg(current.kg)}</span>}
              </div>
              {current.urgent && <p className="desk-warn">{current.urgent}</p>}
              <div className="step-body apple-ui">
                <Form key={current.id} t={current} w={w} done={(m) => finished(m)} fail={setFormErr} />
              </div>
              {formErr && <p className="desk-error mt-3">{formErr}</p>}
            </div>
          )}

          {w && !isIntake && !current && (
            <div className="desk-empty">
              <span className="desk-tick mx-auto mb-2 h-10 w-10 text-[16px]">✓</span>
              <p className="text-[15px] font-semibold text-[#1d1d1f]">{isEnd ? 'Packed and ready for sales' : jobs.length ? 'The rest is set aside' : 'Nothing waiting at this step'}</p>
              <p className="desk-muted mt-1">{isEnd ? 'Every pack in stock, by size and grind.' : jobs.length ? 'Open it from Left to do when you are ready.' : 'Jobs appear here as soon as coffee reaches this step.'}</p>
              {isEnd && (
                <Link href="/dashboard" className="desk-btn-quiet mt-4 inline-block">
                  Open the stock
                </Link>
              )}
            </div>
          )}

          {/* back, set aside, next */}
          <footer className="desk-foot">
            <button type="button" onClick={() => go(i - 1)} disabled={i === 0} className="desk-btn-quiet">
              ‹ Back
            </button>
            {current && !isIntake && (
              <button type="button" onClick={setAside} className="desk-link">
                Do it later
              </button>
            )}
            <span className="flex-1" />
            {!isEnd ? (
              <button type="button" onClick={() => go(i + 1)} className={`desk-btn ${current && !isIntake ? 'is-quiet' : ''}`} title={current && !isIntake ? 'Save the job above first, or set it aside' : undefined}>
                Next<span className="desk-full">: {titles[ORDER[i + 1]] ?? ORDER[i + 1]}</span> ›
              </button>
            ) : (
              <button type="button" onClick={() => go(0)} className="desk-btn">
                Start again at 01
              </button>
            )}
          </footer>
        </section>

        {/* this step's jobs, and what was set aside */}
        <aside className="desk-side">
          <h3 className="desk-sidehead">At this step</h3>
          {isIntake ? (
            <p className="desk-muted">Fill in the intake: farmer, weight, moisture, rate and payment. Save, then Next.</p>
          ) : jobs.length ? (
            <ul className="desk-list">
              {jobs.map((t) => (
                <li key={t.id}>
                  <button type="button" onClick={() => setOpenId(t.id)} className={`desk-item ${current?.id === t.id ? 'is-on' : ''}`}>
                    <span className="desk-dot" data-later={later.includes(t.id) || undefined} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium text-[#1d1d1f]">{routeOf(k, t)?.label ?? t.title}</span>
                      <span className="block truncate text-[11px] text-[#6e6e73]">{t.codes[0]}{t.kg != null ? ` · ${kg(t.kg)}` : ''}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="desk-muted">Nothing waiting.</p>
          )}

          <h3 className="desk-sidehead mt-5">Left to do {leftBehind.length > 0 && <span className="desk-count">{leftBehind.length}</span>}</h3>
          {leftBehind.length ? (
            <ul className="desk-list">
              {leftBehind.map((t) => {
                const s = ORDER.find((x) => inStep(x, t)) ?? k;
                return (
                  <li key={t.id}>
                    <button type="button" onClick={() => { setI(ORDER.indexOf(s)); setOpenId(t.id); }} className="desk-item">
                      <span className="desk-dot" data-later />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium text-[#1d1d1f]">{t.title}</span>
                        <span className="block truncate text-[11px] text-[#6e6e73]">Step {String(ORDER.indexOf(s) + 1).padStart(2, '0')} · {t.codes[0]}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="desk-muted">Nothing set aside.</p>
          )}
          {done.length > 0 && <p className="desk-muted mt-5">{done.length} job{done.length === 1 ? '' : 's'} done on this desk today.</p>}
        </aside>
      </div>
    </div>
  );
}
