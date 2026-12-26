'use client';

/**
 * A station's job as a small sheet over the Process roadmap: the jobs waiting there as a short list,
 * tap one and its form opens right in the sheet, already filled in. Save, and the next job of the
 * same step comes up. Bottom sheet on a phone, a compact card on a computer.
 * Uses the same forms (and rules) as the Workspace.
 */
import Link from 'next/link';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { FORMS, IMG, kg } from '@/components/workspace/jobForms';
import type { Task, Work } from '@/components/workspace/jobForms';

const EASE = 'cubic-bezier(0.32, 0.72, 0, 1)';

export interface StepTarget {
  stages: string[];
  types: Task['type'][];
  title: string;
  step: string;
  href?: string;
}

export function StepSheet({ target, from, onClose, onSaved }: { target: StepTarget; from: DOMRect | null; onClose: () => void; onSaved: () => void }) {
  const [w, setW] = useState<Work | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [n, setN] = useState(0);
  const sheet = useRef<HTMLDivElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const closing = useRef(false);
  const reduce = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const tasks = (w?.tasks ?? []).filter((t) => target.stages.includes(t.stage) && target.types.includes(t.type) && FORMS[t.type]);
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
    load().then((d) => {
      const list = (d?.tasks ?? []).filter((t) => target.stages.includes(t.stage) && target.types.includes(t.type) && FORMS[t.type]);
      if (list.length === 1) setOpenId(list[0].id); // one job: straight into its form
    });
  }, [load, target]);

  const fromTransform = useCallback(() => {
    const el = sheet.current;
    if (!el || !from) return 'translateY(40px)';
    const r = el.getBoundingClientRect();
    return `translate(${from.left + from.width / 2 - (r.left + r.width / 2)}px, ${from.top + from.height / 2 - (r.top + r.height / 2)}px) scale(0.2)`;
  }, [from]);
  useLayoutEffect(() => {
    const el = sheet.current;
    if (!el) return;
    el.animate(reduce ? [{ opacity: 0 }, { opacity: 1 }] : [{ transform: fromTransform(), opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: reduce ? 160 : 440, easing: EASE });
    scrim.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, fill: 'both' });
  }, [fromTransform, reduce]);
  const close = useCallback(() => {
    const el = sheet.current;
    if (!el || closing.current) return;
    closing.current = true;
    scrim.current?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 280, fill: 'both' });
    const a = el.animate(reduce ? [{ opacity: 1 }, { opacity: 0 }] : [{ transform: 'none', opacity: 1 }, { transform: fromTransform(), opacity: 0 }], { duration: reduce ? 140 : 340, easing: EASE, fill: 'both' });
    a.onfinish = onClose;
  }, [fromTransform, onClose, reduce]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && (openId ? setOpenId(null) : close());
    window.addEventListener('keydown', esc);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', esc);
      document.body.style.overflow = prev;
    };
  }, [close, openId]);

  const t = tasks.find((x) => x.id === openId) ?? null;
  const Form = t ? FORMS[t.type] : null;
  const finished = (msg: string) => {
    setDone(msg);
    setFormErr(null);
    setN((k) => k + 1);
    onSaved();
    load().then((d) => {
      // the next job of the same step, if any
      const next = (d?.tasks ?? []).find((x) => target.stages.includes(x.stage) && target.types.includes(x.type) && FORMS[x.type] && x.id !== openId);
      setOpenId(next?.id ?? null);
    });
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-label={target.title}>
      <div ref={scrim} className="absolute inset-0 bg-black/30 backdrop-blur-[6px]" onClick={close} />
      <div ref={sheet} className="step-sheet relative flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-[28px] sm:max-h-[86vh] sm:w-[520px] sm:rounded-[28px]">
        <div className="mx-auto mt-2 h-1.5 w-10 rounded-full bg-black/15 sm:hidden" aria-hidden />
        <header className="flex items-center gap-3 px-5 pb-3 pt-3 sm:pt-5">
          {t ? (
            <button type="button" onClick={() => { setOpenId(null); setFormErr(null); }} aria-label="Back to the list" className="apple-press grid h-9 w-9 place-items-center rounded-full bg-black/[0.06] text-[18px] text-[#1d1d1f]">
              ‹
            </button>
          ) : (
            <span className="grid h-9 w-9 place-items-center rounded-full bg-[#1d1d1f] text-[12px] font-bold tabular-nums text-[#f3c97a]">{target.step}</span>
          )}
          <div className="min-w-0 flex-1">
            <div className="text-[12px] font-medium text-[#6e6e73]">{t ? target.title : `Step ${target.step}`}</div>
            <h2 className="truncate text-[19px] font-semibold leading-tight tracking-[-0.015em] text-[#1d1d1f]">{t ? t.title : target.title}</h2>
          </div>
          <button type="button" onClick={close} aria-label="Close" className="apple-press grid h-9 w-9 place-items-center rounded-full bg-black/[0.06] text-[15px] text-[#1d1d1f]">
            ✕
          </button>
        </header>

        <div className="step-body apple-ui min-h-0 flex-1 overflow-y-auto px-4 pb-5">
          {done && (
            <div role="status" className="mb-3 flex items-center gap-2.5 rounded-[16px] bg-[#e8f7ec] px-3.5 py-2.5 text-[14px] text-[#1b5e34]">
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[#34c759] text-[12px] text-white">✓</span>
              <span className="min-w-0 flex-1">{done}</span>
              <button type="button" onClick={() => setDone(null)} className="text-[12px] text-[#1b5e34]/70">
                OK
              </button>
            </div>
          )}
          {err && <p className="rounded-[16px] bg-[#fde8e7] px-3.5 py-3 text-[14px] text-[#b3261e]">{err}</p>}
          {!w && !err && <p className="px-1 py-8 text-center text-[14px] text-[#6e6e73]">Loading the jobs…</p>}

          {w && t && Form && (
            <div className="rounded-[20px] bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.05)]">
              <p className="mb-3 text-[13px] leading-snug text-[#6e6e73]">{t.sub}</p>
              <Form t={t} w={w} done={(m) => finished(m)} fail={setFormErr} />
              {formErr && <p className="mt-3 rounded-[12px] bg-[#fde8e7] px-3 py-2 text-[13px] text-[#b3261e]">{formErr}</p>}
            </div>
          )}

          {w && !t && (
            tasks.length ? (
              <ul className="overflow-hidden rounded-[20px] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.05)]">
                {tasks.map((x, i) => (
                  <li key={x.id} className={i ? 'border-t border-black/[0.06]' : ''}>
                    <button type="button" onClick={() => { setOpenId(x.id); setDone(null); }} className="apple-row flex min-h-[64px] w-full items-center gap-3 px-3.5 py-2.5 text-left">
                      {x.product && IMG[x.product] ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={IMG[x.product]} alt="" className="h-10 w-10 shrink-0 rounded-full object-cover" />
                      ) : (
                        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#f2f2f7] text-[12px] font-semibold text-[#3a3a3c]">{x.codes[0]?.slice(0, 3)}</span>
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-medium text-[#1d1d1f]">{x.title}</span>
                        <span className="block truncate text-[12px] text-[#6e6e73]">{x.sub}</span>
                        {x.urgent && <span className="block truncate text-[12px] font-medium text-[#c2410c]">● {x.urgent}</span>}
                      </span>
                      <span className="shrink-0 text-right">
                        {x.kg != null && <span className="block text-[13px] font-medium tabular-nums text-[#1d1d1f]">{kg(x.kg)}</span>}
                        <span className="text-[13px] font-semibold text-[#0a66c2]">{x.action ?? 'Open'} ›</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="rounded-[20px] bg-white px-5 py-8 text-center shadow-[0_1px_2px_rgba(0,0,0,0.05)]">
                <div className="mx-auto mb-2 grid h-11 w-11 place-items-center rounded-full bg-[#e8f7ec] text-[#34c759]">✓</div>
                <p className="text-[15px] font-medium text-[#1d1d1f]">{n ? 'All done here' : 'Nothing waiting here'}</p>
                <p className="mt-1 text-[13px] text-[#6e6e73]">Jobs appear as soon as coffee reaches this step.</p>
              </div>
            )
          )}
          {target.href && (
            <div className="mt-3 text-center">
              <Link href={target.href} className="text-[13px] font-medium text-[#0a66c2]">
                Open the full page
              </Link>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
