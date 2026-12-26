'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  saveOfflineIntake,
  getPendingIntakes,
  getAllLocalIntakes,
  markIntakeUploaded,
  markIntakeFailed,
  markIntakeForRetry,
  IntakeRecord,
} from '@/lib/offlineStore';
import { useSerialScale } from '@/lib/useSerialScale';
import Hint from '@/components/ui/Hint';
import { PRODUCT_THEME } from '@/components/intake/ProductArt';

// Round product photos (public/products), shown as the product buttons
const PRODUCT_IMG: Record<string, string> = {
  RED_CHERRY: '/products/red-cherry.png',
  DRY_CHERRY: '/products/dry-cherry.png',
  PARCHMENT: '/products/parchment.png',
  GREEN_BEANS: '/products/green-bean.png',
};
import PlotLocationPicker, { PlotLocation, Boundary, boundaryHectares } from '@/components/intake/PlotLocationPicker';
import {
  gradeCherry,
  gradeDry,
  needsCherryQC,
  DRY_RULES,
  MIN_MOISTURE_READINGS,
  GRADE_LABEL,
  PULP_DEADLINE_HOURS,
  Grade,
} from '@/lib/grading';

// ---------- types & small helpers ----------

interface Supplier {
  id: string;
  supplier_code: string;
  full_name: string;
  phone_number: string;
  supplier_type: string;
  district: string;
  payment_method_pref?: string | null;
  advance_outstanding?: number | null;
}

type PayMethod = 'CASH' | 'ESEWA' | 'KHALTI' | 'BANK' | 'LATER';
const PAY_METHODS: { value: PayMethod; label: string }[] = [
  { value: 'CASH', label: 'Cash now' },
  { value: 'ESEWA', label: 'eSewa' },
  { value: 'KHALTI', label: 'Khalti' },
  { value: 'BANK', label: 'Bank' },
  { value: 'LATER', label: 'Pay later' },
];
const PAY_DONE: Record<PayMethod, string> = {
  CASH: 'Paid cash',
  ESEWA: 'Paid by eSewa',
  KHALTI: 'Paid by Khalti',
  BANK: 'Paid by bank',
  LATER: 'Owed',
};

interface Plot {
  id: string;
  plot_label: string;
  area_hectares: number | string;
  is_eudr_verified: boolean;
}

const VARIETIES = [
  { value: 'RED_CHERRY', label: 'Fresh red cherry' },
  { value: 'DRY_CHERRY', label: 'Dry cherry' },
  { value: 'PARCHMENT', label: 'Parchment' },
  { value: 'GREEN_BEANS', label: 'Green bean' },
];

const HOUR_CHOICES = [1, 2, 3, 4, 5, 6, 7, 8, 10, 12];
type DeliveryMode = 'OPERATOR_PICKUP' | 'FARMER_TO_POINT' | 'FARMER_TO_STORE';
const DELIVERY_MODES: { value: DeliveryMode; label: string; hint: string }[] = [
  { value: 'OPERATOR_PICKUP', label: 'Our operator collects', hint: 'we take the sacks to the collection point' },
  { value: 'FARMER_TO_POINT', label: 'Farmer brings them', hint: 'to the collection point' },
  { value: 'FARMER_TO_STORE', label: 'Farmer sends to the store', hint: 'by bus or jeep, straight to the Central store' },
];
const STEPS = ['Farmer', 'Weigh', 'Quality', 'Confirm'];

