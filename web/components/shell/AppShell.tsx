"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import Icon from "./Icon";
import { useShell } from "./ShellContext";
import AgentPanel from "@/components/agent/AgentPanel";
import { FeedStatus } from "@/components/live/LiveQuotes";

const NAV: { group: string; items: { href: string; label: string; icon: string }[] }[] = [
  { group: "Markets", items: [
    { href: "/overview", label: "Overview", icon: "overview" },
    { href: "/briefing", label: "Briefing", icon: "briefing" },
    { href: "/screener", label: "Screener", icon: "screener" },
    { href: "/watchlist", label: "Watchlist", icon: "watchlist" },
    { href: "/research", label: "Research", icon: "research" },
  ] },
  { group: "Signals", items: [
    { href: "/signals", label: "Signals", icon: "signals" },
    { href: "/picks", label: "Picks", icon: "picks" },
    { href: "/swing-picks", label: "Swing Leaders", icon: "swing" },
  ] },
  { group: "Trading", items: [
    { href: "/paper-trades", label: "Paper Loop", icon: "paper" },
    { href: "/portfolio", label: "Portfolio", icon: "portfolio" },
    { href: "/trade", label: "Trade", icon: "trade" },
    { href: "/journal", label: "Journal", icon: "journal" },
  ] },
  { group: "", items: [{ href: "/system", label: "System", icon: "system" }] },
];
const MOBILE = ["/overview", "/screener", "/signals", "/portfolio", "/journal"];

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
    <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium ${on ? "bg-[var(--up-soft)] text-[var(--up)]" : "bg-[var(--chip)] text-[var(--muted)]"}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${on ? "bg-[var(--up)]" : "bg-[var(--muted)]"}`} />{l} {on ? "OPEN" : "CLOSED"}
    </span>
  );
  return (
    <div className="hidden items-center gap-2 lg:flex">
      {pill(inOpen, "IN")}{pill(usOpen, "US")}
      <span className="font-mono text-[11px] text-[var(--muted)]">{f("Asia/Kolkata")} IST · {f("America/New_York")} ET</span>
    </div>
  );
}

function ModeToggle() {
  const { mode } = useShell();
  const router = useRouter();
  const set = (m: string) => { document.cookie = `swingt_mode=${m}; path=/; max-age=31536000; samesite=lax`; router.refresh(); };
  return (
    <div className="flex overflow-hidden rounded-md border border-[var(--line)] text-[11px] font-semibold" role="group" aria-label="Data source">
      {(["demo", "live"] as const).map((m) => (
        <button key={m} onClick={() => set(m)} aria-pressed={mode === m}
          className={`px-2 py-1 ${mode === m ? (m === "demo" ? "bg-[var(--warn-soft)] text-[var(--warn)]" : "bg-[var(--up-soft)] text-[var(--up)]") : "text-[var(--muted)] hover:bg-[var(--chip)]"}`}>
          {m === "demo" ? "DEMO" : "LIVE"}
        </button>
      ))}
    </div>
  );
}

function AutoToggle() {
  const [auto, setAuto] = useState(false);
  useEffect(() => { try { setAuto(localStorage.getItem("swingt.auto") === "1"); } catch {} }, []);
  const flip = () => { const v = !auto; setAuto(v); try { localStorage.setItem("swingt.auto", v ? "1" : "0"); } catch {} };
  return (
    <button onClick={flip} title="Automatic paper loop: scans open and re-check simulated positions on schedule. Never places real orders."
      className={`hidden rounded border px-1.5 py-0.5 text-[11px] font-semibold sm:inline ${auto ? "border-[var(--accent)] text-[var(--accent)]" : "border-[var(--line)] text-[var(--muted)]"}`}>
      AUTO: {auto ? "ON" : "OFF"}
    </button>
  );
}

export default function AppShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const { agentOpen, setAgentOpen, mode } = useShell();
  const [collapsed, setCollapsed] = useState(false);
  const [width, setWidth] = useState(440);
  const drag = useRef(false);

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
  const active = (h: string) => path === h || path.startsWith(h + "/") || (h === "/screener" && path.startsWith("/stock"));
  const toggleNav = () => { const c = !collapsed; setCollapsed(c); try { localStorage.setItem("swingt.nav", c ? "c" : "e"); } catch {} };

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-[var(--line)] bg-[var(--panel)] px-3">
        <button onClick={toggleNav} className="hidden rounded p-1 text-[var(--muted)] hover:bg-[var(--chip)] md:block" aria-label="Collapse navigation">
          <Icon name="collapse" className={`h-4 w-4 transition-transform ${collapsed ? "rotate-180" : ""}`} />
        </button>
        <Link href="/overview" className="flex items-center gap-2 font-semibold tracking-tight">
          <span className="grid h-6 w-6 place-items-center rounded-md bg-[var(--accent)] text-[11px] font-bold text-white">sT</span>
          <span>swingT</span>
        </Link>
        <Clock />
        <div className="ml-auto flex items-center gap-2">
          <FeedStatus />
          <span className="hidden rounded border border-[var(--line)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--muted)] sm:inline">PAPER</span>
          <AutoToggle />
          <ModeToggle />
          <button onClick={() => setAgentOpen(!agentOpen)} aria-pressed={agentOpen}
            className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium ${agentOpen ? "bg-[var(--accent)] text-white" : "border border-[var(--line)] hover:bg-[var(--chip)]"}`}>
            <Icon name="agent" className="h-3.5 w-3.5" /> Ask agent <kbd className="hidden font-mono text-[10px] opacity-70 lg:inline">Ctrl J</kbd>
          </button>
        </div>
      </header>

      {mode === "demo" && (
        <div className="shrink-0 border-b border-[var(--line)] bg-[var(--warn-soft)] px-3 py-1 text-center text-[11px] text-[var(--warn)]">
          Demo data — generated values for interface testing, not real prices. Switch to LIVE in the header for database data.
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        <aside className={`hidden shrink-0 overflow-y-auto border-r border-[var(--line)] bg-[var(--panel)] py-3 md:block ${collapsed ? "w-14" : "w-52"}`}>
          {NAV.map((g, gi) => (
            <div key={gi} className="mb-3 px-2">
              {g.group && !collapsed && <p className="mb-1 px-2 text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">{g.group}</p>}
              {g.group === "" && <div className="mx-2 mb-2 border-t border-[var(--line)]" />}
              {g.items.map((i) => (
                <Link key={i.href} href={i.href} title={i.label}
                  className={`flex items-center gap-2.5 rounded-md px-2 py-1.5 text-[13px] ${active(i.href) ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]" : "text-[var(--fg2)] hover:bg-[var(--chip)]"} ${collapsed ? "justify-center" : ""}`}>
                  <Icon name={i.icon} />{!collapsed && i.label}
                </Link>
              ))}
            </div>
          ))}
        </aside>

        <main className="min-w-0 flex-1 overflow-y-auto pb-16 md:pb-0">
          <div className="mx-auto max-w-[1400px] px-4 py-5">{children}</div>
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

      <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-[var(--line)] bg-[var(--panel)] md:hidden">
        {NAV.flatMap((g) => g.items).filter((i) => MOBILE.includes(i.href)).map((i) => (
          <Link key={i.href} href={i.href} className={`flex flex-col items-center gap-0.5 py-2 text-[10px] ${active(i.href) ? "text-[var(--accent)]" : "text-[var(--muted)]"}`}>
            <Icon name={i.icon} />{i.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
