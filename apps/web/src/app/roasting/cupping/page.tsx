'use client';

/**
 * Cupping (QC): 250 g of each roasted batch goes to the QC grader, who cups it blind with his class
 * (each cupper scores on their phone through the session's share link), compares the class with
 * his own scores and sets the final result. Packing and labels follow that result.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import ScoreSheet, { blankSheet, GRADE, gradeOf, NOTE_GROUPS, SampleSheet } from '@/components/cupping/ScoreSheet';
import { qrSvg } from '@/lib/qr';

/* ------------------------------------------------------------------ types */

interface Eligible {
  code: string;
  kg: number;
  level: string | null;
  grade: string | null;
  roast: string;
  profile: string | null;
  position: string | null;
  districts: string | null;
  roasted_at: string;
  rested: boolean;
}
interface Sample {
  code: string;
  grams: number;
  sent_to: string | null;
  sent_at: string;
  status: 'SENT' | 'CUPPING' | 'FINAL';
  batch: string;
  level: string | null;
  profile: string | null;
  roast: string | null;
  session: string | null;
  final_score: number | null;
  grade: string | null;
  notes: string[];
  use: string | null;
  approved: boolean | null;
}
interface SessionRow {
  code: string;
  title: string;
  grader: string;
  held_on: string;
  status: 'OPEN' | 'CLOSED';
  samples: number;
  cuppers: number;
}
interface Overview {
  eligible: Eligible[];
  samples: Sample[];
  sessions: SessionRow[];
  uses: Record<string, string>;
}
interface Attr {
  label: string;
  grader: number | null;
  mean: number | null;
  min: number | null;
  max_v: number | null;
}
interface SessSample {
  blind: string;
  code: string;
  status: string;
  batch: string;
  level: string | null;
  grade: string | null;
  process: string | null;
  roast: string | null;
  profile: string | null;
  districts: string | null;
  loss_pct: number | null;
  dtr_pct: number | null;
  grader_total: number | null;
  class: { n: number; mean: number | null; sd: number | null; min: number | null; max: number | null };
  attrs: Record<string, Attr>;
  notes: [string, number][];
  scores: { cupper: string; role: 'GRADER' | 'CUPPER'; total: number; notes: string[]; comment: string | null; at: string }[];
  result: { final_score: number; grade: string; notes: string[]; use: string | null; approved: boolean; comment: string | null } | null;
}
interface Session {
  code: string;
  title: string;
  grader: string;
  held_on: string;
  status: 'OPEN' | 'CLOSED';
  token: string;
  cuppers: string[];
  samples: SessSample[];
  calibration: { cupper: string; samples: number; mean_diff: number; mean_abs: number }[];
  uses: Record<string, string>;
}

/* ------------------------------------------------------------------ helpers */

