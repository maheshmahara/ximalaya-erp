'use client';

/**
 * SCA cupping form for one sample, made for a phone at the cupping table:
 * 7 attributes on 6.00-10.00 in quarter points, cups out of 5 for uniformity / clean cup /
 * sweetness, taint and fault cups, flavour notes from the SCA wheel, and the live total.
 */
import { useState } from 'react';

export interface SheetAttrs {
  fragrance: number;
  flavor: number;
  aftertaste: number;
  acidity: number;
  body: number;
  balance: number;
  overall: number;
  uniformity: number;
  clean_cup: number;
  sweetness: number;
  taint_cups: number;
  fault_cups: number;
  acidity_intensity?: 'LOW' | 'MEDIUM' | 'HIGH' | null;
  body_level?: 'THIN' | 'MEDIUM' | 'HEAVY' | null;
}
export interface SampleSheet {
  attrs: SheetAttrs;
  notes: string[];
  comment: string;
  touched: boolean;
}

export const SCALE: [keyof SheetAttrs, string, string][] = [
  ['fragrance', 'Fragrance / aroma', 'dry grounds and the crust'],
  ['flavor', 'Flavor', 'taste and retro-nasal aroma together'],
  ['aftertaste', 'Aftertaste', 'what stays after you spit'],
  ['acidity', 'Acidity', 'bright and pleasant = high; sour = low'],
  ['body', 'Body', 'how it feels in the mouth'],
  ['balance', 'Balance', 'how flavor, acidity and body fit together'],
  ['overall', 'Overall', 'your own liking of the cup'],
];
export const CUPS: [keyof SheetAttrs, string][] = [
  ['uniformity', 'Uniformity'],
  ['clean_cup', 'Clean cup'],
  ['sweetness', 'Sweetness'],
];
export const NOTE_GROUPS: [string, string, string[]][] = [
  ['Fruity', '#c8453b', ['Berry', 'Blueberry', 'Strawberry', 'Cherry', 'Citrus', 'Orange', 'Lemon', 'Peach', 'Apricot', 'Apple', 'Grape', 'Tropical', 'Dried fruit', 'Raisin']],
  ['Floral', '#b15f9c', ['Floral', 'Jasmine', 'Rose', 'Black tea']],
  ['Sweet', '#d49c3d', ['Caramel', 'Honey', 'Brown sugar', 'Molasses', 'Vanilla', 'Maple']],
  ['Nutty / cocoa', '#7a4a2a', ['Chocolate', 'Dark chocolate', 'Cocoa', 'Almond', 'Hazelnut', 'Peanut', 'Nutty']],
  ['Spice', '#a0522d', ['Cinnamon', 'Clove', 'Pepper']],
  ['Roasted', '#5a4632', ['Toasty', 'Cereal', 'Malt', 'Smoky']],
  ['Other', '#6f6a63', ['Herbal', 'Earthy', 'Woody', 'Winey', 'Fermented', 'Green', 'Papery']],
];

export const blankSheet = (): SampleSheet => ({
  attrs: {
    fragrance: 7.5,
    flavor: 7.5,
    aftertaste: 7.5,
    acidity: 7.5,
    body: 7.5,
    balance: 7.5,
    overall: 7.5,
    uniformity: 5,
    clean_cup: 5,
    sweetness: 5,
    taint_cups: 0,
    fault_cups: 0,
    acidity_intensity: null,
    body_level: null,
  },
  notes: [],
  comment: '',
  touched: false,
});

export function sheetTotal(a: SheetAttrs) {
  const s = SCALE.reduce((t, [k]) => t + (a[k] as number), 0) + 2 * (a.uniformity + a.clean_cup + a.sweetness);
  return Math.round((s - 2 * a.taint_cups - 4 * a.fault_cups) * 100) / 100;
}
export const GRADE: Record<string, { label: string; color: string }> = {
  OUTSTANDING: { label: 'Outstanding', color: '#1f5e3c' },
  EXCELLENT: { label: 'Excellent', color: '#2e8b57' },
  VERY_GOOD: { label: 'Very good', color: '#8a5d14' },
  BELOW_SPECIALTY: { label: 'Below specialty', color: '#a8322a' },
};
export const gradeOf = (s: number) => (s >= 90 ? 'OUTSTANDING' : s >= 85 ? 'EXCELLENT' : s >= 80 ? 'VERY_GOOD' : 'BELOW_SPECIALTY');

