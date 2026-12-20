import { qrSvg } from './qr';

/** What the bag label shows: GET /api/procurement/packing/packs/{code}. */
export interface PackLabel {
  code: string;
  product: string;
  grams: number;
  kind: 'BAG' | 'DRIP';
  grind_label: string;
  roasted_on: string;
  best_before: string;
  name: string;
  level: string | null;
  score: number | null;
  notes: string[];
  screen: string | null;
  process: string | null;
  districts: string[];
  altitude: [number, number] | null;
  micro_lot: boolean;
  farmers: { name: string }[];
  farmers_total: number;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const d = (s: string) => new Date(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const weight = (p: PackLabel) => (p.kind === 'DRIP' ? '10 × 12 g drip bags (120 g)' : p.grams >= 1000 ? `${p.grams / 1000} kg` : `${p.grams} g`);

/** 70 × 100 mm bag labels, one per bag; the QR opens the coffee's story. */
export function printPackLabels(p: PackLabel, copies: number) {
  const w = window.open('', '_blank', 'width=760,height=900');
  if (!w) return;
  const origin = window.location.origin;
  const qr = qrSvg(`${origin}/p/${p.code}`);
  const alt = p.altitude ? (p.altitude[0] === p.altitude[1] ? `${p.altitude[0].toLocaleString('en-IN')} m` : `${p.altitude[0].toLocaleString('en-IN')}–${p.altitude[1].toLocaleString('en-IN')} m`) : '';
  const grown =
    p.farmers.length > 0
      ? `Grown by ${esc(p.farmers.map((f) => f.name).slice(0, 2).join(' & '))}${p.farmers_total > Math.min(2, p.farmers.length) ? ` and ${p.farmers_total - Math.min(2, p.farmers.length)} more` : ''}`
      : p.farmers_total > 1
        ? `Grown by ${p.farmers_total} smallholder farmers`
        : '';
  const facts = [
    ['Altitude', alt],
    ['Process', p.process ?? ''],
    ['Roast', p.level ?? ''],
    ['Bean', p.screen ?? ''],
  ].filter(([, v]) => v);
  const one = () => `
  <div class="label">
    <div class="top"><img src="${origin}/brand/ximalaya-logo.png" alt="Ximalaya"></div>
    <div class="name">${esc(p.name)}</div>
    <div class="origin">Nepal · ${esc(p.districts.join(', '))}${p.micro_lot ? ' · micro-lot' : ''}</div>
    ${p.notes.length ? `<div class="notes">${p.notes.map(esc).join(' · ')}</div>` : ''}
    ${p.score != null ? `<div class="score"><b>${p.score.toFixed(2)}</b> SCA cupping score</div>` : ''}
    <table class="facts">${facts.map(([k, v]) => `<tr><td>${k}</td><td>${esc(v)}</td></tr>`).join('')}</table>
    ${grown ? `<div class="grown">${grown}</div>` : ''}
    <div class="weight">${weight(p)} · ${esc(p.kind === 'DRIP' ? 'Ground for filter' : p.grind_label)}</div>
    <div class="bottom">
      <div class="dates">Roasted ${d(p.roasted_on)}<br>Best before ${d(p.best_before)}<br><span class="lot">Lot ${esc(p.code)}</span><br><span class="small">Product of Nepal · Ximalaya Coffee</span></div>
      <div class="qr">${qr}<div class="small">Scan for its story</div></div>
    </div>
  </div>`;
  w.document.write(`<!doctype html><html><head><title>${esc(p.code)} labels</title><style>
    @page { size: 70mm 100mm; margin: 0 }
    * { box-sizing: border-box }
    body { margin: 0; font-family: Georgia, 'Times New Roman', serif; color: #1e1d21 }
    .label { width: 70mm; height: 100mm; padding: 4.5mm 5mm; page-break-after: always; display: flex; flex-direction: column; overflow: hidden }
    .top img { height: 9mm }
    .name { font-size: 15pt; font-weight: bold; margin-top: 1.5mm; line-height: 1.1 }
    .origin { font-family: Arial, sans-serif; font-size: 7.5pt; color: #6f6a63; margin-top: .6mm; letter-spacing: .02em }
    .notes { font-style: italic; font-size: 9.5pt; margin-top: 2mm; color: #8a5d14 }
    .score { font-family: Arial, sans-serif; font-size: 7.5pt; margin-top: 1.5mm } .score b { font-size: 11pt }
    .facts { font-family: Arial, sans-serif; font-size: 7.5pt; margin-top: 2mm; border-collapse: collapse; width: 100% }
    .facts td { padding: .4mm 0; border-top: .2mm solid #e7e2d9 } .facts td:first-child { color: #6f6a63; width: 17mm }
    .grown { font-family: Arial, sans-serif; font-size: 7pt; margin-top: 1.5mm }
    .weight { font-family: Arial, sans-serif; font-size: 9pt; font-weight: bold; margin-top: 2mm }
    .bottom { margin-top: auto; display: flex; justify-content: space-between; align-items: flex-end; gap: 2mm }
    .dates { font-family: Arial, sans-serif; font-size: 7pt; line-height: 1.35 } .lot { font-family: monospace }
    .qr { width: 19mm; text-align: center } .qr svg { width: 19mm; height: 19mm }
    .small { font-family: Arial, sans-serif; font-size: 5.5pt; color: #6f6a63 }
  </style></head><body>${Array.from({ length: Math.max(1, copies) }, one).join('')}
  <script>window.onload=()=>{setTimeout(()=>window.print(),300)}</script></body></html>`);
  w.document.close();
}
