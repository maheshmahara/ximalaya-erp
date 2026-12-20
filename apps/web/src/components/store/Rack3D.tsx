'use client';

/**
 * A Ximalaya store rack drawn the way the store team sketches it: a front frame of
 * shelves x bays with angled side panels, gold dotted lines on charcoal. Bags sit on the
 * shelves in their product colour; each compartment shows how full it is.
 *
 * Shelf 1 is the bottom shelf, bay 1 the left bay. Batches placed on a given shelf/bay start
 * there; anything bigger than a compartment spills into the next ones (bottom shelf first,
 * left to right), the way bags are stacked.
 */
import { PRODUCT_COLOR } from './colors';

export interface RackItem {
  code: string;
  product: string;
  kg: number;
  bags?: number | null;
  level?: number | null;
  bay?: number | null;
  flag?: string | null;
}
export interface RackSlot {
  level: number;
  bay: number;
  kg: number;
  parts: { code: string; product: string; kg: number; flag?: string | null }[];
}

const BAY_NAME = 'ABCDEF';
export const slotName = (level: number, bay: number) => `Shelf ${level} · Bay ${BAY_NAME[bay - 1]}`;

/** Spread the batches over the compartments. */
export function fillSlots(items: RackItem[], levels: number, bays: number, capacity: number): RackSlot[] {
  const cap = capacity / (levels * bays);
  const order: RackSlot[] = [];
  for (let l = 1; l <= levels; l++) for (let b = 1; b <= bays; b++) order.push({ level: l, bay: b, kg: 0, parts: [] });
  const idx = (l: number, b: number) => (l - 1) * bays + (b - 1);
  const put = (it: RackItem, start: number) => {
    let left = it.kg;
    // from the chosen compartment upwards, then any free space below it
    const seq = [...order.keys()].slice(start).concat([...order.keys()].slice(0, start));
    for (const i of seq) {
      if (left <= 0.0001) break;
      const free = cap - order[i].kg;
      if (free <= 0.0001) continue;
      const take = Math.min(free, left);
      order[i].kg += take;
      order[i].parts.push({ code: it.code, product: it.product, kg: take, flag: it.flag });
      left -= take;
    }
    // more than the rack holds: keep it on the last compartment so the overload shows
    if (left > 0.0001) {
      const last = order[order.length - 1];
      last.kg += left;
      last.parts.push({ code: it.code, product: it.product, kg: left, flag: it.flag });
    }
  };
  const placed = items.filter((i) => i.level).sort((a, b) => idx(a.level!, a.bay ?? 1) - idx(b.level!, b.bay ?? 1));
  placed.forEach((it) => put(it, idx(Math.min(it.level!, levels), Math.min(it.bay ?? 1, bays))));
  items.filter((i) => !i.level).forEach((it) => put(it, 0));
  return order;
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
      <path d={`M${x + w / 2 - neck / 2},${y + h * 0.2} L${x + w / 2 - neck * 0.3},${y} L${x + w / 2 + neck * 0.3},${y} L${x + w / 2 + neck / 2},${y + h * 0.2} Z`} fill={color} stroke="rgba(0,0,0,0.35)" strokeWidth={0.8} />
      <rect x={x + w / 2 - neck * 0.55} y={y + h * 0.17} width={neck * 1.1} height={h * 0.07} rx={1} fill="#efc45f" opacity={0.9} />
      <ellipse cx={x + w * 0.35} cy={y + h * 0.55} rx={w * 0.12} ry={h * 0.18} fill="#fff" opacity={0.18} />
    </g>
  );
}

