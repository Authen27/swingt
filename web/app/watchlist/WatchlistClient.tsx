"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { StockRow } from "@/lib/model";
import { num, pct, tone } from "@/lib/format";
import { Empty, ScoreBar, SignalBadge } from "@/components/kit";
import AskButton from "@/components/AskButton";
import { LiveChange, LivePrice } from "@/components/live/LiveQuotes";
import { PageContext } from "@/components/shell/ShellContext";
import { findBySymbol, sameSymbol } from "@/lib/symbols";
import { readWatch, writeWatch } from "./WatchButton";
import { stockHref } from "@/lib/links";
import { toast } from "@/lib/toast";

export default function WatchlistClient({ rows }: { rows: StockRow[] }) {
  const [list, setList] = useState<string[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [add, setAdd] = useState("");
  useEffect(() => { const f = () => { setList(readWatch()); setLoaded(true); }; f(); window.addEventListener("swingt-watch", f); return () => window.removeEventListener("swingt-watch", f); }, []);
  // Saved symbols match with or without the exchange suffix, so a list saved in one data mode shows in the other.
  const items = useMemo(() => {
    const found = list.map((t) => findBySymbol(rows, t)).filter(Boolean) as StockRow[];
    return found.filter((r, i) => found.findIndex((x) => x.ticker === r.ticker) === i);
  }, [list, rows]);
  const options = rows.filter((r) => !list.some((t) => sameSymbol(t, r.ticker)));
  const sym = add.trim();
  const match = sym ? findBySymbol(rows, sym) : undefined;
  const known = !!match;
  const dup = !!sym && list.some((t) => sameSymbol(t, sym));
  const hint = !sym ? "" : dup ? `${sym} is already on the list.` : known ? "" : "Pick a symbol from the list.";
  const submit = (e: React.FormEvent) => { e.preventDefault(); if (match && !dup) { writeWatch([...list, match.ticker]); setAdd(""); } };

  return (
    <>
      <PageContext data={{ page: "watchlist", tickers: list }} />
      <form onSubmit={submit} className="card mb-3 flex flex-wrap items-center gap-2 p-3">
        <input list="sym" value={add} onChange={(e) => setAdd(e.target.value.toUpperCase())} placeholder="Add symbol (e.g. INFY)" aria-label="Symbol to add" className="input w-56" aria-describedby="sym-hint" />
        <datalist id="sym">{options.map((o) => <option key={o.ticker} value={o.ticker}>{o.name}</option>)}</datalist>
        <button type="submit" className="btn btn-primary" disabled={!known || dup}>Add symbol</button>
        <span id="sym-hint" className="text-caption text-[var(--muted)]" aria-live="polite">{hint}</span>
        <span className="ml-auto text-caption text-[var(--muted)]">Saved in this browser · {items.length} symbols</span>
        <AskButton prompt={`Compare ${items[0]?.ticker ?? "TCS"} vs ${items[1]?.ticker ?? "INFY"}`} label="Compare top two" />
      </form>
      <div className="card overflow-x-auto">
        {!loaded ? <Empty>Loading your watchlist…</Empty> : items.length ? (
          <table className="tbl">
            <thead><tr><th>Symbol</th><th className="l">Exchange</th><th>Price</th><th>Change</th><th>Change %</th><th>1M</th><th>RSI</th><th>Score</th><th>Signal</th><th>Actions</th></tr></thead>
            <tbody>
              {items.map((r) => (
                <tr key={r.ticker}>
                  <td><Link href={stockHref(r.ticker, "watchlist")} className="font-medium hover:text-[var(--accent)]">{r.ticker}</Link><div className="text-caption text-[var(--muted)]">{r.name}</div></td>
                  <td className="l text-[var(--muted)]">{r.exchange}</td>
                  <td className="num"><LivePrice ticker={r.ticker} price={r.price} chgPct={r.chgPct} currency={r.currency} /></td>
                  <td className="num"><LiveChange abs ticker={r.ticker} price={r.price} chgPct={r.chgPct} /></td>
                  <td className="num"><LiveChange ticker={r.ticker} price={r.price} chgPct={r.chgPct} /></td><td className={`num ${tone(r.ret1m)}`}>{pct(r.ret1m)}</td>
                  <td className="num">{num(r.rsi, 0)}</td><td><ScoreBar v={r.score} /></td><td><SignalBadge s={r.signal} /></td>
                  <td><div className="flex justify-end gap-1"><AskButton compact prompt={`Analyze ${r.ticker}`} />
                    <button className="min-h-8 min-w-8 rounded text-[var(--muted)] hover:bg-[var(--down-soft)] hover:text-[var(--down)]" aria-label={`Remove ${r.ticker}`} onClick={() => {
                      // Remove at once; Undo puts the symbol back where it was (audit I8).
                      const at = list.findIndex((t) => sameSymbol(t, r.ticker)), saved = list[at];
                      writeWatch(list.filter((t) => !sameSymbol(t, r.ticker)));
                      toast({ text: `Removed ${r.ticker}`, action: { label: "Undo", run: () => {
                        const cur = readWatch();
                        if (saved && !cur.some((t) => sameSymbol(t, saved))) writeWatch([...cur.slice(0, at), saved, ...cur.slice(at)]);
                      } } });
                    }}>✕</button></div></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <Empty>Your watchlist is empty. Add a symbol above.</Empty>}
      </div>
    </>
  );
}
