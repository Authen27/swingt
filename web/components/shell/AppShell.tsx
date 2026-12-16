"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Icon from "./Icon";
import { useShell } from "./ShellContext";
import AgentPanel from "@/components/agent/AgentPanel";
import { FeedStatus } from "@/components/live/LiveQuotes";

import { MOBILE_TABS, MORE, NAV } from "./nav";
import PaletteToggle from "./PaletteToggle";
import Toaster from "./Toaster";

function marketState(tz: string, open: [number, number], close: [number, number]) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const mins = Number(get("hour")) * 60 + Number(get("minute"));
  const wk = !["Sat", "Sun"].includes(get("weekday"));
  return wk && mins >= open[0] * 60 + open[1] && mins < close[0] * 60 + close[1];
}

function Clock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => { setNow(new Date()); const t = setInterval(() => setNow(new Date()), 15000); return () => clearInterval(t); }, []);
  if (!now) return <span className="w-36" />;
  const f = (tz: string) => new Intl.DateTimeFormat("en-IN", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false }).format(now);
  const inOpen = marketState("Asia/Kolkata", [9, 15], [15, 30]);
  const usOpen = marketState("America/New_York", [9, 30], [16, 0]);
  const pill = (on: boolean, l: string) => (
    <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-caption font-medium ${on ? "bg-[var(--up-soft)] text-[var(--up)]" : "bg-[var(--chip)] text-[var(--muted)]"}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${on ? "bg-[var(--up)]" : "bg-[var(--muted)]"}`} />{l} {on ? "OPEN" : "CLOSED"}
    </span>
  );
  return (
    <div className="hidden items-center gap-2 lg:flex">
      {pill(inOpen, "IN")}{pill(usOpen, "US")}
      <span className="font-mono text-caption text-[var(--muted)]">{f("Asia/Kolkata")} IST · {f("America/New_York")} ET</span>
    </div>
  );
}

/**
 * Holds the page so that the <div> around it never waits for it. The page can't render until its code chunks have
 * loaded; if one arrives after hydration has started, the component that receives the page waits and React retries it.
 * React 19.2 (bundled with Next.js 15.5) retries a host element from the wrong place in the server HTML and reports
 * hydration error #418; a function component is retried correctly. React 19.3 fixes the bug (e2e/hydration.spec.ts).
 */
function PageSlot({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

function ModeToggle() {
  const { mode } = useShell();
  const router = useRouter();
  // The switch flips at once and says it's switching while the server sends the other data (interaction audit I3).
  const [want, setWant] = useState<"demo" | "live" | null>(null);
  const [switching, startSwitch] = useTransition();
  useEffect(() => { if (!switching) setWant(null); }, [switching, mode]);
  const shown = want ?? mode;
  const set = (m: "demo" | "live") => {
    if (m === shown) return;
    document.cookie = `swingt_mode=${m}; path=/; max-age=31536000; samesite=lax`;
    setWant(m);
    startSwitch(() => router.refresh());
  };
  return (
    <div className="flex items-center gap-2">
    {switching && want && <span role="status" className="hidden text-caption text-[var(--muted)] sm:inline">Switching to {want === "demo" ? "DEMO" : "LIVE"}…</span>}
    <div className="flex overflow-hidden rounded-md border border-[var(--line)] text-caption font-semibold" role="group" aria-label="Data source">
      {(["demo", "live"] as const).map((m) => (
        <button key={m} onClick={() => set(m)} aria-pressed={shown === m}
          className={`px-2 py-1 transition-colors duration-150 ${shown === m ? (m === "demo" ? "bg-[var(--warn-soft)] text-[var(--warn)]" : "bg-[var(--up-soft)] text-[var(--up)]") : "text-[var(--muted)] hover:bg-[var(--chip)]"}`}>
          {m === "demo" ? "DEMO" : "LIVE"}
        </button>
      ))}
    </div>
    </div>
  );
}

function AutoToggle() {
  const [auto, setAuto] = useState(false);
  useEffect(() => { try { setAuto(localStorage.getItem("swingt.auto") === "1"); } catch {} }, []);
  const flip = () => { const v = !auto; setAuto(v); try { localStorage.setItem("swingt.auto", v ? "1" : "0"); } catch {} };
  return (
    <button onClick={flip} title="Automatic paper loop: scans open and re-check simulated positions on schedule. Never places real orders."
      className={`hidden rounded border px-1.5 py-0.5 text-caption font-semibold sm:inline ${auto ? "border-[var(--accent)] text-[var(--accent)]" : "border-[var(--line)] text-[var(--muted)]"}`}>
      Paper loop: {auto ? "on" : "off"}
    </button>
  );
}

export default function AppShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const { agentOpen, setAgentOpen, mode } = useShell();
  const [collapsed, setCollapsed] = useState(false);
  const [width, setWidth] = useState(440);
  const drag = useRef(false);
  // The same element until the page changes, so the shell's own state updates skip the page. A new element on every
  // render reached the page's loading boundary before it had hydrated, and React then rendered the page again in the
  // browser instead of using the server's HTML.
  const page = useMemo(() => <PageSlot>{children}</PageSlot>, [children]);
  // The page the owner just clicked: shown as current at once, before the server answers (interaction audit I2).
  const [pending, setPending] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);
  useEffect(() => { setPending(null); setSlow(false); }, [path]);
  useEffect(() => {
    if (!pending) return;
    const t = setTimeout(() => setSlow(true), 150); // a progress bar only when the change isn't instant
    const giveUp = setTimeout(() => { setPending(null); setSlow(false); }, 15000); // a navigation that never lands
    return () => { clearTimeout(t); clearTimeout(giveUp); };
  }, [pending]);
  useEffect(() => {
    // Any same-site link click, in the menu or on a page, starts the pending state. It listens in the capture phase:
    // Next's <Link> cancels the click's default to navigate client-side, so in the bubble phase every menu click
    // looked "already handled" and the menu waited for the server (seen once Signals wasn't prefetched yet).
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target || a.hasAttribute("download")) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin || url.pathname === location.pathname) return;
      setPending(url.pathname);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  useEffect(() => {
    try { const w = Number(localStorage.getItem("swingt.agentW")); if (w >= 340 && w <= 900) setWidth(w); setCollapsed(localStorage.getItem("swingt.nav") === "c"); } catch {}
  }, []);
  useEffect(() => {
    const move = (e: PointerEvent) => { if (!drag.current) return; const w = Math.min(900, Math.max(340, window.innerWidth - e.clientX)); setWidth(w); };
    const up = () => { if (drag.current) { drag.current = false; document.body.style.userSelect = ""; try { localStorage.setItem("swingt.agentW", String(width)); } catch {} } };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
  }, [width]);

  if (path.startsWith("/login")) return <>{children}</>;
  const here = pending ?? path;
  const active = (h: string) => here === h || here.startsWith(h + "/") || (h === "/screener" && here.startsWith("/stock"));
  const toggleNav = () => { const c = !collapsed; setCollapsed(c); try { localStorage.setItem("swingt.nav", c ? "c" : "e"); } catch {} };

  return (
    <div className="flex h-dvh flex-col">
      {slow && <div role="progressbar" aria-label="Loading page" className="page-progress" />}
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-[var(--line)] bg-[var(--panel)] px-3">
        <button onClick={toggleNav} className="hidden min-h-8 min-w-8 rounded text-[var(--muted)] hover:bg-[var(--chip)] md:grid md:place-items-center" aria-label="Collapse navigation">
          <Icon name="collapse" className={`h-4 w-4 transition-transform ${collapsed ? "rotate-180" : ""}`} />
        </button>
        <Link href="/overview" className="flex items-center gap-2 font-semibold tracking-tight">
          <span className="grid h-6 w-6 place-items-center rounded-md bg-[var(--accent)] text-caption font-bold text-white">sT</span>
          <span>swingT</span>
        </Link>
        <Clock />
        <div className="ml-auto flex items-center gap-2">
          <FeedStatus />
          <AutoToggle />
          <PaletteToggle className="hidden sm:inline-flex" />
          <ModeToggle />
          <button onClick={() => setAgentOpen(!agentOpen)} aria-pressed={agentOpen}
            className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium ${agentOpen ? "bg-[var(--accent)] text-white" : "border border-[var(--line)] hover:bg-[var(--chip)]"}`}>
            <Icon name="agent" className="h-3.5 w-3.5" /> Ask agent <kbd className="hidden font-mono text-caption opacity-70 lg:inline">Ctrl J</kbd>
          </button>
        </div>
      </header>

      {mode === "demo" && (
        <div className="shrink-0 border-b border-[var(--line)] bg-[var(--warn-soft)] px-3 py-1 text-center text-caption text-[var(--warn)]">
          Demo data — generated values for interface testing, not real prices. Switch to LIVE in the header for database data.
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        <aside className={`hidden shrink-0 overflow-y-auto border-r border-[var(--line)] bg-[var(--panel)] py-3 md:block ${collapsed ? "w-14" : "w-52"}`}>
          {NAV.map((g, gi) => (
            <div key={gi} className="mb-3 px-2">
              {g.group && !collapsed && <p className="mb-1 px-2 text-caption font-semibold uppercase tracking-wider text-[var(--muted)]">{g.group}</p>}
              {g.group === "" && <div className="mx-2 mb-2 border-t border-[var(--line)]" />}
              {g.items.map((i) => (
                <Link key={i.href} href={i.href} title={i.label} aria-current={active(i.href) ? "page" : undefined}
                  className={`flex items-center gap-2.5 rounded-md px-2 py-1.5 text-body-sm ${active(i.href) ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]" : "text-[var(--fg2)] hover:bg-[var(--chip)]"} ${collapsed ? "justify-center" : ""}`}>
                  <Icon name={i.icon} />{!collapsed && i.label}
                </Link>
              ))}
            </div>
          ))}
        </aside>

        <main className="min-w-0 flex-1 overflow-y-auto pb-16 md:pb-0">
          <div className="mx-auto max-w-[1400px] px-4 py-5">{page}</div>
        </main>

        {agentOpen && (
          <>
            <div onPointerDown={() => { drag.current = true; document.body.style.userSelect = "none"; }}
              className="hidden w-1 shrink-0 cursor-col-resize bg-[var(--line)] hover:bg-[var(--accent)] lg:block" aria-label="Resize assistant" role="separator" />
            <aside style={{ ["--agent-w" as string]: `${width}px` }}
              className="fixed inset-0 z-50 flex w-full flex-col bg-[var(--panel)] lg:static lg:z-auto lg:w-[var(--agent-w)] lg:shrink-0">
              <AgentPanel onClose={() => setAgentOpen(false)} />
            </aside>
          </>
        )}
      </div>

      <Toaster />
      <nav aria-label="Pages" className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-[var(--line)] bg-[var(--panel)] md:hidden">
        {[...NAV.flatMap((g) => g.items).filter((i) => MOBILE_TABS.includes(i.href)), MORE].map((i) => {
          // More is the current tab on /more and on any page the bar has no tab for.
          const on = i === MORE ? here === MORE.href || !MOBILE_TABS.some(active) : active(i.href);
          return (
            <Link key={i.href} href={i.href} aria-current={on ? "page" : undefined}
              className={`flex flex-col items-center gap-0.5 py-2 text-caption ${on ? "text-[var(--accent)]" : "text-[var(--muted)]"}`}>
              <Icon name={i.icon} />{i.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
