"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [
  { href: "/", label: "Overview" },
  { href: "/screener", label: "Screener" },
  { href: "/setups", label: "Setups" },
  { href: "/system", label: "System" },
];

export default function Nav() {
  const path = usePathname();
  if (path.startsWith("/login")) return null;
  const active = (h: string) => (h === "/" ? path === "/" : path.startsWith(h) || (h === "/screener" && path.startsWith("/stock")));
  return (
    <>
      <aside className="fixed inset-y-0 left-0 hidden w-52 border-r border-[var(--line)] bg-[var(--panel)] p-4 md:block">
        <Link href="/" className="mb-6 block text-lg font-semibold tracking-tight">swingT</Link>
        <nav className="space-y-1">
          {ITEMS.map((i) => (
            <Link key={i.href} href={i.href}
              className={`block rounded-md px-3 py-2 text-sm ${active(i.href) ? "bg-[var(--accent-soft)] font-medium" : "text-[var(--muted)] hover:bg-[var(--accent-soft)]"}`}>
              {i.label}
            </Link>
          ))}
        </nav>
      </aside>
      <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-4 border-t border-[var(--line)] bg-[var(--panel)] md:hidden">
        {ITEMS.map((i) => (
          <Link key={i.href} href={i.href}
            className={`py-3 text-center text-xs ${active(i.href) ? "font-semibold" : "text-[var(--muted)]"}`}>
            {i.label}
          </Link>
        ))}
      </nav>
    </>
  );
}
