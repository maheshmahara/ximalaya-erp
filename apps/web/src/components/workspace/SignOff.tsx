'use client';

/**
 * Manager sign-off on the operator's screen. Whatever waits for a manager (a big payment, a stock
 * difference, a rate off the board, a cupping result, a yield or roast loss to review) is listed here.
 * A manager types their own email and password to approve or reject one item; nothing is kept on the
 * device, and a manager can't sign off something they asked for themselves.
 */
import { useEffect, useState } from 'react';

export interface Waiting {
  code: string;
  kind: string;
  mode: 'HOLD' | 'REVIEW';
  ref_code: string | null;
  title: string;
  detail: string | null;
  amount: number | null;
  requested_by: string | null;
  requested_at: string | null;
}

const KIND: Record<string, string> = {
  PAYMENT: 'Payment',
  ADVANCE: 'Advance',
  RATE: 'Rate off the price board',
  STOCK_ADJUST: 'Stock correction',
  STOCK_COUNT: 'Count difference',
  CUPPING: 'Cupping result',
  MILL_YIELD: 'Milling yield',
  ROAST_LOSS: 'Roast loss',
  TRANSFER_LOSS: 'Loss on the road',
};

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Kathmandu', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';

export function useWaiting() {
  const [list, setList] = useState<Waiting[]>([]);
  const reload = async (): Promise<Waiting[] | null> => {
    try {
      const r = await fetch('/api/procurement/flow/approvals');
      if (r.ok) {
        const d: Waiting[] = await r.json();
        setList(d);
        return d;
      }
    } catch {
      /* offline: keep the last list */
    }
    return null;
  };
  useEffect(() => {
    reload();
    const t = setInterval(reload, 60000);
    return () => clearInterval(t);
  }, []);
  return { list, reload };
}

function SignForm({ a, onDone, onCancel }: { a: Waiting; onDone: (msg: string) => void; onCancel: () => void }) {
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [note, setNote] = useState('');
  const [rate, setRate] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const go = async (decision: 'APPROVE' | 'REJECT') => {
    if (decision === 'REJECT' && !note.trim()) {
      setErr('Write why it is rejected.');
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch(`/api/admin/approvals/${a.code}/sign-off`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password: pw, decision, note: note.trim() || null, corrected_rate: rate ? Number(rate) : null }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(typeof d.detail === 'string' ? d.detail : `HTTP ${r.status}`);
      setPw('');
      onDone(`${a.code} ${decision === 'APPROVE' ? 'approved' : 'rejected'}: ${a.title}`);
    } catch (e) {
      setPw('');
      setErr(e instanceof Error ? e.message : 'Could not sign it off');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-3 rounded-2xl border border-gold/40 bg-white p-4">
      <p className="text-sm font-semibold text-ink">Manager signs here</p>
      <p className="text-xs text-muted">Their own account. The password is not saved on this computer.</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <label className="text-xs text-muted">
          Manager email
          <input value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" spellCheck={false} inputMode="email" className="mt-1 h-12 w-full rounded-xl border border-line bg-white px-3 text-base text-ink" />
        </label>
        <label className="text-xs text-muted">
          Password
          <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" className="mt-1 h-12 w-full rounded-xl border border-line bg-white px-3 text-base text-ink" />
        </label>
      </div>
      {a.kind === 'RATE' && (
        <label className="mt-2 block text-xs text-muted">
          Correct the rate (रु/kg), if it should be different
          <input inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="leave empty to keep it" className="mt-1 h-12 w-full rounded-xl border border-line bg-white px-3 text-base text-ink" />
        </label>
      )}
      <label className="mt-2 block text-xs text-muted">
        Note {`(needed to reject)`}
        <input value={note} onChange={(e) => setNote(e.target.value.slice(0, 300))} className="mt-1 h-12 w-full rounded-xl border border-line bg-white px-3 text-base text-ink" />
      </label>
      {err && <p className="mt-2 rounded-xl bg-cherry-soft px-3 py-2 text-sm text-cherry">{err}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" disabled={busy || !email || !pw} onClick={() => go('APPROVE')} className="gold-fill min-h-12 flex-1 rounded-xl px-5 font-semibold disabled:opacity-50">
          {busy ? 'Signing…' : 'Approve'}
        </button>
        <button type="button" disabled={busy || !email || !pw} onClick={() => go('REJECT')} className="min-h-12 rounded-xl border border-cherry/40 bg-cherry-soft px-5 font-semibold text-cherry disabled:opacity-50">
          Reject
        </button>
        <button type="button" onClick={onCancel} className="min-h-12 rounded-xl px-4 text-sm text-muted underline">
          Not now
        </button>
      </div>
    </div>
  );
}

/** The right-hand panel listing everything that waits for a manager. */
export function SignOffPanel({ list, focus, onClose, onDone }: { list: Waiting[]; focus: string | null; onClose: () => void; onDone: (msg: string) => void }) {
  const [open, setOpen] = useState<string | null>(focus);
  useEffect(() => setOpen(focus), [focus]);
  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="Manager sign-off">
      <button type="button" aria-label="Close" onClick={onClose} className="absolute inset-0 bg-[#1e1d21]/35 backdrop-blur-[2px]" />
      <section className="relative flex h-full w-full max-w-xl flex-col bg-[#faf6ef] shadow-2xl">
        <header className="flex items-start gap-3 border-b border-line px-5 py-4">
          <div className="flex-1">
            <h2 className="font-display text-2xl text-ink">Manager sign-off</h2>
            <p className="text-sm text-muted">{list.length ? `${list.length} waiting · held work stays held until a manager signs` : 'Nothing waits for a manager.'}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="grid h-10 w-10 place-items-center rounded-full border border-line bg-white text-ink">
            ×
          </button>
        </header>
        <ul className="flex-1 space-y-2 overflow-y-auto p-4">
          {list.map((a) => (
            <li key={a.code} className={`rounded-2xl border bg-white/90 p-4 ${open === a.code ? 'border-gold shadow' : 'border-line'}`}>
              <div className="flex items-start gap-3">
                <span className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${a.mode === 'HOLD' ? 'bg-cherry' : 'bg-honey'}`} aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] uppercase tracking-[0.14em] text-muted">
                    {KIND[a.kind] ?? a.kind} · {a.mode === 'HOLD' ? 'held until signed' : 'done, to be checked'} · {a.code}
                  </div>
                  <div className="font-semibold text-ink">{a.title}</div>
                  {a.detail && <div className="text-sm text-muted">{a.detail}</div>}
                  <div className="text-xs text-muted">
                    {a.requested_by ? `asked by ${a.requested_by} · ` : ''}
                    {when(a.requested_at)}
                  </div>
                </div>
                {open !== a.code && (
                  <button type="button" onClick={() => setOpen(a.code)} className="shrink-0 rounded-xl bg-[#1e1d21] px-4 py-2 text-sm font-semibold text-gold-bright">
                    Sign off
                  </button>
                )}
              </div>
              {open === a.code && <SignForm a={a} onDone={(m) => { setOpen(null); onDone(m); }} onCancel={() => setOpen(null)} />}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
