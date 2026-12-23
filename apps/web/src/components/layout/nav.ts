// Navigation follows the coffee's own path: field -> mill -> store -> roastery -> sale.
export interface NavItem {
  label: string;
  href: string;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export const NAV: NavGroup[] = [
  {
    label: "Overview",
    items: [
      { label: "Home", href: "/" },
      { label: "Master dashboard", href: "/dashboard" },
      { label: "Workspace", href: "/workspace" },
      { label: "Process roadmap", href: "/tracking" },
      { label: "Analytics & forecasts", href: "/analytics/overview" },
      { label: "Admin panel", href: "/admin" },
    ],
  },
  {
    label: "Sourcing",
    items: [
      { label: "Procurement", href: "/procurement" },
      { label: "Intake dashboard", href: "/intake" },
      { label: "Field intake", href: "/intake/mobile" },
      { label: "Farmer payments", href: "/procurement/payments" },
      { label: "Delivery schedule", href: "/procurement/transfers" },
      { label: "Farm map", href: "/traceability/map" },
    ],
  },
  {
    label: "Processing",
    items: [{ label: "Milling", href: "/milling" }],
  },
  {
    label: "Store",
    items: [
      { label: "Store room", href: "/store/room" },
      { label: "Central store", href: "/store" },
      { label: "Warehouse", href: "/warehouse" },
    ],
  },
  {
    label: "Roastery",
    items: [
      { label: "Roasting", href: "/roasting" },
      { label: "Live roast", href: "/roasting/live" },
      { label: "Cupping", href: "/roasting/cupping" },
    ],
  },
  {
    label: "Packing & sales",
    items: [
      { label: "Packaging", href: "/packaging" },
      { label: "Sales", href: "/sales" },
      { label: "Point of sale", href: "/sales/pos" },
      { label: "Logistics", href: "/logistics" },
      { label: "Dispatch", href: "/logistics/dispatch" },
    ],
  },
];

// Customer-facing QR pages render without the staff navigation.
export const PUBLIC_PREFIXES = ["/lot/", "/t/", "/cup/", "/p/", "/intake/embed"];

export function isActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  // Exact match, or a deeper path that no more specific nav item claims.
  if (pathname === href) return true;
  if (!pathname.startsWith(href + "/")) return false;
  const moreSpecific = NAV.flatMap((g) => g.items).some(
    (i) => i.href !== href && i.href.startsWith(href + "/") && pathname.startsWith(i.href)
  );
  return !moreSpecific;
}
