'use client';

/**
 * Admin panel: monitor everything (live data-flow diagram), approve, edit records, set up staff,
 * places and process rules, prices and formulas, and back up / clear / restore data.
 * Admins see everything; managers see Approvals only.
 */
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import DataFlowDiagram, { type Edge } from '@/components/admin/DataFlowDiagram';
import { useAuth } from '@/context/AuthContext';

/* ------------------------------------------------------------------ shared */

type Tab = 'monitor' | 'approvals' | 'staff' | 'places' | 'process' | 'prices' | 'records' | 'data';
const TABS: [Tab, string, string][] = [
  ['monitor', 'Monitor', 'Live view of the whole chain'],
  ['approvals', 'Approvals', 'Waiting for a decision'],
  ['staff', 'Staff & roles', 'Who can sign in and do what'],
  ['places', 'Places', 'Collection points, mills, store'],
  ['process', 'Process rules', 'Which steps each product takes'],
  ['prices', 'Prices & formulas', 'Board, grades, VAT, limits, yields'],
  ['records', 'Edit records', 'Correct a lot or batch'],
  ['data', 'Data', 'Back up, clear, restore'],
];
const PNAME: Record<string, string> = {
  RED_CHERRY: 'Red cherry',
  DRY_CHERRY: 'Dry cherry',
  PARCHMENT: 'Parchment',
  GREEN_BEANS: 'Green beans',
  ROASTED_BEANS: 'Roasted',
};
const PCOLOR: Record<string, string> = { RED_CHERRY: '#c8453b', DRY_CHERRY: '#257de0', PARCHMENT: '#e0a020', GREEN_BEANS: '#2e8b57', ROASTED_BEANS: '#8a5a33' };
const KIND_LABEL: Record<string, string> = {
  RATE: 'Rate outside board',
  PAYMENT: 'Payment',
  ADVANCE: 'Advance',
  STOCK_ADJUST: 'Stock correction',
  STOCK_COUNT: 'Stock count',
  TRANSFER_LOSS: 'Loss on the road',
  MILL_YIELD: 'Mill yield',
  ROAST_LOSS: 'Roast loss',
  CUPPING: 'Cupping result',
};
const rs = (n: number | null | undefined) => (n == null ? '–' : `रु ${Math.round(n).toLocaleString('en-IN')}`);
const kg = (n: number | null | undefined, d = 0) => (n == null ? '–' : `${n.toLocaleString('en-IN', { maximumFractionDigits: d })} kg`);
const when = (s: string | null | undefined) =>
  s ? new Date(s).toLocaleString('en-GB', { timeZone: 'Asia/Kathmandu', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '–';

function useApi() {
  const { token, logout } = useAuth();
  return useCallback(
    async function call<T = any>(url: string, method = 'GET', body?: unknown): Promise<T> {
      const r = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const d = await r.json().catch(() => ({}));
      if (r.status === 401) logout();
      if (!r.ok) throw new Error(typeof d.detail === 'string' ? d.detail : Array.isArray(d.detail) ? d.detail[0]?.msg ?? `HTTP ${r.status}` : `HTTP ${r.status}`);
      return d as T;
    },
    [token, logout],
  );
}

function Card({ title, sub, children, right, className = '' }: { title?: ReactNode; sub?: ReactNode; children: ReactNode; right?: ReactNode; className?: string }) {
  return (
    <section className={`aglass rounded-3xl p-5 ${className}`}>
      {(title || right) && (
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
          <div>
            {title && <h2 className="font-display text-xl text-white">{title}</h2>}
            {sub && <p className="text-xs text-white/55">{sub}</p>}
          </div>
          {right}
        </div>
      )}
      {children}
    </section>
  );
}
function Btn({ children, onClick, kind = 'plain', disabled, small }: { children: ReactNode; onClick?: () => void; kind?: 'gold' | 'plain' | 'danger' | 'ok'; disabled?: boolean; small?: boolean }) {
  const cls = {
    gold: 'gold-fill font-semibold',
    plain: 'border border-white/20 bg-white/5 text-white hover:bg-white/10',
    danger: 'border border-[#c8453b]/60 bg-[#c8453b]/20 text-[#ffb4a8] hover:bg-[#c8453b]/30',
    ok: 'border border-[#2e8b57]/60 bg-[#2e8b57]/25 text-[#a8e6c1] hover:bg-[#2e8b57]/35',
  }[kind];
  return (
    <button type="button" disabled={disabled} onClick={onClick} className={`${small ? 'min-h-9 px-3 text-xs' : 'min-h-11 px-4 text-sm'} rounded-xl ${cls} disabled:opacity-40`}>
      {children}
    </button>
  );
}
function Inp({ label, value, onChange, type = 'text', placeholder, wide, hint, autoComplete }: { label: string; value: string; onChange: (v: string) => void; type?: string; placeholder?: string; wide?: boolean; hint?: ReactNode; autoComplete?: string }) {
  return (
    <label className={`block text-xs text-white/60 ${wide ? 'sm:col-span-2' : ''}`}>
      {label}
      <input
        type={type}
        value={value}
        placeholder={placeholder}
        autoComplete={autoComplete}
        onChange={(e) => onChange(e.target.value)}
        onBlur={(e) => e.target.value !== value && onChange(e.target.value)}
        className="ainput mt-1 h-11 w-full rounded-xl px-3 text-sm"
      />
      {hint && <span className="mt-0.5 block text-[11px] text-white/45">{hint}</span>}
    </label>
  );
}
function Num({ label, value, onChange, step = 1, suffix, hint }: { label: string; value: number; onChange: (v: number) => void; step?: number; suffix?: string; hint?: ReactNode }) {
  const [t, setT] = useState(String(value));
  useEffect(() => setT(String(value)), [value]);
  return (
    <label className="block text-xs text-white/60">
      {label}
      <span className="mt-1 flex h-11 overflow-hidden rounded-xl border border-white/15 bg-black/25">
        <button type="button" onClick={() => onChange(Math.round((value - step) * 1000) / 1000)} className="w-10 shrink-0 text-lg text-white/80 hover:bg-white/10">
          −
        </button>
        <input
          inputMode="decimal"
          value={t}
          onChange={(e) => setT(e.target.value)}
          onBlur={() => {
            const v = parseFloat(t);
            if (!isNaN(v)) onChange(v);
            else setT(String(value));
          }}
          className="tabular w-full min-w-0 bg-transparent text-center text-sm text-white outline-none"
        />
        {suffix && <span className="grid place-items-center pr-2 text-xs text-white/50">{suffix}</span>}
        <button type="button" onClick={() => onChange(Math.round((value + step) * 1000) / 1000)} className="w-10 shrink-0 text-lg text-white/80 hover:bg-white/10">
          +
        </button>
      </span>
      {hint && <span className="mt-0.5 block text-[11px] text-white/45">{hint}</span>}
    </label>
  );
}
function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: ReactNode }) {
  return (
    <button type="button" onClick={() => onChange(!on)} aria-pressed={on} className="flex w-full items-center justify-between gap-3 rounded-xl border border-white/12 bg-black/20 px-3 py-2.5 text-left text-sm text-white">
      <span>{label}</span>
      <span className={`relative h-6 w-11 shrink-0 rounded-full transition ${on ? 'bg-[#2e8b57]' : 'bg-white/20'}`}>
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition ${on ? 'left-[22px]' : 'left-0.5'}`} />
      </span>
    </button>
  );
}
function Msg({ ok, err }: { ok?: string | null; err?: string | null }) {
  if (!ok && !err) return null;
  return <p className={`mt-3 rounded-xl px-3 py-2 text-sm ${err ? 'bg-[#c8453b]/25 text-[#ffc2b8]' : 'bg-[#2e8b57]/25 text-[#b8f0cf]'}`}>{err ?? ok}</p>;
}

/* ------------------------------------------------------------------ sign in / first admin */

function Gate() {
  const { login } = useAuth();
  const [st, setSt] = useState<{ has_admin: boolean; setup_code_ready: boolean } | null>(null);
  const [mode, setMode] = useState<'login' | 'setup'>('login');
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    fetch('/api/admin/setup-status')
      .then((r) => r.json())
      .then((d) => {
        setSt(d);
        if (!d.has_admin) setMode('setup');
      })
      .catch(() => setSt(null));
  }, []);
  async function go() {
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch(mode === 'login' ? '/api/auth/token' : '/api/admin/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(mode === 'login' ? { email, password: pw } : { code, email, full_name: name, password: pw }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(typeof d.detail === 'string' ? d.detail : 'Could not sign in.');
      login(d.access_token, { email: d.email, full_name: d.full_name, role: d.role });
      setPw('');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'failed');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mx-auto mt-10 max-w-md">
      <section className="aglass-strong rounded-3xl p-6">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/ximalaya-mark.png" alt="" className="mx-auto h-14 opacity-90" />
        <h1 className="gold-text mt-2 text-center font-display text-3xl">Admin panel</h1>
        {mode === 'login' ? (
          <p className="mt-1 text-center text-sm text-white/60">Sign in with an admin or manager account.</p>
        ) : (
          <p className="mt-1 text-center text-sm text-white/60">
            No admin yet. Create the first one with the setup code from the server (run <code className="text-[#efc45f]">cat /opt/apps/erp-deploy/admin-setup-code.txt</code> on VM 200).
          </p>
        )}
        <div className="mt-5 space-y-3">
          {mode === 'setup' && <Inp label="Setup code" value={code} onChange={setCode} placeholder="8 letters and numbers" />}
          {mode === 'setup' && <Inp label="Your name" value={name} onChange={setName} />}
          <Inp label="Email" value={email} onChange={setEmail} type="email" />
          <Inp label={mode === 'setup' ? 'New password (at least 10 characters)' : 'Password'} value={pw} onChange={setPw} type="password" />
        </div>
        <Msg err={err} />
        <div className="mt-4">
          <button type="button" disabled={busy || !email || !pw} onClick={go} className="gold-fill min-h-12 w-full rounded-xl font-semibold disabled:opacity-40">
            {busy ? 'Checking…' : mode === 'login' ? 'Sign in' : 'Create admin and sign in'}
          </button>
        </div>
        {st && !st.has_admin && mode === 'login' && (
          <button type="button" onClick={() => setMode('setup')} className="mt-3 w-full text-center text-xs text-white/60 underline">
            First time? Create the first admin
          </button>
        )}
      </section>
    </div>
  );
}

/* ------------------------------------------------------------------ monitor */

interface Monitor {
  as_of: string;
  hours: number;
  edges: Edge[];
  kpis: {
    intake_today: { count: number; kg: number };
    paid_today: number;
    owed: number;
    stock: Record<string, number>;
    packed_units: number;
    jobs: { open: number | null; by_stage: Record<string, number>; urgent: number | null };
    approvals: Record<string, { count: number; oldest: string }>;
    approvals_total: number;
    staff: { active: number; total: number } | null;
  };
  warnings: { level: string; text: string }[];
  feed: { at: string; kind: string; code: string; text: string }[];
}
const WINDOWS: [number, string][] = [
  [1, '1 h'],
  [24, '24 h'],
  [168, '7 days'],
  [720, '30 days'],
  [24 * 365, 'Year'],
];
const FEED_DOT: Record<string, string> = {
  intake: '#c8453b',
  payment: '#efc45f',
  transfer: '#257de0',
  mill: '#e0a020',
  roast: '#8a5a33',
  cupping: '#b98bd6',
  pack: '#2e8b57',
  approval: '#ff9d6e',
  admin: '#9aa0a6',
};

function MonitorTab({ go }: { go: (t: Tab) => void }) {
  const call = useApi();
  const [hours, setHours] = useState(24);
  const [m, setM] = useState<Monitor | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => {
    call<Monitor>(`/api/admin/monitor?hours=${hours}`).then(setM).catch((e) => setErr(e.message));
  }, [call, hours]);
  useEffect(() => {
    load();
    const t = window.setInterval(load, 10000);
    return () => window.clearInterval(t);
  }, [load]);
  if (!m) return <Card>{err ?? 'Loading the live view…'}</Card>;
  const k = m.kpis;
  const stockTotal = Object.entries(k.stock)
    .filter(([p]) => p !== 'ROASTED_BEANS')
    .reduce((a, [, v]) => a + v, 0);
  return (
    <div className="space-y-4">
      {m.warnings.length > 0 && (
        <div className="space-y-2">
          {m.warnings.map((w, i) => (
            <div key={i} className={`aglass flex items-start gap-3 rounded-2xl px-4 py-3 text-sm ${w.level === 'high' ? 'border-[#c8453b]/60' : ''}`}>
              <span className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${w.level === 'high' ? 'bg-[#ff6b5a]' : 'bg-[#efc45f]'}`} />
              <span className="text-white/85">{w.text}</span>
            </div>
          ))}
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        {[
          ['Bought today', kg(k.intake_today.kg), `${k.intake_today.count} deliveries`, undefined],
          ['Paid today', rs(k.paid_today), `still owed ${rs(k.owed)}`, undefined],
          ['In stock', kg(stockTotal), `${kg(k.stock.ROASTED_BEANS ?? 0, 1)} roasted`, undefined],
          ['Packed, unsold', `${k.packed_units}`, 'bags & boxes', undefined],
          ['Open jobs', `${k.jobs.open ?? '–'}`, k.jobs.urgent ? `${k.jobs.urgent} urgent` : 'in the Workspace', undefined],
          ['Approvals', `${k.approvals_total}`, k.approvals_total ? 'waiting for you' : 'nothing waiting', 'approvals' as Tab],
        ].map(([a, b, c, t]) => (
          <button
            key={a as string}
            type="button"
            onClick={t ? () => go(t as Tab) : undefined}
            className={`aglass rounded-2xl px-4 py-3 text-left ${t && k.approvals_total ? 'border-[#efc45f]/60' : ''}`}
          >
            <div className="text-[11px] uppercase tracking-[0.14em] text-white/50">{a}</div>
            <div className="tabular font-display text-2xl text-white">{b}</div>
            <div className="text-xs text-white/55">{c}</div>
          </button>
        ))}
      </div>
      <Card
        title="Data flow, live"
        sub={`How records move between people, processes and stores · refreshes every 10 s · ${new Date(m.as_of).toLocaleTimeString('en-GB', { timeZone: 'Asia/Kathmandu' })}`}
        right={
          <div className="flex gap-1">
            {WINDOWS.map(([h, l]) => (
              <button key={h} type="button" onClick={() => setHours(h)} className={`min-h-9 rounded-lg px-3 text-xs ${hours === h ? 'gold-fill font-semibold' : 'border border-white/15 text-white/70'}`}>
                {l}
              </button>
            ))}
          </div>
        }
      >
        <DataFlowDiagram edges={m.edges} onOpen={(href) => (window.location.href = href)} />
      </Card>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
        <Card title="Stock by product" sub="Central store and mills, now">
          <div className="space-y-2">
            {Object.entries(k.stock)
              .sort((a, b) => b[1] - a[1])
              .map(([p, v]) => {
                const max = Math.max(...Object.values(k.stock));
                return (
                  <div key={p}>
                    <div className="flex justify-between text-sm text-white/85">
                      <span className="inline-flex items-center gap-2">
                        <span className="h-2.5 w-2.5 rounded-sm" style={{ background: PCOLOR[p] }} /> {PNAME[p] ?? p}
                      </span>
                      <span className="tabular">{kg(v, 1)}</span>
                    </div>
                    <div className="mt-1 h-2 rounded-full bg-white/10">
                      <div className="h-full rounded-full" style={{ width: `${(v / max) * 100}%`, background: PCOLOR[p] }} />
                    </div>
                  </div>
                );
              })}
          </div>
          {k.jobs.open != null && (
            <div className="mt-4 flex flex-wrap gap-2 text-xs">
              {Object.entries(k.jobs.by_stage).map(([s, n]) => (
                <span key={s} className="rounded-full border border-white/15 bg-white/5 px-2.5 py-1 text-white/75">
                  {s}: {n} jobs
                </span>
              ))}
              <Link href="/workspace" className="rounded-full border border-[#efc45f]/50 px-2.5 py-1 text-[#efc45f]">
                Open the Workspace →
              </Link>
            </div>
          )}
        </Card>
        <Card title="Latest activity">
          <ul className="max-h-80 space-y-1.5 overflow-y-auto pr-1 text-sm">
            {m.feed.map((f, i) => (
              <li key={i} className="flex gap-2">
                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: FEED_DOT[f.kind] ?? '#999' }} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-white/90">{f.text}</span>
                  <span className="text-[11px] text-white/45">
                    {when(f.at)} · {f.code}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ approvals */

interface Approval {
  code: string;
  kind: string;
  mode: 'HOLD' | 'REVIEW';
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  ref_code: string | null;
  title: string;
  detail: string | null;
  amount: number | null;
  payload: any;
  requested_by: string | null;
  requested_at: string;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
}

function ApprovalCard({ a, onDone }: { a: Approval; onDone: (m: string) => void }) {
  const call = useApi();
  const [note, setNote] = useState('');
  const [rate, setRate] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function decide(d: 'APPROVE' | 'REJECT') {
    setBusy(true);
    setErr(null);
    try {
      await call(`/api/admin/approvals/${a.code}/decide`, 'POST', { decision: d, note: note || null, corrected_rate: rate ? parseFloat(rate) : null });
      onDone(`${a.code} ${d === 'APPROVE' ? 'approved' : 'rejected'}.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'failed');
    } finally {
      setBusy(false);
    }
  }
  const pending = a.status === 'PENDING';
  return (
    <div className={`aglass rounded-2xl p-4 ${pending && a.mode === 'HOLD' ? 'border-[#efc45f]/50' : ''}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span className="rounded-full bg-white/10 px-2 py-0.5 font-semibold text-white/85">{KIND_LABEL[a.kind] ?? a.kind}</span>
            <span className={`rounded-full px-2 py-0.5 ${a.mode === 'HOLD' ? 'bg-[#efc45f]/20 text-[#efc45f]' : 'bg-[#257de0]/20 text-[#9cc8ff]'}`}>
              {a.mode === 'HOLD' ? 'waits for you' : 'done, please check'}
            </span>
            {!pending && (
              <span className={`rounded-full px-2 py-0.5 ${a.status === 'APPROVED' ? 'bg-[#2e8b57]/25 text-[#a8e6c1]' : 'bg-[#c8453b]/25 text-[#ffb4a8]'}`}>
                {a.status.toLowerCase()} by {a.decided_by} · {when(a.decided_at)}
              </span>
            )}
            <span className="font-mono text-white/40">{a.code}</span>
          </div>
          <div className="mt-1.5 font-semibold text-white">{a.title}</div>
          {a.detail && <div className="mt-0.5 text-sm text-white/65">{a.detail}</div>}
          <div className="mt-1 text-xs text-white/45">
            {a.ref_code && <span className="font-mono">{a.ref_code} · </span>}
            asked {when(a.requested_at)}
            {a.requested_by ? ` by ${a.requested_by}` : ''}
          </div>
          {a.decision_note && <div className="mt-1 text-xs text-white/60">“{a.decision_note}”</div>}
        </div>
        {a.amount != null && <div className="tabular font-display text-2xl text-[#efc45f]">{rs(a.amount)}</div>}
      </div>
      {pending && (
        <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_auto_auto] sm:items-end">
          <div className="grid gap-2 sm:grid-cols-2">
            <Inp label="Note (needed to reject)" value={note} onChange={setNote} />
            {a.kind === 'RATE' && <Inp label="Correct the rate (रु/kg), optional" value={rate} onChange={(v) => setRate(v.replace(/[^0-9.]/g, ''))} placeholder={String(a.payload?.rate ?? '')} />}
          </div>
          <Btn kind="ok" disabled={busy} onClick={() => decide('APPROVE')}>
            {a.mode === 'HOLD' ? 'Approve' : 'Looks right'}
          </Btn>
          <Btn kind="danger" disabled={busy || !note.trim()} onClick={() => decide('REJECT')}>
            Reject
          </Btn>
        </div>
      )}
      <Msg err={err} />
    </div>
  );
}

function ApprovalsTab() {
  const call = useApi();
  const [st, setSt] = useState<'PENDING' | 'DONE'>('PENDING');
  const [list, setList] = useState<Approval[] | null>(null);
  const [kind, setKind] = useState('');
  const [ok, setOk] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => {
    call<Approval[]>(`/api/admin/approvals?status=${st}`).then(setList).catch((e) => setErr(e.message));
  }, [call, st]);
  useEffect(load, [load]);
  const kinds = Array.from(new Set((list ?? []).map((a) => a.kind)));
  const shown = (list ?? []).filter((a) => !kind || a.kind === kind);
  return (
    <div className="space-y-3">
      <Card
        title="Approvals"
        sub="“Waits for you”: nothing happens until you approve. “Done, please check”: it happened; confirm it or reject with a note."
        right={
          <div className="flex gap-1">
            {(['PENDING', 'DONE'] as const).map((s) => (
              <button key={s} type="button" onClick={() => setSt(s)} className={`min-h-9 rounded-lg px-3 text-xs ${st === s ? 'gold-fill font-semibold' : 'border border-white/15 text-white/70'}`}>
                {s === 'PENDING' ? 'Waiting' : 'Decided'}
              </button>
            ))}
          </div>
        }
      >
        <div className="flex flex-wrap gap-1.5">
          <button type="button" onClick={() => setKind('')} className={`rounded-full px-3 py-1 text-xs ${!kind ? 'bg-white text-[#1e1d21]' : 'border border-white/15 text-white/70'}`}>
            All {list?.length ?? ''}
          </button>
          {kinds.map((k) => (
            <button key={k} type="button" onClick={() => setKind(k)} className={`rounded-full px-3 py-1 text-xs ${kind === k ? 'bg-white text-[#1e1d21]' : 'border border-white/15 text-white/70'}`}>
              {KIND_LABEL[k] ?? k} {(list ?? []).filter((a) => a.kind === k).length}
            </button>
          ))}
        </div>
        <Msg ok={ok} err={err} />
      </Card>
      {list && shown.length === 0 && <Card>{st === 'PENDING' ? 'Nothing is waiting. 🎉' : 'Nothing decided yet.'}</Card>}
      {shown.map((a) => (
        <ApprovalCard
          key={a.code}
          a={a}
          onDone={(m) => {
            setOk(m);
            load();
          }}
        />
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ staff */

interface User {
  id: string;
  email: string;
  full_name: string;
  role: 'OPERATOR' | 'MANAGER' | 'ADMIN';
  is_active: boolean;
  last_login_at: string | null;
  phone: string | null;
  note: string | null;
  location_id: string | null;
  location: string | null;
}
interface Place {
  id: string;
  name: string;
  kind: string;
  district: string | null;
  active: boolean;
  staff: number;
  stock_kg: number;
  waiting: number;
  positions: number;
}
const ROLE_INFO: [User['role'], string, string][] = [
  ['OPERATOR', 'Operator', 'Field intake, transfers, store, milling, roasting, packing'],
  ['MANAGER', 'Manager', 'Everything an operator does, plus approvals'],
  ['ADMIN', 'Admin', 'Everything, plus this panel: staff, prices, rules, data'],
];
const PLACE_KIND: Record<string, string> = { COLLECTION_POINT: 'Collection point', WET_MILL: 'Wet mill', STORE: 'Store', DRY_MILL: 'Dry mill' };

function UserForm({ u, places, onSaved, onCancel }: { u?: User; places: Place[]; onSaved: (m: string) => void; onCancel: () => void }) {
  const call = useApi();
  const [v, setV] = useState({ email: u?.email ?? '', full_name: u?.full_name ?? '', role: u?.role ?? 'OPERATOR', phone: u?.phone ?? '', location_id: u?.location_id ?? '', is_active: u?.is_active ?? true, password: '', note: u?.note ?? '' });
  const [err, setErr] = useState<string | null>(null);
  async function save() {
    setErr(null);
    try {
      const body = { ...v, phone: v.phone || null, location_id: v.location_id || null, password: v.password || null, note: v.note || null };
      await call(u ? `/api/admin/users/${u.id}` : '/api/admin/users', u ? 'PUT' : 'POST', body);
      onSaved(`${v.full_name} ${u ? 'updated' : 'added'}.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'failed');
    }
  }
  return (
    <div className="aglass-strong rounded-2xl p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Inp label="Full name" value={v.full_name} onChange={(x) => setV({ ...v, full_name: x })} />
        <Inp label="Email (used to sign in)" value={v.email} onChange={(x) => setV({ ...v, email: x })} type="email" />
        <Inp label="Phone" value={v.phone} onChange={(x) => setV({ ...v, phone: x.replace(/\D/g, '') })} />
        <label className="block text-xs text-white/60">
          Works at
          <select value={v.location_id} onChange={(e) => setV({ ...v, location_id: e.target.value })} className="ainput mt-1 h-11 w-full rounded-xl px-3 text-sm">
            <option value="">— everywhere / office —</option>
            {places.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <Inp label={u ? 'New password (leave empty to keep)' : 'Starting password (at least 8)'} value={v.password} onChange={(x) => setV({ ...v, password: x })} type="password" />
        <Inp label="Note" value={v.note} onChange={(x) => setV({ ...v, note: x })} />
      </div>
      <div className="mt-3 grid gap-2 sm:grid-cols-3">
        {ROLE_INFO.map(([r, l, d]) => (
          <button key={r} type="button" onClick={() => setV({ ...v, role: r })} aria-pressed={v.role === r} className={`rounded-xl border p-3 text-left ${v.role === r ? 'border-[#efc45f] bg-[#efc45f]/15' : 'border-white/12 bg-black/20'}`}>
            <div className="font-semibold text-white">{l}</div>
            <div className="text-xs text-white/55">{d}</div>
          </button>
        ))}
      </div>
      {u && (
        <div className="mt-3">
          <Toggle on={v.is_active} onChange={(x) => setV({ ...v, is_active: x })} label="Can sign in" />
        </div>
      )}
      <Msg err={err} />
      <div className="mt-3 flex gap-2">
        <Btn kind="gold" onClick={save} disabled={v.full_name.length < 2 || !v.email || (!u && v.password.length < 8)}>
          {u ? 'Save' : 'Add staff member'}
        </Btn>
        <Btn onClick={onCancel}>Cancel</Btn>
      </div>
    </div>
  );
}

function StaffTab() {
  const call = useApi();
  const [users, setUsers] = useState<User[]>([]);
  const [places, setPlaces] = useState<Place[]>([]);
  const [edit, setEdit] = useState<User | 'new' | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const load = useCallback(() => {
    call<User[]>('/api/admin/users').then(setUsers);
    call<Place[]>('/api/admin/places').then(setPlaces);
  }, [call]);
  useEffect(load, [load]);
  // org chart: admins over managers over operators, grouped by place
  const tree = useMemo(() => {
    const act = users.filter((u) => u.is_active);
    return {
      ADMIN: act.filter((u) => u.role === 'ADMIN'),
      MANAGER: act.filter((u) => u.role === 'MANAGER'),
      byPlace: places.map((p) => ({ p, ops: act.filter((u) => u.role === 'OPERATOR' && u.location_id === p.id) })).filter((x) => x.ops.length),
      floating: act.filter((u) => u.role === 'OPERATOR' && !u.location_id),
    };
  }, [users, places]);
  const Person = ({ u }: { u: User }) => (
    <button type="button" onClick={() => setEdit(u)} className="rounded-xl border border-white/15 bg-white/8 px-3 py-1.5 text-left text-xs text-white hover:bg-white/15">
      <b>{u.full_name}</b>
      {u.location ? <span className="text-white/50"> · {u.location}</span> : null}
    </button>
  );
  return (
    <div className="space-y-4">
      <Card title="Who is who" sub="Tap a person to edit. Operators are grouped by the place they work at." right={<Btn kind="gold" onClick={() => setEdit('new')}>+ Add staff</Btn>}>
        <div className="flex flex-col items-center gap-2">
          <div className="flex flex-wrap justify-center gap-2">
            {tree.ADMIN.map((u) => (
              <Person key={u.id} u={u} />
            ))}
          </div>
          <span className="text-[10px] uppercase tracking-[0.2em] text-[#efc45f]">Admin</span>
          <span className="h-4 w-px bg-white/25" />
          <div className="flex flex-wrap justify-center gap-2">
            {tree.MANAGER.length ? tree.MANAGER.map((u) => <Person key={u.id} u={u} />) : <span className="text-xs text-white/40">no managers yet</span>}
          </div>
          <span className="text-[10px] uppercase tracking-[0.2em] text-[#efc45f]">Managers · approve</span>
          <span className="h-4 w-px bg-white/25" />
          <div className="grid w-full gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {tree.byPlace.map(({ p, ops }) => (
              <div key={p.id} className="rounded-2xl border border-white/12 bg-black/20 p-3">
                <div className="text-xs text-white/50">{PLACE_KIND[p.kind]}</div>
                <div className="font-semibold text-white">{p.name}</div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {ops.map((u) => (
                    <Person key={u.id} u={u} />
                  ))}
                </div>
              </div>
            ))}
            {tree.floating.length > 0 && (
              <div className="rounded-2xl border border-white/12 bg-black/20 p-3">
                <div className="font-semibold text-white">Not tied to a place</div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {tree.floating.map((u) => (
                    <Person key={u.id} u={u} />
                  ))}
                </div>
              </div>
            )}
          </div>
          <span className="text-[10px] uppercase tracking-[0.2em] text-[#efc45f]">Operators</span>
        </div>
        <Msg ok={ok} />
      </Card>
      {edit && (
        <UserForm
          key={edit === 'new' ? 'new' : edit.id}
          u={edit === 'new' ? undefined : edit}
          places={places}
          onCancel={() => setEdit(null)}
          onSaved={(m) => {
            setOk(m);
            setEdit(null);
            load();
          }}
        />
      )}
      <Card title="All accounts">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="text-left text-xs text-white/45">
                <th className="py-2 font-normal">Name</th>
                <th className="py-2 font-normal">Role</th>
                <th className="py-2 font-normal">Place</th>
                <th className="py-2 font-normal">Last sign-in</th>
                <th className="py-2 font-normal" />
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id} className={`border-t border-white/10 ${u.is_active ? '' : 'opacity-45'}`}>
                  <td className="py-2">
                    <span className="block text-white">{u.full_name}</span>
                    <span className="block text-xs text-white/45">
                      {u.email}
                      {u.note ? ` · ${u.note}` : ''}
                    </span>
                  </td>
                  <td className="py-2 text-white/80">{u.role.toLowerCase()}</td>
                  <td className="py-2 text-white/70">{u.location ?? '—'}</td>
                  <td className="py-2 text-white/60">{u.last_login_at ? when(u.last_login_at) : 'never'}</td>
                  <td className="py-2 text-right">
                    <Btn small onClick={() => setEdit(u)}>
                      Edit
                    </Btn>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-white/45">
          Today the sign-in protects this Admin panel and approvals. The working pages (Field intake, store, milling…) still open without signing in on the
          company network; locking them per role is the next step once everyone has an account.
        </p>
      </Card>
    </div>
  );
}

/* ------------------------------------------------------------------ places */

function PlacesTab() {
  const call = useApi();
  const [list, setList] = useState<Place[]>([]);
  const [edit, setEdit] = useState<Place | 'new' | null>(null);
  const [v, setV] = useState({ name: '', kind: 'COLLECTION_POINT', district: '', active: true });
  const [ok, setOk] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => {
    call<Place[]>('/api/admin/places').then(setList);
  }, [call]);
  useEffect(load, [load]);
  const open = (p: Place | 'new') => {
    setEdit(p);
    setErr(null);
    setV(p === 'new' ? { name: '', kind: 'COLLECTION_POINT', district: '', active: true } : { name: p.name, kind: p.kind, district: p.district ?? '', active: p.active });
  };
  async function save() {
    setErr(null);
    try {
      await call(edit === 'new' ? '/api/admin/places' : `/api/admin/places/${(edit as Place).id}`, edit === 'new' ? 'POST' : 'PUT', { ...v, district: v.district || null });
      setOk(`${v.name} saved.`);
      setEdit(null);
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'failed');
    }
  }
  const order = ['COLLECTION_POINT', 'WET_MILL', 'STORE', 'DRY_MILL'];
  return (
    <div className="space-y-4">
      <Card title="Places, in the order coffee moves" sub="Collection points → wet mill → central store ↔ dry mill" right={<Btn kind="gold" onClick={() => open('new')}>+ Add place</Btn>}>
        <div className="grid gap-3 lg:grid-cols-4">
          {order.map((k, i) => (
            <div key={k} className="relative">
              <div className="mb-2 flex items-center gap-2 text-xs uppercase tracking-[0.16em] text-[#efc45f]">
                <span className="grid h-5 w-5 place-items-center rounded-full bg-[#efc45f]/20 text-[10px]">{i + 1}</span> {PLACE_KIND[k]}
              </div>
              <div className="space-y-2">
                {list
                  .filter((p) => p.kind === k)
                  .map((p) => (
                    <button key={p.id} type="button" onClick={() => open(p)} className={`aglass block w-full rounded-2xl p-3 text-left ${p.active ? '' : 'opacity-50'}`}>
                      <div className="font-semibold text-white">{p.name}</div>
                      <div className="text-xs text-white/55">
                        {p.district ?? 'no district'}
                        {p.active ? '' : ' · switched off'}
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-1 text-[11px] text-white/70">
                        <span className="rounded-full bg-white/10 px-2">{p.staff} staff</span>
                        {p.stock_kg > 0 && <span className="rounded-full bg-white/10 px-2">{kg(p.stock_kg)} in stock</span>}
                        {p.waiting > 0 && <span className="rounded-full bg-white/10 px-2">{p.waiting} deliveries waiting</span>}
                        {p.positions > 0 && <span className="rounded-full bg-white/10 px-2">{p.positions} storage spots</span>}
                      </div>
                    </button>
                  ))}
                {!list.some((p) => p.kind === k) && <div className="rounded-2xl border border-dashed border-white/15 p-3 text-xs text-white/40">none yet</div>}
              </div>
            </div>
          ))}
        </div>
        <Msg ok={ok} />
      </Card>
      {edit && (
        <div className="aglass-strong rounded-2xl p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Inp label="Name" value={v.name} onChange={(x) => setV({ ...v, name: x })} />
            <Inp label="District" value={v.district} onChange={(x) => setV({ ...v, district: x })} />
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {order.map((k) => (
              <button key={k} type="button" onClick={() => setV({ ...v, kind: k })} className={`min-h-10 rounded-full px-4 text-sm ${v.kind === k ? 'gold-fill font-semibold' : 'border border-white/15 text-white/75'}`}>
                {PLACE_KIND[k]}
              </button>
            ))}
          </div>
          {edit !== 'new' && (
            <div className="mt-3">
              <Toggle on={v.active} onChange={(x) => setV({ ...v, active: x })} label="In use" />
            </div>
          )}
          <Msg err={err} />
          <div className="mt-3 flex gap-2">
            <Btn kind="gold" onClick={save} disabled={v.name.trim().length < 2}>
              Save
            </Btn>
            <Btn onClick={() => setEdit(null)}>Cancel</Btn>
          </div>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ settings (process rules, prices & formulas) */

type Settings = Record<string, any>;
function useSettings() {
  const call = useApi();
  const [s, setS] = useState<Settings | null>(null);
  const load = useCallback(() => {
    call<Settings>('/api/admin/settings').then(setS);
  }, [call]);
  useEffect(load, [load]);
  const save = async (key: string, value: unknown) => {
    await call(`/api/admin/settings/${key}`, 'PUT', { value });
    load();
  };
  return { s, save, load, call };
}

function SaveBar({ dirty, onSave, onReset, meta }: { dirty: boolean; onSave: () => Promise<void>; onReset: () => void; meta?: { updated_by?: string; updated_at?: string } }) {
  const [ok, setOk] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="mt-4">
      <div className="flex flex-wrap items-center gap-2">
        <Btn
          kind="gold"
          disabled={!dirty}
          onClick={async () => {
            setErr(null);
            setOk(null);
            try {
              await onSave();
              setOk('Saved. It applies from the next record.');
            } catch (e) {
              setErr(e instanceof Error ? e.message : 'failed');
            }
          }}
        >
          Save
        </Btn>
        {dirty && <Btn onClick={onReset}>Undo changes</Btn>}
        {meta?.updated_at && (
          <span className="text-xs text-white/45">
            last changed {when(meta.updated_at)} by {meta.updated_by}
          </span>
        )}
      </div>
      <Msg ok={ok} err={err} />
    </div>
  );
}

function useDraft<T>(v: T | undefined) {
  const [d, setD] = useState<T | undefined>(v);
  useEffect(() => setD(v), [JSON.stringify(v)]); // eslint-disable-line react-hooks/exhaustive-deps
  return [d, setD, JSON.stringify(d) !== JSON.stringify(v)] as const;
}

function ProcessTab() {
  const { s, save } = useSettings();
  const [d, setD, dirty] = useDraft<any>(s?.process.value);
  if (!s || !d) return <Card>Loading…</Card>;
  const steps = (p: string) => {
    const r = d.routing[p];
    if (p === 'RED_CHERRY') return r === 'WET' ? ['Field intake', 'Wet mill', 'Store (parchment / dry cherry)', 'Dry milling', 'Green', 'Roast', 'Cup', 'Pack'] : ['Field intake', 'Store', 'Dry milling', 'Green', 'Roast', 'Cup', 'Pack'];
    return ['Intake / purchase', 'Store', 'Dry milling (moisture ≤ limit, hulling, screens)', 'Green', 'Roast', 'Cup', 'Pack'];
  };
  return (
    <div className="space-y-4">
      <Card title="Which steps each product takes" sub="Used by Milling and the Workspace to choose the next job">
        <div className="space-y-4">
          {['RED_CHERRY', 'DRY_CHERRY', 'PARCHMENT'].map((p) => (
            <div key={p} className="rounded-2xl border border-white/10 bg-black/15 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 font-semibold text-white">
                  <span className="h-3 w-3 rounded-sm" style={{ background: PCOLOR[p] }} /> {PNAME[p]}
                </span>
                <div className="flex gap-1">
                  {(['WET', 'DRY'] as const).map((k) => (
                    <button
                      key={k}
                      type="button"
                      disabled={p === 'PARCHMENT' && k === 'WET'}
                      onClick={() => setD({ ...d, routing: { ...d.routing, [p]: k } })}
                      className={`min-h-9 rounded-lg px-3 text-xs disabled:opacity-30 ${d.routing[p] === k ? 'gold-fill font-semibold' : 'border border-white/15 text-white/70'}`}
                    >
                      {k === 'WET' ? 'Wet processing' : 'Dry milling'}
                    </button>
                  ))}
                </div>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-1 text-xs">
                {steps(p).map((x, i) => (
                  <span key={i} className="inline-flex items-center gap-1">
                    {i > 0 && <span className="text-[#efc45f]">→</span>}
                    <span className="rounded-full bg-white/10 px-2 py-0.5 text-white/80">{x}</span>
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      </Card>
      <Card title="Wet processes in use" sub="Only these show as choices when red cherry is processed">
        <div className="grid gap-2 sm:grid-cols-2">
          {['WASHED', 'NATURAL', 'HONEY', 'ANAEROBIC'].map((m) => (
            <Toggle
              key={m}
              on={d.wet_methods.includes(m)}
              label={m.charAt(0) + m.slice(1).toLowerCase()}
              onChange={(on) => setD({ ...d, wet_methods: on ? [...d.wet_methods, m] : d.wet_methods.filter((x: string) => x !== m) })}
            />
          ))}
        </div>
        <SaveBar dirty={dirty} onSave={() => save('process', d)} onReset={() => setD(s.process.value)} meta={s.process} />
      </Card>
    </div>
  );
}

function PricesTab() {
  const { s, save, call } = useSettings();
  const [lim, setLim, dLim] = useDraft<any>(s?.limits.value);
  const [gr, setGr, dGr] = useDraft<any>(s?.grade_rules.value);
  const [tax, setTax, dTax] = useDraft<any>(s?.tax.value);
  const [rl, setRl, dRl] = useDraft<any>(s?.roast_loss.value);
  const [yl, setYl, dYl] = useDraft<any>(s?.yields.value);
  const [ap, setAp, dAp] = useDraft<any>(s?.approvals.value);
  const [board, setBoard] = useState<{ product: string; min: number; max: number; from: string }[]>([]);
  const [bEdit, setBEdit] = useState<Record<string, { min: string; max: string }>>({});
  const [msg, setMsg] = useState<{ ok?: string; err?: string }>({});
  const [skuP, setSkuP] = useState<Record<string, string>>({});
  useEffect(() => {
    fetch('/api/procurement/hub/prices')
      .then((r) => r.json())
      .then((d) => setBoard(d.current ?? []))
      .catch(() => setBoard([]));
  }, []);
  useEffect(() => {
    if (s) setSkuP(Object.fromEntries(s.skus.map((k: any) => [k.code, k.price_npr != null ? String(k.price_npr) : ''])));
  }, [s]);
  if (!s || !lim || !gr || !tax || !rl || !yl || !ap) return <Card>Loading…</Card>;
  const hist = s.history;
  const LEVELS = ['LIGHT', 'MEDIUM_LIGHT', 'MEDIUM', 'MEDIUM_DARK', 'DARK'];
  const GL: Record<string, string> = { SCREEN_17: 'Screen 17', SCREEN_16: 'Screen 16', SCREEN_15: 'Screen 15', SCREEN_18: 'Screen 18+', SCREEN_14: 'Screen 14–15', SCREEN_LOW: 'Below 14', REJECT: 'Below 15 & rejects', HUSK: 'Husk', PARCHMENT: 'Parchment', DRY_CHERRY: 'Dry cherry', PULP: 'Pulp' };
  async function setPrice(p: string) {
    const e = bEdit[p];
    try {
      const r = await fetch('/api/procurement/hub/prices', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ product: p, min: parseFloat(e.min), max: parseFloat(e.max), note: 'admin panel' }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail ?? 'failed');
      const b = await (await fetch('/api/procurement/hub/prices')).json();
      setBoard(b.current ?? []);
      setBEdit({ ...bEdit, [p]: undefined as any });
      setMsg({ ok: `${PNAME[p]} board set to रु ${e.min}–${e.max}/kg.` });
    } catch (er) {
      setMsg({ err: er instanceof Error ? er.message : 'failed' });
    }
  }
  return (
    <div className="space-y-4">
      <Card title="Price board" sub="The range field staff should agree rates in. A rate outside it waits for approval before it is paid.">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {['RED_CHERRY', 'DRY_CHERRY', 'PARCHMENT', 'GREEN_BEANS'].map((p) => {
            const b = board.find((x) => x.product === p);
            const e = bEdit[p];
            return (
              <div key={p} className="rounded-2xl border border-white/10 bg-black/20 p-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <span className="h-3 w-3 rounded-sm" style={{ background: PCOLOR[p] }} /> {PNAME[p]}
                </div>
                {e ? (
                  <div className="mt-2 space-y-2">
                    <div className="grid grid-cols-2 gap-2">
                      <Inp label="Lowest" value={e.min} onChange={(x) => setBEdit({ ...bEdit, [p]: { ...e, min: x } })} />
                      <Inp label="Highest" value={e.max} onChange={(x) => setBEdit({ ...bEdit, [p]: { ...e, max: x } })} />
                    </div>
                    <div className="flex gap-1.5">
                      <Btn small kind="gold" onClick={() => setPrice(p)}>
                        Set from today
                      </Btn>
                      <Btn small onClick={() => setBEdit({ ...bEdit, [p]: undefined as any })}>
                        Cancel
                      </Btn>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="tabular mt-1 font-display text-2xl text-[#efc45f]">{b ? `${b.min}–${b.max}` : '—'}</div>
                    <div className="text-xs text-white/45">{b ? `रु/kg since ${when(b.from)}` : 'not set'}</div>
                    <div className="mt-2">
                      <Btn small onClick={() => setBEdit({ ...bEdit, [p]: { min: String(b?.min ?? ''), max: String(b?.max ?? '') } })}>
                        Change
                      </Btn>
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
        <Msg ok={msg.ok} err={msg.err} />
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Grade rates at field intake" sub="When no rate is agreed: from the day's base rate">
          <div className="grid gap-3 sm:grid-cols-3">
            <Num label="Grade A: base +" value={gr.a_premium_npr} step={1} suffix="रु" onChange={(x) => setGr({ ...gr, a_premium_npr: x })} />
            <Num label="Grade B: base ×" value={gr.b_factor} step={0.01} onChange={(x) => setGr({ ...gr, b_factor: x })} hint={`= ${Math.round(gr.b_factor * 100)} %`} />
            <Num label="Grade C: base ×" value={gr.c_factor} step={0.01} onChange={(x) => setGr({ ...gr, c_factor: x })} hint={`= ${Math.round(gr.c_factor * 100)} %`} />
          </div>
          <p className="mt-2 text-xs text-white/45">Example at base रु 100: A रु {100 + gr.a_premium_npr}, B रु {Math.round(100 * gr.b_factor)}, C रु {Math.round(100 * gr.c_factor)}.</p>
          <SaveBar dirty={dGr} onSave={() => save('grade_rules', gr)} onReset={() => setGr(s.grade_rules.value)} meta={s.grade_rules} />
        </Card>
        <Card title="Tax and pack prices" sub="Used by Sales">
          <div className="max-w-[200px]">
            <Num label="VAT" value={tax.vat_pct} step={0.5} suffix="%" onChange={(x) => setTax({ ...tax, vat_pct: x })} />
          </div>
          <SaveBar dirty={dTax} onSave={() => save('tax', tax)} onReset={() => setTax(s.tax.value)} meta={s.tax} />
          <div className="mt-4 grid gap-2 sm:grid-cols-2">
            {s.skus.map((k: any) => (
              <div key={k.code} className="flex items-end gap-2">
                <div className="flex-1">
                  <Inp label={`${k.name} (रु, before VAT)`} value={skuP[k.code] ?? ''} onChange={(x) => setSkuP({ ...skuP, [k.code]: x.replace(/[^0-9.]/g, '') })} />
                </div>
                <Btn
                  small
                  onClick={async () => {
                    try {
                      await call(`/api/admin/skus/${k.code}`, 'PUT', { price_npr: skuP[k.code] ? parseFloat(skuP[k.code]) : null, active: k.active });
                      setMsg({ ok: `${k.name} price saved.` });
                    } catch (e) {
                      setMsg({ err: e instanceof Error ? e.message : 'failed' });
                    }
                  }}
                >
                  Save
                </Btn>
              </div>
            ))}
          </div>
        </Card>
      </div>

      <Card title="Processing limits">
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4">
          <Num label="Mill only at or below" value={lim.mill_max_moisture} step={0.1} suffix="%" onChange={(x) => setLim({ ...lim, mill_max_moisture: x })} hint="moisture, else dry first" />
          <Num label="Moisture readings per check" value={lim.min_readings} step={1} onChange={(x) => setLim({ ...lim, min_readings: x })} />
          <Num label="Roaster capacity" value={lim.roaster_capacity_kg} step={0.1} suffix="kg" onChange={(x) => setLim({ ...lim, roaster_capacity_kg: x })} />
          <Num label="Most green per roast" value={lim.roaster_max_charge_kg} step={0.1} suffix="kg" onChange={(x) => setLim({ ...lim, roaster_max_charge_kg: x })} />
          <Num label="Rest before packing" value={lim.rest_days} step={1} suffix="days" onChange={(x) => setLim({ ...lim, rest_days: x })} />
          <Num label="Best before, whole bean" value={lim.shelf_days_whole} step={10} suffix="days" onChange={(x) => setLim({ ...lim, shelf_days_whole: x })} />
          <Num label="Best before, ground" value={lim.shelf_days_ground} step={10} suffix="days" onChange={(x) => setLim({ ...lim, shelf_days_ground: x })} />
        </div>
        <SaveBar dirty={dLim} onSave={() => save('limits', lim)} onReset={() => setLim(s.limits.value)} meta={s.limits} />
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Roast loss by level" sub="Fills the roasted weight in the Workspace; a roast far from it is flagged">
          <div className="grid gap-3 sm:grid-cols-2">
            {LEVELS.map((l) => (
              <Num
                key={l}
                label={l.replace('_', ' ').toLowerCase()}
                value={rl[l]}
                step={0.5}
                suffix="%"
                onChange={(x) => setRl({ ...rl, [l]: x })}
                hint={hist.roast_loss[l] != null ? `your roasts so far: ${hist.roast_loss[l]} %` : 'no roasts yet'}
              />
            ))}
          </div>
          <SaveBar dirty={dRl} onSave={() => save('roast_loss', rl)} onReset={() => setRl(s.roast_loss.value)} meta={s.roast_loss} />
        </Card>
        <Card title="Mill yields" sub="Share of the input per grade. Fills the weigh-out until there are earlier runs to learn from.">
          <div className="space-y-3">
            {Object.keys(yl).map((key) => {
              const split = yl[key] as Record<string, number>;
              const coffee = Object.entries(split)
                .filter(([g]) => !['HUSK', 'PULP', 'REJECT'].includes(g))
                .reduce((a, [, v]) => a + v, 0);
              const total = Object.values(split).reduce((a, v) => a + v, 0);
              return (
                <details key={key} className="rounded-2xl border border-white/10 bg-black/15 p-3">
                  <summary className="flex cursor-pointer flex-wrap justify-between gap-2 text-sm text-white">
                    <span>{key.replace(':', ' · ').replace('_', ' ').toLowerCase()}</span>
                    <span className="text-white/60">
                      coffee {Math.round(coffee * 100)} %{hist.yield[key] != null ? ` · actual ${hist.yield[key]} %` : ''} · weighed {Math.round(total * 100)} %
                    </span>
                  </summary>
                  <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {Object.keys(split).map((g) => (
                      <Num key={g} label={GL[g] ?? g} value={Math.round(split[g] * 1000) / 10} step={0.5} suffix="%" onChange={(x) => setYl({ ...yl, [key]: { ...split, [g]: Math.round(x * 10) / 1000 } })} />
                    ))}
                  </div>
                </details>
              );
            })}
          </div>
          <SaveBar dirty={dYl} onSave={() => save('yields', yl)} onReset={() => setYl(s.yields.value)} meta={s.yields} />
        </Card>
      </div>

      <Card title="When something needs approval" sub="Limits for the Approvals list">
        <div className="grid gap-3 sm:grid-cols-3">
          <Num label="Payments above" value={ap.payment_limit_npr} step={5000} suffix="रु" onChange={(x) => setAp({ ...ap, payment_limit_npr: x })} />
          <Num label="Advances above" value={ap.advance_limit_npr} step={5000} suffix="रु" onChange={(x) => setAp({ ...ap, advance_limit_npr: x })} />
          <Num label="Stock corrections above" value={ap.stock_adjust_kg} step={1} suffix="kg" onChange={(x) => setAp({ ...ap, stock_adjust_kg: x })} />
          <Num label="Loss on the road above" value={ap.transfer_loss_pct} step={0.5} suffix="%" onChange={(x) => setAp({ ...ap, transfer_loss_pct: x })} />
          <Num label="Mill yield off by more than" value={ap.yield_tolerance_pts} step={1} suffix="pts" onChange={(x) => setAp({ ...ap, yield_tolerance_pts: x })} />
          <Num label="Roast loss off by more than" value={ap.roast_loss_tolerance_pts} step={0.5} suffix="pts" onChange={(x) => setAp({ ...ap, roast_loss_tolerance_pts: x })} />
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <Toggle on={ap.rate_outside_board} onChange={(x) => setAp({ ...ap, rate_outside_board: x })} label="Rates outside the price board wait for approval before payment" />
          <Toggle on={ap.cupping_needs_admin} onChange={(x) => setAp({ ...ap, cupping_needs_admin: x })} label="Cupping results release coffee for packing only after approval" />
        </div>
        <SaveBar dirty={dAp} onSave={() => save('approvals', ap)} onReset={() => setAp(s.approvals.value)} meta={s.approvals} />
      </Card>
    </div>
  );
}

/* ------------------------------------------------------------------ records */

function RecordsTab() {
  const call = useApi();
  const [q, setQ] = useState('');
  const [r, setR] = useState<{ lots: any[]; batches: any[] } | null>(null);
  const [edit, setEdit] = useState<{ type: 'lot' | 'batch'; code: string; rate?: string; grade?: string; method?: string; reason: string } | null>(null);
  const [msg, setMsg] = useState<{ ok?: string; err?: string }>({});
  const [audit, setAudit] = useState<any[]>([]);
  const loadAudit = useCallback(() => {
    call<any[]>('/api/admin/audit?limit=60').then(setAudit);
  }, [call]);
  useEffect(loadAudit, [loadAudit]);
  const search = () => q.trim().length >= 2 && call(`/api/admin/records?q=${encodeURIComponent(q.trim())}`).then(setR).catch((e) => setMsg({ err: e.message }));
  async function save() {
    if (!edit) return;
    try {
      if (edit.type === 'lot') await call(`/api/admin/lots/${edit.code}`, 'PUT', { rate: edit.rate ? parseFloat(edit.rate) : null, grade: edit.grade || null, reason: edit.reason });
      else await call(`/api/admin/batches/${edit.code}`, 'PUT', { grade: edit.grade || null, process_method: edit.method || null, reason: edit.reason });
      setMsg({ ok: `${edit.code} corrected and logged.` });
      setEdit(null);
      search();
      loadAudit();
    } catch (e) {
      setMsg({ err: e instanceof Error ? e.message : 'failed' });
    }
  }
  return (
    <div className="space-y-4">
      <Card title="Correct a record" sub="Every correction is written to the log below with who, when and why. Suppliers are edited in Procurement → Suppliers.">
        <div className="flex gap-2">
          <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && search()} placeholder="Lot code, farmer name or batch code" className="ainput h-11 flex-1 rounded-xl px-3 text-sm" />
          <Btn kind="gold" onClick={search}>
            Find
          </Btn>
        </div>
        <Msg ok={msg.ok} err={msg.err} />
        {r && (
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <div>
              <h3 className="text-xs uppercase tracking-[0.14em] text-white/50">Intake lots</h3>
              <ul className="mt-2 space-y-1.5">
                {r.lots.map((l) => (
                  <li key={l.code} className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/15 px-3 py-2 text-sm">
                    <span className="min-w-0">
                      <span className="block truncate text-white">
                        {l.farmer} · {PNAME[l.product] ?? l.product}
                      </span>
                      <span className="block text-xs text-white/50">
                        {l.code} · {kg(l.kg, 1)} × रु {l.rate} = {rs(l.total)} · {l.paid > 0 ? `paid ${rs(l.paid)}` : 'unpaid'}
                      </span>
                    </span>
                    <Btn small onClick={() => setEdit({ type: 'lot', code: l.code, rate: String(l.rate), grade: l.grade, reason: '' })}>
                      Correct
                    </Btn>
                  </li>
                ))}
                {!r.lots.length && <li className="text-sm text-white/40">none</li>}
              </ul>
            </div>
            <div>
              <h3 className="text-xs uppercase tracking-[0.14em] text-white/50">Store batches</h3>
              <ul className="mt-2 space-y-1.5">
                {r.batches.map((b) => (
                  <li key={b.code} className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/15 px-3 py-2 text-sm">
                    <span>
                      <span className="block text-white">
                        {b.code} · {PNAME[b.product] ?? b.product}
                      </span>
                      <span className="block text-xs text-white/50">
                        {kg(b.kg, 1)} · {b.grade ?? 'no grade'} · {b.process_method ?? 'no process'} · {b.status.toLowerCase()}
                      </span>
                    </span>
                    <Btn small onClick={() => setEdit({ type: 'batch', code: b.code, grade: b.grade ?? '', method: b.process_method ?? '', reason: '' })}>
                      Correct
                    </Btn>
                  </li>
                ))}
                {!r.batches.length && <li className="text-sm text-white/40">none</li>}
              </ul>
            </div>
          </div>
        )}
      </Card>
      {edit && (
        <div className="aglass-strong rounded-2xl p-4">
          <div className="font-semibold text-white">Correct {edit.code}</div>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            {edit.type === 'lot' && <Inp label="Rate (रु/kg), only while unpaid" value={edit.rate ?? ''} onChange={(x) => setEdit({ ...edit, rate: x.replace(/[^0-9.]/g, '') })} />}
            <label className="block text-xs text-white/60">
              Grade
              <select value={edit.grade ?? ''} onChange={(e) => setEdit({ ...edit, grade: e.target.value })} className="ainput mt-1 h-11 w-full rounded-xl px-3 text-sm">
                {(edit.type === 'lot' ? ['GRADE_A', 'GRADE_B', 'GRADE_C', 'UNGRADED', 'BULK'] : ['', 'SCREEN_17', 'SCREEN_16', 'SCREEN_15', 'REJECT']).map((g) => (
                  <option key={g} value={g}>
                    {g ? g.replace('_', ' ').toLowerCase() : '—'}
                  </option>
                ))}
              </select>
            </label>
            {edit.type === 'batch' && (
              <label className="block text-xs text-white/60">
                Process
                <select value={edit.method ?? ''} onChange={(e) => setEdit({ ...edit, method: e.target.value })} className="ainput mt-1 h-11 w-full rounded-xl px-3 text-sm">
                  {['', 'WASHED', 'NATURAL', 'HONEY', 'ANAEROBIC'].map((g) => (
                    <option key={g} value={g}>
                      {g ? g.toLowerCase() : '—'}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <Inp label="Why (goes in the log)" value={edit.reason} onChange={(x) => setEdit({ ...edit, reason: x })} />
          </div>
          <div className="mt-3 flex gap-2">
            <Btn kind="gold" onClick={save} disabled={edit.reason.trim().length < 3}>
              Save correction
            </Btn>
            <Btn onClick={() => setEdit(null)}>Cancel</Btn>
          </div>
        </div>
      )}
      <Card title="Change log" sub="Admin actions: settings, approvals, staff, corrections, backups">
        <ul className="max-h-96 space-y-1 overflow-y-auto text-sm">
          {audit.map((a, i) => (
            <li key={i} className="flex flex-wrap gap-x-2 border-t border-white/5 py-1.5">
              <span className="w-28 shrink-0 text-xs text-white/45">{when(a.created_at)}</span>
              <span className="font-semibold text-white/85">{String(a.action).replace(/_/g, ' ').toLowerCase()}</span>
              <span className="font-mono text-xs text-white/50">{a.resource_id}</span>
              <span className="text-xs text-white/45">{a.user_email}</span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

/* ------------------------------------------------------------------ data */

function DataTab() {
  const call = useApi();
  const [d, setD] = useState<{ clear: Record<string, number>; extra: string[]; kept: string[]; backups: { id: string; label: string; rows: number; by: string; at: string; bytes: number }[] } | null>(null);
  const [phrase, setPhrase] = useState('');
  const [pw, setPw] = useState('');
  const [cPhrase, setCPhrase] = useState('');
  const [cPw, setCPw] = useState('');
  const norm = (x: string) => x.trim().replace(/\s+/g, ' ').toUpperCase();
  const clearOk = norm(cPhrase) === 'CLEAR ALL DATA';
  const restoreOk = norm(phrase) === 'RESTORE';
  const [restoreId, setRestoreId] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok?: string; err?: string }>({});
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    call('/api/admin/data').then(setD);
  }, [call]);
  useEffect(load, [load]);
  const total = d ? Object.values(d.clear).reduce((a, b) => a + b, 0) : 0;
  async function act(fn: () => Promise<string>) {
    setBusy(true);
    setMsg({});
    try {
      setMsg({ ok: await fn() });
      setPhrase('');
      setPw('');
      setCPhrase('');
      setCPw('');
      setRestoreId(null);
      load();
    } catch (e) {
      setMsg({ err: e instanceof Error ? e.message : 'failed' });
    } finally {
      setBusy(false);
    }
  }
  if (!d) return <Card>Loading…</Card>;
  return (
    <div className="space-y-4">
      <Card
        title="Backups"
        sub="Kept inside the database. The server's nightly backup script is a second copy."
        right={
          <Btn kind="gold" disabled={busy} onClick={() => act(async () => {
            const r = await call('/api/admin/backups', 'POST', { label: 'Backup from the admin panel' });
            return `Backup taken: ${r.rows} rows.`;
          })}>
            Back up now
          </Btn>
        }
      >
        <ul className="space-y-1.5 text-sm">
          {d.backups.map((b) => (
            <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/15 px-3 py-2">
              <span>
                <span className="block text-white">{b.label}</span>
                <span className="block text-xs text-white/50">
                  {when(b.at)} · {b.rows.toLocaleString('en-IN')} rows · {(b.bytes / 1024).toFixed(0)} KB · {b.by}
                </span>
              </span>
              <Btn small onClick={() => setRestoreId(b.id)}>
                Restore…
              </Btn>
            </li>
          ))}
          {!d.backups.length && <li className="text-white/45">No backups yet.</li>}
        </ul>
        {restoreId && (
          <div className="mt-3 rounded-2xl border border-[#efc45f]/40 bg-[#efc45f]/10 p-3">
            <p className="text-sm text-white">Restoring replaces today&apos;s records with the backup. Today&apos;s records are backed up first, so this can be undone.</p>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <Inp label='Type "RESTORE"' value={phrase} onChange={setPhrase} autoComplete="off" />
              <Inp label="Your password" value={pw} onChange={setPw} type="password" autoComplete="new-password" />
            </div>
            <div className="mt-2 flex gap-2">
              <Btn kind="gold" disabled={busy || !restoreOk || !pw} onClick={() => act(async () => {
                const r = await call(`/api/admin/backups/${restoreId}/restore`, 'POST', { confirm: 'RESTORE', password: pw });
                return `Restored ${r.rows} rows. Today's records were saved as a backup first.`;
              })}>
                Restore this backup
              </Btn>
              <Btn onClick={() => setRestoreId(null)}>Cancel</Btn>
            </div>
          </div>
        )}
      </Card>
      <Card title="Clear all data" sub="Everything except settings. A backup is taken first, automatically.">
        <div className="grid gap-4 lg:grid-cols-2">
          <div>
            <h3 className="text-xs uppercase tracking-[0.14em] text-[#ffb4a8]">Removed · {total.toLocaleString('en-IN')} rows</h3>
            <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
              {Object.entries(d.clear)
                .filter(([, n]) => n > 0)
                .map(([t, n]) => (
                  <span key={t} className="rounded-full border border-[#c8453b]/40 bg-[#c8453b]/10 px-2 py-0.5 text-white/80">
                    {t.replace(/_/g, ' ')} {n}
                  </span>
                ))}
            </div>
            {d.extra.length > 0 && <p className="mt-2 text-xs text-[#ffb4a8]">Also emptied because they point at these: {d.extra.join(', ')}.</p>}
            <p className="mt-2 text-xs text-white/50">Suppliers and farm plots are removed too. Codes start again from 000001, so printed old labels and QR codes stop matching.</p>
          </div>
          <div>
            <h3 className="text-xs uppercase tracking-[0.14em] text-[#a8e6c1]">Kept</h3>
            <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
              {d.kept.map((t) => (
                <span key={t} className="rounded-full border border-[#2e8b57]/40 bg-[#2e8b57]/10 px-2 py-0.5 text-white/80">
                  {t.replace(/_/g, ' ')}
                </span>
              ))}
            </div>
          </div>
        </div>
        <div className="mt-4 rounded-2xl border border-[#c8453b]/50 bg-[#c8453b]/10 p-3">
          <div className="grid gap-2 sm:grid-cols-2">
            <Inp label='Type "CLEAR ALL DATA"' value={cPhrase} onChange={setCPhrase} autoComplete="off" />
            <Inp label="Your password" value={cPw} onChange={setCPw} type="password" autoComplete="new-password" />
          </div>
          <div className="mt-2">
            <Btn kind="danger" disabled={busy || !clearOk || !cPw} onClick={() => act(async () => {
              const r = await call('/api/admin/clear', 'POST', { confirm: 'CLEAR ALL DATA', password: cPw });
              return `All data cleared. Backup "${r.backup.id.slice(0, 8)}" holds ${r.backup.rows} rows if you need it back.`;
            })}>
              Back up, then clear all data
            </Btn>
            {!busy && (!clearOk || !cPw) && (
              <span className="ml-3 text-xs text-white/55">
                {!clearOk ? 'Type CLEAR ALL DATA in the first box.' : 'Type your sign-in password in the second box (not the browser’s saved one).'}
              </span>
            )}
          </div>
        </div>
        <Msg ok={msg.ok} err={msg.err} />
      </Card>
    </div>
  );
}

/* ------------------------------------------------------------------ page */

export default function AdminPage() {
  const { user, token, logout } = useAuth();
  const call = useApi();
  const [tab, setTab] = useState<Tab>('monitor');
  const [me, setMe] = useState<{ role: string; full_name: string } | null>(null);
  const [pending, setPending] = useState(0);
  useEffect(() => {
    if (!token) {
      setMe(null);
      return;
    }
    call('/api/admin/me')
      .then((m) => {
        setMe(m);
        if (m.role !== 'ADMIN') setTab('approvals');
      })
      .catch(() => setMe(null));
    const p = new URLSearchParams(window.location.search).get('tab') as Tab | null;
    if (p && TABS.some((t) => t[0] === p)) setTab(p);
  }, [token, call]);
  useEffect(() => {
    if (!me) return;
    const t = () => call<any[]>('/api/admin/approvals?status=PENDING').then((a) => setPending(a.length)).catch(() => {});
    t();
    const i = window.setInterval(t, 20000);
    return () => window.clearInterval(i);
  }, [me, call, tab]);

  const go = (t: Tab) => {
    setTab(t);
    const u = new URL(window.location.href);
    u.searchParams.set('tab', t);
    window.history.replaceState(null, '', u.toString());
  };
  const tabs = me?.role === 'ADMIN' ? TABS : TABS.filter((t) => t[0] === 'approvals');

  return (
    <div className="admin-stage min-h-screen">
      <div className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6">
        {!token || !me ? (
          <Gate />
        ) : (
          <>
            <header className="aglass-strong relative overflow-hidden rounded-3xl px-6 py-5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/brand/ximalaya-mark.png" alt="" aria-hidden className="pointer-events-none absolute -bottom-10 -right-6 w-64 opacity-[0.12]" />
              <div className="relative flex flex-wrap items-end justify-between gap-3">
                <div>
                  <div className="text-[11px] uppercase tracking-[0.22em] text-white/50">Ximalaya · Control room</div>
                  <h1 className="gold-text mt-1 font-display text-4xl">Admin panel</h1>
                  <p className="mt-1 text-sm text-white/60">
                    {me.full_name || user?.email} · {me.role.toLowerCase()}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Link href="/workspace" className="inline-flex min-h-11 items-center rounded-xl border border-white/20 bg-white/5 px-4 text-sm text-white">
                    Workspace
                  </Link>
                  <Btn onClick={logout}>Sign out</Btn>
                </div>
              </div>
            </header>
            <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-[230px_minmax(0,1fr)]">
              <nav aria-label="Admin sections" className="min-w-0 lg:sticky lg:top-4 lg:self-start">
                <ul className="aglass flex gap-1 overflow-x-auto rounded-2xl p-1.5 lg:flex-col">
                  {tabs.map(([k, l, d]) => (
                    <li key={k}>
                      <button
                        type="button"
                        onClick={() => go(k)}
                        aria-current={tab === k ? 'page' : undefined}
                        className={`flex w-full items-center gap-2 whitespace-nowrap rounded-xl px-3 py-2.5 text-left ${tab === k ? 'bg-white/15 text-white' : 'text-white/65 hover:bg-white/5'}`}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-semibold">{l}</span>
                          <span className="hidden truncate text-[11px] text-white/45 lg:block">{d}</span>
                        </span>
                        {k === 'approvals' && pending > 0 && <span className="tabular rounded-full bg-[#efc45f] px-2 text-xs font-bold text-[#1e1d21]">{pending}</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              </nav>
              <main className="min-w-0">
                {tab === 'monitor' && <MonitorTab go={go} />}
                {tab === 'approvals' && <ApprovalsTab />}
                {tab === 'staff' && <StaffTab />}
                {tab === 'places' && <PlacesTab />}
                {tab === 'process' && <ProcessTab />}
                {tab === 'prices' && <PricesTab />}
                {tab === 'records' && <RecordsTab />}
                {tab === 'data' && <DataTab />}
              </main>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