const rs = (n: number) => `रु ${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const r = (n: number, d: number) => Number(n.toFixed(d));

interface BoardPrice {
  product: string;
  min: number;
  max: number;
}

function readCache<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}
function writeCache(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or blocked: lists simply won't be cached */
  }
}

const GRADE_STYLE: Record<Grade, string> = {
  GRADE_A: 'bg-leaf-soft text-leaf border-leaf/30',
  GRADE_B: 'bg-honey-soft text-honey border-honey/30',
  GRADE_C: 'bg-cherry-soft text-cherry border-cherry/30',
  UNGRADED: 'bg-cream text-ink border-line',
};

// Base rate is kept per product: red cherry, dry cherry, parchment and green bean are priced very differently.
const rateKey = (variety: string) => (variety === 'RED_CHERRY' ? 'xcc_base_rate' : `xcc_base_rate_${variety}`);
// The rate is bargained with each farmer / collector at the field: remember the last agreed one per farmer and product.
const farmerRateKey = (supplierId: string, variety: string) => `xcc_rate_${supplierId}_${variety}`;

// ---------- small UI pieces ----------

function BigButton(
  props: React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: 'primary' | 'quiet' | 'night' }
) {
  const { tone = 'primary', className = '', ...rest } = props;
  const toneCls =
    tone === 'primary'
      ? 'gold-fill disabled:bg-none disabled:bg-line-strong disabled:text-paper disabled:shadow-none disabled:filter-none'
      : tone === 'night'
        ? 'border border-gold/45 bg-white/5 text-gold-bright hover:bg-white/10 disabled:opacity-40'
        : 'glass text-ink hover:bg-white/80 disabled:opacity-50';
  return (
    <button
      {...rest}
      className={`min-h-14 rounded-2xl px-5 text-base font-semibold transition-colors ${toneCls} ${className}`}
    />
  );
}

function Stepper({
  label,
  value,
  onChange,
  step,
  min = 0,
  unit,
  decimals,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  step: number;
  min?: number;
  unit: string;
  decimals: number;
}) {
  const set = (v: number) => onChange(r(Math.max(min, v), decimals));
  // what is typed is kept as text, so "12." or "0.05" can be typed on the way to 12.5 / 0.055
  const [text, setText] = useState(value ? String(value) : '');
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(value ? String(value) : '');
  }, [value]);
  const typed = (raw: string) => {
    let t = raw.replace(',', '.').replace(/[^0-9.]/g, '');
    const dot = t.indexOf('.');
    if (dot >= 0) t = t.slice(0, dot + 1) + t.slice(dot + 1).replace(/\./g, '').slice(0, decimals);
    setText(t);
    const v = parseFloat(t);
    onChange(Number.isFinite(v) ? r(Math.max(min, v), decimals) : 0);
  };
  return (
    <div className="glass rounded-2xl p-3 sm:p-4">
      <div className="flex items-baseline justify-between text-sm text-muted">
        <span>{label}</span>
        <span className="text-xs">{unit}</span>
      </div>
      <div className="mt-2 grid grid-cols-[3rem_minmax(0,1fr)_3rem] items-center gap-2">
        <button
          type="button"
          aria-label={`Less ${label}`}
          onClick={() => set(value - step)}
          className="grid h-12 w-12 place-items-center rounded-xl border border-gold/30 bg-white/80 text-2xl text-ink shadow-sm active:bg-gold-soft"
        >
          −
        </button>
        <input
          inputMode="decimal"
          enterKeyHint="done"
          placeholder="0"
          value={text}
          onFocus={(e) => {
            focused.current = true;
            e.target.select();
          }}
          onBlur={() => {
            focused.current = false;
            setText(value ? String(value) : '');
          }}
          onChange={(e) => typed(e.target.value)}
          aria-label={`${label} in ${unit}`}
          className="tabular h-12 w-full min-w-0 rounded-xl border border-white/80 bg-white/70 px-2 text-center font-display text-2xl text-ink placeholder:text-ink/25 focus:border-gold focus:outline-none"
        />
        <button
          type="button"
          aria-label={`More ${label}`}
          onClick={() => set(value + step)}
          className="grid h-12 w-12 place-items-center rounded-xl border border-gold/30 bg-white/80 text-2xl text-ink shadow-sm active:bg-gold-soft"
        >
          +
        </button>
      </div>
    </div>
  );
}

function SignatureField({ onChange }: { onChange: (png: string | null) => void }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const drawing = useRef(false);
  const [signed, setSigned] = useState(false);

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ratio = window.devicePixelRatio || 1;
    c.width = c.offsetWidth * ratio;
    c.height = c.offsetHeight * ratio;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.scale(ratio, ratio);
    ctx.strokeStyle = '#2a1c13';
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  }, []);

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - b.left, y: e.clientY - b.top };
  };

  return (
    <div className="glass rounded-2xl p-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-sm text-muted">
          Farmer signature
          {!signed && <Hint label="How to sign">Ask the farmer to sign with a finger.</Hint>}
        </div>
        {signed && (
          <button
            type="button"
            className="text-sm font-medium text-gold-deep"
            onClick={() => {
              const c = ref.current;
              c?.getContext('2d')?.clearRect(0, 0, c.width, c.height);
              setSigned(false);
              onChange(null);
            }}
          >
            Clear
          </button>
        )}
      </div>
      <canvas
        ref={ref}
        className="mt-2 h-36 w-full touch-none rounded-xl border border-dashed border-gold/50 bg-white/60"
        onPointerDown={(e) => {
          const ctx = e.currentTarget.getContext('2d');
          const p = point(e);
          ctx?.beginPath();
          ctx?.moveTo(p.x, p.y);
          drawing.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const ctx = e.currentTarget.getContext('2d');
          const p = point(e);
          ctx?.lineTo(p.x, p.y);
          ctx?.stroke();
          if (!signed) setSigned(true);
        }}
        onPointerUp={(e) => {
          if (!drawing.current) return;
          drawing.current = false;
          onChange(e.currentTarget.toDataURL('image/png'));
        }}
      />
    </div>
  );
}

const DISTRICTS = ['Gulmi', 'Palpa', 'Arghakhanchi', 'Syangja', 'Kaski', 'Lalitpur', 'Sindhupalchok', 'Nuwakot'];
const PAYMENTS = [
  { value: 'CASH', label: 'Cash' },
  { value: 'ESEWA', label: 'eSewa' },
  { value: 'KHALTI', label: 'Khalti' },
  { value: 'BANK', label: 'Bank' },
];

function NewFarmerForm({
  online,
  initialName,
  initialPhone,
  onCancel,
  onCreated,
}: {
  online: boolean;
  initialName: string;
  initialPhone: string;
  onCancel: () => void;
  onCreated: (s: Supplier) => void;
}) {
  const [name, setName] = useState(initialName);
  const [phone, setPhone] = useState(initialPhone);
  const [district, setDistrict] = useState('Gulmi');
  const [kind, setKind] = useState('FARMER');
  const [pay, setPay] = useState('CASH');
  const [altitude, setAltitude] = useState('');
  const [plotLabel, setPlotLabel] = useState('');
  const [plotArea, setPlotArea] = useState('');
  const [plotLoc, setPlotLoc] = useState<PlotLocation | null>(null);
  const [boundary, setBoundary] = useState<Boundary>([]);
  const [areaFromMap, setAreaFromMap] = useState(false);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const phoneOk = /^9[678]\d{8}$/.test(phone);
  const valid = name.trim().length >= 2 && phoneOk && district.trim().length >= 2;

  async function submit() {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch('/api/procurement/suppliers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          full_name: name.trim(),
          phone_number: phone,
          district: district.trim(),
          altitude_masl: parseInt(altitude, 10) || 0,
          supplier_type: kind,
          payment_method_pref: pay,
          name_on_bag_consent: consent,
          plot_label: plotLabel.trim() || (plotLoc || boundary.length >= 3 ? 'Main plot' : null),
          plot_boundary: boundary.length >= 3 ? boundary : null,
          plot_lat: plotLoc?.lat ?? null,
          plot_lng: plotLoc?.lng ?? null,
          plot_gps_accuracy_m: plotLoc?.accuracyM ?? null,
          plot_area_hectares: plotArea ? Number(parseFloat(plotArea).toFixed(4)) : null,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        const detail =
          typeof d.detail === 'string'
            ? d.detail
            : Array.isArray(d.detail)
              ? d.detail.map((x: any) => `${(x.loc || []).slice(-1)[0] ?? 'field'}: ${x.msg}`).join('; ')
              : null;
        setError(detail ? `${detail} (HTTP ${res.status})` : `Could not register (HTTP ${res.status}). Try again.`);
        return;
      }
      onCreated(d as Supplier);
    } catch {
      setError('No connection to the server. Try again when online.');
    } finally {
      setBusy(false);
    }
  }

  const field = 'mt-1 h-12 w-full rounded-xl border border-white/80 bg-white/70 px-3 text-base text-ink focus:border-gold focus:outline-none';
  const chip = (on: boolean) =>
    `min-h-11 rounded-xl border px-3 text-sm ${on ? 'border-gold bg-gold-soft font-semibold text-ink shadow-sm' : 'border-gold/25 bg-white/60 text-ink'}`;

  return (
    <div className="space-y-4 glass rounded-2xl p-4">
      <div className="flex items-center justify-between">
        <div className="font-display text-xl text-ink">New farmer</div>
        <button type="button" onClick={onCancel} className="text-sm font-medium text-muted hover:text-ink">
          Cancel
        </button>
      </div>
      {!online && (
        <p className="rounded-xl bg-honey-soft px-3 py-2 text-sm text-honey">
          Registering a farmer needs the internet. Connect, then try again.
        </p>
      )}

      <label className="block text-sm text-muted">
        Full name
        <input value={name} onChange={(e) => setName(e.target.value)} className={field} autoComplete="off" />
      </label>
      <label className="block text-sm text-muted">
        Mobile number
        <input
          value={phone}
          onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
          inputMode="numeric"
          placeholder="98XXXXXXXX"
          className={field}
        />
        {phone.length > 0 && !phoneOk && (
          <span className="mt-1 block text-xs text-cherry">10 digits starting with 96, 97 or 98.</span>
        )}
      </label>
      <label className="block text-sm text-muted">
        District
        <input value={district} onChange={(e) => setDistrict(e.target.value)} list="districts" className={field} />
        <datalist id="districts">
          {DISTRICTS.map((d) => (
            <option key={d} value={d} />
          ))}
        </datalist>
      </label>

      <div>
        <div className="text-sm text-muted">Type</div>
        <div className="mt-1 grid grid-cols-3 gap-2">
          {[
            ['FARMER', 'Farmer'],
            ['SAHAKARI', 'Cooperative'],
            ['COLLECTOR', 'Collector'],
          ].map(([v, l]) => (
            <button key={v} type="button" onClick={() => setKind(v)} className={chip(kind === v)}>
              {l}
            </button>
          ))}
        </div>
      </div>
      <div>
        <div className="text-sm text-muted">Paid by</div>
        <div className="mt-1 grid grid-cols-4 gap-2">
          {PAYMENTS.map((p) => (
            <button key={p.value} type="button" onClick={() => setPay(p.value)} className={chip(pay === p.value)}>
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <details className="rounded-xl border border-white/80 bg-white/40 px-3 py-2">
        <summary className="cursor-pointer py-1 text-sm font-medium text-ink">First plot and location (optional)</summary>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <label className="col-span-2 block text-sm text-muted">
            Plot name
            <input value={plotLabel} onChange={(e) => setPlotLabel(e.target.value)} placeholder="e.g. Home garden" className={field} />
          </label>
          <label className="block text-sm text-muted">
            Area (hectares)
            <input
              value={plotArea}
              onChange={(e) => {
                setPlotArea(e.target.value);
                setAreaFromMap(false);
              }}
              inputMode="decimal"
              className={field}
            />
            {areaFromMap && <span className="mt-1 block text-xs text-leaf">From the boundary drawn on the map</span>}
          </label>
          <label className="block text-sm text-muted">
            Altitude (m)
            <input value={altitude} onChange={(e) => setAltitude(e.target.value.replace(/\D/g, ''))} inputMode="numeric" className={field} />
          </label>
          <PlotLocationPicker
            value={plotLoc}
            onChange={(v) => {
              setPlotLoc(v);
              if (v?.altitudeM != null && !altitude) setAltitude(String(Math.max(0, v.altitudeM)));
            }}
            boundary={boundary}
            onBoundaryChange={(b) => {
              setBoundary(b);
              // Keep the area box in step with the drawing, unless the user typed their own figure
              if (!plotArea || areaFromMap) {
                setPlotArea(b.length >= 3 ? boundaryHectares(b).toFixed(4) : '');
                setAreaFromMap(b.length >= 3);
              }
            }}
          />
        </div>
      </details>

      <label className="flex items-center gap-3 text-sm text-ink">
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="h-5 w-5 accent-[#1e1d21]" />
        Farmer agrees to have their name printed on the coffee bag
      </label>

      {error && <p className="rounded-xl bg-cherry-soft px-3 py-2 text-sm text-cherry">{error}</p>}

      <BigButton className="w-full" disabled={!valid || busy || !online} onClick={submit}>
        {busy ? 'Registering…' : 'Register and select'}
      </BigButton>
    </div>
  );
}

// ---------- page ----------

export default function FieldIntakePage() {
  const scale = useSerialScale(9600);

  // connectivity & journal
  const [online, setOnline] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [records, setRecords] = useState<IntakeRecord[]>([]);

  // reference data
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [plots, setPlots] = useState<Plot[]>([]);
  const [listNote, setListNote] = useState<string | null>(null);

  // wizard
  const [step, setStep] = useState(0);
  const [query, setQuery] = useState('');
  const [registering, setRegistering] = useState(false);
  const [farmer, setFarmer] = useState<Supplier | null>(null);
  const [plotId, setPlotId] = useState<string | null>(null);
  const [variety, setVariety] = useState('RED_CHERRY');
  const [gross, setGross] = useState(0);
  const [tare, setTare] = useState(0);
  const [hours, setHours] = useState(3);
  const [brix, setBrix] = useState(20);
  const [floaters, setFloaters] = useState(2);
  const [defects, setDefects] = useState(1);
  const [moist, setMoist] = useState<number[]>([]); // M1 meter readings
  const [moistInput, setMoistInput] = useState('');
  const [rateInput, setRateInput] = useState(''); // agreed rate रु/kg, typed at the field
  const [rateHint, setRateHint] = useState<string | null>(null);
  const [board, setBoard] = useState<BoardPrice[]>([]);
  const agreedRate = parseFloat(rateInput) || 0;
  const [payMethod, setPayMethod] = useState<PayMethod>('CASH');
  const [payRef, setPayRef] = useState('');
  const [advInput, setAdvInput] = useState('');
  const [signature, setSignature] = useState<string | null>(null);
  const [saved, setSaved] = useState<IntakeRecord | null>(null);
  // how the sacks reach us (remembered per farmer, else last used on this tablet)
  const [delivMode, setDelivMode] = useState<DeliveryMode>('FARMER_TO_POINT');
  const [sacks, setSacks] = useState(1);
  const [carrier, setCarrier] = useState('');
  const [vehicleNo, setVehicleNo] = useState('');
  const [driverPhone, setDriverPhone] = useState('');
  const [arriveIn, setArriveIn] = useState(0); // days from today
  // inside the Workspace (an embedded panel): 'point' = at a collection point, 'store' = farmer at the store desk
  const [embed, setEmbed] = useState<null | 'point' | 'store'>(null);
  const [apple, setApple] = useState(false); // light step-screen look, opened from the Process roadmap
  const [glass, setGlass] = useState(false); // inside the process sheet: clear, no title of its own
  const rootRef = useRef<HTMLDivElement>(null);
  // inside the process sheet: tell it how tall the form is, so the sheet fits it with no empty space
  useEffect(() => {
    if (!glass || window.parent === window) return;
    let last = 0;
    // measure the current root every time: the first one (while loading) is replaced
    const send = () => {
      const el = document.querySelector<HTMLElement>('.ui-glass') ?? rootRef.current;
      if (!el) return;
      const h = Math.ceil(Math.max(el.scrollHeight, el.getBoundingClientRect().height)) + 16;
      if (h === last) return;
      last = h;
      window.parent.postMessage({ type: 'xi:height', h }, window.location.origin);
    };
    const ro = new ResizeObserver(send);
    ro.observe(document.body);
    const tick = window.setInterval(send, 400); // catches images and fonts that load late
    send();
    return () => {
      ro.disconnect();
      window.clearInterval(tick);
    };
  }, [glass]);
  useEffect(() => {
    if (window.location.pathname.startsWith('/intake/embed')) setEmbed(new URLSearchParams(window.location.search).get('mode') === 'store' ? 'store' : 'point');
    const th = new URLSearchParams(window.location.search).get('theme');
    setApple(th === 'apple' || th === 'glass');
    if (th === 'glass') {
      // inside the process sheet: clear background so the sheet's glass shows through
      setGlass(true);
      document.documentElement.style.background = 'transparent';
      document.body.style.background = 'transparent';
    }
  }, []);

  const net = Math.max(0, r(gross - tare, 3));
  const isRed = needsCherryQC(variety);
  const productLabel = VARIETIES.find((v) => v.value === variety)?.label ?? 'Cherry';
  // Every product has a Quality step: red cherry by Brix/floaters/hours, the dry products by moisture.
  const flow = [0, 1, 2, 3];
  const pos = Math.max(0, flow.indexOf(step));
  const moistAvg = moist.length ? r(moist.reduce((a, b) => a + b, 0) / moist.length, 1) : 0;
  const g = useMemo(
    () =>
      isRed
        ? gradeCherry({ hoursSincePicking: hours, brix, floatersPct: floaters, defectPct: defects, baseRate: agreedRate })
        : gradeDry({ variety, moisturePct: moistAvg, defectPct: defects, baseRate: agreedRate }),
    [isRed, variety, hours, brix, floaters, defects, moistAvg, agreedRate]
  );

  function addMoisture() {
    const v = parseFloat(moistInput);
    if (!Number.isFinite(v) || v < 5 || v > 75) return;
    setMoist((m) => [...m, r(v, 1)]);
    setMoistInput('');
  }
  // Grade is a quality record; the farmer is paid the rate agreed at the field.
  const payout = r(net * agreedRate, 2);
  // Advance still outstanding: server figure, less deductions on this tablet that have not uploaded yet
  const pendingDeduct = records
    .filter((x) => x.syncStatus === 'PENDING' && x.supplierId === farmer?.id)
    .reduce((a, x) => a + (x.advanceDeduction ?? 0), 0);
  const advanceAvail = Math.max(0, r((farmer?.advance_outstanding ?? 0) - pendingDeduct, 2));
  const advDeduct = Math.min(Math.max(0, parseFloat(advInput) || 0), advanceAvail, payout);
  const handOver = r(payout - advDeduct, 2);
  const waiting = records.filter((x) => x.syncStatus === 'PENDING').length;
  const failed = records.filter((x) => x.syncStatus === 'FAILED').length;

  const loadRecords = useCallback(async () => {
    try {
      setRecords(await getAllLocalIntakes());
    } catch (e) {
      console.error('Could not read the device journal', e);
    }
  }, []);

  // Farmers: from the server when online, otherwise from the last saved copy.
  const loadSuppliers = useCallback(async () => {
    const cached = readCache<Supplier[]>('xcc_suppliers', []);
    if (cached.length) setSuppliers(cached);
    try {
      const res = await fetch('/api/procurement/suppliers');
      if (!res.ok) throw new Error(String(res.status));
      const list: Supplier[] = await res.json();
      setSuppliers(list);
      writeCache('xcc_suppliers', list);
      setListNote(list.length ? null : 'No farmers are registered yet.');
    } catch {
      setListNote(cached.length ? 'Offline: showing the farmer list saved on this tablet.' : 'Farmer list not available. Connect once to download it.');
    }
    // the price board (reference range per product), kept on the tablet for offline days
    setBoard(readCache<BoardPrice[]>('xcc_price_board', []));
    try {
      const res = await fetch('/api/procurement/hub/prices/current');
      if (res.ok) {
        const b: BoardPrice[] = await res.json();
        setBoard(b);
        writeCache('xcc_price_board', b);
      }
    } catch {
      /* offline: keep the saved board */
    }
  }, []);

  const sync = useCallback(async () => {
    if (!navigator.onLine) return;
    setSyncing(true);
    try {
      const pending = await getPendingIntakes();
      for (const item of pending) {
        if (!item.supplierId) {
          await markIntakeFailed(item.localId, 'Old record without a registered farmer');
          continue;
        }
        let res: Response;
        try {
          res = await fetch('/api/procurement/intakes', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              idempotency_key: item.localId,
              supplier_id: item.supplierId,
              plot_id: item.plotId || null,
              raw_variety: item.rawVariety || 'RED_CHERRY',
              harvest_timestamp: item.harvestTimestamp,
              gross_weight_kg: r(item.grossWeightKg, 3),
              tare_weight_kg: r(item.tareWeightKg, 3),
              brix_reading: r(item.brix, 1),
              floaters_pct: r(item.floatersPct, 2),
              defect_pct: r(item.defectPct ?? 0, 2),
              moisture_readings: item.moistureReadings?.length ? item.moistureReadings : null,
              base_rate_npr: r(item.baseRatePerKg, 2),
              agreed_rate_npr: r(item.ratePerKg ?? item.baseRatePerKg, 2), // bargained at the field: this is what is paid
              delivery: item.deliveryMode
                ? {
                    mode: item.deliveryMode,
                    sacks: item.sacks ?? null,
                    carrier: item.transport?.carrier ?? null,
                    vehicle_no: item.transport?.vehicleNo ?? null,
                    driver_phone: item.transport?.driverPhone ?? null,
                    expected_at: item.transport?.expectedAt ?? null,
                  }
                : null,
              payment: item.paymentMethod
                ? {
                    method: item.paymentMethod,
                    reference: item.paymentRef || null,
                    advance_deduction_npr: r(item.advanceDeduction ?? 0, 2),
                  }
                : null,
            }),
          });
        } catch {
          break; // network dropped: keep the rest PENDING and try again later
        }
        if (res.ok) {
          const d = await res.json();
          await markIntakeUploaded(item.localId, {
            lotCode: d.master_lot_code,
            grade: d.assigned_grade,
            payoutRs: Number(d.total_payout_npr),
          });
          // tell the Workspace around us, so it can open the next step (weigh in and put in a box)
          if (window.parent !== window) {
            window.parent.postMessage(
              { type: 'xi:intake-saved', lot: d.master_lot_code, consignment: d.consignment_code ?? null, mode: item.deliveryMode ?? null },
              window.location.origin,
            );
          }
        } else if (res.status >= 500) {
          break; // server trouble: retry later
        } else {
          const d = await res.json().catch(() => ({}));
          const msg = typeof d.detail === 'string' ? d.detail : `Rejected (${res.status})`;
          await markIntakeFailed(item.localId, msg);
        }
      }
    } finally {
      setSyncing(false);
      loadRecords();
      loadSuppliers(); // refresh advance balances after deductions are booked
    }
  }, [loadRecords, loadSuppliers]);

  useEffect(() => {
    setOnline(navigator.onLine);
    const up = () => {
      setOnline(true);
      sync();
      loadSuppliers();
    };
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    loadRecords();
    loadSuppliers();
    if (navigator.onLine) sync();
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, [loadRecords, loadSuppliers, sync]);

  // Plots of the chosen farmer
  useEffect(() => {
    if (!farmer) return;
    const key = `xcc_plots_${farmer.id}`;
    setPlots(readCache<Plot[]>(key, []));
    setPlotId(null);
    fetch(`/api/procurement/suppliers/${farmer.id}/plots`)
      .then((res) => (res.ok ? res.json() : Promise.reject()))
      .then((list: Plot[]) => {
        setPlots(list);
        writeCache(key, list);
        if (list.length === 1) setPlotId(list[0].id);
      })
      .catch(() => {});
  }, [farmer]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return suppliers.slice(0, 8);
    return suppliers
      .filter(
        (s) =>
          s.full_name.toLowerCase().includes(q) ||
          s.phone_number.includes(q) ||
          s.supplier_code.toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [query, suppliers]);

  const canNext = [!!farmer, net > 0, isRed || moist.length >= MIN_MOISTURE_READINGS, !!signature && agreedRate > 0][step];

  // Pre-fill the rate this farmer got last time for this product (else the last rate used for the product).
  useEffect(() => {
    const own = farmer ? readCache<number | null>(farmerRateKey(farmer.id, variety), null) : null;
    const last = readCache<number | null>(rateKey(variety), null);
    const v = own ?? last;
    setRateInput(v ? String(v) : '');
    const pref = (farmer?.payment_method_pref || 'CASH').toUpperCase();
    setPayMethod((['CASH', 'ESEWA', 'KHALTI', 'BANK'].includes(pref) ? pref : 'CASH') as PayMethod);
    setPayRef('');
    setAdvInput('');
    setRateHint(own ? `Last agreed with ${farmer?.full_name.split(' ')[0]}: रु ${own}/kg` : last ? `Last rate used: रु ${last}/kg` : null);
    const dm = (farmer ? readCache<DeliveryMode | null>(`xcc_deliv_${farmer.id}`, null) : null) ?? readCache<DeliveryMode>('xcc_deliv_last', 'FARMER_TO_POINT');
    setDelivMode(embed === 'store' ? 'FARMER_TO_STORE' : dm);
    const tr = farmer ? readCache<{ carrier?: string; vehicleNo?: string; driverPhone?: string } | null>(`xcc_transport_${farmer.id}`, null) : null;
    setCarrier(tr?.carrier ?? '');
    setVehicleNo(tr?.vehicleNo ?? '');
    setDriverPhone(tr?.driverPhone ?? '');
    setArriveIn(0);
    if (embed === 'store') {
      setCarrier('Store desk');
      setVehicleNo('');
      setDriverPhone('');
    }
  }, [farmer, variety, embed]);
  // about 60 kg per sack until the operator changes it
  useEffect(() => {
    setSacks(Math.max(1, Math.ceil(net / 60)));
  }, [net]);

  function resetForNext() {
    setStep(0);
    setFarmer(null);
    setQuery('');
    setRegistering(false);
    setPlots([]);
    setPlotId(null);
    setGross(0);
    setTare(0);
    setMoist([]);
    setMoistInput('');
    setSignature(null);
    setSaved(null);
  }

  async function save() {
    if (!farmer) return;
    const now = new Date();
    const plot = plots.find((p) => p.id === plotId);
    const rec: IntakeRecord = {
      localId: `TAB-${now.getTime()}-${Math.floor(Math.random() * 100000)}`,
      supplierId: farmer.id,
      supplierCode: farmer.supplier_code,
      farmerName: farmer.full_name,
      farmerPhone: farmer.phone_number,
      plotId: plotId,
      plotRef: plot?.plot_label || 'No plot',
      rawVariety: variety,
      harvestTimestamp: new Date(now.getTime() - (isRed ? hours : 0) * 3600_000).toISOString(),
      intakeTimestamp: now.toISOString(),
      grossWeightKg: gross,
      tareWeightKg: tare,
      netWeightKg: net,
      brix: isRed ? brix : 0,
      floatersPct: isRed ? floaters : 0,
      defectPct: defects,
      moistureReadings: isRed ? undefined : moist,
      moisturePct: isRed ? undefined : moistAvg,
      baseRatePerKg: agreedRate,
      premiumPerKg: 0,
      grade: g.grade,
      ratePerKg: agreedRate,
      totalPayoutRs: payout,
      signaturePng: signature,
      paymentMethod: payMethod,
      paymentRef: payRef.trim() || undefined,
      advanceDeduction: advDeduct,
      handOverRs: handOver,
      deliveryMode: delivMode,
      sacks,
      transport:
        delivMode === 'FARMER_TO_STORE'
          ? {
              carrier: carrier.trim() || undefined,
              vehicleNo: vehicleNo.trim() || undefined,
              driverPhone: driverPhone.trim() || undefined,
              expectedAt: new Date(new Date(now).setHours(17, 0, 0, 0) + arriveIn * 86400_000).toISOString(),
            }
          : undefined,
      syncStatus: 'PENDING',
    };
    await saveOfflineIntake(rec);
    writeCache(farmerRateKey(farmer.id, variety), agreedRate);
    writeCache(`xcc_deliv_${farmer.id}`, delivMode);
    writeCache('xcc_deliv_last', delivMode);
    if (delivMode === 'FARMER_TO_STORE') writeCache(`xcc_transport_${farmer.id}`, { carrier: carrier.trim(), vehicleNo: vehicleNo.trim(), driverPhone: driverPhone.trim() });
    writeCache(rateKey(variety), agreedRate);
    setSaved(rec);
    await loadRecords();
    if (navigator.onLine) sync();
  }

  // ---------- render ----------

  return (
    <div ref={rootRef} className={`xi-stage min-h-screen ${apple ? 'apple-ui' : ''} ${glass ? 'ui-glass' : ''}`}>
    <div className={`mx-auto max-w-xl px-4 sm:px-6 ${glass ? 'pb-6 pt-2' : 'pb-16 pt-5'}`}>
      {/* Hero: brand, product and the tablet's status */}
      <div className="glass-night relative overflow-hidden rounded-3xl px-5 pb-5 pt-4">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/brand/ximalaya-mark.png"
        alt=""
        aria-hidden
        className="pointer-events-none absolute -bottom-8 -right-6 w-60 opacity-[0.18]"
      />
      <div className="relative flex flex-wrap items-center gap-2">
        <span
          className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-sm ${
            online ? 'xi-ok bg-leaf-soft text-leaf' : 'bg-honey-soft text-honey'
          }`}
        >
          <span className={`h-2 w-2 rounded-full ${online ? 'bg-leaf' : 'bg-honey'}`} />
          {online ? 'Online' : 'Offline – saving on this tablet'}
        </span>
        <button
          type="button"
          onClick={() => sync()}
          disabled={!online || syncing || (waiting === 0 && failed === 0)}
          className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm ${
            waiting > 0 ? 'border-honey/40 bg-honey-soft text-honey' : 'xi-ok border-white/20 bg-white/10 text-night-text'
          }`}
        >
          {syncing
            ? 'Uploading…'
            : waiting > 0
            ? `${waiting} waiting to upload`
            : 'All uploaded'}
        </button>
        {failed > 0 && (
          <span className="rounded-full bg-cherry-soft px-3 py-1.5 text-sm text-cherry">{failed} need attention</span>
        )}
        <button
          type="button"
          onClick={scale.isConnected ? scale.disconnect : scale.connect}
          className={`xi-scale ml-auto inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm ${
            scale.isConnected ? 'border-leaf/40 bg-leaf-soft text-leaf' : 'border-white/20 bg-white/10 text-night-text'
          }`}
        >
          <span className={`h-2 w-2 rounded-full ${scale.isConnected ? 'bg-leaf' : 'bg-night-muted'}`} />
          {scale.isConnected ? 'Scale connected' : 'Connect scale'}
        </button>
      </div>

      <div className={`relative mt-6 ${glass ? 'hidden' : ''}`}>
        <div className="text-[11px] uppercase tracking-[0.22em] text-night-muted">Ximalaya · {embed === 'store' ? 'Store desk' : 'Collection point'}</div>
        <h1 className="gold-text mt-1 font-display text-4xl">Field intake</h1>
        <p className="mt-1 text-sm text-night-text">{productLabel}</p>
      </div>
      </div>

      {/* Progress */}
      {!saved && (
        <ol className={`mt-4 grid gap-2 ${flow.length === 4 ? 'grid-cols-4' : 'grid-cols-3'}`} aria-label="Steps">
          {flow.map((panel, i) => (
            <li key={STEPS[panel]}>
              <button
                type="button"
                disabled={i > pos}
                onClick={() => setStep(panel)}
                className="w-full text-left"
                aria-current={i === pos ? 'step' : undefined}
              >
                <div className={`h-1.5 rounded-full ${i <= pos ? 'gold-fill' : 'bg-white/70'}`} />
                <div className={`mt-1.5 text-xs ${i === pos ? 'font-semibold text-ink' : 'text-muted'}`}>
                  {i + 1}. {STEPS[panel]}
                </div>
              </button>
            </li>
          ))}
        </ol>
      )}

      <div className="mt-6 space-y-4">
        {/* Saved confirmation */}
        {saved && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-leaf/30 bg-leaf-soft p-5">
              <div className="font-display text-2xl text-ink">Saved</div>
              <p className="mt-1 text-leaf">
                {saved.farmerName} · {saved.netWeightKg} kg · {rs(saved.totalPayoutRs)}
              </p>
              {saved.paymentMethod && (
                <p className="mt-2 font-display text-xl text-ink">
                  {saved.paymentMethod === 'LATER'
                    ? `Owed to farmer: ${rs(saved.handOverRs ?? saved.totalPayoutRs)}`
                    : `Hand over: ${rs(saved.handOverRs ?? saved.totalPayoutRs)} (${PAY_DONE[saved.paymentMethod].replace('Paid ', '')})`}
                  {(saved.advanceDeduction ?? 0) > 0 && (
                    <span className="block text-sm text-muted">{rs(saved.advanceDeduction!)} taken from the advance</span>
                  )}
                </p>
              )}
              {saved.deliveryMode && (
                <p className="mt-2 text-sm text-ink">
                  {saved.sacks ?? 0} sack{saved.sacks === 1 ? '' : 's'} ·{' '}
                  {embed === 'store'
                    ? 'at the store desk: the store receives it next'
                    : saved.deliveryMode === 'OPERATOR_PICKUP'
                    ? 'our operator takes them to the collection point'
                    : saved.deliveryMode === 'FARMER_TO_POINT'
                      ? 'the farmer brings them to the collection point'
                      : `the farmer sends them to the Central store${saved.transport?.carrier ? ` by ${saved.transport.carrier}` : ''}${saved.transport?.vehicleNo ? ` (${saved.transport.vehicleNo})` : ''}: write the lot code on each sack`}
                </p>
              )}
              <p className="xi-help mt-2 text-sm text-ink/70">
                {online
                  ? 'Uploading now. The lot code appears in the list below once the server accepts it.'
                  : 'Kept on this tablet. It uploads automatically when the internet is back.'}
              </p>
            </div>
            <BigButton className="w-full" onClick={resetForNext}>
              Next delivery
            </BigButton>
          </div>
        )}

        {/* Step 1: farmer */}
        {!saved && step === 0 && (
          <div className="space-y-4">
            {farmer ? (
              /* Chosen farmer: everyone else is hidden */
              <div className="glass rounded-2xl border-l-4 !border-l-gold p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs uppercase tracking-[0.12em] text-gold-deep">Farmer</div>
                    <div className="mt-1 text-lg font-semibold text-ink">{farmer.full_name}</div>
                    <div className="text-sm text-muted">
                      {farmer.phone_number} · {farmer.district} · {farmer.supplier_code}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setFarmer(null);
                      setPlots([]);
                      setPlotId(null);
                      setQuery('');
                    }}
                    className="glass min-h-11 rounded-xl px-4 text-sm font-medium text-ink"
                  >
                    Change
                  </button>
                </div>
              </div>
            ) : registering ? (
              <NewFarmerForm
                online={online}
                initialName={/^\d/.test(query) ? '' : query}
                initialPhone={/^\d/.test(query) ? query : ''}
                onCancel={() => setRegistering(false)}
                onCreated={(s) => {
                  const list = [...suppliers, s].sort((a, b) => a.full_name.localeCompare(b.full_name));
                  setSuppliers(list);
                  writeCache('xcc_suppliers', list);
                  setRegistering(false);
                  setFarmer(s);
                }}
              />
            ) : (
              <div className="glass rounded-2xl p-4">
                <label htmlFor="farmer-search" className={glass ? 'sr-only' : 'text-sm text-muted'}>
                  Find the farmer by name, phone or code
                </label>
                <input
                  id="farmer-search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={glass ? 'Name or phone' : 'e.g. Sita or 9847…'}
                  autoComplete="off"
                  className="mt-2 h-14 w-full rounded-xl border border-white/80 bg-white/70 px-4 text-lg text-ink focus:border-gold focus:outline-none"
                />
                {listNote && <p className="mt-2 text-sm text-honey">{listNote}</p>}
                {query.trim() !== '' && (
                  <ul className="mt-3 divide-y divide-line">
                    {matches.map((s) => (
                      <li key={s.id}>
                        <button
                          type="button"
                          onClick={() => setFarmer(s)}
                          className="block w-full rounded-xl px-3 py-3 text-left hover:bg-gold-soft/60"
                        >
                          <span className="block font-semibold text-ink">{s.full_name}</span>
                          <span className="block text-sm text-muted">
                            {s.phone_number} · {s.district} · {s.supplier_code}
                          </span>
                        </button>
                      </li>
                    ))}
                    {matches.length === 0 && (
                      <li className="px-3 py-3 text-sm text-muted">No registered farmer matches “{query}”.</li>
                    )}
                  </ul>
                )}
                {glass && query.trim() === '' && suppliers.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {suppliers.slice(-5).reverse().map((s) => (
                      <button key={s.id} type="button" onClick={() => setFarmer(s)} className="min-h-9 rounded-full border border-black/10 bg-white/80 px-3 text-sm text-ink">
                        {s.full_name}
                      </button>
                    ))}
                  </div>
                )}
                {query.trim() === '' && suppliers.length > 0 && (
                  <p className="xi-help mt-3 text-sm text-muted">{suppliers.length} farmers registered. Start typing to find one.</p>
                )}
                <button
                  type="button"
                  onClick={() => setRegistering(true)}
                  className="mt-3 min-h-12 w-full rounded-xl border border-dashed border-gold/60 bg-white/40 text-sm font-semibold text-gold-deep hover:bg-gold-soft/60"
                >
                  + Register a new farmer
                </button>
              </div>
            )}

            {farmer && (
              <div className="glass rounded-2xl p-4">
                <div className="text-sm text-muted">Plot</div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {plots.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setPlotId(p.id)}
                      className={`min-h-12 rounded-xl border px-4 text-sm ${
                        plotId === p.id ? 'border-gold bg-gold-soft font-semibold text-ink shadow-sm' : 'border-gold/25 bg-white/60 text-ink'
                      }`}
                    >
                      {p.plot_label}
                      {p.is_eudr_verified ? '' : ' · not verified'}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setPlotId(null)}
                    className={`min-h-12 rounded-xl border px-4 text-sm ${
                      plotId === null ? 'border-gold bg-gold-soft font-semibold text-ink shadow-sm' : 'border-gold/25 bg-white/60 text-muted'
                    }`}
                  >
                    No plot / not sure
                  </button>
                </div>

                <div className="mt-4 text-sm text-muted">What is delivered</div>
                <div className="mt-3 flex flex-wrap justify-around gap-3">
                  {VARIETIES.map((v) => {
                    const on = variety === v.value;
                    const th = PRODUCT_THEME[v.value];
                    return (
                      <button
                        key={v.value}
                        type="button"
                        onClick={() => {
                          // green bean is bought through Procurement, not field intake
                          if (v.value === 'GREEN_BEANS') {
                            if (embed && window.parent !== window) window.parent.postMessage({ type: 'xi:open-green' }, window.location.origin);
                            else window.location.href = '/procurement';
                            return;
                          }
                          setVariety(v.value);
                        }}
                        aria-pressed={on}
                        aria-label={v.label}
                        title={v.label}
                        className={`group relative h-20 w-20 shrink-0 rounded-full p-1 transition-all duration-200 sm:h-24 sm:w-24 ${
                          on ? 'scale-105' : 'hover:scale-105'
                        }`}
                        style={{
                          // white bezel like a lens; gold + product colour ring when chosen
                          background: 'linear-gradient(145deg, #ffffff 0%, #e9e4dc 100%)',
                          boxShadow: on
                            ? `0 0 0 3px ${th?.ring ?? '#d49c3d'}, 0 0 0 6px #d49c3d, 0 12px 24px -8px rgba(110,74,16,0.55)`
                            : '0 6px 16px -6px rgba(60,40,10,0.45), inset 0 1px 0 #fff',
                        }}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={PRODUCT_IMG[v.value]}
                          alt=""
                          className={`h-full w-full rounded-full object-cover transition ${on ? '' : 'saturate-[0.85] group-hover:saturate-100'}`}
                        />
                        {/* glass sheen */}
                        <span className="pointer-events-none absolute inset-1 rounded-full bg-gradient-to-b from-white/35 via-transparent to-transparent" />
                        {/* name: only on hover / keyboard focus */}
                        <span className="pointer-events-none absolute inset-x-0 bottom-2 mx-auto w-max max-w-[110%] rounded-full border border-white/70 bg-white/80 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-ink opacity-0 shadow-sm backdrop-blur transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100">
                          {v.label}
                        </span>
                        {on && (
                          <span className="absolute -right-0.5 -top-0.5 grid h-6 w-6 place-items-center rounded-full bg-gold text-xs font-bold text-ink shadow ring-2 ring-white">
                            ✓
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-2 text-center text-sm font-semibold text-ink">
                  {VARIETIES.find((v) => v.value === variety)?.label}
                </p>
              </div>
            )}
          </div>
        )}

        {/* Step 2: weigh */}
        {!saved && step === 1 && (
          <div className="space-y-4">
            {/* scale: a slim bar; the big reading shows only while a scale is connected */}
            <div className="glass-night rounded-2xl px-4 py-3">
              <div className="flex items-center gap-3">
                <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${scale.isConnected ? (scale.isStable ? 'bg-leaf' : 'bg-honey') : 'bg-night-muted/50'}`} />
                <span className="min-w-0 flex-1 truncate text-sm text-night-text">
                  {scale.isConnected ? (scale.isStable ? 'Scale · stable' : 'Scale · settling…') : (
                    <>
                      No scale<span className="hidden sm:inline">: type the weights below</span>
                    </>
                  )}
                </span>
                {scale.isConnected ? (
                  <span className="tabular font-display text-3xl">
                    <span className="gold-text">{scale.liveWeight !== null ? scale.liveWeight.toFixed(2) : '—'}</span>
                    <span className="ml-1 text-base text-night-muted">kg</span>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={scale.connect}
                    className="min-h-10 shrink-0 rounded-xl border border-gold/50 px-3 text-sm font-semibold text-gold-bright active:bg-white/10"
                  >
                    Connect scale
                  </button>
                )}
              </div>
              {scale.isConnected && (
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={scale.liveWeight === null}
                    onClick={() => scale.liveWeight !== null && setGross(r(scale.liveWeight, 3))}
                    className="gold-fill min-h-11 rounded-xl text-sm font-semibold disabled:opacity-40"
                  >
                    {isRed ? 'Use as full crate' : 'Use as full bags'}
                  </button>
                  <button
                    type="button"
                    disabled={scale.liveWeight === null}
                    onClick={() => scale.liveWeight !== null && setTare(r(scale.liveWeight, 3))}
                    className="min-h-11 rounded-xl border border-white/25 text-sm text-night-text disabled:opacity-40"
                  >
                    {isRed ? 'Use as empty crate' : 'Use as empty bags'}
                  </button>
                </div>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <Stepper label={isRed ? 'Full crate (gross)' : 'Full bags (gross)'} value={gross} onChange={setGross} step={0.5} unit="kg" decimals={3} />
              <Stepper label={isRed ? 'Empty crate (tare)' : 'Empty bags (tare)'} value={tare} onChange={setTare} step={0.5} unit="kg" decimals={3} />
            </div>

            <div className="glass-night flex items-baseline justify-between rounded-2xl px-5 py-4">
              <span className="text-night-text">Net {productLabel.toLowerCase()}</span>
              <span className="tabular gold-text font-display text-3xl">{net.toLocaleString('en-IN', { minimumFractionDigits: 1, maximumFractionDigits: 3 })} kg</span>
            </div>
            {gross > 0 && tare >= gross && (
              <p className="text-sm text-cherry">The empty crate weighs as much as the full one. Check the readings.</p>
            )}
          </div>
        )}

        {/* Step 3: quality */}
        {!saved && step === 2 && isRed && (
          <div className="space-y-4">
            <div className="glass rounded-2xl p-4">
              <div className="text-sm text-muted">Hours since picking</div>
              <div className="mt-2 grid grid-cols-5 gap-2">
                {HOUR_CHOICES.map((h) => (
                  <button
                    key={h}
                    type="button"
                    onClick={() => setHours(h)}
                    className={`min-h-12 rounded-xl border text-base ${
                      hours === h
                        ? h > PULP_DEADLINE_HOURS
                          ? 'border-cherry bg-cherry-soft font-semibold text-cherry'
                          : 'border-gold bg-gold-soft font-semibold text-ink shadow-sm'
                        : 'border-gold/25 bg-white/60 text-ink'
                    }`}
                  >
                    {h > PULP_DEADLINE_HOURS ? `${h}h+` : `${h}h`}
                  </button>
                ))}
              </div>
              {hours > PULP_DEADLINE_HOURS && (
                <p className="mt-2 text-sm text-cherry">
                  Over {PULP_DEADLINE_HOURS} hours: cannot be Grade A and goes to commercial processing.
                </p>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <Stepper label="Brix" value={brix} onChange={setBrix} step={0.5} unit="°Bx" decimals={1} />
              <Stepper label="Floaters" value={floaters} onChange={setFloaters} step={0.5} unit="%" decimals={2} />
              <Stepper label="Defects" value={defects} onChange={setDefects} step={0.5} unit="%" decimals={2} />
            </div>

            <div className={`flex items-center justify-between rounded-2xl border px-5 py-4 ${GRADE_STYLE[g.grade]}`}>
              <div>
                <div className="font-display text-2xl">{GRADE_LABEL[g.grade]}</div>
                <div className="text-sm opacity-80">{g.reason}</div>
              </div>
              <div className="xi-help text-right text-xs opacity-80">Quality record</div>
            </div>
            <div className="xi-help flex items-center gap-2 text-xs text-muted">
              How the grade is set
              <Hint label="How the grade is set">
                Grade A: Brix 18 or more, floaters 5% or less, defects 3% or less, within {PULP_DEADLINE_HOURS} hours. Grade B: Brix 15+,
                floaters up to 12%. Otherwise Grade C. The grade is recorded for quality; the price is the rate agreed with the farmer on
                the next step.
              </Hint>
            </div>
          </div>
        )}

        {/* Step 3 (dry cherry, parchment, green bean): moisture + defects */}
        {!saved && step === 2 && !isRed && (
          <div className="space-y-4">
            <div className="glass rounded-2xl p-4">
              <div className="flex items-baseline justify-between">
                <div className="flex items-center gap-2 text-sm text-muted">
                  Moisture readings (M1 meter)
                  <Hint label="How to take readings">Take each reading from a different bag or spot in the lot.</Hint>
                </div>
                <div className="text-xs text-muted">
                  {moist.length} taken<span className="xi-help"> · min {MIN_MOISTURE_READINGS}, 5 recommended</span>
                </div>
              </div>
              <div className="mt-3 flex gap-2">
                <input
                  inputMode="decimal"
                  value={moistInput}
                  onChange={(e) => setMoistInput(e.target.value.replace(/[^0-9.]/g, ''))}
                  onKeyDown={(e) => e.key === 'Enter' && addMoisture()}
                  placeholder="e.g. 11.8"
                  className="tabular h-14 w-full min-w-0 rounded-xl border border-white/80 bg-white/70 px-4 font-display text-2xl text-ink focus:border-gold focus:outline-none"
                />
                <BigButton onClick={addMoisture} disabled={!moistInput} className="shrink-0 px-6">
                  Add
                </BigButton>
              </div>
              {moist.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {moist.map((m, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => setMoist(moist.filter((_, j) => j !== i))}
                      className="tabular min-h-10 rounded-full border border-white/80 bg-white/70 px-3 text-sm text-ink"
                      aria-label={`Remove reading ${m}%`}
                    >
                      {m}% <span className="text-muted">×</span>
                    </button>
                  ))}
                </div>
              )}
              <div className="mt-3 flex items-baseline justify-between border-t border-gold/25 pt-3">
                <span className="text-sm text-muted">Average moisture</span>
                <span className="tabular font-display text-3xl text-ink">{moist.length ? `${moistAvg}%` : '–'}</span>
              </div>
            </div>

            <Stepper label="Defects & foreign matter" value={defects} onChange={setDefects} step={0.5} unit="%" decimals={2} />

            {moist.length >= MIN_MOISTURE_READINGS ? (
              <div className={`flex items-center justify-between rounded-2xl border px-5 py-4 ${GRADE_STYLE[g.grade]}`}>
                <div>
                  <div className="font-display text-2xl">{GRADE_LABEL[g.grade]}</div>
                  <div className="text-sm opacity-80">{g.reason}</div>
                </div>
                <div className="xi-help text-right text-xs opacity-80">Quality record</div>
              </div>
            ) : (
              <p className="glass rounded-2xl px-5 py-4 text-sm text-muted">
                Add at least {MIN_MOISTURE_READINGS} moisture readings to see the grade.
              </p>
            )}
            {DRY_RULES[variety] && (
              <div className="xi-help flex items-center gap-2 text-xs text-muted">
                How the grade is set
                <Hint label="How the grade is set">
                Grade A: moisture {DRY_RULES[variety].moistA[0]}–{DRY_RULES[variety].moistA[1]}%, defects{' '}
                {DRY_RULES[variety].defectA}% or less. Grade B: moisture {DRY_RULES[variety].moistB[0]}–
                {DRY_RULES[variety].moistB[1]}%, defects up to {DRY_RULES[variety].defectB}%. Otherwise Grade C. The grade is
                recorded for quality; the price is the rate agreed with the farmer on the next step.
                </Hint>
              </div>
            )}
          </div>
        )}

        {/* Step 4: confirm & sign */}
        {!saved && step === 3 && farmer && (
          <div className="space-y-4">
            <div className="glass rounded-2xl p-5">
              <div className="font-semibold text-ink">{farmer.full_name}</div>
              <div className="text-sm text-muted">
                {plots.find((p) => p.id === plotId)?.plot_label || 'No plot'} ·{' '}
                {VARIETIES.find((v) => v.value === variety)?.label}
              </div>
              <dl className="mt-4 space-y-2 text-sm">
                <div className="flex justify-between">
                  <dt className="text-muted">Net weight</dt>
                  <dd className="tabular text-ink">
                    {net.toFixed(1)} kg <span className="text-muted">({gross} − {tare})</span>
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted">Quality</dt>
                  <dd className="text-ink">
                    {isRed
                      ? `${GRADE_LABEL[g.grade]} · Brix ${brix} · ${hours}h`
                      : `${GRADE_LABEL[g.grade]} · moisture ${moistAvg}% · defects ${defects}%`}
                  </dd>
                </div>
              </dl>
              {/* Agreed rate: bargained with the farmer / collector at the field */}
              <label className="mt-4 block rounded-2xl border border-gold/40 bg-white/70 p-4">
                <span className="flex items-baseline justify-between">
                  <span className="text-sm font-semibold text-ink">Agreed rate</span>
                  <span className="text-xs text-muted">रु per kg {productLabel.toLowerCase()}</span>
                </span>
                <span className="mt-2 flex items-center gap-2">
                  <span className="font-display text-3xl text-muted">रु</span>
                  <input
                    inputMode="decimal"
                    value={rateInput}
                    onChange={(e) => setRateInput(e.target.value.replace(/[^0-9.]/g, ''))}
                    placeholder="0"
                    aria-label="Agreed rate in rupees per kg"
                    className="tabular h-16 w-full min-w-0 rounded-xl border border-white/80 bg-white px-4 font-display text-4xl text-ink focus:border-gold focus:outline-none"
                  />
                  <span className="text-lg text-muted">/kg</span>
                </span>
                <span className="xi-help mt-2 block text-xs text-muted">
                  {agreedRate > 0 ? rateHint ?? 'Rate agreed with the farmer at the field.' : 'Enter the rate you agreed with the farmer.'}
                </span>
                {(() => {
                  const b = board.find((x) => x.product === variety);
                  if (!b) return null;
                  const out = agreedRate > 0 && (agreedRate < b.min || agreedRate > b.max);
                  return (
                    <span className={`mt-1 block rounded-lg px-2 py-1 text-xs ${out ? 'bg-honey-soft font-semibold text-honey' : 'text-muted'}`}>
                      Price board today: रु {b.min}–{b.max}/kg
                      {out ? (agreedRate > b.max ? ' — this rate is above the board. Check before saving.' : ' — this rate is below the board.') : ''}
                    </span>
                  );
                })()}
              </label>
              <div className="mt-4 flex items-baseline justify-between border-t border-gold/25 pt-4">
                <span className="text-ink">Delivery value</span>
                <span className="tabular font-display text-2xl text-ink">{rs(payout)}</span>
              </div>

              {/* How the sacks reach us */}
              <div className="mt-4 rounded-2xl border border-gold/40 bg-white/70 p-4">
                <div className="flex items-center gap-2 text-sm font-semibold text-ink">
                  Getting the sacks to us
                  <Hint label="What happens next">
                    Collection point: the delivery waits there until a truck takes it. Sent to the store: the store sees it on the Delivery
                    schedule as on its way, and puts it in a store place when it arrives.
                  </Hint>
                </div>
                {embed === 'store' && (
                  <p className="xi-help mt-2 rounded-xl bg-gold-soft px-3 py-2 text-sm text-ink">
                    The farmer is here at the store desk. After saving, weigh it in and put it in a box: the Workspace opens that step next.
                  </p>
                )}
                <div className={`mt-2 grid gap-2 sm:grid-cols-3 ${embed === 'store' ? 'hidden' : ''}`}>
                  {DELIVERY_MODES.map((m) => (
                    <button
                      key={m.value}
                      type="button"
                      onClick={() => setDelivMode(m.value)}
                      aria-pressed={delivMode === m.value}
                      className={`min-h-14 rounded-xl border px-3 py-2 text-left text-sm ${
                        delivMode === m.value ? 'border-gold bg-gold-soft font-semibold text-ink shadow-sm' : 'border-gold/25 bg-white/60 text-ink'
                      }`}
                    >
                      <span className="block">{m.label}</span>
                      <span className="xi-help block text-xs font-normal text-muted">{m.hint}</span>
                    </button>
                  ))}
                </div>
                <div className="mt-3 flex items-center gap-3">
                  <span className="text-sm text-muted">Sacks</span>
                  <button type="button" onClick={() => setSacks(Math.max(0, sacks - 1))} className="h-11 w-11 rounded-xl border border-gold/30 bg-white text-xl">
                    −
                  </button>
                  <span className="tabular w-10 text-center font-display text-2xl text-ink">{sacks}</span>
                  <button type="button" onClick={() => setSacks(Math.min(1000, sacks + 1))} className="h-11 w-11 rounded-xl border border-gold/30 bg-white text-xl">
                    +
                  </button>
                </div>
                {delivMode === 'FARMER_TO_STORE' && embed !== 'store' && (
                  <div className="mt-3 grid gap-2 sm:grid-cols-3">
                    <label className="text-xs text-muted">
                      Bus / jeep
                      <input value={carrier} onChange={(e) => setCarrier(e.target.value.slice(0, 80))} placeholder="e.g. Sajha bus" className="mt-1 h-12 w-full rounded-xl border border-gold/25 bg-white px-3 text-base text-ink focus:border-gold focus:outline-none" />
                    </label>
                    <label className="text-xs text-muted">
                      Vehicle no.
                      <input value={vehicleNo} onChange={(e) => setVehicleNo(e.target.value.slice(0, 32))} placeholder="Lu 1 Kha 2233" className="mt-1 h-12 w-full rounded-xl border border-gold/25 bg-white px-3 text-base text-ink focus:border-gold focus:outline-none" />
                    </label>
                    <label className="text-xs text-muted">
                      Driver / conductor phone
                      <input inputMode="tel" value={driverPhone} onChange={(e) => setDriverPhone(e.target.value.replace(/\D/g, '').slice(0, 10))} className="mt-1 h-12 w-full rounded-xl border border-gold/25 bg-white px-3 text-base text-ink focus:border-gold focus:outline-none" />
                    </label>
                    <div className="sm:col-span-3">
                      <span className="text-xs text-muted">Reaches the Central store</span>
                      <div className="mt-1 flex gap-2">
                        {['Today', 'Tomorrow', 'In 2 days'].map((l, i) => (
                          <button
                            key={l}
                            type="button"
                            onClick={() => setArriveIn(i)}
                            aria-pressed={arriveIn === i}
                            className={`min-h-10 rounded-full border px-4 text-sm ${arriveIn === i ? 'border-gold bg-gold-soft font-semibold' : 'border-gold/25 bg-white/60'}`}
                          >
                            {l}
                          </button>
                        ))}
                      </div>
                    </div>

                  </div>
                )}
              </div>

              {/* Payment: how this delivery is settled at the field */}
              <div className="mt-4 rounded-2xl border border-gold/40 bg-white/70 p-4">
                <div className="text-sm font-semibold text-ink">Payment</div>
                <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-5">
                  {PAY_METHODS.map((m) => (
                    <button
                      key={m.value}
                      type="button"
                      onClick={() => setPayMethod(m.value)}
                      aria-pressed={payMethod === m.value}
                      className={`min-h-11 rounded-xl border px-2 text-sm ${
                        payMethod === m.value ? 'border-gold bg-gold-soft font-semibold text-ink shadow-sm' : 'border-gold/25 bg-white/60 text-ink'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                {(payMethod === 'ESEWA' || payMethod === 'KHALTI' || payMethod === 'BANK') && (
                  <input
                    value={payRef}
                    onChange={(e) => setPayRef(e.target.value.slice(0, 64))}
                    placeholder="Transaction ID (optional, can be added later)"
                    className="mt-3 h-12 w-full rounded-xl border border-white/80 bg-white px-4 text-ink focus:border-gold focus:outline-none"
                  />
                )}

                {advanceAvail > 0 && (
                  <div className="mt-3 rounded-xl bg-honey-soft/70 p-3">
                    <div className="flex items-baseline justify-between text-sm">
                      <span className="text-ink">Advance outstanding</span>
                      <span className="tabular font-semibold text-ink">{rs(advanceAvail)}</span>
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <span className="whitespace-nowrap text-sm text-muted">Deduct रु</span>
                      <input
                        inputMode="decimal"
                        value={advInput}
                        onChange={(e) => setAdvInput(e.target.value.replace(/[^0-9.]/g, ''))}
                        placeholder="0"
                        aria-label="Amount to deduct from the advance"
                        className="tabular h-11 w-full min-w-0 rounded-xl border border-white/80 bg-white px-3 text-right text-ink focus:border-gold focus:outline-none"
                      />
                      <button type="button" onClick={() => setAdvInput('')} className="min-h-11 rounded-xl border border-gold/25 bg-white/70 px-3 text-sm text-ink">
                        None
                      </button>
                      <button
                        type="button"
                        onClick={() => setAdvInput(String(Math.min(advanceAvail, payout)))}
                        className="min-h-11 rounded-xl border border-gold/25 bg-white/70 px-3 text-sm text-ink"
                      >
                        All
                      </button>
                    </div>
                  </div>
                )}

                <dl className="mt-3 space-y-1 text-sm">
                  {advDeduct > 0 && (
                    <div className="flex justify-between">
                      <dt className="text-muted">From the advance</dt>
                      <dd className="tabular text-ink">− {rs(advDeduct)}</dd>
                    </div>
                  )}
                </dl>
                <div className="mt-2 flex items-baseline justify-between border-t border-gold/25 pt-3">
                  <span className="text-ink">{payMethod === 'LATER' ? 'Owed to the farmer' : 'Hand over now'}</span>
                  <span className="tabular font-display text-4xl text-gold-deep">{rs(handOver)}</span>
                </div>
              </div>
            </div>
            <SignatureField onChange={setSignature} />
          </div>
        )}

        {/* Navigation (hidden while the new-farmer form is open) */}
        {!saved && !(step === 0 && registering && !farmer) && (
          <div className="flex gap-2 pt-2">
            {step > 0 && (
              <BigButton tone="quiet" onClick={() => setStep(flow[pos - 1])} className="flex-1">
                Back
              </BigButton>
            )}
            {step < 3 ? (
              <BigButton disabled={!canNext} onClick={() => setStep(flow[pos + 1])} className="flex-[2]">
                Next: {STEPS[flow[pos + 1]]}
              </BigButton>
            ) : (
              <BigButton disabled={!canNext} onClick={save} className="flex-[2]">
                Save delivery
              </BigButton>
            )}
          </div>
        )}
      </div>

      {/* Only deliveries the server refused stay visible, so they can be fixed and sent again. */}
      {records.some((x) => x.syncStatus === 'FAILED') && (
        <section className="mt-8 space-y-2">
          {records
            .filter((x) => x.syncStatus === 'FAILED')
            .map((x) => (
              <div key={x.localId} className="flex items-center justify-between gap-3 rounded-2xl border border-cherry/30 bg-cherry-soft px-4 py-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-cherry">
                    Not accepted: {x.farmerName} · {x.netWeightKg} kg
                  </div>
                  <div className="text-xs text-cherry">{x.errorMessage}</div>
                </div>
                {x.supplierId && (
                  <button
                    type="button"
                    className="min-h-10 shrink-0 rounded-xl border border-cherry/30 bg-white px-3 text-sm font-semibold text-cherry"
                    onClick={async () => {
                      await markIntakeForRetry(x.localId);
                      await loadRecords();
                      sync();
                    }}
                  >
                    Retry
                  </button>
                )}
              </div>
            ))}
        </section>
      )}
    </div>
    </div>
  );
}
