"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/context/AuthContext";

interface Summary {
  procurement: {
    total_cherry_intake_kg: number;
    active_farmers_count: number;
    grade_a_percentage: number;
  };
  financials: {
    currency: string;
    pending_sync_liabilities: number;
    average_price_per_kg: number;
  };
  warehouse_mass_balance: {
    fresh_cherry_kg: number;
    wet_parchment_kg: number;
    dry_parchment_kg: number;
    milled_green_beans_kg: number;
    roasted_whole_beans_kg: number;
    packaged_drip_boxes: number;
  };
}

const kg = (n: number) => `${Math.round(n).toLocaleString("en-IN")} kg`;
const num = (n: number) => Math.round(n).toLocaleString("en-IN");

const STAGES: { key: keyof Summary["warehouse_mass_balance"]; label: string; unit: "kg" | "boxes"; href: string }[] = [
  { key: "fresh_cherry_kg", label: "Fresh cherry", unit: "kg", href: "/procurement" },
  { key: "wet_parchment_kg", label: "Wet parchment", unit: "kg", href: "/milling" },
  { key: "dry_parchment_kg", label: "Dry parchment", unit: "kg", href: "/milling" },
  { key: "milled_green_beans_kg", label: "Green beans", unit: "kg", href: "/warehouse" },
  { key: "roasted_whole_beans_kg", label: "Roasted", unit: "kg", href: "/roasting" },
  { key: "packaged_drip_boxes", label: "Drip boxes", unit: "boxes", href: "/packaging" },
];

const ACTIONS = [
  { title: "Record cherry intake", desc: "Weigh a farmer's delivery and log the payout.", href: "/intake/mobile" },
  { title: "Check the store", desc: "Green-bean stock, moisture and allocations.", href: "/warehouse" },
  { title: "Start a roast", desc: "Live curve from the roaster, then drop and settle.", href: "/roasting/live" },
  { title: "Cup a lot", desc: "SCA score sheet and defects for QC.", href: "/roasting/cupping" },
  { title: "Make a sale", desc: "Point of sale with 13% VAT invoice.", href: "/sales/pos" },
  { title: "Trace a lot", desc: "The public page a customer sees from the QR code.", href: "/lot/PK-2083-GUL-001" },
];

function greeting() {
  const h = new Date().getHours();
  if (h < 12) return "Good morning";
  if (h < 17) return "Good afternoon";
  return "Good evening";
}

export default function HomePage() {
  const { user } = useAuth();
  const [data, setData] = useState<Summary | null>(null);
  const [failed, setFailed] = useState(false);
  const [apiUp, setApiUp] = useState<boolean | null>(null);

  useEffect(() => {
    fetch("/api/analytics/dashboard")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then(setData)
      .catch(() => setFailed(true));
    fetch("/healthz")
      .then((r) => setApiUp(r.ok))
      .catch(() => setApiUp(false));
  }, []);

  const firstName = user?.full_name?.split(" ")[0];
  const mb = data?.warehouse_mass_balance;

  return (
    <div className="mx-auto max-w-6xl space-y-10 px-4 py-8 sm:px-8 sm:py-10">
      {/* Greeting */}
      <section className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl text-ink sm:text-4xl">
            {greeting()}
            {firstName ? `, ${firstName}` : ""}
          </h1>
          <p className="mt-1 text-muted">Here is where the coffee is today, from cherry to cup.</p>
        </div>
        <div className="flex items-center gap-2 rounded-full border border-line bg-paper px-3 py-1 text-xs text-muted">
          <span
            className={`h-2 w-2 rounded-full ${
              apiUp === null ? "bg-line-strong" : apiUp ? "bg-leaf" : "bg-cherry"
            }`}
          />
          {apiUp === null ? "Checking system" : apiUp ? "System online" : "API not responding"}
        </div>
      </section>

      {/* Coffee flow */}
      <section>
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="text-sm font-semibold uppercase tracking-[0.12em] text-muted">Coffee on hand</h2>
          {data && <span className="text-xs text-muted">Sample figures until live stock is connected</span>}
        </div>

        {failed ? (
          <div className="rounded-2xl border border-cherry/30 bg-cherry-soft px-5 py-4 text-sm text-cherry">
            Stock figures could not be loaded. The API may be restarting; try again in a minute.
          </div>
        ) : (
          <ol className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {STAGES.map((s, i) => (
              <li key={s.key}>
                <Link
                  href={s.href}
                  className="group block h-full rounded-2xl border border-line bg-paper p-4 transition-colors hover:border-roast/40"
                >
                  <div className="flex items-center gap-2 text-xs text-muted">
                    <span className="grid h-5 w-5 place-items-center rounded-full bg-roast-soft text-[10px] font-semibold text-roast">
                      {i + 1}
                    </span>
                    {s.label}
                  </div>
                  <div className="tabular mt-3 font-display text-2xl text-ink">
                    {mb ? num(mb[s.key]) : "—"}
                  </div>
                  <div className="text-xs text-muted">{s.unit}</div>
                </Link>
              </li>
            ))}
          </ol>
        )}
      </section>

      {/* Key numbers */}
      {data && (
        <section className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-2xl border border-line bg-paper p-5">
            <div className="text-sm text-muted">Cherry bought this season</div>
            <div className="tabular mt-2 font-display text-3xl text-ink">{kg(data.procurement.total_cherry_intake_kg)}</div>
            <div className="mt-1 text-sm text-muted">
              from {num(data.procurement.active_farmers_count)} farmers · {data.procurement.grade_a_percentage}% grade A
            </div>
          </div>
          <div className="rounded-2xl border border-line bg-paper p-5">
            <div className="text-sm text-muted">Average price paid</div>
            <div className="tabular mt-2 font-display text-3xl text-ink">
              रु {num(data.financials.average_price_per_kg)}
              <span className="text-base text-muted"> / kg</span>
            </div>
            <div className="mt-1 text-sm text-muted">fresh cherry, farm gate</div>
          </div>
          <div className="rounded-2xl border border-honey/30 bg-honey-soft p-5">
            <div className="text-sm text-honey">Farmer payouts waiting</div>
            <div className="tabular mt-2 font-display text-3xl text-ink">
              रु {num(data.financials.pending_sync_liabilities)}
            </div>
            <Link href="/procurement" className="mt-1 inline-block text-sm font-medium text-roast hover:underline">
              Review payouts →
            </Link>
          </div>
        </section>
      )}

      {/* Quick actions */}
      <section>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-[0.12em] text-muted">What do you want to do?</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {ACTIONS.map((a) => (
            <Link
              key={a.href}
              href={a.href}
              className="group rounded-2xl border border-line bg-paper p-5 transition-colors hover:border-roast/40 hover:bg-roast-soft/30"
            >
              <div className="font-semibold text-ink group-hover:text-roast">{a.title}</div>
              <p className="mt-1 text-sm text-muted">{a.desc}</p>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
