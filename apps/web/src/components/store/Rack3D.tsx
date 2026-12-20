'use client';

/**
 * A Ximalaya rack structure, drawn the way the store team sketches it: a front of 3 shelves x 2
 * boxes with an angled side panel of 3 boxes on each side — 12 boxes, gold dotted lines on
 * charcoal. Each box is its own store position (RAC-01..RAC-12, 240 kg), numbered left to right,
 * bottom up: left 01-03, front A 04-06, front B 07-09, right 10-12.
 * Bags sit in each box in their product colour, and each box shows how full it is.
 */
import { PRODUCT_COLOR } from './colors';

export type RackFace = 'LEFT' | 'FRONT_A' | 'FRONT_B' | 'RIGHT';
export interface RackBox {
  id: string;
  code: string;
  face: RackFace;
  level: number; // 1 = bottom shelf
  kg: number;
  capacity: number;
  products: { product: string; kg: number }[];
  flag?: string | null;
  active?: boolean;
}

/** A sack: rounded body, gathered neck, tie. */
function Sack({ x, y, w, h, color }: { x: number; y: number; w: number; h: number; color: string }) {
  const neck = w * 0.34;
  return (
    <g>
      <path
        d={`M${x + w / 2 - neck / 2},${y + h * 0.2}
            C${x + w * 0.05},${y + h * 0.3} ${x - w * 0.04},${y + h * 0.95} ${x + w * 0.18},${y + h}
            L${x + w * 0.82},${y + h}
            C${x + w * 1.04},${y + h * 0.95} ${x + w * 0.95},${y + h * 0.3} ${x + w / 2 + neck / 2},${y + h * 0.2} Z`}
        fill={color}
        stroke="rgba(0,0,0,0.35)"
        strokeWidth={0.8}
      />
      <path
        d={`M${x + w / 2 - neck / 2},${y + h * 0.2} L${x + w / 2 - neck * 0.3},${y} L${x + w / 2 + neck * 0.3},${y} L${x + w / 2 + neck / 2},${y + h * 0.2} Z`}
        fill={color}
        stroke="rgba(0,0,0,0.35)"
        strokeWidth={0.8}
      />
      <rect x={x + w / 2 - neck * 0.55} y={y + h * 0.17} width={neck * 1.1} height={h * 0.07} rx={1} fill="#efc45f" opacity={0.9} />
      <ellipse cx={x + w * 0.35} cy={y + h * 0.55} rx={w * 0.12} ry={h * 0.18} fill="#fff" opacity={0.18} />
    </g>
  );
}

/** Up to `max` sack colours for a box, in proportion to its products. */
function sackColors(b: RackBox, max: number) {
  if (b.kg <= 0) return [];
  const n = Math.max(1, Math.min(max, Math.round((b.kg / (b.capacity || 240)) * max)));
  const out: string[] = [];
  let acc = 0;
  b.products.forEach((p) => {
    acc += p.kg;
    while (out.length < Math.round((acc / b.kg) * n)) out.push(PRODUCT_COLOR[p.product] ?? '#aaa');
  });
  while (out.length < n) out.push(PRODUCT_COLOR[b.products[b.products.length - 1]?.product] ?? '#aaa');
  return out;
}

const FLAG_FILL: Record<string, string> = { REDRY: '#e46a5e', WATCH: '#e08a3c', DUE: '#8f8a82' };

