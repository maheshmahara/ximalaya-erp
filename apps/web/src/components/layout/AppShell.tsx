"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { NAV, PUBLIC_PREFIXES, isActive } from "./nav";
import Header from "./Header";

function Brand() {
  return (
    <Link href="/" className="flex items-center gap-3 px-2">
      <span className="grid h-9 w-9 place-items-center rounded-full bg-roast text-cream font-display text-lg">
        X
      </span>
      <span className="leading-tight">
        <span className="block font-display text-[17px] text-ink">Ximalaya</span>
        <span className="block text-[11px] uppercase tracking-[0.14em] text-muted">Coffee ERP</span>
      </span>
    </Link>
  );
}

function SideNav({ pathname, onNavigate }: { pathname: string; onNavigate?: () => void }) {
  return (
    <nav className="space-y-6" aria-label="Main">
      {NAV.map((group) => (
        <div key={group.label}>
          <div className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">
            {group.label}
          </div>
          <ul className="space-y-0.5">
            {group.items.map((item) => {
              const active = isActive(pathname, item.href);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={onNavigate}
                    aria-current={active ? "page" : undefined}
                    className={`block rounded-lg px-3 py-2 text-sm transition-colors ${
                      active
                        ? "bg-roast-soft font-semibold text-roast"
                        : "text-ink/80 hover:bg-roast-soft/60 hover:text-ink"
                    }`}
                  >
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "/";
  const [open, setOpen] = useState(false);

  useEffect(() => setOpen(false), [pathname]);

  if (PUBLIC_PREFIXES.some((p) => pathname.startsWith(p))) {
    return <main className="min-h-screen">{children}</main>;
  }

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[248px_1fr]">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-screen flex-col gap-6 overflow-y-auto border-r border-line bg-paper px-3 py-5 lg:flex">
        <Brand />
        <SideNav pathname={pathname} />
      </aside>

      {/* Mobile drawer */}
      {open && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            aria-label="Close menu"
            className="absolute inset-0 bg-ink/30"
            onClick={() => setOpen(false)}
          />
          <aside className="relative flex h-full w-72 flex-col gap-6 overflow-y-auto bg-paper px-3 py-5 shadow-xl">
            <Brand />
            <SideNav pathname={pathname} onNavigate={() => setOpen(false)} />
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-col">
        <Header onMenu={() => setOpen(true)} />
        <main className="flex-1">{children}</main>
      </div>
    </div>
  );
}
