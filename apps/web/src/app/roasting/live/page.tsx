'use client';

/**
 * Live roast: watch the Ximalaya Roaster Control (ESP32) from the ERP while it is on.
 * Read-only: heat, air and damper are set in Artisan or the roaster's own web app.
 */
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import RoastCurve, { Curve, mmss, ror } from '@/components/roasting/RoastCurve';

interface Point {
  t: number;
  bt: number | null;
  et: number | null;
  heat: number | null;
  air: number | null;
  damper: number | null;
  hon: number | null;
}
interface State {
  fw: string;
  up: number;
  rssi: number;
  et: number;
  bt: number;
  etOk: boolean;
  btOk: boolean;
  heatReq: number;
  heatAct: number;
  airReq: number;
  airAct: number;
  dampReq: number;
  dampAct: number;
  artisan: boolean;
  web: boolean;
  tc: boolean;
  over: boolean;
  allowed: boolean;
  block: string;
  etDiag: string;
  btDiag: string;
  reset: string;
  dampManual: boolean;
  hon: number;
  ecfg?: { h1W: number; h2W: number; drumW: number; tariff: number };
  ssr: boolean;
  btCut: number;
  etCut: number;
}
interface Live {
  configured: boolean;
  url: string | null;
  username: string;
  has_password: boolean;
  bridge: boolean;
  online: boolean;
  source: 'DIRECT' | 'BRIDGE' | null;
  error: string | null;
  last_seen: number | null;
  now: number;
  state: State | null;
  points: Point[];
  marks: { charge?: number; fc?: number; drop?: number; auto_charge?: boolean; auto_drop?: boolean };
}

const DIAG: Record<string, string> = {
  ok: 'ok',
  noreply: 'no reply: check the module power and SO/CS/SCK wires',
  stuck: 'bus stuck high: SO shorted to 3V3?',
  open: 'probe not connected',
  range: 'reading out of range',
};

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...init });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof d.detail === 'string' ? d.detail : `HTTP ${res.status}`);
  return d as T;
}

function Gauge({ label, value, unit, sub, big, tone }: { label: string; value: string; unit?: string; sub?: string; big?: boolean; tone?: string }) {
  return (
    <div className="glass-night rounded-2xl px-4 py-3 text-night-text">
      <div className="text-xs uppercase tracking-[0.14em] text-night-muted">{label}</div>
      <div className={`tabular font-display ${big ? 'text-5xl' : 'text-3xl'} ${tone ?? 'text-white'}`}>
        {value}
        {unit && <span className="ml-1 text-lg text-night-muted">{unit}</span>}
      </div>
      {sub && <div className="text-xs text-night-muted">{sub}</div>}
    </div>
  );
}
function Bar({ label, act, req, note }: { label: string; act: number; req: number; note?: string }) {
  return (
    <div>
      <div className="flex items-baseline justify-between text-sm">
        <span className="text-night-muted">{label}</span>
        <span className="tabular text-white">
          {act} %{req !== act && <span className="ml-1 text-xs text-night-muted">(asked {req} %)</span>}
        </span>
      </div>
      <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-white/10">
        <div className="h-full rounded-full gold-fill transition-all duration-700" style={{ width: `${act}%` }} />
      </div>
      {note && <div className="mt-0.5 text-[11px] text-night-muted">{note}</div>}
    </div>
  );
}

