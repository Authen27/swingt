"use client";

import Link from "next/link";
import { useState } from "react";
import type { PaperPosition, StockRow } from "@/lib/model";
import { istDateTime, money, num, pct, tone } from "@/lib/format";
import { Empty, Panel, SignalBadge } from "@/components/kit";
import AskButton from "@/components/AskButton";
import { PageContext } from "@/components/shell/ShellContext";
import { term } from "@/lib/glossary";
import { stockHref } from "@/lib/links";

const SCHEDULE = ["08:30 Intraday scan", "10:00", "10:30", "11:30", "12:30", "13:30", "14:30", "14:45 BTST scan", "15:00"];

export default function PaperClient({ positions, candidates }: { positions: PaperPosition[]; candidates: StockRow[] }) {
  const [scan, setScan] = useState<null | "Intraday" | "BTST">(null);
  const [running, setRunning] = useState(false);
  const [picks, setPicks] = useState<StockRow[]>([]);
  const [taken, setTaken] = useState<string[]>([]);
  const run = (k: "Intraday" | "BTST") => {
    setRunning(true); setScan(k);
    setTimeout(() => {
      const list = k === "Intraday" ? candidates.filter((c) => (c.volX ?? 0) > 1.1).slice(0, 5) : candidates.filter((c) => c.chgPct > 0).slice(0, 4);
      setPicks(list.length ? list : candidates.slice(0, 4)); setRunning(false);
    }, 900);
  };
  const nowMin = (() => { const p = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date()).split(":"); return Number(p[0]) * 60 + Number(p[1]); })();

  return (
    <>
      <PageContext data={{ page: "paper", open: positions.map((p) => p.ticker) }} />
      <Panel title="Today's loop" right={<span className="text-[11px] text-[var(--muted)]">IST · simulated, no orders sent</span>}>
        <ol className="flex flex-wrap gap-1.5">
          {SCHEDULE.map((s) => {
            const [h, m] = s.slice(0, 5).split(":").map(Number);
            const past = h * 60 + m <= nowMin;
            return <li key={s} className={`rounded-full border px-2.5 py-0.5 text-[11px] ${past ? "border-[var(--up)] text-[var(--up)]" : "border-[var(--line)] text-[var(--muted)]"}`}>{past ? "✓ " : ""}{s.length > 5 ? s : `${s} re-check`}</li>;
          })}
        </ol>
      </Panel>

      <div className="mt-3 grid gap-3 xl:grid-cols-5">
        <Panel title="Morning picks" className="xl:col-span-2" right={
          <div className="flex gap-1.5">
            <button className="btn" disabled={running} onClick={() => run("Intraday")}>Intraday scan</button>
            <button className="btn" disabled={running} onClick={() => run("BTST")} title={term("btst").title}>BTST scan</button>
          </div>}>
          {running ? <p className="py-6 text-center text-xs text-[var(--muted)]"><span className="dot">●</span> Scanning {scan} candidates…</p>
            : picks.length ? (
              <ul className="divide-y divide-[var(--line)]">
                {picks.map((p) => (
                  <li key={p.ticker} className="flex items-center justify-between py-2">
                    <div><Link href={stockHref(p.ticker, "paper-trades")} className="text-[13px] font-medium hover:text-[var(--accent)]">{p.ticker}</Link>
                      <p className="text-[11px] text-[var(--muted)]">{scan} · vol {num(p.volX, 1)}× · RSI {num(p.rsi, 0)}</p></div>
                    <div className="flex items-center gap-2">
                      <span className={`num text-xs ${tone(p.chgPct)}`}>{pct(p.chgPct, 2)}</span>
                      <button className={`btn ${taken.includes(p.ticker) ? "text-[var(--up)]" : "btn-primary"}`} disabled={taken.includes(p.ticker)} onClick={() => setTaken([...taken, p.ticker])}>
                        {taken.includes(p.ticker) ? "Taken" : "Paper buy"}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : <Empty>Run a scan to see candidates.</Empty>}
        </Panel>

        <Panel title={`Open paper positions · ${positions.length}`} className="xl:col-span-3" pad={false}
          right={<AskButton prompt="Check my portfolio heat" agent="risk" label="Re-analyze" />}>
          {positions.length ? (
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead><tr><th>Symbol</th><th className="l">Source</th><th>Qty</th><th>Entry</th><th><span title={term("ltp").title} className={term("ltp").className}>Last price</span></th><th>P&L %</th><th>Stop</th><th>Target</th><th className="l">Verdict</th><th>Last check</th></tr></thead>
                <tbody>
                  {positions.map((p) => (
                    <tr key={p.ticker}>
                      <td><Link href={stockHref(p.ticker, "paper-trades")} className="font-medium hover:text-[var(--accent)]">{p.ticker}</Link></td>
                      <td className="l text-[var(--muted)]">{p.source}</td><td className="num">{p.qty}</td>
                      <td className="num">{money(p.avg, p.currency)}</td><td className="num">{money(p.ltp, p.currency)}</td>
                      <td className={`num ${tone(p.pnlPct)}`}>{pct(p.pnlPct, 2)}</td>
                      <td className="num down">{num(p.stop)}</td><td className="num up">{num(p.target)}</td>
                      <td className="l"><SignalBadge s={p.verdict === "Hold" ? "HOLD" : p.verdict === "Exit on stop" ? "SELL" : "BUY"} /> <span className="text-[11px] text-[var(--muted)]">{p.verdict}</span></td>
                      <td className="num text-[11px] text-[var(--muted)]">{istDateTime(p.lastCheck)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <Empty>No paper positions open.</Empty>}
        </Panel>
      </div>
    </>
  );
}
