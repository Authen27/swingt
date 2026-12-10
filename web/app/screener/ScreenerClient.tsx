"use client";

import { useMemo, useState } from "react";
import type { StockRow } from "@/lib/model";
import StockTable, { VIEWS } from "@/components/StockTable";
import { PageContext } from "@/components/shell/ShellContext";

const PRESETS: { id: string; name: string; test: (r: StockRow) => boolean }[] = [
  { id: "all", name: "All", test: () => true },
  { id: "lead", name: "Trend leaders", test: (r) => !!r.above200 && !!r.above50 && (r.rsVsBench ?? -1) > 0 },
  { id: "high", name: "Near 52W high", test: (r) => (r.pctFrom52wHigh ?? -99) >= -5 },
  { id: "brk", name: "Breakouts", test: (r) => r.setup === "Breakout" },
  { id: "pb", name: "Pullbacks", test: (r) => r.setup === "Pullback" },
  { id: "q", name: "Quality", test: (r) => (r.roe ?? 0) >= 15 && (r.de ?? 0) <= 50 },
  { id: "v", name: "Value", test: (r) => r.pe != null && r.pe > 0 && r.pe <= 20 && (r.pb ?? 99) <= 3 },
  { id: "vol", name: "Volume spike", test: (r) => (r.volX ?? 0) >= 2 },
];

export default function ScreenerClient({ rows }: { rows: StockRow[] }) {
  const [q, setQ] = useState("");
  const [market, setMarket] = useState("All");
  const [sector, setSector] = useState("All");
  const [signal, setSignal] = useState("Any");
  const [rsi, setRsi] = useState("Any");
  const [preset, setPreset] = useState("all");
  const [view, setView] = useState("Overview");
  const sectors = useMemo(() => ["All", ...new Set(rows.map((r) => r.sector))].sort((a, b) => (a === "All" ? -1 : b === "All" ? 1 : a.localeCompare(b))), [rows]);

  const shown = useMemo(() => {
    const p = PRESETS.find((x) => x.id === preset)!.test;
    const ql = q.trim().toLowerCase();
    return rows.filter((r) => (market === "All" || r.market === (market === "India" ? "IN" : "US"))
      && (sector === "All" || r.sector === sector) && (signal === "Any" || r.signal === signal)
      && (rsi === "Any" || (rsi === "Oversold" ? (r.rsi ?? 50) < 30 : rsi === "Overbought" ? (r.rsi ?? 50) > 70 : (r.rsi ?? 0) >= 30 && (r.rsi ?? 100) <= 70))
      && p(r) && (!ql || `${r.ticker} ${r.name} ${r.sector} ${r.industry}`.toLowerCase().includes(ql)));
  }, [rows, q, market, sector, signal, rsi, preset]);

  const sel = (v: string, set: (s: string) => void, opts: string[], name: string) => (
    <span className="flex items-center gap-1.5">
      <label htmlFor={`filter-${name}`} className="text-caption text-[var(--muted)]">{name}</label>
      <select id={`filter-${name}`} value={v} onChange={(e) => set(e.target.value)} className="input">{opts.map((o) => <option key={o}>{o}</option>)}</select>
    </span>
  );
  const counts = { BUY: shown.filter((r) => r.signal === "BUY").length, HOLD: shown.filter((r) => r.signal === "HOLD").length, SELL: shown.filter((r) => r.signal === "SELL").length };

  return (
    <>
      <PageContext data={{ page: "screener", filters: { market, sector, signal, rsi, preset, q }, matches: shown.length, top: shown.slice(0, 8).map((r) => r.ticker) }} />
      <div className="card mb-3 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search symbol, name, industry" aria-label="Search stocks" className="input w-60" />
          {sel(market, setMarket, ["All", "India", "US"], "Market")}
          {sel(sector, setSector, sectors, "Sector")}
          {sel(signal, setSignal, ["Any", "BUY", "HOLD", "SELL"], "Signal")}
          {sel(rsi, setRsi, ["Any", "Oversold", "Neutral", "Overbought"], "RSI")}
          <div role="group" aria-label="Columns" className="ml-auto flex overflow-hidden rounded-md border border-[var(--line)]">
            {Object.keys(VIEWS).map((v) => (
              <button key={v} onClick={() => setView(v)} aria-pressed={view === v} className={`px-3 py-1.5 text-xs ${view === v ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]" : "text-[var(--muted)] hover:bg-[var(--chip)]"}`}>{v}</button>
            ))}
          </div>
        </div>
        <div role="group" aria-label="Preset" className="mt-2.5 flex flex-wrap items-center gap-1.5">
          <span className="text-caption text-[var(--muted)]">Preset</span>
          {PRESETS.map((p) => (
            <button key={p.id} onClick={() => setPreset(p.id)} aria-pressed={preset === p.id}
              className={`rounded-full border px-2.5 py-0.5 text-caption ${preset === p.id ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]" : "border-[var(--line)] text-[var(--muted)] hover:bg-[var(--chip)]"}`}>{p.name}</button>
          ))}
          <span className="num ml-auto text-caption text-[var(--muted)]">{shown.length} of {rows.length} · <span className="up">{counts.BUY} BUY</span> · {counts.HOLD} HOLD · <span className="down">{counts.SELL} SELL</span></span>
        </div>
      </div>
      <div className="card overflow-clip"><StockTable rows={shown} view={view} /></div>
      <p className="mt-2 text-caption text-[var(--muted)]">Signal = composite score of trend, momentum, relative strength, RSI zone and quality (BUY ≥ 66, SELL ≤ 36). Decision support, not a recommendation.</p>
    </>
  );
}
