import type { Metadata, Viewport } from "next";
import "./globals.css";
import { AuthProvider } from "@/context/AuthContext";
import AppShell from "@/components/layout/AppShell";

export const metadata: Metadata = {
  title: "Ximalaya Coffee ERP",
  description: "Farm-to-cup traceability, processing, roasting and sales for Ximalaya Coffee.",
};

// Browser/phone chrome in the logo's charcoal
export const viewport: Viewport = { themeColor: "#1e1d21" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-cream text-ink">
        <AuthProvider>
          <AppShell>{children}</AppShell>
        </AuthProvider>
      </body>
    </html>
  );
}
