'use client';

import { useEffect, useMemo, useState } from 'react';
import { rackUnits } from './Rack3D';
import RackRoom3D from './RackRoom3D';
import { PRODUCT_COLOR } from './colors';

export { PRODUCT_COLOR };

export interface MapPosition {
  id: string;
  code: string;
  label: string | null;
  capacity_kg: number | null;
  active: boolean;
  kg: number;
  batches: number;
  grid_row: number | null;
  grid_col: number | null;
  zone: string | null;
  products: { product: string; kg: number; bags: number }[];
  flag: 'REDRY' | 'WATCH' | 'DUE' | null;
  pos_type?: 'RACK' | 'BAY' | 'FLOOR' | 'BOX';
  levels?: number;
  bays?: number;
  rack_unit?: string | null;
  rack_face?: string | null;
  rack_level?: number | null;
  items?: { code: string; product: string; kg: number }[];
}
export interface Cell {
  id: string;
  row: number | null;
  col: number | null;
}


const FLAG_STYLE: Record<string, { dot: string; ring: string; label: string }> = {
  REDRY: { dot: 'bg-cherry animate-pulse', ring: 'ring-2 ring-cherry/60', label: 'Too wet: re-dry' },
  WATCH: { dot: 'bg-honey', ring: 'ring-2 ring-honey/50', label: 'Near the moisture limit' },
  DUE: { dot: 'bg-night-muted', ring: '', label: 'Moisture check due' },
};

/** Little bag icons in the product colours, proportional to bags (or kg when bags are not counted). */
function Bags({ p, max = 12 }: { p: MapPosition; max?: number }) {
  const total = p.products.reduce((a, x) => a + (x.bags || 0), 0);
  const useKg = total === 0;
  const sum = useKg ? p.products.reduce((a, x) => a + x.kg, 0) : total;
  if (!sum) return <div className="h-4 text-[10px] text-muted">empty</div>;
  const n = Math.max(1, Math.min(max, useKg ? Math.ceil(sum / 60) : total));
  const icons: string[] = [];
  p.products.forEach((x) => {
    const share = Math.round(((useKg ? x.kg : x.bags) / sum) * n);
    for (let i = 0; i < share && icons.length < n; i++) icons.push(PRODUCT_COLOR[x.product] ?? '#999');
  });
  while (icons.length < n) icons.push(PRODUCT_COLOR[p.products[0]?.product] ?? '#999');
  return (
    <div className="flex flex-wrap gap-[3px]" aria-hidden>
      {icons.map((c, i) => (
        <span
          key={i}
          className="inline-block h-[14px] w-[11px] rounded-[3px] shadow-[inset_0_-3px_0_rgba(0,0,0,0.18)]"
          style={{ background: c }}
        />
      ))}
      {!useKg && total > max && <span className="text-[10px] text-muted">+{total - max}</span>}
    </div>
  );
}

function Tile({ p, selected, dim, onClick }: { p: MapPosition; selected?: boolean; dim?: boolean; onClick?: () => void }) {
  const pct = p.capacity_kg ? Math.min(100, (p.kg / p.capacity_kg) * 100) : null;
  const f = p.flag ? FLAG_STYLE[p.flag] : null;
  return (
    <button
      type="button"
      onClick={onClick}
      title={`${p.code}${p.label ? ` · ${p.label}` : ''}${f ? ` · ${f.label}` : ''}`}
      className={`glass relative flex h-full w-full flex-col justify-between gap-1 rounded-xl p-2 text-left transition ${
        selected ? 'scale-[1.03] !border-gold shadow-lg ring-2 ring-gold' : f?.ring ?? ''
      } ${dim ? 'opacity-40' : ''} ${p.active ? '' : 'opacity-60'}`}
    >
      <div className="flex items-start justify-between gap-1">
        <span className="font-display text-base leading-none text-ink">{p.code}</span>
        {f && <span className={`mt-0.5 inline-block h-2.5 w-2.5 rounded-full ${f.dot}`} aria-label={f.label} />}
      </div>
      <Bags p={p} />
      <div>
        <div className="tabular text-[11px] text-ink">
          {p.kg ? `${Math.round(p.kg).toLocaleString('en-IN')} kg` : '–'}
          {p.capacity_kg ? <span className="text-muted"> / {Math.round(p.capacity_kg).toLocaleString('en-IN')}</span> : null}
        </div>
        {pct != null && (
          <div className="mt-0.5 h-1 rounded-full bg-white/70">
            <div className={`h-1 rounded-full ${pct > 90 ? 'bg-cherry' : 'gold-fill'}`} style={{ width: `${pct}%` }} />
          </div>
        )}
      </div>
    </button>
  );
}

