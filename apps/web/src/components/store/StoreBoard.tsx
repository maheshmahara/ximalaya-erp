'use client';

/**
 * The store's jobs as a board: one column per job, cards oldest first, one button per card.
 * Columns follow the coffee: receive → put in a box → check moisture → count → ready to go out → done today.
 */
import type { ReactNode } from 'react';
import { IMG, PNAME, kg } from '@/components/workspace/jobForms';
import type { Task } from '@/components/workspace/jobForms';

export interface BoardBatch {
  code: string;
  kind: string;
  product: string;
  kg: number;
  age_days: number;
  bag_count: number | null;
  last_moisture_pct: number | null;
  moisture_flag: string | null;
  check_due: boolean;
  position_id: string | null;
  position: string | null;
}
export interface CountDue {
  position_id: string;
  code: string;
  label: string | null;
  kg: number;
  batches: number;
  last_count: string | null;
  since: string | null;
}
export interface DoneMove {
  kind: string;
  kg_change: number;
  kg_after: number;
  moisture_pct: number | null;
  note: string | null;
  by: string | null;
  at: string;
  code: string;
  product: string;
  from_pos: string | null;
  to_pos: string | null;
}

export type BoardOpen =
  | { k: 'con'; id: string }
  | { k: 'batch'; code: string; tab: string }
  | { k: 'box'; id: string; tab: string };

const days = (iso: string | null) => (iso ? Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86400000)) : null);
const hm = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const waited = (d: number) => (d < 1 ? 'today' : d === 1 ? '1 day' : `${d} days`);

const TONE = {
  gold: { bar: 'bg-[#e0a020]', soft: 'bg-[#fbefd2] text-[#7a5200]' },
  honey: { bar: 'bg-honey', soft: 'bg-honey-soft text-honey' },
  red: { bar: 'bg-cherry', soft: 'bg-cherry-soft text-cherry' },
  teal: { bar: 'bg-[#0f6e5f]', soft: 'bg-[#dcefeb] text-[#0f5e52]' },
  green: { bar: 'bg-[#2e8b57]', soft: 'bg-[#e3f2e8] text-[#1f5e3a]' },
  grey: { bar: 'bg-[#8a8178]', soft: 'bg-[#eee8e0] text-[#5b534b]' },
} as const;
type Tone = keyof typeof TONE;