function Cups({ value, onChange, label }: { value: number; onChange: (v: number) => void; label: string }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2">
      <span className="w-24 shrink-0 text-sm font-semibold text-ink">{label}</span>
      <span className="flex gap-1" role="group" aria-label={`${label}: ${value} of 5 cups`}>
        {[0, 1, 2, 3, 4].map((i) => {
          const on = i < value;
          return (
            <button
              key={i}
              type="button"
              aria-pressed={on}
              aria-label={`cup ${i + 1}`}
              onClick={() => onChange(on ? i : i + 1)}
              className={`grid h-10 w-10 place-items-center rounded-full border-2 text-base ${on ? 'border-leaf bg-leaf-soft text-leaf' : 'border-cherry/50 bg-cherry-soft text-cherry'}`}
            >
              {on ? '✓' : '✗'}
            </button>
          );
        })}
      </span>
      <span className="tabular w-10 text-right text-sm text-muted">{value * 2}</span>
    </div>
  );
}

export default function ScoreSheet({ value, onChange }: { value: SampleSheet; onChange: (v: SampleSheet) => void }) {
  const [custom, setCustom] = useState('');
  const a = value.attrs;
  const set = (patch: Partial<SheetAttrs>) => onChange({ ...value, attrs: { ...a, ...patch }, touched: true });
  const tot = sheetTotal(a);
  const g = GRADE[gradeOf(tot)];
  const toggle = (n: string) => onChange({ ...value, touched: true, notes: value.notes.includes(n) ? value.notes.filter((x) => x !== n) : [...value.notes, n] });
  return (
    <div>
      <div className="mb-3 flex items-center justify-between rounded-2xl bg-white px-4 py-2">
        <span className="text-sm text-muted">Total</span>
        <span className="flex items-baseline gap-2">
          <span className="tabular font-display text-3xl text-ink">{tot.toFixed(2)}</span>
          <span className="text-sm font-semibold" style={{ color: g.color }}>
            {g.label}
          </span>
        </span>
      </div>

      <div className="space-y-3">
        {SCALE.map(([k, label, hint]) => {
          const v = a[k] as number;
          return (
            <div key={k} className="rounded-2xl border border-line bg-white px-3 py-2.5">
              <div className="flex items-baseline justify-between">
                <span>
                  <span className="text-sm font-semibold text-ink">{label}</span>
                  <span className="ml-2 text-xs text-muted">{hint}</span>
                </span>
                <span className="tabular font-display text-2xl text-ink">{v.toFixed(2)}</span>
              </div>
              <div className="mt-1 flex items-center gap-2">
                <button type="button" aria-label={`${label} minus a quarter`} onClick={() => set({ [k]: Math.max(6, v - 0.25) } as Partial<SheetAttrs>)} className="h-10 w-10 shrink-0 rounded-full border border-line text-lg">
                  −
                </button>
                <input
                  type="range"
                  min={6}
                  max={10}
                  step={0.25}
                  value={v}
                  aria-label={label}
                  onChange={(e) => set({ [k]: parseFloat(e.target.value) } as Partial<SheetAttrs>)}
                  className="h-10 w-full accent-[#8a5d14]"
                />
                <button type="button" aria-label={`${label} plus a quarter`} onClick={() => set({ [k]: Math.min(10, v + 0.25) } as Partial<SheetAttrs>)} className="h-10 w-10 shrink-0 rounded-full border border-line text-lg">
                  +
                </button>
              </div>
              {k === 'acidity' && (
                <div className="mt-1 flex gap-1.5 text-xs">
                  <span className="mr-1 self-center text-muted">Intensity</span>
                  {(['LOW', 'MEDIUM', 'HIGH'] as const).map((x) => (
                    <button key={x} type="button" onClick={() => set({ acidity_intensity: a.acidity_intensity === x ? null : x })} className={`rounded-full border px-3 py-1 ${a.acidity_intensity === x ? 'border-roast bg-roast text-white' : 'border-line'}`}>
                      {x.toLowerCase()}
                    </button>
                  ))}
                </div>
              )}
              {k === 'body' && (
                <div className="mt-1 flex gap-1.5 text-xs">
                  <span className="mr-1 self-center text-muted">Level</span>
                  {(['THIN', 'MEDIUM', 'HEAVY'] as const).map((x) => (
                    <button key={x} type="button" onClick={() => set({ body_level: a.body_level === x ? null : x })} className={`rounded-full border px-3 py-1 ${a.body_level === x ? 'border-roast bg-roast text-white' : 'border-line'}`}>
                      {x.toLowerCase()}
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}

        <div className="rounded-2xl border border-line bg-white px-3 py-1">
          <p className="pt-2 text-xs text-muted">5 cups each. Tap a cup that fails.</p>
          {CUPS.map(([k, label]) => (
            <Cups key={k} label={label} value={a[k] as number} onChange={(v) => set({ [k]: v } as Partial<SheetAttrs>)} />
          ))}
        </div>

        <div className="rounded-2xl border border-line bg-white px-3 py-2.5">
          <span className="text-sm font-semibold text-ink">Defects</span>
          {(
            [
              ['taint_cups', 'Taint (−2 per cup)', 'noticeable off-flavour, not dominant'],
              ['fault_cups', 'Fault (−4 per cup)', 'off-flavour that spoils the cup'],
            ] as const
          ).map(([k, label, hint]) => (
            <div key={k} className="mt-2 flex items-center justify-between gap-2">
              <span>
                <span className="block text-sm text-ink">{label}</span>
                <span className="block text-xs text-muted">{hint}</span>
              </span>
              <span className="flex items-center gap-2">
                <button type="button" aria-label={`${label} fewer`} onClick={() => set({ [k]: Math.max(0, a[k] - 1) } as Partial<SheetAttrs>)} className="h-10 w-10 rounded-full border border-line text-lg">
                  −
                </button>
                <span className="tabular w-6 text-center text-lg">{a[k]}</span>
                <button type="button" aria-label={`${label} more`} onClick={() => set({ [k]: Math.min(5, a[k] + 1) } as Partial<SheetAttrs>)} className="h-10 w-10 rounded-full border border-line text-lg">
                  +
                </button>
              </span>
            </div>
          ))}
        </div>

        <div className="rounded-2xl border border-line bg-white px-3 py-2.5">
          <span className="text-sm font-semibold text-ink">Flavour notes</span>
          {NOTE_GROUPS.map(([g2, col, notes]) => (
            <div key={g2} className="mt-2">
              <div className="text-xs font-semibold" style={{ color: col }}>
                {g2}
              </div>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {notes.map((n) => {
                  const on = value.notes.includes(n);
                  return (
                    <button key={n} type="button" aria-pressed={on} onClick={() => toggle(n)} className="rounded-full border px-3 py-1.5 text-sm" style={on ? { background: col, borderColor: col, color: '#fff' } : { borderColor: '#e7e2d9' }}>
                      {n}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          <div className="mt-3 flex gap-2">
            <input value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="Another note" className="h-10 flex-1 rounded-xl border border-line px-3 text-sm" />
            <button
              type="button"
              onClick={() => {
                const n = custom.trim();
                if (n && !value.notes.includes(n)) onChange({ ...value, touched: true, notes: [...value.notes, n.slice(0, 30)] });
                setCustom('');
              }}
              className="h-10 rounded-xl border border-line px-3 text-sm"
            >
              Add
            </button>
          </div>
          {value.notes.filter((n) => !NOTE_GROUPS.some(([, , ns]) => ns.includes(n))).length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {value.notes
                .filter((n) => !NOTE_GROUPS.some(([, , ns]) => ns.includes(n)))
                .map((n) => (
                  <button key={n} type="button" onClick={() => toggle(n)} className="rounded-full bg-roast px-3 py-1.5 text-sm text-white">
                    {n} ×
                  </button>
                ))}
            </div>
          )}
        </div>

        <textarea
          value={value.comment}
          onChange={(e) => onChange({ ...value, touched: true, comment: e.target.value.slice(0, 300) })}
          placeholder="Comment (optional)"
          rows={2}
          className="w-full rounded-2xl border border-line bg-white px-3 py-2 text-sm"
        />
      </div>
    </div>
  );
}
