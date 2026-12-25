import type { Metadata } from "next";
import Link from "next/link";
import * as repo from "@/lib/repo";
import { money, num, pct, tone } from "@/lib/format";
import { Empty, Kpi, NO_POSITIONS, PageHeader, Panel } from "@/components/kit";
import { Donut, EquityChart } from "@/components/charts/Charts";
import AskButton from "@/components/AskButton";
import { PageContext } from "@/components/shell/ShellContext";
import { stockHref } from "@/lib/links";

export const metadata: Metadata = { title: "Portfolio" };

const FX = (c: string) => (c === "USD" ? 88.4 : 1);

export default async function PortfolioPage() {
  const [pos, eq, open] = await Promise.all([repo.positions(), repo.equityCurve(90), repo.openTrades()]);
  const contracts = open.filter((t) => t.contract).length;
  const total = pos.reduce((a, p) => a + p.valueInr, 0);
  const cost = pos.reduce((a, p) => a + p.avg * p.qty * FX(p.currency), 0);
  const day = pos.reduce((a, p) => a + p.dayPnl * FX(p.currency), 0);
  const heat = total ? pos.reduce((a, p) => a + Math.max(0, (p.ltp - p.stop) * p.qty * FX(p.currency)), 0) / total * 100 : 0;
  const group = (k: (p: (typeof pos)[number]) => string) => { const m = new Map<string, number>(); pos.forEach((p) => m.set(k(p), (m.get(k(p)) ?? 0) + p.valueInr)); return [...m].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value); };

  return (
    <>
      <PageContext data={{ page: "portfolio", positions: pos.length, heat: Number(heat.toFixed(1)) }} />
      <PageHeader title="Portfolio" sub="Open positions, allocation and performance against the benchmark. Totals are in ₹; each position shows its own currency." asOf={null}
        right={<AskButton prompt="Check my portfolio heat" agent="risk" label="Risk check" />} />
      {contracts > 0 && <p className="mb-3 text-body-sm text-[var(--muted)]">{contracts} open futures and options trade{contracts > 1 ? "s aren't" : " isn't"} in these totals. See {contracts > 1 ? "them" : "it"} in the <Link href="/journal" className="text-[var(--accent)] hover:underline">Journal</Link>.</p>}
      {!pos.length ? <div className="card"><Empty action={{ href: "/journal", label: "Open the Journal" }}>{NO_POSITIONS}</Empty></div> : (<>
        <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi label="Total value" value={money(total, "INR", 0)} spark={eq.map((e) => e.equity)} />
          <Kpi label="Day P&L" value={money(day, "INR", 0)} cls={tone(day)} sub={pct(day / total * 100, 2)} />
          <Kpi label="Overall P&L" value={money(total - cost, "INR", 0)} cls={tone(total - cost)} sub={pct((total / cost - 1) * 100, 2)} />
          <Kpi label="Portfolio heat" hint="heat" value={`${num(heat, 1)}%`} cls={heat > 6 ? "down" : ""} sub="Open risk to stops · limit 6%" />
        </section>

        <Panel title="Open positions" className="mt-3" pad={false}>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr><th>Symbol</th><th className="l">Exchange</th><th>Qty</th><th>Avg</th><th>Current</th><th>P&L</th><th>P&L %</th><th className="l">Strategy</th><th>Stop</th><th>Target</th><th>Days</th><th>Action</th></tr></thead>
              <tbody>
                {pos.map((p) => {
                  const near = p.ltp <= p.stop * 1.03;
                  return (
                    <tr key={p.ticker}>
                      <td><Link href={stockHref(p.ticker, "portfolio")} className="font-medium hover:text-[var(--accent)]">{p.ticker}</Link><div className="text-caption text-[var(--muted)]">{p.name}</div></td>
                      <td className="l text-[var(--muted)]">{p.exchange}</td><td className="num">{num(p.qty, 0)}</td>
                      <td className="num">{money(p.avg, p.currency)}</td><td className="num">{money(p.ltp, p.currency)}</td>
                      <td className={`num ${tone(p.pnl)}`}>{money(p.pnl, p.currency, 0)}</td><td className={`num ${tone(p.pnlPct)}`}>{pct(p.pnlPct, 2)}</td>
                      <td className="l text-[var(--muted)]">{p.strategy}</td>
                      <td className={`num ${near ? "font-semibold down" : ""}`}>{money(p.stop, p.currency)}</td><td className="num up">{money(p.target, p.currency)}</td><td className="num">{p.days}</td>
                      <td><span className={`rounded px-1.5 py-0.5 text-caption font-semibold ${near ? "bg-[var(--down-soft)] text-[var(--down)]" : p.pnlPct > 15 ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "bg-[var(--chip)] text-[var(--muted)]"}`}>
                        {near ? "NEAR STOP" : p.pnlPct > 15 ? "TRAIL STOP" : "HOLD"}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>

        <div className="mt-3 grid gap-3 lg:grid-cols-3">
          <Panel title="Allocation by symbol"><Donut data={group((p) => p.ticker)} /></Panel>
          <Panel title="India vs US"><Donut data={group((p) => (p.market === "IN" ? "India" : "US"))} /></Panel>
          <Panel title="By strategy"><Donut data={group((p) => p.strategy)} /></Panel>
        </div>
        <Panel title="Equity curve vs benchmark — 90 days" className="mt-3"
          right={eq.length > 0 && <span className="text-caption text-[var(--muted)]">Portfolio <span className={tone(eq.at(-1)!.equity - eq[0].equity)}>{pct((eq.at(-1)!.equity / eq[0].equity - 1) * 100)}</span> · Nifty 50 <span className={tone(eq.at(-1)!.bench - eq[0].bench)}>{pct((eq.at(-1)!.bench / eq[0].bench - 1) * 100)}</span></span>}>
          <EquityChart data={eq} height={280} />
        </Panel>
      </>)}
    </>
  );
}
