'use client';

/**
 * A Ximalaya rack structure drawn like the real store room: maroon steel racks along the back
 * wall (3 shelves x 2 boxes) and along both side walls (3 boxes each) — 12 boxes. Each box is its own store position (RAC-01..RAC-12, 240 kg), numbered left to right,
 * bottom up: left 01-03, front A 04-06, front B 07-09, right 10-12.
 * Bags sit in each box in their product colour, and each box shows how full it is.
 */
import { PRODUCT_COLOR } from './colors';
import RackRoom3D from './RackRoom3D';

export type RackFace = 'LEFT' | 'FRONT_A' | 'FRONT_B' | 'RIGHT';
export interface RackBox {
  id: string;
  code: string;
  face: RackFace;
  level: number; // 1 = bottom shelf
  kg: number;
  capacity: number;
  products: { product: string; kg: number }[];
  bags?: number | null;
  flag?: string | null;
  active?: boolean;
}

/** A hermetic bag lying on the shelf: a soft pillow in the product colour, speckled with beans. */
function Bag({ x, y, w, h, color, id }: { x: number; y: number; w: number; h: number; color: string; id: string }) {
  return (
    <g>
      <path
        d={`M${x + 3},${y + 3} Q${x + w / 2},${y - 2.5} ${x + w - 3},${y + 3}
            Q${x + w + 1.5},${y + h / 2} ${x + w - 3},${y + h - 1.5}
            Q${x + w / 2},${y + h + 2} ${x + 3},${y + h - 1.5}
            Q${x - 1.5},${y + h / 2} ${x + 3},${y + 3} Z`}
        fill={color}
        stroke="rgba(0,0,0,0.35)"
        strokeWidth={0.7}
      />
      <path d={`M${x + 3},${y + 3} Q${x + w / 2},${y - 2.5} ${x + w - 3},${y + 3} Q${x + w / 2},${y + h * 0.42} ${x + 3},${y + 3} Z`} fill="#fff" opacity={0.28} />
      <rect x={x + 3} y={y + 3} width={w - 6} height={h - 5} fill={`url(#${id})`} opacity={0.55} />
      {/* the tag on the bag */}
      <rect x={x + w * 0.58} y={y + h * 0.3} width={w * 0.2} height={h * 0.32} rx={0.8} fill="#fff" opacity={0.85} />
    </g>
  );
}

/** How many bags to draw for a box (bag count when known, else ~50 kg a bag), and their colours. */
function bagColors(b: RackBox, max: number) {
  if (b.kg <= 0) return { colors: [] as string[], more: 0 };
  const count = b.bags && b.bags > 0 ? b.bags : Math.max(1, Math.ceil(b.kg / 50));
  const n = Math.min(max, count);
  const colors: string[] = [];
  let acc = 0;
  b.products.forEach((p) => {
    acc += p.kg;
    while (colors.length < Math.round((acc / b.kg) * n)) colors.push(PRODUCT_COLOR[p.product] ?? '#aaa');
  });
  while (colors.length < n) colors.push(PRODUCT_COLOR[b.products[b.products.length - 1]?.product] ?? '#aaa');
  return { colors, more: count - n };
}