const LEVEL: Record<string, string> = { LIGHT: 'Light', MEDIUM_LIGHT: 'Medium-light', MEDIUM: 'Medium', MEDIUM_DARK: 'Medium-dark', DARK: 'Dark' };
const SCREEN: Record<string, string> = { SCREEN_17: 'Screen 17', SCREEN_16: 'Screen 16', SCREEN_15: 'Screen 15', SCREEN_18: 'Screen 18+', SCREEN_14: 'Screen 14–15', SCREEN_LOW: 'Below 14', REJECT: 'Below 15 & rejects' };
const ref = () => `cup-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const day = (s: string) => new Date(s).toLocaleDateString('en-GB', { timeZone: 'Asia/Kathmandu', day: 'numeric', month: 'short' });
const noteColor = (n: string) => NOTE_GROUPS.find(([, , ns]) => ns.includes(n))?.[1] ?? '#1e1d21';

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...init });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof d.detail === 'string' ? d.detail : Array.isArray(d.detail) ? d.detail[0]?.msg ?? `HTTP ${res.status}` : `HTTP ${res.status}`);
  return d as T;
}

function Score({ s, size = 'text-lg' }: { s: number | null; size?: string }) {
  if (s == null) return <span className="text-muted">–</span>;
  const g = GRADE[gradeOf(s)];
  return (
    <span className={`tabular font-display ${size}`} style={{ color: g.color }} title={g.label}>
      {s.toFixed(2)}
    </span>
  );
}

function Sheet({ title, sub, onClose, children, wide }: { title: string; sub?: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/35 backdrop-blur-[2px]" onClick={onClose}>
      <div role="dialog" aria-label={title} className={`h-full w-full ${wide ? 'max-w-5xl' : 'max-w-2xl'} overflow-y-auto bg-cream shadow-2xl`} onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 z-20 flex items-start justify-between gap-3 border-b border-line bg-cream/95 px-5 py-4 backdrop-blur">
          <div>
            <h2 className="font-display text-2xl text-ink">{title}</h2>
            {sub}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="h-10 w-10 shrink-0 rounded-full border border-line bg-white text-lg text-muted">
            ×
          </button>
        </div>
        <div className="px-5 py-5">{children}</div>
      </div>
    </div>
  );
}

/** Totals: each cupper as a dot, the class mean as a bar, the grader as a gold diamond. */
function TotalsStrip({ s }: { s: SessSample }) {
  const vals = s.scores.map((x) => x.total);
  if (!vals.length) return <p className="text-sm text-muted">No scores yet.</p>;
  const lo = Math.min(78, Math.floor(Math.min(...vals) - 1));
  const hi = Math.max(92, Math.ceil(Math.max(...vals) + 1));
  const W = 900;
  const x = (v: number) => 16 + ((v - lo) / (hi - lo)) * (W - 32);
  const ticks: number[] = [];
  for (let t = Math.ceil(lo); t <= hi; t += hi - lo > 14 ? 2 : 1) ticks.push(t);
  return (
    <svg viewBox={`0 0 ${W} 64`} className="w-full" role="img" aria-label={`Totals: grader ${s.grader_total ?? '–'}, class mean ${s.class.mean ?? '–'}`}>
      {[80, 85, 90].filter((b) => b > lo && b < hi).map((b) => (
        <line key={b} x1={x(b)} x2={x(b)} y1={8} y2={40} stroke="#d3cabb" strokeDasharray="2 3" />
      ))}
      <line x1={16} x2={W - 16} y1={24} y2={24} stroke="#e7e2d9" strokeWidth={6} strokeLinecap="round" />
      {s.class.min != null && s.class.max != null && <line x1={x(s.class.min)} x2={x(s.class.max)} y1={24} y2={24} stroke="#c9b89a" strokeWidth={6} strokeLinecap="round" />}
      {s.scores
        .filter((c) => c.role === 'CUPPER')
        .map((c, i) => (
          <circle key={c.cupper} cx={x(c.total)} cy={24 + ((i % 3) - 1) * 5} r={4.5} fill="#5a4632" stroke="#fff" strokeWidth={1.5}>
            <title>
              {c.cupper}: {c.total.toFixed(2)}
            </title>
          </circle>
        ))}
      {s.class.mean != null && (
        <g>
          <line x1={x(s.class.mean)} x2={x(s.class.mean)} y1={12} y2={36} stroke="#1e1d21" strokeWidth={2.5} />
          <title>Class mean {s.class.mean}</title>
        </g>
      )}
      {s.grader_total != null && (
        <path d={`M${x(s.grader_total)},14 l7,10 l-7,10 l-7,-10 z`} fill="#d49c3d" stroke="#1e1d21" strokeWidth={1.2}>
          <title>Grader {s.grader_total}</title>
        </path>
      )}
      {ticks.map((t) => (
        <text key={t} x={x(t)} y={58} textAnchor="middle" fontSize={10} fill="#6f6a63">
          {t}
        </text>
      ))}
    </svg>
  );
}

/** Each attribute: class range (bar), class mean (tick), grader (diamond). */
function AttrCompare({ s }: { s: SessSample }) {
  const keys = Object.keys(s.attrs);
  const lo = 6, hi = 10;
  return (
    <table className="w-full text-sm">
      <tbody>
        {keys.map((k) => {
          const a = s.attrs[k];
          const cups = ['uniformity', 'clean_cup', 'sweetness'].includes(k);
          const sc = (v: number) => (cups ? v / 2 : v); // cups are 0-10 points; show them on the same 6-10 axis only roughly
          const pos = (v: number) => `${Math.max(0, Math.min(100, ((sc(v) - (cups ? 0 : lo)) / (cups ? 5 : hi - lo)) * 100))}%`;
          const diff = a.grader != null && a.mean != null ? a.mean - a.grader : null;
          return (
            <tr key={k} className="border-t border-line">
              <td className="w-36 py-1.5 pr-2 text-ink">{a.label}</td>
              <td className="py-1.5">
                <div className="relative h-4 rounded-full bg-line/60">
                  {a.min != null && a.max_v != null && <div className="absolute top-1 h-2 rounded-full bg-[#c9b89a]" style={{ left: pos(a.min), width: `calc(${pos(a.max_v)} - ${pos(a.min)} + 2px)` }} />}
                  {a.mean != null && <div className="absolute top-0 h-4 w-0.5 bg-ink" style={{ left: pos(a.mean) }} title={`Class mean ${a.mean}`} />}
                  {a.grader != null && <div className="absolute top-0.5 h-3 w-3 -translate-x-1/2 rotate-45 border border-ink bg-gold" style={{ left: pos(a.grader) }} title={`Grader ${a.grader}`} />}
                </div>
              </td>
              <td className="tabular w-14 py-1.5 text-right">{a.grader ?? '–'}</td>
              <td className="tabular w-14 py-1.5 text-right">{a.mean ?? '–'}</td>
              <td className={`tabular w-14 py-1.5 text-right ${diff != null && Math.abs(diff) > 0.5 ? 'font-semibold text-honey' : 'text-muted'}`}>
                {diff != null ? `${diff > 0 ? '+' : ''}${diff.toFixed(2)}` : ''}
              </td>
            </tr>
          );
        })}
      </tbody>
      <thead>
        <tr className="text-xs text-muted">
          <th />
          <th className="py-1 text-left font-normal">
            <span className="inline-flex items-center gap-1">
              <span className="inline-block h-2 w-4 rounded-full bg-[#c9b89a]" /> class range
            </span>{' '}
            <span className="ml-2 inline-flex items-center gap-1">
              <span className="inline-block h-3 w-0.5 bg-ink" /> class mean
            </span>{' '}
            <span className="ml-2 inline-flex items-center gap-1">
              <span className="inline-block h-2.5 w-2.5 rotate-45 border border-ink bg-gold" /> grader
            </span>
          </th>
          <th className="py-1 text-right font-normal">Grader</th>
          <th className="py-1 text-right font-normal">Class</th>
          <th className="py-1 text-right font-normal">Diff.</th>
        </tr>
      </thead>
    </table>
  );
}

/* ------------------------------------------------------------------ finalize one sample */

function FinalForm({ s, session, onDone }: { s: SessSample; session: Session; onDone: (msg: string) => void }) {
  const [score, setScore] = useState(String(s.result?.final_score ?? s.grader_total ?? s.class.mean ?? ''));
  const [notes, setNotes] = useState<string[]>(s.result?.notes ?? s.notes.slice(0, 3).map(([n]) => n));
  const [use, setUse] = useState(s.result?.use ?? '');
  const [approved, setApproved] = useState(s.result?.approved ?? true);
  const [comment, setComment] = useState(s.result?.comment ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const v = parseFloat(score);
  const all = Array.from(new Set([...s.notes.map(([n]) => n), ...notes]));
  async function save() {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ pending_approval?: string }>(`/api/procurement/cupping/samples/${s.code}/final`, {
        method: 'POST',
        body: JSON.stringify({ session_code: session.code, final_score: v, notes, recommended_use: use || null, approved, comment: comment || null, decided_by: session.grader }),
      });
      onDone(
        `Sample ${s.blind} (${s.batch}): final ${v.toFixed(2)}${approved ? ', approved' : ', not approved'}.` +
          (r?.pending_approval ? ` Released for packing when an admin approves it (${r.pending_approval}).` : ''),
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'failed');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="rounded-2xl border border-gold/40 bg-white p-3">
      <div className="grid gap-3 sm:grid-cols-[9rem_1fr]">
        <label className="block text-xs text-muted">
          Final score
          <input inputMode="decimal" value={score} onChange={(e) => setScore(e.target.value.replace(/[^0-9.]/g, ''))} className="tabular mt-0.5 h-12 w-full rounded-xl border border-line px-3 font-display text-2xl text-ink" />
          {!isNaN(v) && (
            <span className="mt-0.5 block font-semibold" style={{ color: GRADE[gradeOf(v)].color }}>
              {GRADE[gradeOf(v)].label}
            </span>
          )}
        </label>
        <div>
          <span className="text-xs text-muted">Flavour notes for the label (from the cuppers — tap to choose)</span>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {all.map((n) => {
              const on = notes.includes(n);
              const c = noteColor(n);
              return (
                <button key={n} type="button" onClick={() => setNotes(on ? notes.filter((x) => x !== n) : [...notes, n])} className="rounded-full border px-3 py-1 text-sm" style={on ? { background: c, borderColor: c, color: '#fff' } : { borderColor: '#e7e2d9' }}>
                  {n}
                  {s.notes.find(([x]) => x === n) ? <span className="ml-1 opacity-70">×{s.notes.find(([x]) => x === n)![1]}</span> : null}
                </button>
              );
            })}
          </div>
        </div>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <label className="block text-xs text-muted">
          Best for
          <select value={use} onChange={(e) => setUse(e.target.value)} className="mt-0.5 h-11 w-full rounded-xl border border-line bg-white px-3 text-sm text-ink">
            <option value="">—</option>
            {Object.entries(session.uses).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-xs text-muted sm:col-span-2">
          Grader&apos;s comment
          <input value={comment} onChange={(e) => setComment(e.target.value)} className="mt-0.5 h-11 w-full rounded-xl border border-line px-3 text-sm text-ink" />
        </label>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <label className="inline-flex items-center gap-2 text-sm">
          <input type="checkbox" checked={approved} onChange={(e) => setApproved(e.target.checked)} className="h-5 w-5 accent-[#2f6b45]" />
          Approved for packing
        </label>
        <button type="button" disabled={busy || isNaN(v) || v < 0 || v > 100} onClick={save} className="gold-fill ml-auto min-h-11 rounded-xl px-5 text-sm font-semibold disabled:opacity-40">
          {s.result ? 'Update final result' : 'Save final result'}
        </button>
      </div>
      {err && <p className="mt-2 text-sm text-cherry">{err}</p>}
    </div>
  );
}

/* ------------------------------------------------------------------ session panel */

function SessionPanel({ code, onClose, onChanged }: { code: string; onClose: () => void; onChanged: (m: string) => void }) {
  const [s, setS] = useState<Session | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [reveal, setReveal] = useState(false);
  const [scoring, setScoring] = useState<null | { role: 'GRADER' | 'CUPPER'; name: string; sheets: Record<string, SampleSheet>; cur: string }>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const load = useCallback(() => {
    api<Session>(`/api/procurement/cupping/sessions/${code}`)
      .then((x) => {
        setS(x);
        setErr(null);
      })
      .catch((e) => setErr(e.message));
  }, [code]);
  useEffect(() => {
    load();
    const id = setInterval(load, 5000); // scores arrive live while the class cups
    return () => clearInterval(id);
  }, [load]);
  if (!s) return <Sheet title={code} onClose={onClose}>{err ? <p className="text-cherry">{err}</p> : <p className="text-muted">Loading…</p>}</Sheet>;
  const link = typeof window !== 'undefined' ? `${window.location.origin}/cup/${s.token}` : '';
  const cuppers = s.cuppers.filter((c) => c !== s.grader);

  async function sendSheet() {
    if (!scoring) return;
    setBusy(true);
    setErr(null);
    try {
      const done = Object.entries(scoring.sheets).filter(([, x]) => x.touched);
      await api(`/api/procurement/cupping/sessions/${s!.code}/scores?role=${scoring.role}`, {
        method: 'POST',
        body: JSON.stringify({ cupper_name: scoring.role === 'GRADER' ? s!.grader : scoring.name, scores: done.map(([blind, x]) => ({ blind, attrs: x.attrs, notes: x.notes, comment: x.comment || null })) }),
      });
      setScoring(null);
      load();
      onChanged(scoring.role === 'GRADER' ? 'Your scores are saved.' : `${scoring.name}'s sheet is saved.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'failed');
    } finally {
      setBusy(false);
    }
  }
  async function close() {
    try {
      await api(`/api/procurement/cupping/sessions/${s!.code}/close`, { method: 'POST' });
      load();
      onChanged(`${s!.code} closed: no more scores can be sent.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'failed');
    }
  }

  if (scoring) {
    const cur = scoring.sheets[scoring.cur];
    return (
      <Sheet title={scoring.role === 'GRADER' ? 'Your scores (grader)' : 'Type in a cupper’s paper sheet'} onClose={() => setScoring(null)}>
        {scoring.role === 'CUPPER' && (
          <input value={scoring.name} onChange={(e) => setScoring({ ...scoring, name: e.target.value })} placeholder="Cupper’s name" className="mb-3 h-12 w-full rounded-xl border border-line bg-white px-3 text-base" />
        )}
        <div className="mb-3 flex flex-wrap gap-2">
          {s.samples.map((x) => (
            <button key={x.blind} type="button" onClick={() => setScoring({ ...scoring, cur: x.blind })} className={`min-w-14 rounded-xl border px-3 py-1.5 font-display text-xl ${scoring.cur === x.blind ? 'border-roast bg-roast text-white' : 'border-line bg-white'}`}>
              {x.blind}
              {scoring.sheets[x.blind]?.touched ? ' ✓' : ''}
            </button>
          ))}
        </div>
        <ScoreSheet value={cur} onChange={(v) => setScoring({ ...scoring, sheets: { ...scoring.sheets, [scoring.cur]: v } })} />
        {err && <p className="mt-3 text-sm text-cherry">{err}</p>}
        <button
          type="button"
          disabled={busy || !Object.values(scoring.sheets).some((x) => x.touched) || (scoring.role === 'CUPPER' && scoring.name.trim().length < 2)}
          onClick={sendSheet}
          className="gold-fill mt-4 min-h-12 w-full rounded-xl font-semibold disabled:opacity-40"
        >
          Save scores
        </button>
      </Sheet>
    );
  }

  return (
    <Sheet
      wide
      title={s.title}
      sub={
        <p className="text-sm text-muted">
          <span className="font-mono">{s.code}</span> · grader {s.grader} · {day(s.held_on)} · {s.samples.length} samples · {cuppers.length} cupper{cuppers.length === 1 ? '' : 's'} ·{' '}
          {s.status === 'OPEN' ? <span className="font-semibold text-leaf">open for scores</span> : <span className="font-semibold text-muted">closed</span>}
        </p>
      }
      onClose={onClose}
    >
      {s.status === 'OPEN' && (
        <section className="glass-night flex flex-wrap items-center gap-4 rounded-2xl p-4 text-night-text">
          <div className="rounded-xl bg-white p-1.5" dangerouslySetInnerHTML={{ __html: qrSvg(link) }} style={{ width: 132, height: 132 }} />
          <div className="min-w-0 flex-1">
            <div className="font-semibold text-gold-bright">The class scans this to score on their phones</div>
            <div className="mt-1 break-all font-mono text-xs text-night-muted">{link}</div>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(link).then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  });
                }}
                className="rounded-lg border border-white/30 px-3 py-1.5 text-xs"
              >
                {copied ? 'Copied ✓' : 'Copy link'}
              </button>
              <button type="button" onClick={() => setScoring({ role: 'GRADER', name: s.grader, cur: s.samples[0].blind, sheets: Object.fromEntries(s.samples.map((x) => [x.blind, blankSheet()])) })} className="gold-fill rounded-lg px-3 py-1.5 text-xs font-semibold">
                Enter my scores (grader)
              </button>
              <button type="button" onClick={() => setScoring({ role: 'CUPPER', name: '', cur: s.samples[0].blind, sheets: Object.fromEntries(s.samples.map((x) => [x.blind, blankSheet()])) })} className="rounded-lg border border-white/30 px-3 py-1.5 text-xs">
                Type in a paper sheet
              </button>
              <button type="button" onClick={close} className="rounded-lg border border-white/30 px-3 py-1.5 text-xs">
                Close session
              </button>
            </div>
            <p className="mt-2 text-xs text-night-muted">Cuppers only see the letters, never the batch or the farmers. This page updates by itself as scores arrive.</p>
          </div>
        </section>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-display text-xl text-ink">Class against the grader</h3>
        <label className="inline-flex items-center gap-2 text-sm">
          <input type="checkbox" checked={reveal} onChange={(e) => setReveal(e.target.checked)} className="h-5 w-5" />
          Show what each sample is
        </label>
      </div>

      <div className="mt-3 space-y-4">
        {s.samples.map((x) => (
          <section key={x.blind} className="glass rounded-2xl p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="grid h-12 w-12 place-items-center rounded-2xl bg-roast font-display text-2xl text-gold-bright">{x.blind}</span>
                <div>
                  {reveal ? (
                    <>
                      <div className="font-semibold text-ink">
                        {x.profile ?? 'Roast'} · {x.level ? LEVEL[x.level] : ''}
                        {x.grade ? ` · ${SCREEN[x.grade] ?? x.grade}` : ''}
                      </div>
                      <div className="text-xs text-muted">
                        <span className="font-mono">{x.batch}</span> · {x.roast} · {x.districts ?? ''}
                        {x.loss_pct != null ? ` · loss ${x.loss_pct} %` : ''}
                        {x.dtr_pct != null ? ` · DTR ${x.dtr_pct} %` : ''}
                      </div>
                    </>
                  ) : (
                    <div className="text-sm text-muted">hidden — tick “Show what each sample is”</div>
                  )}
                </div>
              </div>
              <div className="flex gap-4 text-right">
                <div>
                  <div className="text-xs text-muted">Grader</div>
                  <Score s={x.grader_total} size="text-2xl" />
                </div>
                <div>
                  <div className="text-xs text-muted">Class ({x.class.n})</div>
                  <Score s={x.class.mean} size="text-2xl" />
                  {x.class.sd != null && <div className="tabular text-xs text-muted">± {x.class.sd}</div>}
                </div>
                {x.result && (
                  <div>
                    <div className="text-xs text-muted">Final</div>
                    <Score s={x.result.final_score} size="text-2xl" />
                    <div className={`text-xs font-semibold ${x.result.approved ? 'text-leaf' : 'text-cherry'}`}>{x.result.approved ? '✓ to packing' : 'not approved'}</div>
                  </div>
                )}
              </div>
            </div>

            <div className="mt-3">
              <TotalsStrip s={x} />
              <div className="flex flex-wrap gap-x-4 text-xs text-muted">
                <span>● each cupper</span>
                <span>│ class mean</span>
                <span className="text-gold-deep">◆ grader</span>
                <span>dashed: 80 / 85 / 90</span>
              </div>
            </div>

            {x.scores.length > 0 && (
              <div className="mt-3 grid gap-4 lg:grid-cols-[minmax(0,1fr)_260px]">
                <AttrCompare s={x} />
                <div>
                  <div className="text-xs text-muted">Flavour notes heard</div>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {x.notes.map(([n, c]) => (
                      <span key={n} className="rounded-full px-2.5 py-1 text-xs text-white" style={{ background: noteColor(n), opacity: 0.55 + 0.45 * (c / x.notes[0][1]) }}>
                        {n} ×{c}
                      </span>
                    ))}
                    {!x.notes.length && <span className="text-xs text-muted">none yet</span>}
                  </div>
                  <div className="mt-3 text-xs text-muted">Scores</div>
                  <ul className="mt-1 text-sm">
                    {[...x.scores]
                      .sort((a, b) => (a.role === 'GRADER' ? -1 : b.role === 'GRADER' ? 1 : b.total - a.total))
                      .map((c) => (
                        <li key={c.cupper} className="flex justify-between border-t border-line py-1" title={c.comment ?? undefined}>
                          <span className={c.role === 'GRADER' ? 'font-semibold text-gold-deep' : ''}>
                            {c.cupper}
                            {c.role === 'GRADER' ? ' (grader)' : ''}
                          </span>
                          <Score s={c.total} size="text-sm" />
                        </li>
                      ))}
                  </ul>
                </div>
              </div>
            )}

            <div className="mt-3">
              <FinalForm s={x} session={s} onDone={(m) => { load(); onChanged(m); }} />
            </div>
          </section>
        ))}
      </div>

      {s.calibration.length > 0 && (
        <section className="glass mt-4 rounded-2xl p-4">
          <h3 className="font-display text-xl text-ink">How close each cupper is to the grader</h3>
          <p className="text-xs text-muted">Average difference of their total from the grader’s, over the samples both scored. Under 0.5 is well calibrated.</p>
          <table className="mt-2 w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted">
                <th className="py-1 font-normal">Cupper</th>
                <th className="py-1 text-right font-normal">Samples</th>
                <th className="py-1 text-right font-normal">Scores on average</th>
                <th className="py-1 text-right font-normal">Off by</th>
              </tr>
            </thead>
            <tbody>
              {s.calibration.map((c) => (
                <tr key={c.cupper} className="border-t border-line">
                  <td className="py-1.5">{c.cupper}</td>
                  <td className="tabular py-1.5 text-right">{c.samples}</td>
                  <td className="tabular py-1.5 text-right">{c.mean_diff > 0 ? `${c.mean_diff.toFixed(2)} higher` : c.mean_diff < 0 ? `${(-c.mean_diff).toFixed(2)} lower` : 'the same'}</td>
                  <td className={`tabular py-1.5 text-right font-semibold ${c.mean_abs <= 0.5 ? 'text-leaf' : c.mean_abs <= 1 ? 'text-gold-deep' : 'text-cherry'}`}>{c.mean_abs.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {err && <p className="mt-3 text-sm text-cherry">{err}</p>}
    </Sheet>
  );
}

/* ------------------------------------------------------------------ page */

export default function CuppingPage() {
  const [o, setO] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [pickSend, setPickSend] = useState<string[]>([]);
  const [sendTo, setSendTo] = useState('');
  const [grams, setGrams] = useState('250');
  const [pickCup, setPickCup] = useState<string[]>([]);
  const [newSess, setNewSess] = useState({ title: '', grader: '' });
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<Overview>('/api/procurement/cupping/overview')
      .then((x) => {
        setO(x);
        setError(null);
      })
      .catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    load();
    try {
      setSendTo(localStorage.getItem('xcc_grader') ?? '');
    } catch {
      /* ignore */
    }
  }, [load]);

  const waiting = useMemo(() => (o?.samples ?? []).filter((x) => x.status !== 'FINAL'), [o]);
  const finals = useMemo(() => (o?.samples ?? []).filter((x) => x.status === 'FINAL'), [o]);

  async function send() {
    setBusy(true);
    setError(null);
    try {
      for (const c of pickSend) {
        await api('/api/procurement/cupping/samples', { method: 'POST', body: JSON.stringify({ client_ref: ref(), batch_code: c, grams: parseInt(grams) || 250, sent_to: sendTo || null }) });
      }
      try {
        localStorage.setItem('xcc_grader', sendTo);
      } catch {
        /* ignore */
      }
      setFlash(`${pickSend.length} sample${pickSend.length > 1 ? 's' : ''} of ${grams} g sent${sendTo ? ` to ${sendTo}` : ''}. Taken out of the roasted stock.`);
      setPickSend([]);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'failed');
    } finally {
      setBusy(false);
    }
  }
  async function startSession() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ code: string }>('/api/procurement/cupping/sessions', {
        method: 'POST',
        body: JSON.stringify({ title: newSess.title || `Cupping ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`, grader_name: newSess.grader || sendTo, samples: pickCup }),
      });
      setPickCup([]);
      load();
      setOpen(r.code);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="xi-stage min-h-screen">
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        <div className="glass-night relative overflow-hidden rounded-3xl px-6 py-5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/ximalaya-mark.png" alt="" aria-hidden className="pointer-events-none absolute -bottom-8 -right-6 w-64 opacity-[0.16]" />
          <div className="relative">
            <div className="text-[11px] uppercase tracking-[0.22em] text-night-muted">Ximalaya · Quality</div>
            <h1 className="gold-text mt-1 font-display text-4xl">Cupping</h1>
            <p className="mt-1 text-sm text-night-text">250 g of each roast → QC grader → blind cupping with the class → final score → packing</p>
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
            <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[
                ['To send', String(o.eligible.length), 'roasts without a sample'],
                ['At the grader', String(waiting.length), 'waiting for a result'],
                ['Average score', finals.length ? (finals.reduce((a, x) => a + (x.final_score ?? 0), 0) / finals.length).toFixed(2) : '–', `${finals.length} final results`],
                ['To packing', String(finals.filter((x) => x.approved).length), 'approved'],
              ].map(([a, b, c]) => (
                <div key={a} className="glass rounded-2xl px-4 py-3">
                  <div className="text-xs text-muted">{a}</div>
                  <div className="tabular font-display text-2xl text-ink">{b}</div>
                  <div className="text-xs text-muted">{c}</div>
                </div>
              ))}
            </div>

            {/* 1. send samples */}
            <section className="glass mt-4 rounded-2xl p-5">
              <h2 className="font-display text-xl text-ink">1 · Send samples to the QC grader</h2>
              {o.eligible.length === 0 ? (
                <p className="mt-2 text-sm text-muted">
                  {o.samples.length ? 'Every roast has a sample. New roasts appear here.' : 'No roasted coffee yet — record a roast in Roasting and it appears here.'}
                </p>
              ) : (
                <>
                  <div className="mt-3 divide-y divide-line overflow-hidden rounded-xl border border-line bg-white">
                    {o.eligible.map((e) => {
                      const on = pickSend.includes(e.code);
                      return (
                        <label key={e.code} className={`flex flex-wrap items-center gap-3 px-3 py-2.5 ${on ? 'bg-gold-soft/60' : ''}`}>
                          <input type="checkbox" checked={on} onChange={() => setPickSend(on ? pickSend.filter((x) => x !== e.code) : [...pickSend, e.code])} className="h-5 w-5" />
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src="/products/roasted-bean.png" alt="" className="h-8 w-8 rounded-full" />
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-semibold text-ink">
                              {e.profile ?? 'Roast'} · {e.level ? LEVEL[e.level] : ''}
                              {e.grade ? ` · ${SCREEN[e.grade] ?? e.grade}` : ''}
                            </span>
                            <span className="block text-xs text-muted">
                              <span className="font-mono">{e.code}</span> · {e.roast} · roasted {day(e.roasted_at)} · {e.districts ?? ''} · {e.position ?? 'not placed'}
                            </span>
                          </span>
                          <span className="tabular text-sm">{e.kg.toFixed(2)} kg</span>
                          <span className={`text-xs ${e.rested ? 'text-leaf' : 'text-muted'}`}>{e.rested ? 'rested' : 'resting'}</span>
                        </label>
                      );
                    })}
                  </div>
                  <div className="mt-3 flex flex-wrap items-end gap-2">
                    <label className="text-xs text-muted">
                      Grams each
                      <input inputMode="numeric" value={grams} onChange={(e) => setGrams(e.target.value.replace(/\D/g, ''))} className="tabular mt-0.5 block h-11 w-24 rounded-xl border border-line bg-white px-3 text-sm text-ink" />
                    </label>
                    <label className="flex-1 text-xs text-muted">
                      QC grader
                      <input value={sendTo} onChange={(e) => setSendTo(e.target.value)} placeholder="Grader's name" className="mt-0.5 block h-11 w-full rounded-xl border border-line bg-white px-3 text-sm text-ink" />
                    </label>
                    <button type="button" disabled={busy || !pickSend.length || !(parseInt(grams) >= 50)} onClick={send} className="gold-fill min-h-11 rounded-xl px-5 text-sm font-semibold disabled:opacity-40">
                      Send {pickSend.length || ''} sample{pickSend.length === 1 ? '' : 's'}
                    </button>
                  </div>
                </>
              )}
            </section>

            {/* 2. cupping sessions */}
            <section className="glass mt-4 rounded-2xl p-5">
              <h2 className="font-display text-xl text-ink">2 · Cupping sessions</h2>
              {o.sessions.length > 0 && (
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  {o.sessions.map((x) => (
                    <button key={x.code} type="button" onClick={() => setOpen(x.code)} className={`rounded-xl px-4 py-3 text-left ${x.status === 'OPEN' ? 'glass-night text-night-text' : 'bg-white text-ink shadow-sm'}`}>
                      <div className="flex justify-between">
                        <span className={`font-semibold ${x.status === 'OPEN' ? 'text-gold-bright' : ''}`}>{x.title}</span>
                        <span className="text-xs">{x.status === 'OPEN' ? '● open' : 'closed'}</span>
                      </div>
                      <div className="text-xs opacity-75">
                        <span className="font-mono">{x.code}</span> · {x.grader} · {day(x.held_on)} · {x.samples} samples · {x.cuppers} people scored
                      </div>
                    </button>
                  ))}
                </div>
              )}
              {waiting.length > 0 ? (
                <div className="mt-4 rounded-xl border border-line bg-white p-3">
                  <div className="text-sm font-semibold text-ink">Start a session with these samples</div>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {waiting.map((x) => {
                      const on = pickCup.includes(x.code);
                      return (
                        <button key={x.code} type="button" onClick={() => setPickCup(on ? pickCup.filter((c) => c !== x.code) : [...pickCup, x.code])} aria-pressed={on} className={`rounded-xl border px-3 py-1.5 text-left text-sm ${on ? 'border-roast bg-roast text-white' : 'border-line'}`}>
                          <span className="block font-mono text-xs">{x.code}</span>
                          <span className="block">
                            {x.profile ?? x.batch} {x.level ? `· ${LEVEL[x.level]}` : ''}
                          </span>
                          <span className="block text-xs opacity-75">{x.session ? `in ${x.session}` : `sent ${day(x.sent_at)}`}</span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <input value={newSess.title} onChange={(e) => setNewSess({ ...newSess, title: e.target.value })} placeholder="Session name (e.g. December roasts)" className="h-11 flex-1 rounded-xl border border-line px-3 text-sm" />
                    <input value={newSess.grader} onChange={(e) => setNewSess({ ...newSess, grader: e.target.value })} placeholder={sendTo || 'Grader'} className="h-11 w-48 rounded-xl border border-line px-3 text-sm" />
                    <button type="button" disabled={busy || !pickCup.length || !(newSess.grader || sendTo)} onClick={startSession} className="gold-fill min-h-11 rounded-xl px-5 text-sm font-semibold disabled:opacity-40">
                      Start blind session
                    </button>
                  </div>
                  <p className="mt-2 text-xs text-muted">The samples get letters A, B, C… in random order, so nobody knows which roast is which.</p>
                </div>
              ) : (
                o.sessions.length === 0 && <p className="mt-2 text-sm text-muted">Send samples first.</p>
              )}
            </section>

            {/* 3. results */}
            <section className="glass mt-4 rounded-2xl p-5">
              <h2 className="font-display text-xl text-ink">3 · Final results</h2>
              {finals.length === 0 ? (
                <p className="mt-2 text-sm text-muted">No final results yet.</p>
              ) : (
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full min-w-[640px] text-sm">
                    <thead>
                      <tr className="text-left text-xs text-muted">
                        <th className="py-2 pr-3 font-normal">Roasted batch</th>
                        <th className="py-2 pr-3 text-right font-normal">Score</th>
                        <th className="py-2 pr-3 font-normal">Notes</th>
                        <th className="py-2 pr-3 font-normal">Best for</th>
                        <th className="py-2 font-normal">Packing</th>
                      </tr>
                    </thead>
                    <tbody>
                      {finals.map((x) => (
                        <tr key={x.code} onClick={() => x.session && setOpen(x.session)} className="cursor-pointer border-t border-line hover:bg-white/70">
                          <td className="py-2 pr-3">
                            <span className="block font-semibold text-ink">
                              {x.profile ?? 'Roast'} {x.level ? `· ${LEVEL[x.level]}` : ''}
                            </span>
                            <span className="block font-mono text-xs text-muted">
                              {x.batch} · {x.code}
                            </span>
                          </td>
                          <td className="py-2 pr-3 text-right">
                            <Score s={x.final_score} />
                            <span className="block text-xs" style={{ color: GRADE[x.grade ?? 'BELOW_SPECIALTY']?.color }}>
                              {GRADE[x.grade ?? 'BELOW_SPECIALTY']?.label}
                            </span>
                          </td>
                          <td className="py-2 pr-3">
                            <div className="flex flex-wrap gap-1">
                              {x.notes.map((n) => (
                                <span key={n} className="rounded-full px-2 py-0.5 text-xs text-white" style={{ background: noteColor(n) }}>
                                  {n}
                                </span>
                              ))}
                            </div>
                          </td>
                          <td className="py-2 pr-3">{x.use ? o.uses[x.use] : '–'}</td>
                          <td className={`py-2 font-semibold ${x.approved ? 'text-leaf' : 'text-cherry'}`}>{x.approved ? '✓ approved' : 'not approved'}</td>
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
      {open && (
        <SessionPanel
          code={open}
          onClose={() => {
            setOpen(null);
            load();
          }}
          onChanged={(m) => {
            setFlash(m);
            load();
          }}
        />
      )}
    </div>
  );
}
