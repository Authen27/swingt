"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { ScreenRow } from "@/lib/data";
import { big, CURRENCY_BY_MARKET, money, num, pct, tone } from "@/lib/format";
import { label, MARKET_NAMES } from "@/lib/labels";

type Key = keyof ScreenRow;
type Col = { k: Key; fmt: (r: ScreenRow) => React.ReactNode; color?: boolean };

const TECH: Col[] = [
  { k: "close", fmt: (r) => money(r.close, CURRENCY_BY_MARKET[r.market]) },
  { k: "chg_1d_pct", fmt: (r) => pct(r.chg_1d_pct), color: true },
  { k: "chg_1w_pct", fmt: (r) => pct(r.chg_1w_pct), color: true },
  { k: "chg_1m_pct", fmt: (r) => pct(r.chg_1m_pct), color: true },
  { k: "rsi", fmt: (r) => num(r.rsi, 0) },
  { k: "pct_from_52w_high", fmt: (r) => pct(r.pct_from_52w_high), color: true },
  { k: "rs_vs_bench_3m_pct", fmt: (r) => pct(r.rs_vs_bench_3m_pct), color: true },
  { k: "vol_x_avg", fmt: (r) => (r.vol_x_avg === null ? "—" : `${num(r.vol_x_avg, 1)}×`) },
  { k: "above_200dma", fmt: (r) => (r.above_200dma === null ? "—" : r.above_200dma ? "Yes" : "No") },
];
const FUND: Col[] = [
  { k: "market_cap", fmt: (r) => big(r.market_cap, r.currency ?? CURRENCY_BY_MARKET[r.market]) },
  { k: "pe_ttm", fmt: (r) => num(r.pe_ttm, 1) },
  { k: "pb", fmt: (r) => num(r.pb, 1) },
  { k: "roe", fmt: (r) => pct(r.roe, 1, false) },
  { k: "operating_margin", fmt: (r) => pct(r.operating_margin, 1, false) },
  { k: "revenue_growth", fmt: (r) => pct(r.revenue_growth), color: true },
  { k: "earnings_growth", fmt: (r) => pct(r.earnings_growth), color: true },
  { k: "debt_to_equity", fmt: (r) => (r.debt_to_equity === null ? "—" : `${num(r.debt_to_equity / 100, 2)}×`) },
  { k: "dividend_yield", fmt: (r) => pct(r.dividend_yield, 2, false) },
];

const PRESETS: { id: string; name: string; test: (r: ScreenRow) => boolean }[] = [
  { id: "all", name: "All", test: () => true },
  { id: "trend", name: "Uptrend leaders", test: (r) => !!r.above_200dma && !!r.above_50ema && (r.rs_vs_bench_3m_pct ?? -1) > 0 },
  { id: "near-high", name: "Within 5% of 52-week high", test: (r) => (r.pct_from_52w_high ?? -99) >= -5 },
  { id: "oversold", name: "RSI below 35", test: (r) => (r.rsi ?? 100) < 35 },
  { id: "quality", name: "Quality (ROE ≥ 15%, D/E ≤ 0.5×)", test: (r) => (r.roe ?? 0) >= 15 && (r.debt_to_equity ?? 999) <= 50 },
  { id: "value", name: "Value (P/E ≤ 20, P/B ≤ 3)", test: (r) => r.pe_ttm !== null && r.pe_ttm > 0 && r.pe_ttm <= 20 && (r.pb ?? 99) <= 3 },
  { id: "volume", name: "Volume ≥ 2× average", test: (r) => (r.vol_x_avg ?? 0) >= 2 },
];

export default function ScreenerTable({ rows }: { rows: ScreenRow[] }) {
  const [market, setMarket] = useState("all");
  const [preset, setPreset] = useState("all");
  const [view, setView] = useState<"both" | "tech" | "fund">("both");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<{ k: Key; dir: 1 | -1 }>({ k: "chg_1d_pct", dir: -1 });

  const markets = useMemo(() => [...new Set(rows.map((r) => r.market))].sort(), [rows]);
  const cols = view === "tech" ? TECH : view === "fund" ? FUND : [...TECH.slice(0, 6), ...FUND.slice(0, 6)];

  const shown = useMemo(() => {
    const p = PRESETS.find((x) => x.id === preset)!;
    const ql = q.trim().toLowerCase();
    return rows
      .filter((r) => market === "all" || r.market === market)
      .filter(p.test)
      .filter((r) => !ql || r.ticker.toLowerCase().includes(ql) || (r.name ?? "").toLowerCase().includes(ql) || (r.sector ?? "").toLowerCase().includes(ql))
      .sort((a, b) => {
        const x = a[sort.k], y = b[sort.k];
        if (x === null || x === undefined) return 1;
        if (y === null || y === undefined) return -1;
        return (x > y ? 1 : x < y ? -1 : 0) * sort.dir;
      });
  }, [rows, market, preset, q, sort]);

  const sel = "rounded-md border border-[var(--line)] bg-[var(--panel)] px-2 py-1.5 text-sm";
  return (
    <>
      <div className="mb-3 flex flex-wrap gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, symbol, sector" className={`${sel} w-56`} />
        <select value={market} onChange={(e) => setMarket(e.target.value)} className={sel} aria-label="Market">
          <option value="all">All markets</option>
          {markets.map((m) => <option key={m} value={m}>{MARKET_NAMES[m] ?? m}</option>)}
        </select>
        <select value={preset} onChange={(e) => setPreset(e.target.value)} className={sel} aria-label="Screen">
          {PRESETS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <div className="flex overflow-hidden rounded-md border border-[var(--line)] text-sm">
          {(["both", "tech", "fund"] as const).map((v) => (
            <button key={v} onClick={() => setView(v)}
              className={`px-3 py-1.5 ${view === v ? "bg-[var(--accent-soft)] font-medium" : "bg-[var(--panel)] text-[var(--muted)]"}`}>
              {v === "both" ? "Key metrics" : v === "tech" ? "Technical" : "Fundamental"}
            </button>
          ))}
        </div>
        <span className="self-center text-xs text-[var(--muted)]">{shown.length} of {rows.length}</span>
      </div>
      <div className="card overflow-x-auto">
        <table className="tbl w-full text-sm">
          <thead>
            <tr>
              <th>Name</th>
              {cols.map((c) => (
                <th key={c.k} className="cursor-pointer select-none hover:text-[var(--foreground)]"
                  onClick={() => setSort((s) => ({ k: c.k, dir: s.k === c.k ? (s.dir === 1 ? -1 : 1) : -1 }))}>
                  {label(c.k)}{sort.k === c.k ? (sort.dir === 1 ? " ↑" : " ↓") : ""}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.ticker} className="hover:bg-[var(--accent-soft)]">
                <td>
                  <Link href={`/stock/${encodeURIComponent(r.ticker)}`} className="font-medium hover:underline">{r.name ?? r.ticker}</Link>
                  <div className="text-xs text-[var(--muted)]">{r.ticker} · {r.sector ?? "—"}</div>
                </td>
                {cols.map((c) => {
                  const v = r[c.k];
                  return <td key={c.k} className={c.color ? tone(typeof v === "number" ? v : null) : ""}>{c.fmt(r)}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-[var(--muted)]">
        Fundamentals come from Yahoo Finance and refresh weekly; check filings before acting. Screens describe the data and are not recommendations.
      </p>
    </>
  );
}
