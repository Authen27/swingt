"use client";

/** Live prices in the browser. LIVE mode: initial read of quotes_live, then Supabase Realtime row changes
 *  (no market-data calls from Vercel — the local bridge writes the table). DEMO mode: a labelled simulated wobble. */
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { useShell } from "@/components/shell/ShellContext";
import { createClient } from "@/lib/supabase/client";
import type { Mode } from "@/lib/model";
import { money, num, pct, tone } from "@/lib/format";
import { useNow } from "@/lib/browser-store";
import { demoPrice, feedSummary, freshness, fromRow, upsertQuote, type LiveQuote } from "@/lib/live";

type Ctx = { quotes: Record<string, LiveQuote>; demoStep: number; now: number; connected: boolean };
const LiveCtx = createContext<Ctx>({ quotes: {}, demoStep: 0, now: 0, connected: false });

export function LiveQuotesProvider({ children }: { children: React.ReactNode }) {
  const { mode } = useShell();
  const [quotes, setQuotes] = useState<Record<string, LiveQuote>>({});
  const [connected, setConnected] = useState(false);
  const [demoStep, setDemoStep] = useState(0);
  const now = useNow(5000);

  useEffect(() => {
    if (mode !== "demo") return;
    const t = setInterval(() => setDemoStep((s) => s + 1), 5000);
    return () => clearInterval(t);
  }, [mode]);

  useEffect(() => {
    if (mode !== "live") return;
    const sb = createClient();
    let alive = true;
    sb.from("quotes_live").select("*").limit(500).then(({ data }) => {
      if (!alive || !data) return;
      setQuotes((m) => data.reduce((acc, r) => { const q = fromRow(r); return q ? upsertQuote(acc, q) : acc; }, m));
    });
    const ch = sb.channel("quotes_live")
      .on("postgres_changes", { event: "*", schema: "public", table: "quotes_live" }, (p) => {
        const q = fromRow((p.new ?? {}) as Record<string, unknown>);
        if (q) setQuotes((m) => upsertQuote(m, q));
      })
      .subscribe((status) => setConnected(status === "SUBSCRIBED"));
    return () => { alive = false; setConnected(false); sb.removeChannel(ch); };
  }, [mode]);

  return <LiveCtx.Provider value={{ quotes, demoStep, now, connected }}>{children}</LiveCtx.Provider>;
}

/** The latest price for a symbol, or the server-rendered price when no fresh quote exists. */
export function useLivePrice(ticker: string, price: number, chgPct: number | null) {
  return useLivePrices()(ticker, price, chgPct);
}

/** Looks up the latest price for any symbol, for totals across several (see useLivePrice). */
export function useLivePrices() {
  const { mode } = useShell();
  const ctx = useContext(LiveCtx);
  return (ticker: string, price: number, chgPct: number | null) => latest(mode, ctx, ticker, price, chgPct);
}

function latest(mode: Mode, { quotes, demoStep, now }: Ctx, ticker: string, price: number, chgPct: number | null) {
  if (mode === "demo") {
    if (!demoStep) return { price, chgPct, state: null as null | "live" | "delayed" };
    const p = demoPrice(price, ticker, demoStep);
    const prev = chgPct == null ? null : price / (1 + chgPct / 100);
    return { price: p, chgPct: prev ? (p / prev - 1) * 100 : chgPct, state: "live" as const };
  }
  const q = quotes[ticker];
  const f = q && now ? freshness(q.updatedAt, now) : "stale";
  if (!q || f === "stale") return { price, chgPct, state: null };
  return { price: q.ltp, chgPct: q.chgPct ?? chgPct, state: f };
}

function useFlash(v: number) {
  const prev = useRef(v);
  const [dir, setDir] = useState<"up" | "down" | null>(null);
  useEffect(() => {
    if (v === prev.current) return;
    setDir(v > prev.current ? "up" : "down");
    prev.current = v;
    const t = setTimeout(() => setDir(null), 900);
    return () => clearTimeout(t);
  }, [v]);
  return dir;
}

export function LivePrice({ ticker, price, chgPct, currency }: { ticker: string; price: number; chgPct: number | null; currency: string }) {
  const l = useLivePrice(ticker, price, chgPct);
  const dir = useFlash(l.price);
  return (
    <span className={`inline-flex items-center gap-1 rounded px-0.5 transition-colors duration-700 ${dir === "up" ? "bg-[var(--up-soft)]" : dir === "down" ? "bg-[var(--down-soft)]" : ""}`}
      title={l.state === "live" ? "Live price" : l.state === "delayed" ? "Delayed: last update over 2 minutes ago" : "Last close"}>
      {money(l.price, currency)}
      {l.state && <span className={`h-1.5 w-1.5 rounded-full ${l.state === "live" ? "bg-[var(--up)]" : "bg-[var(--warn)]"}`} aria-hidden />}
    </span>
  );
}

/** Change vs the prior close, as a percentage (default) or in price units (`abs`). */
export function LiveChange({ ticker, price, chgPct, abs = false }: { ticker: string; price: number; chgPct: number | null; abs?: boolean }) {
  const l = useLivePrice(ticker, price, chgPct);
  if (!abs) return <span className={tone(l.chgPct)}>{pct(l.chgPct, 2)}</span>;
  const d = l.chgPct == null ? null : (l.price * l.chgPct) / (100 + l.chgPct);
  return <span className={tone(d)}>{d != null && d > 0 ? "+" : ""}{num(d)}</span>;
}

/** Header pill: how many symbols are streaming and how old the last update is. */
export function FeedStatus() {
  const { mode } = useShell();
  const { quotes, now, connected } = useContext(LiveCtx);
  if (mode === "demo") {
    return <span className="hidden rounded border border-[var(--line)] px-1.5 py-0.5 text-caption text-[var(--muted)] md:inline" title="Demo mode simulates small price moves every 5 seconds">Prices: simulated</span>;
  }
  // `now` is 0 until the page has hydrated; until then the feed reads as connecting.
  const s = feedSummary(quotes, now);
  const on = !!now && connected && s.live > 0;
  const text = !now || !connected ? "Prices: connecting" : s.count === 0 ? "Prices: no data" : on ? `Prices: ${s.live} live` : "Prices: idle";
  const title = s.lastAgeS == null ? "No quotes yet. Start the bridge: python -m swingt.live"
    : `${s.count} symbols · last update ${s.lastAgeS}s ago${on ? "" : " · bridge stopped or market closed"}`;
  return (
    <span title={title} className={`hidden items-center gap-1 rounded px-1.5 py-0.5 text-caption font-medium md:inline-flex ${on ? "bg-[var(--up-soft)] text-[var(--up)]" : "bg-[var(--chip)] text-[var(--muted)]"}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${on ? "bg-[var(--up)]" : "bg-[var(--muted)]"}`} />{text}
    </span>
  );
}
