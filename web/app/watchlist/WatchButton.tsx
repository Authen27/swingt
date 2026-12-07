"use client";

import { useEffect, useState } from "react";
import { sameSymbol } from "@/lib/symbols";

const KEY = "swingt.watchlist";
export const DEFAULT_WATCH = ["RELIANCE", "HDFCBANK", "TCS", "BEL", "TRENT", "NVDA", "MSFT", "AAPL"];

export function readWatch(): string[] {
  try { const v = localStorage.getItem(KEY); return v ? JSON.parse(v) : DEFAULT_WATCH; } catch { return DEFAULT_WATCH; }
}
export function writeWatch(list: string[]) {
  try { localStorage.setItem(KEY, JSON.stringify(list)); window.dispatchEvent(new Event("swingt-watch")); } catch {}
}

export default function WatchButton({ ticker }: { ticker: string }) {
  const [on, setOn] = useState(false);
  useEffect(() => { const f = () => setOn(readWatch().some((t) => sameSymbol(t, ticker))); f(); window.addEventListener("swingt-watch", f); return () => window.removeEventListener("swingt-watch", f); }, [ticker]);
  return (
    <button className={`btn ${on ? "text-[var(--warn)]" : ""}`} onClick={() => { const l = readWatch(); writeWatch(on ? l.filter((t) => !sameSymbol(t, ticker)) : [...l, ticker]); }}>
      {on ? "★ Watching" : "☆ Watch"}
    </button>
  );
}
