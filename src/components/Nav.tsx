"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

const items = [
  ["/", "Dashboard"], ["/billing", "New Bill"], ["/prescription", "Scan Rx"], ["/sales", "Sales"], ["/products", "Products"],
  ["/purchases", "Purchases"], ["/stock", "Stock"], ["/reorder", "Reorder"], ["/barcodes", "Barcodes"], ["/customers", "Customers"], ["/doctors", "Doctors"],
  ["/h1", "H1 Register"], ["/reports", "Reports", "owner"], ["/settings", "Settings", "owner"],
] as const;

export default function Nav({ name, role, logoutAction }: { name: string; role: string; logoutAction: () => Promise<void> }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const links = items.filter((i) => !i[2] || role === "OWNER");
  return (
    <header className="no-print sticky top-0 z-10 border-b bg-white" style={{ borderColor: "var(--line)" }}>
      <div className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-2">
        <span className="whitespace-nowrap font-semibold" style={{ color: "var(--brand)" }}>Pharmacy Desk</span>
        <div className="ml-auto md:hidden"><button className="btn-ghost" onClick={() => setOpen(!open)} aria-label="Menu">☰</button></div>
        <nav className={`${open ? "flex" : "hidden"} absolute left-0 right-0 top-full flex-col gap-1 border-b bg-white p-3 md:static md:flex md:flex-row md:flex-wrap md:border-0 md:p-0`}>
          {links.map(([href, label]) => {
            const active = href === "/" ? path === "/" : path.startsWith(href);
            return (
              <Link key={href} href={href} onClick={() => setOpen(false)}
                className="rounded-lg px-3 py-1.5 text-sm" style={active ? { background: "#e6f2ef", color: "var(--brand-dark)" } : { color: "var(--ink)" }}>
                {label}
              </Link>
            );
          })}
          <form action={logoutAction} className="md:hidden"><button className="rounded-lg px-3 py-1.5 text-sm text-red-600">Sign out ({name})</button></form>
        </nav>
        <form action={logoutAction} className="hidden items-center gap-2 text-sm md:flex md:ml-auto">
          <span style={{ color: "var(--muted)" }}>{name}</span>
          <button className="btn-ghost whitespace-nowrap">Sign out</button>
        </form>
      </div>
    </header>
  );
}