function Column({ no, title, hint, count, tone, children }: { no: string; title: string; hint: string; count: number; tone: Tone; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex w-[276px] shrink-0 snap-start flex-col rounded-3xl border border-[#e6dccd] bg-[#faf6ef]/90 shadow-sm">
      <header className="border-b border-[#ece3d6] px-4 pb-3 pt-3.5">
        <div className="flex items-center gap-2">
          <span className={`grid h-6 w-6 place-items-center rounded-full text-[11px] font-bold text-white ${TONE[tone].bar}`}>{no}</span>
          <h3 className="flex-1 text-[15px] font-semibold text-ink">{title}</h3>
          <span className={`tabular min-w-7 rounded-full px-2 py-0.5 text-center text-xs font-bold ${count ? TONE[tone].soft : 'bg-[#eee8e0] text-[#8a8178]'}`}>{count}</span>
        </div>
        <p className="mt-1 pl-8 text-xs text-muted">{hint}</p>
      </header>
      <div className="flex-1 space-y-2 overflow-y-auto p-2.5">
        {count ? (
          children
        ) : (
          <p className="rounded-2xl border border-dashed border-[#ddd2c2] px-3 py-6 text-center text-sm text-muted">✓ Nothing waiting</p>
        )}
      </div>
    </section>
  );
}

function Card({
  tone,
  img,
  code,
  what,
  lines,
  badge,
  badgeTone,
  action,
  locked,
  onClick,
}: {
  tone: Tone;
  img?: string;
  code: string;
  what: string;
  lines: (string | null | false | undefined)[];
  badge?: string;
  badgeTone?: Tone;
  action: string;
  locked?: string;
  onClick: () => void;
}) {
  return (
    <article className="relative overflow-hidden rounded-2xl border border-[#ece3d6] bg-white shadow-[0_1px_2px_rgba(40,25,10,0.06)]">
      <span className={`absolute inset-y-0 left-0 w-1 ${TONE[tone].bar}`} aria-hidden />
      <div className="flex gap-2.5 px-3.5 pb-2 pt-3">
        {img && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={img} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover" />
        )}
        <div className="min-w-0 flex-1">
          <div className="truncate font-mono text-[13px] font-semibold text-ink">{code}</div>
          <div className="truncate text-sm text-ink">{what}</div>
          {lines.filter(Boolean).map((l, i) => (
            <div key={i} className="truncate text-xs text-muted">
              {l}
            </div>
          ))}
        </div>
      </div>
      {badge && (
        <div className="px-3.5 pb-2">
          <span className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${TONE[badgeTone ?? tone].soft}`}>{badge}</span>
        </div>
      )}
      {locked ? (
        <div className="mx-3 mb-3 rounded-xl bg-cherry-soft px-3 py-2 text-xs font-semibold text-cherry">🔒 {locked}</div>
      ) : (
        <button type="button" onClick={onClick} className="mx-3 mb-3 flex min-h-11 w-[calc(100%-1.5rem)] items-center justify-center rounded-xl bg-[#1e1d21] text-sm font-semibold text-gold-bright transition hover:bg-black">
          {action}
        </button>
      )}
    </article>
  );
}

const DONE: Record<string, [string, (m: DoneMove) => string]> = {
  RECEIPT: ['⤓', (m) => `received ${kg(m.kg_change)}${m.to_pos ? ` into ${m.to_pos}` : ''}`],
  PUT_AWAY: ['▤', (m) => (m.from_pos ? `moved ${m.from_pos} → ${m.to_pos}` : `put in ${m.to_pos}`)],
  MOISTURE_CHECK: ['💧', (m) => `moisture ${m.moisture_pct} %`],
  STOCK_COUNT: ['✓', (m) => `counted ${kg(m.kg_after)}${m.kg_change ? ` (${m.kg_change > 0 ? '+' : ''}${kg(m.kg_change)})` : ', as booked'}`],
  ADJUSTMENT: ['±', (m) => `adjusted ${m.kg_change > 0 ? '+' : ''}${kg(m.kg_change)}`],
  ISSUE: ['→', (m) => `sent out ${kg(-m.kg_change)}${m.note ? ` · ${m.note}` : ''}`],
  PLAN: ['◷', () => 'planned'],
  RETURN: ['↩', (m) => `returned ${kg(m.kg_change)}`],
};

export default function StoreBoard({
  arriving,
  loose,
  batches,
  outTasks,
  countDue,
  countEvery,
  done,
  bestBox,
  onOpen,
}: {
  arriving: Task[];
  loose: BoardBatch[];
  batches: BoardBatch[];
  outTasks: Task[];
  countDue: CountDue[];
  countEvery: number;
  done: DoneMove[];
  bestBox: (b: BoardBatch) => string | null;
  onOpen: (o: BoardOpen) => void;
}) {
  const rank = (b: BoardBatch) => (b.moisture_flag === 'REDRY' ? 0 : b.moisture_flag === 'WATCH' ? 1 : 2);
  const moist = batches
    .filter((b) => b.position_id && (b.moisture_flag === 'REDRY' || b.moisture_flag === 'WATCH' || b.check_due))
    .sort((a, b) => rank(a) - rank(b) || b.age_days - a.age_days);
  const byCode = new Map(batches.map((b) => [b.code, b]));
  const out = outTasks.slice().sort((a, b) => (byCode.get(b.codes[0])?.age_days ?? 0) - (byCode.get(a.codes[0])?.age_days ?? 0));
  const looseSorted = loose.slice().sort((a, b) => b.age_days - a.age_days);

  return (
    <div className="flex h-full snap-x gap-3 overflow-x-auto px-3 pb-3">
      <Column no="1" title="Receive" hint="Weigh each lot in and put it straight in a box." count={arriving.length} tone="gold">
        {arriving.map((t) => (
          <Card key={t.id} tone="gold" code={t.codes[0]} what={t.sub.split(' · ')[0]} lines={[t.sub.split(' · ').slice(1).join(' · '), `${kg(t.kg, 0)} on the way`]} badge={t.urgent ? 'late' : undefined} badgeTone="red" action="Receive" onClick={() => onOpen({ k: 'con', id: t.id })} />
        ))}
      </Column>

      <Column no="2" title="Put in a box" hint="Nothing moves on until it is in a store place." count={looseSorted.length} tone="honey">
        {looseSorted.map((b) => {
          const best = bestBox(b);
          return (
            <Card
              key={b.code}
              tone="honey"
              img={IMG[b.product]}
              code={b.code}
              what={`${PNAME[b.product]}${b.kind === 'MICRO' ? ' · micro-lot' : ''}`}
              lines={[`${kg(b.kg)}${b.bag_count ? ` · ${b.bag_count} bags` : ''}`, best ? `Best box: ${best}` : 'No free box big enough']}
              badge={`waiting ${waited(b.age_days)}`}
              badgeTone={b.age_days >= 1 ? 'red' : 'honey'}
              action="Put in a box"
              onClick={() => onOpen({ k: 'batch', code: b.code, tab: 'place' })}
            />
          );
        })}
      </Column>

      <Column no="3" title="Check moisture" hint="Re-dry first, then watch, then routine checks." count={moist.length} tone="teal">
        {moist.map((b) => (
          <Card
            key={b.code}
            tone={b.moisture_flag === 'REDRY' ? 'red' : 'teal'}
            img={IMG[b.product]}
            code={b.code}
            what={PNAME[b.product]}
            lines={[`in ${b.position}`, b.last_moisture_pct != null ? `last reading ${b.last_moisture_pct} %` : 'no reading yet']}
            badge={b.moisture_flag === 'REDRY' ? 're-dry' : b.moisture_flag === 'WATCH' ? 'watch' : 'check due'}
            badgeTone={b.moisture_flag === 'REDRY' ? 'red' : b.moisture_flag === 'WATCH' ? 'honey' : 'grey'}
            action="Take readings"
            onClick={() => onOpen({ k: 'batch', code: b.code, tab: 'moist' })}
          />
        ))}
      </Column>

      <Column no="4" title="Count" hint={`Every place with coffee is counted at least every ${countEvery} days.`} count={countDue.length} tone="grey">
        {countDue.map((c) => {
          const d = days(c.last_count ?? c.since);
          return (
            <Card
              key={c.position_id}
              tone="grey"
              code={c.code}
              what={c.label ?? 'Store place'}
              lines={[`${kg(c.kg)} · ${c.batches} batch${c.batches === 1 ? '' : 'es'}`, c.last_count ? `last counted ${d} days ago` : `never counted (in for ${d} days)`]}
              badge="count due"
              action="Count this place"
              onClick={() => onOpen({ k: 'box', id: c.position_id, tab: 'count' })}
            />
          );
        })}
      </Column>

      <Column no="5" title="Ready to go out" hint="To milling, roasting, cupping or packing." count={out.length} tone="green">
        {out.map((t) => {
          const b = byCode.get(t.codes[0]);
          const wet = b?.moisture_flag === 'REDRY';
          return (
            <Card
              key={t.id}
              tone="green"
              img={b ? IMG[b.product] : undefined}
              code={t.codes[0]}
              what={t.title}
              lines={[b ? `${kg(b.kg)} · in ${b.position ?? '—'}` : t.sub, b?.last_moisture_pct != null ? `moisture ${b.last_moisture_pct} %` : null]}
              badge={t.type === 'mill_start' ? 'milling' : t.type === 'roast' ? 'roasting' : t.type === 'sample' ? 'cupping' : 'packing'}
              action={t.action ?? 'Send out'}
              locked={wet ? 'Too wet: re-dry and take a new reading first' : undefined}
              onClick={() => onOpen({ k: 'batch', code: t.codes[0], tab: `t:${t.id}` })}
            />
          );
        })}
      </Column>

      <section aria-label="Done today" className="flex w-[276px] shrink-0 snap-start flex-col rounded-3xl border border-[#e6dccd] bg-[#f3eee6]/90">
        <header className="border-b border-[#e6dccd] px-4 pb-3 pt-3.5">
          <div className="flex items-center gap-2">
            <span className="grid h-6 w-6 place-items-center rounded-full bg-[#2e8b57] text-[11px] font-bold text-white">✓</span>
            <h3 className="flex-1 text-[15px] font-semibold text-ink">Done today</h3>
            <span className="tabular rounded-full bg-[#e3f2e8] px-2 py-0.5 text-xs font-bold text-[#1f5e3a]">{done.length}</span>
          </div>
          <p className="mt-1 pl-8 text-xs text-muted">Every change is in the store ledger.</p>
        </header>
        <ol className="flex-1 space-y-1 overflow-y-auto p-2.5">
          {done.length ? (
            done.map((m, i) => {
              const [ic, say] = DONE[m.kind] ?? ['·', () => m.kind.toLowerCase()];
              return (
                <li key={i} className="flex gap-2.5 rounded-xl bg-white/70 px-3 py-2">
                  <span className="mt-0.5 w-5 shrink-0 text-center text-sm" aria-hidden>
                    {ic}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] text-ink">
                      <b className="font-mono">{m.code}</b> {say(m)}
                    </span>
                    <span className="block truncate text-[11px] text-muted">
                      {hm(m.at)}
                      {m.by ? ` · ${m.by}` : ''} · {PNAME[m.product] ?? m.product}
                    </span>
                  </span>
                </li>
              );
            })
          ) : (
            <li className="px-3 py-6 text-center text-sm text-muted">Nothing recorded yet today.</li>
          )}
        </ol>
      </section>
    </div>
  );
}
