import type { Metadata } from "next";
import Link from "next/link";
import * as repo from "@/lib/repo";
import { dateShort, money, num, pct, tone } from "@/lib/format";
import { Kpi, PageHeader, Panel, SignalBadge, Spark, Empty, LIVE_EMPTY } from "@/components/kit";
import { EquityChart } from "@/components/charts/Charts";
import AskButton from "@/components/AskButton";
import { PageContext } from "@/components/shell/ShellContext";
import { term } from "@/lib/glossary";
import { stockHref } from "@/lib/links";
import MoversNews from "@/components/news/MoversNews";
import NewsList, { MEASURE_NOTE } from "@/components/news/NewsList";

export const metadata: Metadata = { title: "Overview" };

export default async function Overview() {
  const [idx, pos, sig, tr, eq, st, news, open, record] = await Promise.all([repo.indices(), repo.positions(), repo.signals(), repo.trades(), repo.equityCurve(30), repo.stocks(), repo.news(), repo.openTrades(), repo.newsTrackRecord()]);
  // Each market's main index (the first listed): the yardstick for "vs index".
  const indexChg: Record<string, number> = {};
  for (const i of idx) if (!(i.market in indexChg)) indexChg[i.market] = i.chgPct;
  const openTickers = [...new Set([...pos.map((p) => p.ticker), ...open.map((o) => o.ticker)])];
  const value = pos.reduce((a, p) => a + p.valueInr, 0);
  const day = pos.reduce((a, p) => a + p.dayPnl * (p.currency === "USD" ? 88.4 : 1), 0);
  const pending = sig.filter((s) => s.status === "Pending");
  const eqChg = eq.length ? (eq.at(-1)!.equity / eq[0].equity - 1) * 100 : null;

  return (
    <>
      <PageContext data={{ page: "overview", indices: idx.map((i) => `${i.name} ${i.chgPct.toFixed(2)}%`), pending: pending.length }} />
      <PageHeader title="Overview" sub="Markets, portfolio and signals at a glance." asOf={null}
        right={<AskButton prompt="Summarize today's market" label="Brief me" />} />

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {pos.length ? (<>
          <Kpi label="Today's P&L" value={money(day, "INR", 0)} cls={tone(day)} sub={pct(day / value * 100, 2)} />
          <Kpi label="Portfolio value" value={money(value, "INR", 0)} sub={`${pos.length} holdings`} spark={eq.map((e) => e.equity)} />
          <Kpi label="Open positions" value={num(pos.length, 0)} sub={`${pos.filter((p) => p.pnl > 0).length} in profit`} />
        </>) : (<>
          {/* No positions recorded: show unknown, not a ₹0 that reads as a result. */}
          <Kpi label="Today's P&L" value="—" sub="No positions recorded" />
          <Kpi label="Portfolio value" value="—" sub="No positions recorded" />
          <Kpi label="Open positions" value="—" sub="Not tracked in LIVE yet" />
        </>)}
        <Kpi label="Pending signals" value={num(pending.length, 0)} sub={`${pending.filter((s) => s.side === "BUY").length} BUY · ${pending.filter((s) => s.side === "SELL").length} SELL`} />
      </section>

      <section className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {idx.length ? idx.map((i) => (
          <div key={i.name} className="card flex items-center justify-between p-3.5">
            <div>
              <p className="text-caption font-medium uppercase tracking-wide text-[var(--muted)]">{i.name}</p>
              <p className="num mt-0.5 text-lg font-semibold">{num(i.value, 2)}</p>
              <p className={`num text-xs ${tone(i.chgPct)}`}>{i.chg >= 0 ? "+" : ""}{num(i.chg, 2)} ({pct(i.chgPct, 2)})</p>
            </div>
            <Spark data={i.spark} className="h-10 w-24" />
          </div>
        )) : <div className="card col-span-full"><Empty>{LIVE_EMPTY}</Empty></div>}
      </section>

      <div className="mt-3 grid gap-3 xl:grid-cols-3 xl:items-start">
        <Panel title="Movers & news" className="xl:col-span-2" pad={false} right={<Link href="/news" className="text-xs text-[var(--accent)]">All news →</Link>}>
          {st.length ? (<>
            <MoversNews stocks={st.map((s) => ({ ticker: s.ticker, name: s.name, chgPct: s.chgPct, market: s.market }))} news={news} open={openTickers} indexChg={indexChg} record={record} />
            <p className="border-t border-[var(--line)] px-4 py-2 text-caption text-[var(--muted)]">{MEASURE_NOTE}</p>
          </>) : <Empty>{LIVE_EMPTY}</Empty>}
        </Panel>
        <Panel title="Latest news" pad={false} right={<Link href="/news" className="text-xs text-[var(--accent)]">News →</Link>}>
          {news.length ? <NewsList items={news.slice(0, 5)} from="overview" record={record} /> : <Empty>No news yet.</Empty>}
        </Panel>
      </div>

      <div className="mt-3 grid gap-3 xl:grid-cols-3 xl:items-start">
        <Panel title="Equity curve — last 30 days" className="xl:col-span-2"
          right={eqChg != null && <span className={`num text-xs ${tone(eqChg)}`}>{pct(eqChg, 2)} vs start</span>}>
          {eq.length ? <EquityChart data={eq} /> : <Empty>No portfolio history yet. It starts once positions are recorded.</Empty>}
        </Panel>
        <Panel title="Latest signals" right={<Link href="/signals" className="text-xs text-[var(--accent)]">All signals →</Link>} pad={false}>
          {pending.length ? (
            <ul className="divide-y divide-[var(--line)]">
              {pending.slice(0, 7).map((s) => (
                <li key={s.id} className="flex items-center justify-between px-4 py-2">
                  <div className="min-w-0">
                    <Link href={stockHref(s.ticker, "overview")} className="text-body-sm font-medium hover:text-[var(--accent)]">{s.ticker}</Link>
                    <p className="truncate text-caption text-[var(--muted)]">{s.horizon} · {s.strategy}</p>
                  </div>
                  <div className="text-right"><SignalBadge s={s.side} /><p className="num text-caption text-[var(--muted)]">{s.confidence}% confidence</p></div>
                </li>
              ))}
            </ul>
          ) : <Empty>No pending signals.</Empty>}
        </Panel>
      </div>

      <div className="mt-3">
        <Panel title="Recent trades" pad={false} right={<Link href="/journal" className="text-xs text-[var(--accent)]">Journal →</Link>}>
          {tr.length ? (
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead><tr><th>Symbol</th><th className="l">Strategy</th><th>Entry</th><th>Exit</th><th>P&L</th><th>P&L %</th><th><span title={term("r").title} className={term("r").className}>R</span></th><th>Date</th></tr></thead>
                <tbody>
                  {tr.slice(0, 8).map((t) => (
                    <tr key={t.id}>
                      <td className="font-medium">{t.ticker}</td><td className="l text-[var(--muted)]">{t.strategy}</td>
                      <td className="num">{money(t.entry, t.currency)}</td><td className="num">{money(t.exit, t.currency)}</td>
                      <td className={`num ${tone(t.pnl)}`}>{money(t.pnl, "INR", 0)}</td><td className={`num ${tone(t.pnlPct)}`}>{pct(t.pnlPct)}</td>
                      <td className={`num ${tone(t.r)}`}>{num(t.r, 2)}R</td><td className="num text-[var(--muted)]">{dateShort(t.date)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <Empty>No closed trades yet.</Empty>}
        </Panel>
      </div>
    </>
  );
}
