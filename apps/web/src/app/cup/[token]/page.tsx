'use client';

/**
 * The cupper's form, opened from the session's share link (or QR code) on a phone.
 * Blind: it only ever shows the letters A, B, C…, never the batch, roast or farmers.
 */
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import ScoreSheet, { blankSheet, GRADE, gradeOf, SampleSheet, sheetTotal } from '@/components/cupping/ScoreSheet';

interface Form {
  title: string;
  grader: string;
  held_on: string;
  open: boolean;
  samples: string[];
}

export default function CupperForm() {
  const params = useParams<{ token: string }>();
  const token = params?.token as string;
  const [f, setF] = useState<Form | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [sheets, setSheets] = useState<Record<string, SampleSheet>>({});
  const [cur, setCur] = useState('A');
  const [sent, setSent] = useState<{ blind: string; total: number }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const key = `xcc_cup_${token}`;

  useEffect(() => {
    if (!token) return;
    fetch(`/api/procurement/cupping/form/${token}`)
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.detail ?? 'This link does not work.');
        setF(d);
        setCur(d.samples[0]);
        let saved: { name?: string; sheets?: Record<string, SampleSheet> } = {};
        try {
          saved = JSON.parse(localStorage.getItem(key) ?? '{}');
        } catch {
          /* fresh */
        }
        setName(saved.name ?? localStorage.getItem('xcc_cupper_name') ?? '');
        setSheets(Object.fromEntries(d.samples.map((s: string) => [s, saved.sheets?.[s] ?? blankSheet()])));
      })
      .catch((e) => setErr(e.message));
  }, [token, key]);
  useEffect(() => {
    if (f) {
      try {
        localStorage.setItem(key, JSON.stringify({ name, sheets }));
        if (name) localStorage.setItem('xcc_cupper_name', name);
      } catch {
        /* private mode */
      }
    }
  }, [f, name, sheets, key]);

  const done = Object.entries(sheets).filter(([, s]) => s.touched);
  async function send() {
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch(`/api/procurement/cupping/form/${token}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cupper_name: name.trim(), scores: done.map(([blind, s]) => ({ blind, attrs: s.attrs, notes: s.notes, comment: s.comment || null })) }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(typeof d.detail === 'string' ? d.detail : 'Could not send. Check every score and try again.');
      setSent(d.saved);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-cream pb-28">
      <header className="bg-night px-4 pb-4 pt-5 text-night-text">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/ximalaya-logo.png" alt="Ximalaya" className="h-10" />
        <h1 className="gold-text mt-2 font-display text-2xl">{f?.title ?? 'Cupping'}</h1>
        {f && (
          <p className="text-sm text-night-muted">
            Blind cupping with {f.grader} · SCA form · {new Date(f.held_on).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
          </p>
        )}
      </header>

      <main className="mx-auto max-w-xl px-4">
        {err && <p className="mt-4 rounded-xl bg-cherry-soft px-4 py-3 text-sm text-cherry">{err}</p>}
        {f && !f.open && <p className="mt-4 rounded-xl bg-honey-soft px-4 py-3 text-sm text-honey">This session is closed. Scores can no longer be sent.</p>}
        {sent && (
          <div className="mt-4 rounded-2xl bg-leaf-soft px-4 py-3 text-sm text-leaf">
            <b>Sent, thank you.</b> {sent.map((s) => `${s.blind}: ${s.total.toFixed(2)}`).join(' · ')}
            <div className="mt-1 text-xs">You can still change a score and send again until the grader closes the session.</div>
          </div>
        )}
        {f && (
          <>
            <label className="mt-4 block text-sm text-muted">
              Your name
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name as the grader knows you" className="mt-1 h-12 w-full rounded-xl border border-line bg-white px-3 text-base text-ink" />
            </label>

            <div className="sticky top-0 z-20 -mx-4 mt-4 flex gap-2 overflow-x-auto bg-cream px-4 py-2">
              {f.samples.map((s) => {
                const sh = sheets[s];
                const t = sh ? sheetTotal(sh.attrs) : 0;
                return (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setCur(s)}
                    aria-pressed={cur === s}
                    className={`min-w-16 shrink-0 rounded-2xl border px-3 py-1.5 text-left ${cur === s ? 'border-roast bg-roast text-white' : 'border-line bg-white text-ink'}`}
                  >
                    <span className="block font-display text-xl">{s}</span>
                    <span className="tabular block text-xs opacity-80">{sh?.touched ? t.toFixed(2) : 'not yet'}</span>
                  </button>
                );
              })}
            </div>

            {sheets[cur] && (
              <div className="mt-2">
                <h2 className="mb-2 font-display text-xl text-ink">Sample {cur}</h2>
                <ScoreSheet value={sheets[cur]} onChange={(v) => setSheets((x) => ({ ...x, [cur]: v }))} />
              </div>
            )}
          </>
        )}
      </main>

      {f && f.open && (
        <div className="fixed inset-x-0 bottom-0 border-t border-line bg-cream/95 px-4 py-3 backdrop-blur">
          <div className="mx-auto flex max-w-xl items-center gap-3">
            <span className="text-xs text-muted">
              {done.length} of {f.samples.length} scored
              {done.length > 0 && (
                <span className="block">
                  {done.map(([b, s]) => (
                    <span key={b} className="mr-2" style={{ color: GRADE[gradeOf(sheetTotal(s.attrs))].color }}>
                      {b} {sheetTotal(s.attrs).toFixed(1)}
                    </span>
                  ))}
                </span>
              )}
            </span>
            <button type="button" disabled={busy || !done.length || name.trim().length < 2} onClick={send} className="gold-fill ml-auto min-h-12 rounded-xl px-6 font-semibold disabled:opacity-40">
              {busy ? 'Sending…' : 'Send my scores'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