export default function Rack3D({
  code,
  capacity,
  levels = 3,
  bays = 2,
  items,
  selected,
  onSlot,
  compact,
  showLabels = true,
}: {
  code?: string;
  capacity: number;
  levels?: number;
  bays?: number;
  items: RackItem[];
  selected?: { level: number; bay: number } | null;
  onSlot?: (level: number, bay: number) => void;
  compact?: boolean;
  showLabels?: boolean;
}) {
  const slots = fillSlots(items, levels, bays, capacity || 240);
  const slotCap = (capacity || 240) / (levels * bays);
  const total = items.reduce((a, i) => a + i.kg, 0);
  const over = total > (capacity || 240) + 0.001;

  // geometry (viewBox 360 x 270), proportions follow the sketch
  const FX0 = 92, FX1 = 268, FY0 = 30, FY1 = 172;
  const LX = 16, RX = 344;
  const ly = (y: number) => 98 + (y - FY0) * 1.08; // left panel runs lower and taller
  const ry = (y: number) => 62 + (y - FY0) * 0.98; // right panel starts higher
  const shelfY = (i: number) => FY0 + ((FY1 - FY0) * i) / levels; // i = 0 top .. levels bottom
  const bayX = (j: number) => FX0 + ((FX1 - FX0) * j) / bays;
  const line = over ? '#e46a5e' : '#efc45f';
  const dash = '2.2 3.2';
  const ys = Array.from({ length: levels + 1 }, (_, i) => shelfY(i));

  return (
    <svg viewBox="0 22 360 220" className="h-full w-full" role="img" aria-label={`${code ?? 'Rack'}: ${Math.round(total)} of ${capacity} kg`}>
      {/* side panels, shelf by shelf */}
      {ys.slice(0, -1).map((y, i) => (
        <g key={i}>
          <polygon points={`${FX0},${y} ${LX},${ly(y)} ${LX},${ly(ys[i + 1])} ${FX0},${ys[i + 1]}`} fill="#efc45f" opacity={0.05 + i * 0.015} />
          <polygon points={`${FX1},${y} ${RX},${ry(y)} ${RX},${ry(ys[i + 1])} ${FX1},${ys[i + 1]}`} fill="#efc45f" opacity={0.04 + i * 0.015} />
        </g>
      ))}
      {ys.map((y, i) => (
        <g key={`l${i}`} stroke={line} strokeWidth={1.3} strokeDasharray={dash} fill="none" strokeLinecap="round">
          <line x1={FX0} y1={y} x2={LX} y2={ly(y)} />
          <line x1={FX1} y1={y} x2={RX} y2={ry(y)} />
        </g>
      ))}
      <g stroke={line} strokeWidth={1.3} strokeDasharray={dash} fill="none" strokeLinecap="round">
        <line x1={LX} y1={ly(FY0)} x2={LX} y2={ly(FY1)} />
        <line x1={RX} y1={ry(FY0)} x2={RX} y2={ry(FY1)} />
      </g>

      {/* compartments */}
      {slots.map((s) => {
        const top = shelfY(levels - s.level);
        const bottom = shelfY(levels - s.level + 1);
        const x0 = bayX(s.bay - 1);
        const x1 = bayX(s.bay);
        const fill = Math.min(1, s.kg / slotCap);
        const isSel = selected && selected.level === s.level && selected.bay === s.bay;
        const sacks: string[] = [];
        // one sack drawn per quarter compartment (10 kg on a 240 kg rack)
        const n = Math.min(4, Math.round((s.kg / slotCap) * 4 + (s.kg > 0 && s.kg < slotCap / 8 ? 1 : 0)));
        let acc = 0;
        s.parts.forEach((p) => {
          acc += p.kg;
          while (sacks.length < Math.min(n, Math.round((acc / Math.max(s.kg, 0.001)) * n))) sacks.push(PRODUCT_COLOR[p.product] ?? '#aaa');
        });
        while (sacks.length < n) sacks.push(PRODUCT_COLOR[s.parts[s.parts.length - 1]?.product] ?? '#aaa');
        const sw = (x1 - x0 - 12) / 4;
        const sh = Math.min(bottom - top - 10, sw * 1.15);
        const warn = s.parts.some((p) => p.flag === 'REDRY');
        return (
          <g key={`${s.level}-${s.bay}`} onClick={() => onSlot?.(s.level, s.bay)} style={{ cursor: onSlot ? 'pointer' : 'default' }}>
            <title>
              {slotName(s.level, s.bay)}: {Math.round(s.kg)} of {Math.round(slotCap)} kg
              {s.parts.length ? ` · ${s.parts.map((p) => `${p.code} ${Math.round(p.kg)} kg`).join(', ')}` : ' · empty'}
            </title>
            <rect x={x0 + 3} y={top + 3} width={x1 - x0 - 6} height={bottom - top - 6} rx={5} fill="#efc45f" opacity={0.04 + fill * 0.16} />
            {isSel && <rect x={x0 + 2} y={top + 2} width={x1 - x0 - 4} height={bottom - top - 4} rx={6} fill="none" stroke="#efc45f" strokeWidth={2.5} />}
            {sacks.map((c, i) => (
              <Sack key={i} x={x0 + 6 + i * sw} y={bottom - 4 - sh} w={sw - 2} h={sh} color={c} />
            ))}
            {warn && <circle cx={x1 - 9} cy={top + 9} r={4} fill="#e46a5e" />}
            {showLabels && !compact && (
              <text x={x0 + 8} y={top + 13} fontSize={9} fill="#d9d4cb" opacity={0.75}>
                {s.level}
                {BAY_NAME[s.bay - 1]} · {Math.round(s.kg)}/{Math.round(slotCap)}
              </text>
            )}
          </g>
        );
      })}

      {/* front frame, shelves and bay divider */}
      <g stroke={line} strokeWidth={1.4} strokeDasharray={dash} fill="none" strokeLinecap="round">
        <rect x={FX0} y={FY0} width={FX1 - FX0} height={FY1 - FY0} rx={12} />
        {ys.slice(1, -1).map((y, i) => (
          <line key={i} x1={FX0} y1={y} x2={FX1} y2={y} />
        ))}
        {Array.from({ length: bays - 1 }, (_, j) => (
          <line key={j} x1={bayX(j + 1)} y1={FY0} x2={bayX(j + 1)} y2={FY1} />
        ))}
      </g>

      {showLabels && (
        <g>
          {code && (
            <text x={180} y={205} textAnchor="middle" fontSize={compact ? 22 : 17} fontWeight={700} fill="#efc45f" fontFamily="Georgia, serif">
              {code}
            </text>
          )}
          <text x={180} y={compact ? 232 : 226} textAnchor="middle" fontSize={compact ? 17 : 12} fill={over ? '#e46a5e' : '#d9d4cb'}>
            {Math.round(total)} / {Math.round(capacity)} kg{over ? ' · over capacity' : ''}
          </text>
        </g>
      )}
    </svg>
  );
}

