"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { NAV, PUBLIC_PREFIXES, isActive } from "./nav";
import Header from "./Header";

function Brand() {
  return (
    <Link href="/" className="block px-3 pb-2 pt-1" aria-label="Ximalaya Coffee ERP, home">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/ximalaya-logo.png" alt="Ximalaya" width={598} height={298} className="h-auto w-40" />
      <span className="mt-1 block text-[11px] uppercase tracking-[0.22em] text-night-muted">Coffee ERP</span>
    </Link>
  );
}

function SideNav({ pathname, onNavigate }: { pathname: string; onNavigate?: () => void }) {
  return (
    <nav className="space-y-6" aria-label="Main">
      {NAV.map((group) => (
        <div key={group.label}>
          <div className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-night-muted">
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
                    className={`block rounded-lg border-l-2 px-3 py-2 text-sm transition-colors ${
                      active
                        ? "border-gold bg-night-2 font-semibold text-gold-bright"
                        : "border-transparent text-night-text hover:bg-night-2 hover:text-white"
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
      <aside className="sticky top-0 hidden h-screen flex-col gap-6 overflow-y-auto border-r border-night-line bg-night px-3 py-5 lg:flex">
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
          <aside className="relative flex h-full w-72 flex-col gap-6 overflow-y-auto bg-night px-3 py-5 shadow-xl">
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
