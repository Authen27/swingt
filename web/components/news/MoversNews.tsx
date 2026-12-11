"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { pct, tone } from "@/lib/format";
import { moverRows, trackLine, viewFor, VIEW_LABEL, type NewsItem, type TrackRow } from "@/lib/news";
import { stockHref } from "@/lib/links";
import { findBySymbol } from "@/lib/symbols";
import { readWatch } from "@/app/watchlist/WatchButton";
import { ImpactLine, ViewLine } from "./NewsList";

type S = { ticker: string; name: string; chgPct: number; market: string };
const WHY = { "open trade": "Open trade", watchlist: "Watchlist", mover: "" } as const;

/** Overview's Movers & news: your open trades and watchlist first, then the day's largest moves, each with the
 *  headlines linked to it and what was measured after them. The watchlist lives in the browser, so it is read here. */
export default function MoversNews({ stocks, news, open, indexChg, record }: { stocks: S[]; news: NewsItem[]; open: string[]; indexChg: Record<string, number>; record: TrackRow[] }) {
  const [watch, setWatch] = useState<string[]>([]);
  useEffect(() => {
    const f = () => setWatch(readWatch());
    f(); window.addEventListener("swingt-watch", f); return () => window.removeEventListener("swingt-watch", f);
  }, []);
  const known = (list: string[]) => list.map((t) => findBySymbol(stocks, t)?.ticker).filter((t): t is string => !!t);
  const rows = moverRows(stocks, news, known(watch), known(open), indexChg);
  return (
    <ul className="divide-y divide-[var(--line)]" aria-label="Movers and news">
      {rows.map((r) => (
        <li key={r.ticker} className="px-4 py-2.5">
          <div className="flex items-baseline justify-between gap-3">
            <div className="min-w-0">
              <Link href={stockHref(r.ticker, "overview")} className="text-body-sm font-medium hover:text-[var(--accent)]">{r.ticker}</Link>
              <span className="ml-2 truncate text-caption text-[var(--muted)]">{r.name}</span>
              {WHY[r.why] && <span className="ml-2 rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-caption text-[var(--accent)]">{WHY[r.why]}</span>}
            </div>
            <div className="shrink-0 text-right">
              <span className={`num text-body-sm font-medium ${tone(r.chgPct)}`}>{pct(r.chgPct, 2)}</span>
              {r.vsIndex != null && <span className={`num ml-2 text-caption ${tone(r.vsIndex)}`}>{pct(r.vsIndex, 2)} vs index</span>}
            </div>
          </div>
          {r.news.length ? r.news.map((n) => (
            <div key={n.id} className="mt-1">
              <p className="truncate text-caption">{n.url ? <a href={n.url} target="_blank" rel="noopener noreferrer" className="hover:text-[var(--accent)]">{n.headline}</a> : n.headline}</p>
              <ImpactLine item={n} symbol={r.ticker} from="overview" showSymbol={false} />
              {(() => { const v = viewFor(n, "symbol", r.ticker); return v && (
                <div className="mt-0.5 border-l-2 border-dashed border-[var(--line)] pl-2" role="group" aria-label={VIEW_LABEL}>
                  <p className="text-caption text-[var(--muted)]">{VIEW_LABEL}</p><ViewLine v={v} showTarget={false} />
                  <p className="text-caption text-[var(--muted)]">{trackLine(record, v.confidence)}</p>
                </div>); })()}
            </div>
          )) : <p className="mt-0.5 text-caption text-[var(--muted)]">No linked news</p>}
        </li>
      ))}
    </ul>
  );
}
