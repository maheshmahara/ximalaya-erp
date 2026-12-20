"use client";

/**
 * The coffee's story: what the QR code on the bag opens. Real records only: origin, the farmers
 * who agreed to have their name on the bag, milling, roast and the cupping result.
 */
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { GRADE, gradeOf, NOTE_GROUPS } from "@/components/cupping/ScoreSheet";

interface Story {
  code: string;
  product: string;
  grams: number;
  kind: "BAG" | "DRIP";
  grind_label: string;
  roasted_on: string;
  best_before: string;
  name: string;
  level: string | null;
  score: number | null;
  notes: string[];
  use: string | null;
  cup_comment: string | null;
  screen: string | null;
  process: string | null;
  districts: string[];
  altitude: [number, number] | null;
  micro_lot: boolean;
  farmers_total: number;
  farmers: {
    name: string;
    district: string;
    altitude: number | null;
    share_pct: number;
  }[];
  harvest: [string, string] | null;
  milled_on: string | null;
  roast: {
    total_time: number | null;
    dev_time: number | null;
    dtr_pct: number | null;
    curve: { t: number[]; bt: (number | null)[] } | null;
  };
}

const d = (s: string) =>
  new Date(s).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
const m = (s: string) =>
  new Date(s).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
const mmss = (s: number | null) =>
  s == null
    ? ""
    : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
const noteColor = (n: string) =>
  NOTE_GROUPS.find(([, , ns]) => ns.includes(n))?.[1] ?? "#1e1d21";