const FLAG_FILL: Record<string, string> = { REDRY: '#e46a5e', WATCH: '#e08a3c', DUE: '#8f8a82' };
const STEEL = '#5b1d1b'; // the maroon rack steel
const STEEL_HI = '#8a3a33';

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
  // The store room seen from the doorway: rack along the back wall (front boxes) and along both
  // side walls (side boxes). viewBox 400 x 250.
  const FX0 = 126, FX1 = 294, FY0 = 22, FY1 = 182;
  const LX = 12, RX = 388;
  const LD = 34, RD = 22; // how much lower the near end of each side panel sits
  const shelfY = (level: number) => FY1 - ((FY1 - FY0) * level) / levels; // top of shelf `level`; 0 = floor
  const mid = (FX0 + FX1) / 2;
  const total = boxes.reduce((a, b) => a + b.kg, 0);
  const cap = boxes.reduce((a, b) => a + (b.capacity || 0), 0);
  const uid = 'rk' + (title ?? 'r').replace(/\W/g, '');

  /** Box quad (top-far, top-near, bottom-near, bottom-far) and the affine map from a local
   *  W x H rectangle onto it, so bags on the side shelves follow the perspective. */
  function geo(b: RackBox) {
    const yt = shelfY(b.level);
    const yb = shelfY(b.level - 1);
    const H = yb - yt;
    if (b.face === 'LEFT' || b.face === 'RIGHT') {
      const [x0, x1, d] = b.face === 'LEFT' ? [FX0, LX, LD] : [FX1, RX, RD];
      const W = Math.abs(x1 - x0);
      // local x runs from the far (wall corner) end to the near end
      const m = `matrix(${(x1 - x0) / W},${d / W},0,1,${x0},${yt})`;
      return { side: true, W, H, m, pts: [[x0, yt], [x1, yt + d], [x1, yb + d], [x0, yb]] };
    }
    const [x0, x1] = b.face === 'FRONT_A' ? [FX0, mid] : [mid, FX1];
    return { side: false, W: x1 - x0, H, m: `translate(${x0},${yt})`, pts: [[x0, yt], [x1, yt], [x1, yb], [x0, yb]] };
  }

  const ys = Array.from({ length: levels + 1 }, (_, i) => shelfY(i));

  return (
    <svg viewBox="0 0 400 250" className="h-full w-full" role="img" aria-label={`${title ?? 'Rack'}: ${Math.round(total)} of ${Math.round(cap)} kg`}>
      <defs>
        <pattern id={`${uid}-beans`} width="5" height="4" patternUnits="userSpaceOnUse">
          <ellipse cx="1.4" cy="1.2" rx="0.9" ry="0.6" fill="#3b2a1a" opacity="0.55" />
          <ellipse cx="3.8" cy="3" rx="0.9" ry="0.6" fill="#fff" opacity="0.5" />
        </pattern>
        <linearGradient id={`${uid}-wall`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#6e3326" />
          <stop offset="0.42" stopColor="#7c3d2c" />
          <stop offset="0.43" stopColor="#4fb3a5" />
          <stop offset="1" stopColor="#3f9d90" />
        </linearGradient>
        <linearGradient id={`${uid}-floor`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#5a5650" />
          <stop offset="1" stopColor="#2c2a27" />
        </linearGradient>
      </defs>

      {/* the room: wood-panelled upper walls, teal lower walls, concrete floor */}
      <rect x={0} y={0} width={400} height={250} fill={`url(#${uid}-floor)`} />
      <rect x={FX0} y={0} width={FX1 - FX0} height={FY1} fill={`url(#${uid}-wall)`} />
      <polygon points={`0,0 ${FX0},0 ${FX0},${FY1} ${LX},${FY1 + LD} 0,${FY1 + LD + 2}`} fill={`url(#${uid}-wall)`} />
      <polygon points={`0,0 ${FX0},0 ${FX0},${FY1} ${LX},${FY1 + LD} 0,${FY1 + LD + 2}`} fill="#000" opacity={0.18} />
      <polygon points={`${FX1},0 400,0 400,${FY1 + RD + 2} ${RX},${FY1 + RD} ${FX1},${FY1}`} fill={`url(#${uid}-wall)`} />
      <polygon points={`${FX1},0 400,0 400,${FY1 + RD + 2} ${RX},${FY1 + RD} ${FX1},${FY1}`} fill="#000" opacity={0.1} />
      <polyline points={`${LX},${FY1 + LD} ${FX0},${FY1} ${FX1},${FY1} ${RX},${FY1 + RD}`} fill="none" stroke="#000" strokeOpacity={0.35} strokeWidth={1} />

      {/* boxes: bags, numbers, fill */}
      {boxes.map((b) => {
        const g = geo(b);
        const c = b.capacity || 240;
        const sel = selectedId === b.id;
        const over = b.kg > c + 0.001;
        const perRow = g.side ? 3 : 2;
        const { colors, more } = bagColors(b, perRow * 2);
        const bw = (g.W - 8) / perRow - 2;
        const bh = Math.min(15, (g.H - 10) / 2.4);
        const quad = g.pts.map((p) => p.join(',')).join(' ');
        const [lx, ly] = g.side ? g.pts[1] : g.pts[0]; // label corner: near-top of side boxes, top-left of front
        return (
          <g key={b.id} onClick={() => onBox?.(b)} style={{ cursor: onBox ? 'pointer' : 'default' }} opacity={dimIds?.has(b.id) ? 0.35 : b.active === false ? 0.55 : 1}>
            <title>
              {b.code}: {Math.round(b.kg)} of {Math.round(c)} kg
              {b.bags ? ` · ${b.bags} bags` : ''}
              {b.products.length ? ` · ${b.products.map((p) => `${p.product.replace('_', ' ').toLowerCase()} ${Math.round(p.kg)} kg`).join(', ')}` : ' · empty'}
            </title>
            {/* shadowed shelf space, so a tap anywhere on the box works */}
            <polygon points={quad} fill="#000" opacity={0.12} />
            <g transform={g.m}>
              {colors.map((col, i) => {
                const row = Math.floor(i / perRow);
                const k = i % perRow;
                const x = 4 + k * (bw + 2) + (row % 2) * 3;
                const y = g.H - 4 - bh - row * (bh - 3);
                return <Bag key={i} x={x} y={y} w={bw} h={bh} color={col} id={`${uid}-beans`} />;
              })}
            </g>
            {over && <polygon points={quad} fill="#e46a5e" opacity={0.3} />}
            {sel && <polygon points={quad} fill="#efc45f" fillOpacity={0.12} stroke="#efc45f" strokeWidth={3} strokeLinejoin="round" />}
            {/* number and kg */}
            <g pointerEvents="none" transform={`translate(${g.side && b.face === 'RIGHT' ? lx - 40 : lx + 4},${ly + 5})`}>
              <rect width={36} height={15} rx={4} fill="#1e1d21" opacity={0.78} />
              <text x={4} y={10.5} fontSize={8.5} fontWeight={700} fill={sel ? '#efc45f' : '#fff'}>
                {b.code.replace(/^RAC-/, '')}
              </text>
              <text x={33} y={10.5} fontSize={6.5} textAnchor="end" fill={over ? '#ffb3aa' : '#d9d4cb'}>
                {Math.round(b.kg)}
              </text>
              {b.flag && FLAG_FILL[b.flag] && <circle cx={40} cy={7.5} r={3.4} fill={FLAG_FILL[b.flag]} stroke="#1e1d21" strokeWidth={1} />}
            </g>
            {more > 0 && (
              <text x={(g.pts[2][0] + g.pts[3][0]) / 2} y={(g.pts[2][1] + g.pts[3][1]) / 2 - 3} fontSize={7} textAnchor="middle" fill="#fff" pointerEvents="none">
                +{more}
              </text>
            )}
          </g>
        );
      })}

      {/* the maroon steel: uprights, shelf beams with bolts */}
      <g pointerEvents="none" strokeLinecap="round">
        {ys.map((y, i) => (
          <g key={i}>
            <line x1={FX0} y1={y} x2={FX1} y2={y} stroke={STEEL} strokeWidth={i === 0 ? 3 : 4.5} />
            <line x1={FX0} y1={y - 1.4} x2={FX1} y2={y - 1.4} stroke={STEEL_HI} strokeWidth={0.8} />
            <line x1={FX0} y1={y} x2={LX} y2={y + LD} stroke={STEEL} strokeWidth={i === 0 ? 3 : 5} />
            <line x1={FX1} y1={y} x2={RX} y2={y + RD} stroke={STEEL} strokeWidth={i === 0 ? 3 : 5} />
            {i > 0 &&
              [FX0 + 8, mid - 8, mid + 8, FX1 - 8].map((bx) => <circle key={bx} cx={bx} cy={y} r={1} fill="#d8d2c8" />)}
            {i > 0 && [0.15, 0.85].map((t) => <circle key={`l${t}`} cx={FX0 + (LX - FX0) * t} cy={y + LD * t} r={1.1} fill="#d8d2c8" />)}
            {i > 0 && [0.15, 0.85].map((t) => <circle key={`r${t}`} cx={FX1 + (RX - FX1) * t} cy={y + RD * t} r={1.1} fill="#d8d2c8" />)}
          </g>
        ))}
        {[FX0, mid, FX1].map((x) => (
          <line key={x} x1={x} y1={FY0 - 2} x2={x} y2={FY1 + 4} stroke={STEEL} strokeWidth={x === mid ? 3.5 : 4.5} />
        ))}
        <line x1={LX} y1={FY0 + LD - 2} x2={LX} y2={FY1 + LD + 6} stroke={STEEL} strokeWidth={6} />
        <line x1={RX} y1={FY0 + RD - 2} x2={RX} y2={FY1 + RD + 6} stroke={STEEL} strokeWidth={6} />
      </g>

      {title && (
        <g pointerEvents="none">
          <rect x={120} y={214} width={180} height={32} rx={8} fill="#1e1d21" opacity={0.7} />
          <text x={210} y={228} textAnchor="middle" fontSize={12.5} fontWeight={700} fill="#efc45f" fontFamily="Georgia, serif">
            {title}
          </text>
          <text x={210} y={241} textAnchor="middle" fontSize={8.5} fill="#d9d4cb">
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
  products: { product: string; kg: number; bags?: number | null }[];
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
        bags: p.products.reduce((a, x) => a + (x.bags ?? 0), 0) || null,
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
      <div className="mt-1 overflow-hidden rounded-xl">
        <RackRoom3D title={unit.name} boxes={unit.boxes} levels={unit.levels} selectedId={value} onBox={(b) => onChange(b.id)} height="h-[min(55vh,400px)]" />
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
