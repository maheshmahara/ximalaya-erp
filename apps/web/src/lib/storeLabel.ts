import { qrSvg } from './qr';

const PRODUCT_LABEL: Record<string, string> = {
  RED_CHERRY: 'Red cherry',
  DRY_CHERRY: 'Dry cherry',
  PARCHMENT: 'Parchment',
  GREEN_BEANS: 'Green bean',
  ROASTED_BEANS: 'Roasted coffee',
};

export interface LabelBatch {
  code: string;
  product: string;
  kind: 'MIXED' | 'MICRO';
  kg: number;
  created_at: string;
  position?: string | null;
  bag_count?: number | null;
  farmers?: number;
  last_moisture_pct?: number | null;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Print a 100 × 60 mm batch label with a QR code the store tablet can scan. One label per bag if bags > 1. */
export function printBatchLabels(b: LabelBatch, copies = Math.max(1, b.bag_count ?? 1)) {
  const w = window.open('', '_blank', 'width=700,height=800');
  if (!w) return;
  const date = new Date(b.created_at).toLocaleDateString('en-GB', { timeZone: 'Asia/Kathmandu', day: 'numeric', month: 'short', year: 'numeric' });
  const one = (i: number) => `
    <div class="label">
      <div class="qr">${qrSvg(b.code)}</div>
      <div class="info">
        <img src="${window.location.origin}/brand/ximalaya-logo.png" class="logo" alt="Ximalaya">
        <div class="code">${esc(b.code)}</div>
        <div class="prod">${esc(PRODUCT_LABEL[b.product] ?? b.product)}${b.kind === 'MICRO' ? ' · micro-lot' : ''}</div>
        <div class="meta">${b.kg.toLocaleString('en-IN', { maximumFractionDigits: 1 })} kg in batch · ${esc(date)}</div>
        <div class="meta">${b.position ? `Position ${esc(b.position)} · ` : ''}${copies > 1 ? `Bag ${i + 1} of ${copies}` : ''}</div>
        ${b.last_moisture_pct != null ? `<div class="meta">Moisture ${b.last_moisture_pct}%</div>` : ''}
      </div>
    </div>`;
  w.document.write(`<!doctype html><html><head><title>${esc(b.code)} labels</title><style>
    @page { size: 100mm 60mm; margin: 0 }
    body { margin: 0; font: 12px system-ui, sans-serif; color: #1e1d21 }
    .label { width: 100mm; height: 60mm; box-sizing: border-box; padding: 4mm; display: flex; gap: 4mm; page-break-after: always; }
    .qr { width: 40mm; height: 40mm; flex: none; margin-top: 4mm }
    .qr svg { width: 100%; height: 100% }
    .info { display: flex; flex-direction: column; gap: 1.2mm; min-width: 0 }
    .logo { height: 9mm; width: auto; background: #1e1d21; padding: 1mm 2mm; border-radius: 1.5mm; align-self: flex-start }
    .code { font: 700 15px ui-monospace, monospace; margin-top: 1mm }
    .prod { font: 600 14px Georgia, serif }
    .meta { color: #555 }
    @media screen { body { background: #ddd } .label { background: #fff; margin: 8px auto; box-shadow: 0 1px 4px #0003 } }
  </style></head><body>${Array.from({ length: Math.min(copies, 200) }, (_, i) => one(i)).join('')}
  <script>window.onload = () => setTimeout(() => window.print(), 300)</script></body></html>`);
  w.document.close();
}