export default function Rack3D({
  title,
  boxes,
  levels = 3,
  selectedId,
  onBox,
  dimIds,
}: {
  title?: string;
  boxes: RackBox[];
  levels?: number;
  selectedId?: string | null;
  onBox?: (b: RackBox) => void;
  dimIds?: Set<string>;
}) {
  // geometry (viewBox 400 x 250), proportions follow the sketch
  const FX0 = 128, FX1 = 292, FY0 = 24, FY1 = 186;
  const LX = 18, RX = 382;
  const ly = (y: number) => 52 + (y - FY0) * 1.08; // left panel runs lower
  const ry = (y: number) => 44 + (y - FY0) * 0.98; // right panel starts higher
  const shelfY = (level: number) => FY1 - ((FY1 - FY0) * level) / levels; // top of shelf `level`; 0 = floor
  const total = boxes.reduce((a, b) => a + b.kg, 0);
  const cap = boxes.reduce((a, b) => a + (b.capacity || 0), 0);
  const dash = '2.4 3.2';

  // the corners of a box (top-near, top-far, bottom-far, bottom-near) and its floor line
  function shape(b: RackBox) {
    const yt = shelfY(b.level);
    const yb = shelfY(b.level - 1);
    if (b.face === 'LEFT') return { pts: [[FX0, yt], [LX, ly(yt)], [LX, ly(yb)], [FX0, yb]], floor: [[FX0, yb], [LX, ly(yb)]] };
    if (b.face === 'RIGHT') return { pts: [[FX1, yt], [RX, ry(yt)], [RX, ry(yb)], [FX1, yb]], floor: [[FX1, yb], [RX, ry(yb)]] };
    const mid = (FX0 + FX1) / 2;
    const [x0, x1] = b.face === 'FRONT_A' ? [FX0, mid] : [mid, FX1];
    return { pts: [[x0, yt], [x1, yt], [x1, yb], [x0, yb]], floor: [[x0, yb], [x1, yb]] };
  }

  return (
    <svg viewBox="0 0 400 250" className="h-full w-full" role="img" aria-label={`${title ?? 'Rack'}: ${Math.round(total)} of ${Math.round(cap)} kg`}>
      {boxes.map((b) => {
        const { pts, floor } = shape(b);
        const side = b.face === 'LEFT' || b.face === 'RIGHT';
        const c = b.capacity || 240;
        const fill = Math.min(1, b.kg / c);
        const sel = selectedId === b.id;
        const over = b.kg > c + 0.001;
        const colors = sackColors(b, side ? 3 : 4);
        const [[fx0, fy0], [fx1, fy1]] = floor;
        const boxH = pts[3][1] - pts[0][1];
        const cx = pts.reduce((a, p) => a + p[0], 0) / 4;
        const cy = pts.reduce((a, p) => a + p[1], 0) / 4;
        const span = Math.hypot(fx1 - fx0, fy1 - fy0);
        const w = Math.min(side ? 16 : 20, (span * 0.8) / Math.max(colors.length, side ? 3 : 4));
        const h = Math.min(boxH * 0.42, w * 1.25);
        return (
          <g key={b.id} onClick={() => onBox?.(b)} style={{ cursor: onBox ? 'pointer' : 'default' }} opacity={dimIds?.has(b.id) ? 0.35 : b.active === false ? 0.5 : 1}>
            <title>
              {b.code}: {Math.round(b.kg)} of {Math.round(c)} kg
              {b.products.length ? ` · ${b.products.map((p) => `${p.product.replace('_', ' ').toLowerCase()} ${Math.round(p.kg)} kg`).join(', ')}` : ' · empty'}
            </title>
            <polygon points={pts.map((p) => p.join(',')).join(' ')} fill={over ? '#e46a5e' : '#efc45f'} opacity={0.05 + fill * 0.22} />
            {colors.map((col, i) => {
              const t = 0.14 + ((i + 0.5) / colors.length) * 0.72; // spread along the box floor
              const x = fx0 + (fx1 - fx0) * t;
              const y = fy0 + (fy1 - fy0) * t;
              return <Sack key={i} x={x - w / 2} y={y - h - 3} w={w} h={h} color={col} />;
            })}
            {sel && <polygon points={pts.map((p) => p.join(',')).join(' ')} fill="none" stroke="#efc45f" strokeWidth={3} strokeLinejoin="round" />}
            {b.flag && FLAG_FILL[b.flag] && <circle cx={cx + (side ? 0 : 26)} cy={pts[0][1] + (side ? (pts[1][1] - pts[0][1]) / 2 : 0) + 9} r={3.6} fill={FLAG_FILL[b.flag]} />}
            <text x={cx} y={cy - boxH * 0.3} textAnchor="middle" fontSize={10} fontWeight={700} fill={sel ? '#efc45f' : '#d9d4cb'} pointerEvents="none">
              {b.code.replace(/^RAC-/, '')}
            </text>
            <text x={cx} y={cy - boxH * 0.3 + 9.5} textAnchor="middle" fontSize={7.5} fill="#d9d4cb" opacity={0.65} pointerEvents="none">
              {Math.round(b.kg)}/{Math.round(c)}
            </text>
          </g>
        );
      })}

      {/* the frame: front rectangle, shelves, middle divider, side panels */}
      <g stroke="#efc45f" strokeWidth={1.4} strokeDasharray={dash} fill="none" strokeLinecap="round" pointerEvents="none">
        <rect x={FX0} y={FY0} width={FX1 - FX0} height={FY1 - FY0} rx={12} />
        {Array.from({ length: levels - 1 }, (_, i) => {
          const y = shelfY(i + 1);
          return <line key={`f${i}`} x1={FX0} y1={y} x2={FX1} y2={y} />;
        })}
        <line x1={(FX0 + FX1) / 2} y1={FY0} x2={(FX0 + FX1) / 2} y2={FY1} />
        {Array.from({ length: levels + 1 }, (_, i) => {
          const y = shelfY(i);
          return (
            <g key={`s${i}`}>
              <line x1={FX0} y1={y} x2={LX} y2={ly(y)} />
              <line x1={FX1} y1={y} x2={RX} y2={ry(y)} />
            </g>
          );
        })}
        <line x1={LX} y1={ly(FY0)} x2={LX} y2={ly(FY1)} />
        <line x1={RX} y1={ry(FY0)} x2={RX} y2={ry(FY1)} />
      </g>

      {title && (
        <g pointerEvents="none">
          <text x={205} y={222} textAnchor="middle" fontSize={16} fontWeight={700} fill="#efc45f" fontFamily="Georgia, serif">
            {title}
          </text>
          <text x={205} y={240} textAnchor="middle" fontSize={11} fill="#d9d4cb">
            {Math.round(total)} / {Math.round(cap)} kg · {boxes.filter((b) => b.kg > 0).length} of {boxes.length} boxes in use
          </text>
        </g>
      )}
    </svg>
  );
}