/**
 * The store floor as a grid of positions.
 *  - view:   tap a position to see what is in it (onSelect)
 *  - select: tap a position to choose it (tablet "place here")
 *  - edit:   tap a position, then tap an empty square to move it (or another position to swap)
 */
export default function FloorMap({
  positions,
  mode = 'view',
  selectedId,
  onSelect,
  onLayoutChange,
  highlightProduct,
  compact,
}: {
  positions: MapPosition[];
  mode?: 'view' | 'select' | 'edit';
  selectedId?: string | null;
  onSelect?: (p: MapPosition | null) => void;
  onLayoutChange?: (cells: Cell[]) => void;
  highlightProduct?: string | null;
  compact?: boolean;
}) {
  // boxes of a rack structure are drawn as one 3D rack, not as squares on the floor grid
  const all = positions;
  const units = useMemo(() => rackUnits(all), [all]);
  positions = useMemo(() => {
    const boxIds = new Set(units.flatMap((u) => u.boxes.map((b) => b.id)));
    return all.filter((p) => !boxIds.has(p.id));
  }, [all, units]);
  const [cells, setCells] = useState<Record<string, { row: number | null; col: number | null }>>({});
  const [picked, setPicked] = useState<string | null>(null);

  useEffect(() => {
    setCells(Object.fromEntries(positions.map((p) => [p.id, { row: p.grid_row, col: p.grid_col }])));
  }, [positions]);

  const placed = positions.filter((p) => cells[p.id]?.row != null && cells[p.id]?.col != null);
  const unplaced = positions.filter((p) => !placed.includes(p));
  const maxRow = Math.max(-1, ...placed.map((p) => cells[p.id].row!));
  const maxCol = Math.max(-1, ...placed.map((p) => cells[p.id].col!));
  const extra = mode === 'edit' ? 1 : 0;
  const rows = Math.max(mode === 'edit' ? 3 : 1, maxRow + 1 + extra);
  const cols = Math.max(mode === 'edit' ? 5 : 1, maxCol + 1 + extra);
  const at = useMemo(() => {
    const m: Record<string, MapPosition> = {};
    placed.forEach((p) => (m[`${cells[p.id].row}:${cells[p.id].col}`] = p));
    return m;
  }, [placed, cells]);

  function commit(next: typeof cells) {
    setCells(next);
    onLayoutChange?.(Object.entries(next).map(([id, c]) => ({ id, row: c.row, col: c.col })));
  }

  function tapPosition(p: MapPosition) {
    if (mode !== 'edit') return onSelect?.(selectedId === p.id ? null : p);
    if (!picked) return setPicked(p.id);
    if (picked === p.id) return setPicked(null);
    // swap the two positions
    const a = cells[picked];
    const b = cells[p.id];
    commit({ ...cells, [picked]: { ...b }, [p.id]: { ...a } });
    setPicked(null);
  }

  function tapEmpty(row: number, col: number) {
    if (mode !== 'edit' || !picked) return;
    commit({ ...cells, [picked]: { row, col } });
    setPicked(null);
  }

  const cellH = compact ? 'h-24' : 'h-28';
  const hl = (p: MapPosition) => !highlightProduct || p.products.some((x) => x.product === highlightProduct);

  return (
    <div>
      {mode === 'edit' && (
        <p className="mb-2 text-xs text-muted">
          {picked
            ? `Now tap an empty square for ${positions.find((p) => p.id === picked)?.code} (or another position to swap).`
            : 'Tap a position, then tap where it belongs on the floor.'}
        </p>
      )}
      {units.length > 0 && (
        <div className={`mb-3 grid gap-3 ${units.length > 1 ? 'lg:grid-cols-2' : ''}`}>
          {units.map((u) => (
            <div key={u.name} className={`overflow-hidden rounded-2xl bg-[#2c2a27] shadow-lg ${mode === 'edit' ? 'opacity-70' : ''}`}>
              <div>
                <RackRoom3D
                  height={compact ? 'h-[min(60vh,420px)]' : 'h-[min(70vh,560px)]'}
                  title={u.name}
                  boxes={u.boxes}
                  levels={u.levels}
                  selectedId={selectedId}
                  dimIds={new Set(u.boxes.filter((b) => !hl(all.find((p) => p.id === b.id)!)).map((b) => b.id))}
                  onBox={mode === 'edit' ? undefined : (b) => tapPosition(all.find((p) => p.id === b.id)!)}
                />
              </div>
            </div>
          ))}
        </div>
      )}
      {placed.length === 0 && mode !== 'edit' ? (
        units.length ? null : (
        <p className="rounded-xl border border-dashed border-line-strong px-4 py-6 text-center text-sm text-muted">
          No floor layout yet. Use <b>Edit layout</b> to arrange your bays and racks.
        </p>
        )
      ) : (
        <div className="overflow-x-auto pb-1">
          <div
            className="grid gap-2 rounded-2xl bg-[repeating-linear-gradient(45deg,rgba(255,255,255,0.35)_0_8px,transparent_8px_16px)] p-2"
            style={{ gridTemplateColumns: `repeat(${cols}, minmax(${compact ? '5.5rem' : '7rem'}, 1fr))` }}
          >
            {Array.from({ length: rows * cols }, (_, i) => {
              const r = Math.floor(i / cols);
              const c = i % cols;
              const p = at[`${r}:${c}`];
              return (
                <div key={i} className={cellH}>
                  {p ? (
                    <Tile p={p} selected={selectedId === p.id || picked === p.id} dim={!hl(p)} onClick={() => tapPosition(p)} />
                  ) : (
                    <button
                      type="button"
                      onClick={() => tapEmpty(r, c)}
                      aria-label={`Empty square row ${r + 1} column ${c + 1}`}
                      className={`h-full w-full rounded-xl ${
                        mode === 'edit'
                          ? `border-2 border-dashed ${picked ? 'border-gold bg-gold-soft/40' : 'border-line-strong/60'}`
                          : 'border border-white/40'
                      }`}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
      {unplaced.length > 0 && (mode === 'edit' || placed.length > 0) && (
        <div className="mt-3">
          <div className="text-xs text-muted">{mode === 'edit' ? 'Not on the floor yet (tap, then tap a square):' : 'Not on the floor map:'}</div>
          <div className="mt-1 grid grid-cols-3 gap-2 sm:grid-cols-6">
            {unplaced.map((p) => (
              <div key={p.id} className={cellH}>
                <Tile p={p} selected={selectedId === p.id || picked === p.id} dim={!hl(p)} onClick={() => tapPosition(p)} />
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted">
        {Object.entries(PRODUCT_COLOR).map(([k, c]) => (
          <span key={k} className="inline-flex items-center gap-1">
            <span className="inline-block h-3 w-2.5 rounded-[2px]" style={{ background: c }} />
            {k === 'RED_CHERRY' ? 'Red cherry' : k === 'DRY_CHERRY' ? 'Dry cherry' : k === 'PARCHMENT' ? 'Parchment' : 'Green bean'}
          </span>
        ))}
        <span className="inline-flex items-center gap-1">
          <span className="inline-block h-2.5 w-2.5 rounded-full bg-cherry" /> re-dry
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="inline-block h-2.5 w-2.5 rounded-full bg-honey" /> watch
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="inline-block h-2.5 w-2.5 rounded-full bg-night-muted" /> check due
        </span>
      </div>
    </div>
  );
}