function Curve({ c }: { c: { t: number[]; bt: (number | null)[] } }) {
  const pts = c.t
    .map((t, i) => [t, c.bt[i]] as const)
    .filter((p): p is readonly [number, number] => p[1] != null);
  if (pts.length < 5) return null;
  const tmax = Math.max(...pts.map((p) => p[0]));
  const hi = Math.max(...pts.map((p) => p[1])),
    lo = Math.min(...pts.map((p) => p[1]));
  const W = 320,
    H = 90;
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="mt-2 w-full"
      role="img"
      aria-label="Bean temperature during the roast"
    >
      <polyline
        points={pts
          .map(
            ([t, v]) =>
              `${(t / tmax) * (W - 8) + 4},${H - 8 - ((v - lo) / (hi - lo || 1)) * (H - 16)}`,
          )
          .join(" ")}
        fill="none"
        stroke="#c97a3f"
        strokeWidth={2.4}
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function StoryPage() {
  const params = useParams<{ code: string }>();
  const code = params?.code as string;
  const [s, setS] = useState<Story | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!code) return;
    fetch(`/api/procurement/packing/story/${encodeURIComponent(code)}`)
      .then(async (r) => {
        const x = await r.json();
        if (!r.ok) throw new Error(x.detail ?? "Not found");
        setS(x);
      })
      .catch((e) => setErr(e.message));
  }, [code]);

  const g = s?.score != null ? GRADE[gradeOf(s.score)] : null;
  const steps: { t: string; when: string | null; body: React.ReactNode }[] = s
    ? [
        {
          t: "Grown",
          when: s.harvest
            ? m(s.harvest[0]) === m(s.harvest[1])
              ? m(s.harvest[0])
              : `${m(s.harvest[0])} – ${m(s.harvest[1])}`
            : null,
          body: (
            <>
              Grown on smallholder farms in {s.districts.join(" and ")}
              {s.altitude
                ? `, ${s.altitude[0].toLocaleString("en-IN")}${s.altitude[1] !== s.altitude[0] ? `–${s.altitude[1].toLocaleString("en-IN")}` : ""} m above sea level`
                : ""}
              .
            </>
          ),
        },
        ...(s.milled_on
          ? [
              {
                t: "Processed & milled",
                when: s.milled_on ? d(s.milled_on) : null,
                body: (
                  <>
                    {s.process ? `${s.process} process. ` : ""}Dried to 11 %
                    moisture before hulling
                    {s.screen
                      ? `, sorted to ${s.screen.toLowerCase()} beans`
                      : ""}
                    .
                  </>
                ),
              },
            ]
          : []),
        {
          t: "Roasted",
          when: d(s.roasted_on),
          body: (
            <>
              {s.level ? `${s.level} roast` : "Roasted"} in Nepal
              {s.roast.total_time
                ? `, ${mmss(s.roast.total_time)} in the roaster`
                : ""}
              {s.roast.dev_time
                ? ` with ${mmss(s.roast.dev_time)} of development after first crack`
                : ""}
              .{s.roast.curve && <Curve c={s.roast.curve} />}
            </>
          ),
        },
        {
          t: "Cupped",
          when: null,
          body:
            s.score != null ? (
              <>
                Scored <b>{s.score.toFixed(2)}</b> in a blind cupping by our QC
                grader and his class, on the SCA form.
                {s.cup_comment ? (
                  <span className="mt-1 block italic">“{s.cup_comment}”</span>
                ) : null}
              </>
            ) : (
              "Cupped before packing."
            ),
        },
        {
          t: "Packed for you",
          when: null,
          body: <>Best before {d(s.best_before)}.</>,
        },
      ]
    : [];

  return (
    <div className="min-h-screen bg-cream">
      <header className="relative overflow-hidden bg-night px-5 pb-8 pt-6 text-night-text">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/ximalaya-logo.png" alt="Ximalaya" className="h-11" />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/brand/ximalaya-mark.png"
          alt=""
          aria-hidden
          className="pointer-events-none absolute -bottom-10 -right-8 w-56 opacity-[0.14]"
        />
        {s && (
          <div className="relative mt-5">
            <div className="text-xs uppercase tracking-[0.2em] text-night-muted">
              Nepal · {s.districts.join(", ")}
              {s.micro_lot ? " · micro-lot" : ""}
            </div>
            <h1 className="gold-text mt-1 font-display text-4xl leading-tight">
              {s.name}
            </h1>
            {g && (
              <div
                className="mt-3 inline-flex items-baseline gap-2 rounded-full px-3 py-1 text-white"
                style={{ background: g.color }}
              >
                <span className="font-display text-2xl">
                  {s.score!.toFixed(2)}
                </span>
                <span className="text-sm">{g.label} · SCA cupping score</span>
              </div>
            )}
          </div>
        )}
      </header>
      <main className="mx-auto max-w-xl px-5 pb-12">
        {err && (
          <p className="mt-6 rounded-xl bg-cherry-soft px-4 py-3 text-sm text-cherry">
            {err === "We could not find this pack code."
              ? `We could not find ${code}. Check the code on the bag.`
              : err}
          </p>
        )}
        {!s && !err && <p className="mt-6 text-sm text-muted">Loading…</p>}
        {s && (
          <>
            {s.notes.length > 0 && (
              <section className="mt-6">
                <h2 className="text-xs uppercase tracking-[0.18em] text-muted">
                  In the cup
                </h2>
                <div className="mt-2 flex flex-wrap gap-2">
                  {s.notes.map((n) => (
                    <span
                      key={n}
                      className="rounded-full px-3.5 py-1.5 text-white"
                      style={{ background: noteColor(n) }}
                    >
                      {n}
                    </span>
                  ))}
                </div>
                {s.use && (
                  <p className="mt-2 text-sm text-muted">
                    Best for {s.use.toLowerCase()}.
                  </p>
                )}
              </section>
            )}

            <section className="mt-6 rounded-2xl bg-white p-4 shadow-sm">
              <h2 className="text-xs uppercase tracking-[0.18em] text-muted">
                Grown by
              </h2>
              {s.farmers.length ? (
                <ul className="mt-2 space-y-1.5">
                  {s.farmers.map((f) => (
                    <li
                      key={f.name}
                      className="flex items-baseline justify-between gap-3"
                    >
                      <span className="font-display text-lg text-ink">
                        {f.name}
                      </span>
                      <span className="text-sm text-muted">
                        {f.district}
                        {f.altitude
                          ? ` · ${f.altitude.toLocaleString("en-IN")} m`
                          : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
              {s.farmers_total > s.farmers.length && (
                <p className="mt-1 text-sm text-muted">
                  {s.farmers.length
                    ? `and ${s.farmers_total - s.farmers.length} more `
                    : `${s.farmers_total} `}
                  smallholder farmer
                  {s.farmers_total - s.farmers.length === 1 ? "" : "s"}
                  {s.farmers.length ? "" : ` in ${s.districts.join(" and ")}`}.
                </p>
              )}
            </section>

            <section className="mt-6">
              <h2 className="text-xs uppercase tracking-[0.18em] text-muted">
                Its journey
              </h2>
              <ol className="mt-3 border-l-2 border-gold/50 pl-5">
                {steps.map((x) => (
                  <li key={x.t} className="relative pb-5">
                    <span className="absolute -left-[27px] top-1 h-3 w-3 rounded-full border-2 border-cream bg-gold" />
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="font-display text-lg text-ink">
                        {x.t}
                      </span>
                      {x.when && (
                        <span className="text-sm text-muted">{x.when}</span>
                      )}
                    </div>
                    <div className="mt-0.5 text-sm text-ink/80">{x.body}</div>
                  </li>
                ))}
              </ol>
            </section>

            <section className="mt-2 rounded-2xl bg-white p-4 text-sm shadow-sm">
              <div className="flex justify-between border-b border-line py-1.5">
                <span className="text-muted">Pack</span>
                <span>
                  {s.product} ·{" "}
                  {s.kind === "DRIP"
                    ? "ground for filter"
                    : s.grind_label.toLowerCase()}
                </span>
              </div>
              <div className="flex justify-between border-b border-line py-1.5">
                <span className="text-muted">Roasted</span>
                <span>{d(s.roasted_on)}</span>
              </div>
              <div className="flex justify-between border-b border-line py-1.5">
                <span className="text-muted">Best before</span>
                <span>{d(s.best_before)}</span>
              </div>
              <div className="flex justify-between py-1.5">
                <span className="text-muted">Lot</span>
                <span className="font-mono">{s.code}</span>
              </div>
            </section>
            <p className="mt-6 text-center text-xs text-muted">
              Ximalaya Coffee · grown, milled and roasted in Nepal
            </p>
          </>
        )}
      </main>
    </div>
  );
}