interface BoxPos {
  id: string;
  code: string;
  pos_type?: string;
  rack_unit?: string | null;
  rack_face?: string | null;
  rack_level?: number | null;
  kg: number;
  capacity_kg: number | null;
  products: { product: string; kg: number }[];
  flag?: string | null;
  active: boolean;
}

/** Group BOX positions into rack structures. */
export function rackUnits(positions: BoxPos[]) {
  const m = new Map<string, RackBox[]>();
  positions
    .filter((p) => p.pos_type === 'BOX' && p.rack_face && p.rack_level)
    .forEach((p) => {
      const k = p.rack_unit || 'Rack';
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push({
        id: p.id,
        code: p.code,
        face: p.rack_face as RackFace,
        level: p.rack_level!,
        kg: p.kg,
        capacity: p.capacity_kg ?? 240,
        products: p.products,
        flag: p.flag,
        active: p.active,
      });
    });
  return Array.from(m.entries()).map(([name, boxes]) => ({ name, boxes, levels: Math.max(3, ...boxes.map((b) => b.level)) }));
}

/** Pick the box for a batch: the rack drawn big, tap a box. */
export function BoxPicker({ positions, value, onChange, batchKg }: { positions: BoxPos[]; value: string | null; onChange: (id: string) => void; batchKg?: number }) {
  const units = rackUnits(positions);
  const unit = units.find((u) => u.boxes.some((b) => b.id === value)) ?? units[0];
  if (!unit) return null;
  const sel = unit.boxes.find((b) => b.id === value);
  const free = sel ? sel.capacity - sel.kg : 0;
  return (
    <div className="glass-night rounded-2xl p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2 px-1 text-sm">
        <span className="font-semibold text-gold-bright">Tap a box on {unit.name}</span>
        <span className="text-night-muted">{sel ? `${sel.code} · ${Math.round(Math.max(0, free))} kg free` : 'No box chosen'}</span>
      </div>
      <div className="mx-auto mt-1 aspect-[8/5] max-w-xl">
        <Rack3D title={unit.name} boxes={unit.boxes} levels={unit.levels} selectedId={value} onBox={(b) => onChange(b.id)} />
      </div>
      {sel && batchKg != null && batchKg > free + 0.001 && (
        <p className="px-1 text-sm text-[#e46a5e]">
          This batch is {Math.round(batchKg)} kg and {sel.code} has {Math.round(Math.max(0, free))} kg free. Choose a box with more room.
        </p>
      )}
      <p className="px-1 text-xs text-night-muted">Numbered left to right, bottom up: left side 01–03, front 04–09, right side 10–12.</p>
    </div>
  );
}