export default function LiveRoastPage() {
  const [d, setD] = useState<Live | null>(null);
  const [pts, setPts] = useState<Point[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [setup, setSetup] = useState(false);
  const [form, setForm] = useState({ url: '', username: 'roaster', password: '' });
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const last = useRef(0);

  const poll = useCallback(async () => {
    try {
      const x = await api<Live>(`/api/procurement/roasting/live?since=${last.current}`);
      setD(x);
      setErr(null);
      if (x.points.length) {
        last.current = x.points[x.points.length - 1].t;
        setPts((p) => [...p, ...x.points].filter((q) => x.now - q.t < 7200));
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'failed');
    }
  }, []);
  useEffect(() => {
    poll();
    const id = setInterval(() => document.visibilityState === 'visible' && poll(), 2000);
    return () => clearInterval(id);
  }, [poll]);
  useEffect(() => {
    if (d && !form.url && d.url) setForm((f) => ({ ...f, url: d.url!.replace(/^https?:\/\//, ''), username: d.username }));
    if (d && !d.configured) setSetup(true);
  }, [d, form.url]);

  const s = d?.state;
  const m = d?.marks ?? {};
  // curve: from the charge if marked, else the last 20 minutes
  const curve: Curve | null = useMemo(() => {
    if (!pts.length) return null;
    const t0 = m.charge ?? Math.max(pts[0].t, pts[pts.length - 1].t - 1200);
    const end = m.drop ? m.drop + 60 : Infinity;
    const sel = pts.filter((p) => p.t >= t0 - (m.charge ? 30 : 0) && p.t <= end);
    return { t: sel.map((p) => Math.round(p.t - t0)), bt: sel.map((p) => p.bt), et: sel.map((p) => p.et) };
  }, [pts, m.charge, m.drop]);
  const rel = (x?: number) => (x != null && m.charge ? Math.round(x - m.charge) : null);
  const rr = curve ? ror(curve) : [];
  const rorNow = rr.length ? rr[rr.length - 1] : null;
  const elapsed = m.charge ? (m.drop ?? d?.now ?? 0) - m.charge : null;
  const phase = !m.charge ? 'Preheat' : m.drop ? 'Dropped' : m.fc ? 'Development' : (s?.bt ?? 0) >= 150 ? 'Maillard' : 'Drying';
  const devPct = m.fc && elapsed ? ((((m.drop ?? d!.now) - m.fc) / elapsed) * 100).toFixed(1) : null;
  // turning point: lowest BT in the first 3 minutes after charge
  const tp = useMemo(() => {
    if (!m.charge) return null;
    const w = pts.filter((p) => p.t >= m.charge! && p.t <= m.charge! + 180 && p.bt != null);
    if (w.length < 5) return null;
    const lo = w.reduce((a, b) => (b.bt! < a.bt! ? b : a));
    return lo.t > w[0].t + 10 ? lo : null;
  }, [pts, m.charge]);
  const at = (x?: number) => (x == null ? null : pts.reduce<Point | null>((a, b) => (a == null || Math.abs(b.t - x) < Math.abs(a.t - x) ? b : a), null));
  // heater energy since charge: on-time x rated watts of both SSRs (they switch together)
  const energy = useMemo(() => {
    if (!m.charge || !s?.ecfg) return null;
    const a = at(m.charge)?.hon, b = (m.drop ? at(m.drop) : pts[pts.length - 1])?.hon;
    if (a == null || b == null) return null;
    const kwh = ((b - a) * (s.ecfg.h1W + s.ecfg.h2W)) / 3.6e6;
    return { kwh, cost: s.ecfg.tariff ? kwh * s.ecfg.tariff : null };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pts, m.charge, m.drop, s?.ecfg]);

  async function mark(k: 'charge' | 'fc' | 'drop' | 'clear') {
    try {
      const x = await api<{ marks: Live['marks'] }>('/api/procurement/roasting/live/mark', { method: 'POST', body: JSON.stringify({ mark: k }) });
      setD((p) => (p ? { ...p, marks: x.marks } : p));
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'failed');
    }
  }
  async function saveLink(newToken = false) {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ bridge_token: string | null }>('/api/procurement/roasting/live/link', {
        method: 'PUT',
        body: JSON.stringify({ url: form.url || null, username: form.username, password: form.password || null, new_bridge_token: newToken }),
      });
      if (r.bridge_token) setToken(r.bridge_token);
      setForm((f) => ({ ...f, password: '' }));
      last.current = 0;
      setPts([]);
      poll();
      if (!newToken) setSetup(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'failed');
    } finally {
      setBusy(false);
    }
  }
  function saveRoast() {
    if (!curve || !m.charge || !m.drop) return;
    const cp = at(m.charge), dp = at(m.drop), fp = at(m.fc);
    const full = pts.filter((p) => p.t >= m.charge! && p.t <= m.drop! + 30);
    sessionStorage.setItem(
      'xcc_live_roast',
      JSON.stringify({
        title: null,
        roasted_on: new Date(m.charge * 1000).toISOString(),
        green_kg: null,
        roasted_kg: null,
        charge_temp: cp?.bt ?? null,
        tp_time: tp ? Math.round(tp.t - m.charge) : null,
        tp_temp: tp?.bt ?? null,
        dry_time: null,
        fc_time: rel(m.fc),
        fc_temp: fp?.bt ?? null,
        drop_time: rel(m.drop),
        drop_temp: dp ? Math.max(...pts.filter((p) => Math.abs(p.t - m.drop!) < 14 && p.bt != null).map((p) => p.bt!)) : null,
        curve: { t: full.map((p) => Math.round(p.t - m.charge!)), bt: full.map((p) => p.bt), et: full.map((p) => p.et) },
        file_name: 'live',
      }),
    );
    window.location.href = '/roasting?from=live';
  }

  const online = d?.online;
  return (
    <div className="xi-stage min-h-screen">
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <div className="glass-night relative overflow-hidden rounded-3xl px-6 py-5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/ximalaya-mark.png" alt="" aria-hidden className="pointer-events-none absolute -bottom-8 -right-6 w-64 opacity-[0.16]" />
          <div className="relative flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="text-[11px] uppercase tracking-[0.22em] text-night-muted">Ximalaya · Roastery</div>
              <h1 className="gold-text mt-1 font-display text-4xl">Live roast</h1>
              <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-night-text">
                <span className={`inline-block h-2.5 w-2.5 rounded-full ${online ? 'animate-pulse bg-[#5fd28a]' : 'bg-[#e46a5e]'}`} />
                {online ? (
                  <>
                    Live from the roaster {d?.source === 'BRIDGE' ? 'via the bridge' : ''} · firmware {s?.fw} · Wi-Fi {s?.rssi} dBm · on for{' '}
                    {mmss(s?.up ?? 0).replace(/:(\d\d)$/, 'm')}
                  </>
                ) : d?.configured ? (
                  <>Roaster offline{d.error ? ` — ${d.error}` : ''}</>
                ) : (
                  'Not connected yet'
                )}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setSetup((x) => !x)} className="min-h-11 rounded-xl border border-white/20 bg-white/5 px-4 text-sm text-night-text">
                Roaster connection
              </button>
              <Link href="/roasting" className="inline-flex min-h-11 items-center rounded-xl border border-white/20 bg-white/5 px-4 text-sm text-night-text">
                Roast log
              </Link>
            </div>
          </div>
        </div>

        {err && <div className="mt-4 rounded-2xl border border-cherry/30 bg-cherry-soft px-5 py-3 text-sm text-cherry">{err}</div>}

        {setup && (
          <section className="glass mt-4 rounded-2xl p-5">
            <h2 className="font-display text-xl text-ink">Roaster connection</h2>
            <p className="mt-1 text-sm text-muted">
              The ERP only <b>watches</b> the roaster. It reads the roaster&apos;s web app as a viewer, so it never counts as a controller and never keeps the heater on. Heat,
              air and damper stay in Artisan or the roaster&apos;s own page.
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_10rem_1fr_auto]">
              <label className="block text-xs text-muted">
                Roaster IP address (on its screen, top line)
                <input value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value.trim() })} placeholder="192.168.110.111" className="mt-0.5 h-11 w-full rounded-xl border border-line bg-white px-3 text-base text-ink" />
              </label>
              <label className="block text-xs text-muted">
                Account
                <select value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} className="mt-0.5 h-11 w-full rounded-xl border border-line bg-white px-3 text-base text-ink">
                  <option value="roaster">roaster</option>
                  <option value="admin">admin</option>
                </select>
              </label>
              <label className="block text-xs text-muted">
                Its password on the roaster
                <input type="password" autoComplete="off" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder={d?.has_password ? 'saved — type only to change' : 'roaster web-app password'} className="mt-0.5 h-11 w-full rounded-xl border border-line bg-white px-3 text-base text-ink" />
              </label>
              <button type="button" disabled={busy} onClick={() => saveLink(false)} className="gold-fill mt-auto min-h-11 rounded-xl px-5 font-semibold disabled:opacity-40">
                Save
              </button>
            </div>
            <p className="mt-2 text-xs text-muted">
              Use the <b>roaster</b> account (it can&apos;t change calibration or passwords). Give the roaster a fixed IP in the router (DHCP reservation) so the address doesn&apos;t change.
            </p>
            <div className="mt-4 rounded-xl border border-line bg-white p-3 text-sm">
              <b className="text-ink">ERP server can&apos;t reach the roaster&apos;s Wi-Fi?</b>{' '}
              <span className="text-muted">
                Run the bridge on the Artisan laptop (same Wi-Fi as the roaster and on Tailscale). It reads the roaster and relays to the ERP.
              </span>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <a href="/tools/roaster_bridge.py" download className="rounded-lg border border-line px-3 py-1.5 text-xs">
                  Download roaster_bridge.py
                </a>
                <button type="button" disabled={busy} onClick={() => saveLink(true)} className="rounded-lg border border-line px-3 py-1.5 text-xs">
                  {d?.bridge ? 'Make a new bridge token' : 'Make a bridge token'}
                </button>
                {d?.bridge && !token && <span className="text-xs text-muted">A token is set. A new one stops the old bridge.</span>}
              </div>
              {token && (
                <div className="mt-2 rounded-lg bg-gold-soft px-3 py-2 text-xs text-ink">
                  Bridge token (shown once; paste it when the bridge asks): <code className="select-all break-all font-mono text-sm">{token}</code>
                </div>
              )}
            </div>
          </section>
        )}

        {s && (
          <>
            {/* safety */}
            <div className="mt-4 flex flex-wrap gap-2 text-sm">
              <span className={`rounded-full px-3 py-1 font-semibold ${s.allowed ? 'bg-leaf-soft text-leaf' : 'bg-honey-soft text-honey'}`}>
                {s.allowed ? '● Heater allowed' : `○ Heater blocked: ${s.block}`}
              </span>
              <span className="rounded-full bg-white/80 px-3 py-1 text-ink">
                Controller: {s.artisan && s.web ? 'Artisan + web app' : s.artisan ? 'Artisan' : s.web ? 'web app' : 'none'}
              </span>
              <span className={`rounded-full px-3 py-1 ${s.etOk && s.btOk ? 'bg-white/80 text-ink' : 'bg-cherry-soft text-cherry'}`}>
                Thermocouples: ET {DIAG[s.etDiag] ?? s.etDiag} · BT {DIAG[s.btDiag] ?? s.btDiag}
              </span>
              {s.over && <span className="rounded-full bg-cherry px-3 py-1 font-semibold text-white">OVER-TEMPERATURE: set Heat to 0 to reset</span>}
              <span className="rounded-full bg-white/60 px-3 py-1 text-muted">Cut-off BT {s.btCut}°</span>
            </div>

            <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                  <Gauge label="Bean temp" value={s.bt.toFixed(1)} unit="°C" big tone="text-[#f3a978]" sub={rorNow != null ? `RoR ${rorNow.toFixed(1)} °C/min` : undefined} />
                  <Gauge label="Environment" value={s.et.toFixed(1)} unit="°C" big tone="text-gold-bright" />
                  <Gauge label={m.charge ? 'Since charge' : 'Roast time'} value={elapsed != null ? mmss(elapsed) : '–'} big sub={`${phase}${devPct ? ` · dev ${devPct} %` : ''}`} />
                  <Gauge
                    label="Heater energy"
                    value={energy ? energy.kwh.toFixed(2) : '–'}
                    unit="kWh"
                    big
                    sub={energy ? (energy.cost != null ? `≈ Rs ${energy.cost.toFixed(1)} this roast` : 'this roast') : 'from the charge'}
                  />
                </div>

                <section className="glass rounded-2xl p-4">
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    {!m.charge ? (
                      <button type="button" onClick={() => mark('charge')} className="gold-fill min-h-11 rounded-xl px-4 text-sm font-semibold">
                        Charge (beans in)
                      </button>
                    ) : (
                      <span className="rounded-full bg-white px-3 py-1.5 text-xs text-ink">
                        Charge {m.auto_charge ? '(detected)' : ''} at {new Date(m.charge * 1000).toLocaleTimeString('en-GB', { timeZone: 'Asia/Kathmandu' })}
                      </span>
                    )}
                    {m.charge && !m.fc && !m.drop && (
                      <button type="button" onClick={() => mark('fc')} className="min-h-11 rounded-xl bg-roast px-4 text-sm font-semibold text-gold-bright">
                        First crack
                      </button>
                    )}
                    {m.fc && <span className="rounded-full bg-white px-3 py-1.5 text-xs text-ink">First crack {mmss(rel(m.fc))}</span>}
                    {m.charge && !m.drop && (
                      <button type="button" onClick={() => mark('drop')} className="min-h-11 rounded-xl border border-line bg-white px-4 text-sm font-semibold text-ink">
                        Drop (beans out)
                      </button>
                    )}
                    {m.drop && <span className="rounded-full bg-white px-3 py-1.5 text-xs text-ink">Drop {m.auto_drop ? '(detected)' : ''} {mmss(rel(m.drop))}</span>}
                    {m.charge && (
                      <button type="button" onClick={() => mark('clear')} className="ml-auto text-xs text-muted underline">
                        clear markers
                      </button>
                    )}
                  </div>
                  {curve && curve.t.length > 2 ? (
                    <RoastCurve curve={curve} events={{ tp_time: tp && m.charge ? Math.round(tp.t - m.charge) : null, fc_time: rel(m.fc), drop_time: rel(m.drop) }} height={300} />
                  ) : (
                    <p className="py-16 text-center text-sm text-muted">Waiting for readings…</p>
                  )}
                  <p className="mt-2 text-xs text-muted">
                    Charge and drop are picked up by themselves from the bean temperature (a sudden fall of 15 °C). Mark first crack when you hear it. Without a charge the chart shows the last
                    20 minutes.
                  </p>
                </section>

                {m.drop && (
                  <div className="glass-night flex flex-wrap items-center justify-between gap-3 rounded-2xl px-5 py-4 text-night-text">
                    <span>
                      <b className="text-gold-bright">Roast finished</b> · {mmss(elapsed)}
                      {devPct ? ` · development ${devPct} %` : ''}
                      {energy ? ` · ${energy.kwh.toFixed(2)} kWh` : ''}
                    </span>
                    <button type="button" onClick={saveRoast} className="gold-fill min-h-11 rounded-xl px-5 text-sm font-semibold">
                      Save to the roast log →
                    </button>
                  </div>
                )}
              </div>

              <aside className="space-y-4">
                <div className="glass-night space-y-4 rounded-2xl p-4">
                  <Bar label="Heat" act={s.heatAct} req={s.heatReq} note={s.ssr ? 'heater on now' : undefined} />
                  <Bar label="Air" act={s.airAct} req={s.airReq} />
                  <Bar label="Damper" act={s.dampAct} req={s.dampReq} note={s.dampManual ? 'moved by hand, as set on the roaster' : undefined} />
                  <p className="border-t border-white/10 pt-3 text-xs text-night-muted">
                    Set these in Artisan or on the roaster&apos;s own page. The ERP only shows them.
                  </p>
                </div>
                <div className="glass rounded-2xl p-4 text-sm">
                  <div className="flex justify-between">
                    <span className="text-muted">Last reading</span>
                    <span className="tabular">{d?.last_seen ? `${Math.max(0, Math.round((d.now - d.last_seen) * 10) / 10)} s ago` : '–'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted">Last restart</span>
                    <span>{s.reset}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted">Heater rating</span>
                    <span className="tabular">{s.ecfg ? `${s.ecfg.h1W + s.ecfg.h2W} W` : '–'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted">Readings kept</span>
                    <span className="tabular">{pts.length} (2 h)</span>
                  </div>
                </div>
              </aside>
            </div>
          </>
        )}

        {d && !s && d.configured && !setup && (
          <div className="glass mt-4 rounded-2xl px-5 py-10 text-center text-sm text-muted">
            The roaster is off or out of reach. Readings appear here by themselves once it is on.
          </div>
        )}
      </div>
    </div>
  );
}
