"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { StockRow } from "@/lib/model";
import { big, num, pct, tone } from "@/lib/format";
import { label as L } from "@/lib/labels";
import { term, type Term } from "@/lib/glossary";
import { ScoreBar, SignalBadge, Empty } from "@/components/kit";
import AskButton from "@/components/AskButton";
import { stockHref } from "@/lib/links";
import { LiveChange, LivePrice } from "@/components/live/LiveQuotes";

type Key = keyof StockRow;
/** Columns whose headers are trading terms: hover shows the glossary definition. */
const COL_TERM: Partial<Record<Key, Term>> = { rsi: "rsi", pctFrom52wHigh: "high52w", rsVsBench: "rsVsIndex", volX: "volX", score: "score" };
type Col = { k: Key; h: string; f: (r: StockRow) => React.ReactNode; c?: boolean };

export const COLS: Record<string, Col> = {
  price: { k: "price", h: "Price", f: (r) => <LivePrice ticker={r.ticker} price={r.price} chgPct={r.chgPct} currency={r.currency} /> },
  chgPct: { k: "chgPct", h: "Change %", f: (r) => <LiveChange ticker={r.ticker} price={r.price} chgPct={r.chgPct} /> },
  ret1w: { k: "ret1w", h: "1W", f: (r) => pct(r.ret1w), c: true },
  ret1m: { k: "ret1m", h: "1M", f: (r) => pct(r.ret1m), c: true },
  ret3m: { k: "ret3m", h: "3M", f: (r) => pct(r.ret3m), c: true },
  ret1y: { k: "ret1y", h: "1Y", f: (r) => pct(r.ret1y), c: true },
  rsi: { k: "rsi", h: "RSI(14)", f: (r) => num(r.rsi, 0) },
  pctFrom52wHigh: { k: "pctFrom52wHigh", h: "From 52W high", f: (r) => pct(r.pctFrom52wHigh), c: true },
  rsVsBench: { k: "rsVsBench", h: "RS vs index", f: (r) => pct(r.rsVsBench), c: true },
  volX: { k: "volX", h: "Vol ×avg", f: (r) => (r.volX == null ? "—" : `${num(r.volX, 1)}×`) },
  mcap: { k: "mcap", h: "Mkt cap", f: (r) => big(r.mcap, r.currency) },
  pe: { k: "pe", h: "P/E", f: (r) => num(r.pe, 1) },
  pb: { k: "pb", h: "P/B", f: (r) => num(r.pb, 1) },
  roe: { k: "roe", h: "ROE", f: (r) => pct(r.roe, 1, false) },
  opm: { k: "opm", h: "Op. margin", f: (r) => pct(r.opm, 1, false) },
  revGrowth: { k: "revGrowth", h: "Rev growth", f: (r) => pct(r.revGrowth), c: true },
  epsGrowth: { k: "epsGrowth", h: "EPS growth", f: (r) => pct(r.epsGrowth), c: true },
  de: { k: "de", h: "D/E", f: (r) => (r.de == null ? "—" : `${num(r.de / 100, 2)}×`) },
  divYield: { k: "divYield", h: "Div yield", f: (r) => pct(r.divYield, 2, false) },
  score: { k: "score", h: "Score", f: (r) => <ScoreBar v={r.score} /> },
  signal: { k: "signal", h: "Signal", f: (r) => <SignalBadge s={r.signal} /> },
  setup: { k: "setup", h: "Setup", f: (r) => r.setup ?? <span className="text-[var(--muted)]">—</span> },
};

export const VIEWS: Record<string, (keyof typeof COLS)[]> = {
  Overview: ["price", "chgPct", "ret1m", "rsi", "pctFrom52wHigh", "mcap", "pe", "roe", "score", "signal"],
  Technical: ["price", "chgPct", "ret1w", "ret1m", "ret3m", "ret1y", "rsi", "pctFrom52wHigh", "rsVsBench", "volX", "setup", "signal"],
  Fundamental: ["price", "mcap", "pe", "pb", "roe", "opm", "revGrowth", "epsGrowth", "de", "divYield", "signal"],
};

export default function StockTable({ rows, view = "Overview", cols, initialSort = "score", pageSize = 50, ask = true, from = "screener" }:
  { rows: StockRow[]; view?: string; cols?: (keyof typeof COLS)[]; initialSort?: Key; pageSize?: number; ask?: boolean; /** Page the stock links return to. */ from?: string }) {
  const [sort, setSort] = useState<{ k: Key; dir: 1 | -1 }>({ k: initialSort, dir: -1 });
  const [page, setPage] = useState(0);
  const columns = (cols ?? VIEWS[view] ?? VIEWS.Overview).map((k) => COLS[k]);
  const sorted = useMemo(() => [...rows].sort((a, b) => {
    const x = a[sort.k], y = b[sort.k];
    if (x == null) return 1; if (y == null) return -1;
    return (x > y ? 1 : x < y ? -1 : 0) * sort.dir;
  }), [rows, sort]);
  const shown = sorted.slice(page * pageSize, (page + 1) * pageSize);
  const pages = Math.ceil(rows.length / pageSize);
  if (!rows.length) return <Empty>No symbols match.</Empty>;
  return (
    <>
      <div className="overflow-x-auto xl:overflow-visible">
        <table className="tbl">
          <thead>
            <tr>
              <th>Symbol</th>
              {columns.map((c) => (
                <th key={c.k} className="cursor-pointer select-none hover:text-[var(--foreground)]" title={COL_TERM[c.k] ? term(COL_TERM[c.k]!).title : L(String(c.k))}
                  onClick={() => setSort((s) => ({ k: c.k, dir: s.k === c.k ? (s.dir === 1 ? -1 : 1) : -1 }))}>
                  <span className={COL_TERM[c.k] ? term(COL_TERM[c.k]!).className : ""}>{c.h}</span>{sort.k === c.k ? (sort.dir === 1 ? " ▲" : " ▼") : ""}
                </th>
              ))}
              {ask && <th />}
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.ticker}>
                <td>
                  <Link href={stockHref(r.ticker, from)} className="font-medium hover:text-[var(--accent)]">{r.ticker}</Link>
                  <span className="ml-1.5 rounded bg-[var(--chip)] px-1 text-caption text-[var(--muted)]">{r.market}</span>
                  <div className="max-w-[200px] truncate text-caption text-[var(--muted)]">{r.name} · {r.sector}</div>
                </td>
                {columns.map((c) => {
                  const v = r[c.k];
                  return <td key={c.k} className={`num ${c.c ? tone(typeof v === "number" ? v : null) : ""}`}>{c.f(r)}</td>;
                })}
                {ask && <td className="w-8"><AskButton compact prompt={`Analyze ${r.ticker}`} /></td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 border-t border-[var(--line)] px-3 py-2 text-xs">
          <span className="text-[var(--muted)]">{page * pageSize + 1}–{Math.min(rows.length, (page + 1) * pageSize)} of {rows.length}</span>
          <button className="btn" disabled={page === 0} onClick={() => setPage(page - 1)}>Prev</button>
          <button className="btn" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      )}
    </>
  );
}
