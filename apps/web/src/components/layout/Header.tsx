"use client";

import React from "react";
import { useAuth } from "@/context/AuthContext";
import LoginModal from "@/components/auth/LoginModal";

const ROLE_STYLE: Record<string, string> = {
  ADMIN: "bg-cherry-soft text-cherry",
  MANAGER: "bg-honey-soft text-honey",
  OPERATOR: "bg-leaf-soft text-leaf",
};

export default function Header({ onMenu }: { onMenu?: () => void }) {
  const { user, isAuthenticated, logout, openLoginModal, token } = useAuth();

  const handlePrintLabels = async () => {
    if (!token) {
      openLoginModal();
      return;
    }
    try {
      const res = await fetch("/api/packaging/print-labels?lot_code=PK-2083-GUL-001", {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          alert("You need the OPERATOR role to print labels.");
          return;
        }
        throw new Error("Print failed");
      }
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "labels_PK-2083-GUL-001.pdf";
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      a.remove();
    } catch {
      alert("Could not download the label sheet.");
    }
  };

  return (
    <>
      <header className="sticky top-0 z-40 flex items-center justify-between gap-3 border-b border-line bg-cream/90 px-4 py-3 backdrop-blur sm:px-8">
        <div className="flex items-center gap-3">
          <button
            onClick={onMenu}
            aria-label="Open menu"
            className="rounded-lg border border-line bg-paper p-2 text-ink lg:hidden"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M4 7h16M4 12h16M4 17h16" strokeLinecap="round" />
            </svg>
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/brand/ximalaya-logo.png"
            alt="Ximalaya"
            width={598}
            height={298}
            className="h-10 w-auto rounded-lg bg-night px-2 py-1 lg:hidden"
          />
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          <button
            onClick={handlePrintLabels}
            title="Download an A4 sheet of 24 lot labels"
            className="hidden whitespace-nowrap rounded-lg border border-line bg-paper px-3 py-1.5 text-sm text-ink transition-colors hover:border-line-strong sm:inline-block"
          >
            Print labels
          </button>

          {isAuthenticated && user ? (
            <div className="flex items-center gap-3">
              <div className="hidden text-right sm:block">
                <div className="text-sm font-medium leading-tight text-ink">{user.full_name}</div>
                <span
                  className={`mt-0.5 inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                    ROLE_STYLE[user.role] || ROLE_STYLE.OPERATOR
                  }`}
                >
                  {user.role}
                </span>
              </div>
              <button
                onClick={logout}
                className="rounded-lg px-3 py-1.5 text-sm text-muted transition-colors hover:bg-roast-soft hover:text-ink"
              >
                Sign out
              </button>
            </div>
          ) : (
            <button
              onClick={openLoginModal}
              className="whitespace-nowrap rounded-lg bg-roast px-4 py-1.5 text-sm font-semibold text-cream transition-colors hover:bg-gold-deep"
            >
              Sign in
            </button>
          )}
        </div>
      </header>
      <LoginModal />
    </>
  );
}