/**
 * Pick the shelf and bay for a batch: the rack drawn big, the batch shown where it will go.
 * Tapping a compartment chooses it; the bottom-left one is suggested by default.
 */
export function ShelfPicker({
  rack,
  batch,
  value,
  onChange,
}: {
  rack: { code: string; capacity_kg: number | null; levels?: number; bays?: number; items?: RackItem[] };
  batch: { code: string; product: string; kg: number };
  value: { level: number; bay: number } | null;
  onChange: (v: { level: number; bay: number }) => void;
}) {
  const levels = rack.levels ?? 3;
  const bays = rack.bays ?? 2;
  const cap = rack.capacity_kg ?? 240;
  const others = (rack.items ?? []).filter((i) => i.code !== batch.code);
  const shown: RackItem[] = [...others, { code: batch.code, product: batch.product, kg: batch.kg, level: value?.level ?? null, bay: value?.bay ?? null }];
  const free = cap - others.reduce((a, i) => a + i.kg, 0);
  return (
    <div className="glass-night rounded-2xl p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2 px-1 text-sm">
        <span className="font-semibold text-gold-bright">Tap the shelf on {rack.code}</span>
        <span className="text-night-muted">
          {value ? slotName(value.level, value.bay) : 'Not chosen'} · {Math.round(Math.max(0, free))} kg free
        </span>
      </div>
      <div className="mx-auto mt-1 aspect-[4/3] max-w-md">
        <Rack3D code={rack.code} capacity={cap} levels={levels} bays={bays} items={shown} selected={value} onSlot={(level, bay) => onChange({ level, bay })} />
      </div>
      {batch.kg > free + 0.001 && <p className="px-1 text-sm text-[#e46a5e]">{batch.code} is {Math.round(batch.kg)} kg; this rack has only {Math.round(Math.max(0, free))} kg free.</p>}
      <p className="px-1 text-xs text-night-muted">Shelf 1 is the bottom shelf, bay A the left one. Bags that don't fit go on to the next compartment.</p>
    </div>
  );
}
