import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import * as repo from "@/lib/repo";
import { checkWords, figures, reasonLabel, ruleWords, type AlgoTrade } from "@/lib/algos";
import { dateShort, money, num, pct, tone } from "@/lib/format";
import { stockHref } from "@/lib/links";
import { Empty, Kpi, Panel } from "@/components/kit";
import { CompareChart } from "@/components/charts/Charts";

type Props = { params: Promise<{ key: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: (await repo.algo((await params).key))?.name ?? "Algo not found" };
}

const qty = (v: number) => num(v, Number.isInteger(v) ? 0 : 2); // a bonus issue can leave part of a share
const gain = (t: AlgoTrade, now: number) => (now / t.entry - 1) * 100;

function SoldTable({ trades }: { trades: AlgoTrade[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="tbl">
        <thead><tr><th>Symbol</th><th>Bought</th><th>At</th><th>Qty</th><th>Sold</th><th>At</th><th>Change</th><th>After costs</th><th className="l">Why sold</th></tr></thead>
        <tbody>
          {trades.map((t) => (
            <tr key={`${t.symbol}-${t.entry_day}`}>
              <td><Link href={stockHref(t.symbol, "algos")} className="font-medium hover:text-[var(--accent)]">{t.symbol}</Link></td>
              <td className="num">{dateShort(t.entry_day)}</td><td className="num">{money(t.entry)}</td><td className="num">{qty(t.qty)}</td>
              <td className="num">{dateShort(t.exit_day)}</td><td className="num">{money(t.exit)}</td>
              <td className={`num ${tone(gain(t, t.exit!))}`}>{pct(gain(t, t.exit!))}</td><td className={`num ${tone(t.pnl)}`}>{money(t.pnl, "INR", 0)}</td>
              <td className="l text-[var(--muted)]">{reasonLabel(t.reason)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default async function AlgoPage({ params }: Props) {
  const a = await repo.algo((await params).key);
  if (!a) notFound();
  const { account: acc, test: t } = a, f = acc && figures(acc), w = ruleWords(a.rules);
  const open = acc?.trades.filter((x) => !x.exit_day) ?? [], sold = acc?.trades.filter((x) => x.exit_day) ?? [];
  return (
    <>
      <p className="mb-2 text-xs"><Link href="/algos" className="text-[var(--muted)] hover:text-[var(--accent)]">← Algos</Link></p>
      <header className="mb-4">
        <h1 className="text-title font-semibold tracking-tight">{a.name}</h1>
        <p className="mt-0.5 text-caption text-[var(--muted)]">{a.family} · version {a.version} · {acc ? `on paper since ${dateShort(acc.started)}, prices up to ${dateShort(acc.lastDay)}` : "dropped after the one-year test, not trading"}</p>
        <p className="mt-2 max-w-3xl text-body-sm text-[var(--fg2)]">{a.why}</p>
      </header>

      {acc && f && (
        <>
          <section className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Kpi label="Paper result" value={pct(f.result)} cls={tone(f.result)} sub="After costs and tax" />
            <Kpi label="Against holding" value={pct(f.vsHeld)} cls={tone(f.vsHeld)} sub={`Same shares held: ${pct(f.held)}`} />
            <Kpi label="Nifty 50" value={pct(f.nifty)} cls={tone(f.nifty)} sub="Over the same days" />
            <Kpi label="Deepest fall" value={pct(f.fall, 1, false)} sub="From its highest value" />
            <Kpi label="Trades" value={`${f.sold} sold`} sub={`${f.won} with a gain · ${f.open} open`} />
          </section>
          <Panel title="On paper" className="mt-3" right={<span className="text-caption text-[var(--muted)]">Pretend ₹5 lakh. No orders are sent</span>}>
            {acc.days.length > 1 ? <CompareChart data={acc.days} name={a.name} /> : <Empty>The first day is stored. The chart starts after the next trading day.</Empty>}
          </Panel>
          <Panel title={`Holding now · ${open.length}`} className="mt-3" pad={false}>
            {open.length ? (
              <div className="overflow-x-auto">
                <table className="tbl">
                  <thead><tr><th>Symbol</th><th>Bought</th><th>At</th><th>Qty</th><th>Last close</th><th>Change</th><th>Stop</th><th>Target</th></tr></thead>
                  <tbody>
                    {open.map((x) => (
                      <tr key={x.symbol}>
                        <td><Link href={stockHref(x.symbol, "algos")} className="font-medium hover:text-[var(--accent)]">{x.symbol}</Link><div className="text-caption text-[var(--muted)]">{x.name}</div></td>
                        <td className="num">{dateShort(x.entry_day)}</td><td className="num">{money(x.entry)}</td><td className="num">{qty(x.qty)}</td><td className="num">{money(x.last)}</td>
                        <td className={`num ${tone(gain(x, x.last ?? x.entry))}`}>{pct(gain(x, x.last ?? x.entry))}</td><td className="num">{money(x.stop)}</td><td className="num">{money(x.target)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <Empty>Nothing held right now. It buys at the next open after its rules are met.</Empty>}
          </Panel>
          <Panel title={`Sold · ${sold.length}`} className="mt-3" pad={false}>
            {sold.length ? <SoldTable trades={sold} /> : <Empty>Nothing sold yet.</Empty>}
          </Panel>
        </>
      )}

      <div className="mt-3 grid gap-3 lg:grid-cols-2">
        <Panel title="Rules">
          <div className="space-y-3 text-body-sm">
            <div><h3 className="font-semibold">Buys at the next open when all of these hold at the close</h3><ul className="mt-1 list-disc space-y-1 pl-5 text-[var(--fg2)]">{w.buy.map((x) => <li key={x}>{x}</li>)}</ul></div>
            <div><h3 className="font-semibold">Sells at whichever comes first</h3><ul className="mt-1 list-disc space-y-1 pl-5 text-[var(--fg2)]">{w.sell.map((x) => <li key={x}>{x}</li>)}</ul></div>
            <p className="text-[var(--muted)]">{w.first} Position limits are the same for every algo: at most six shares at a time, two per sector, a fifth of the account in one share, and 1% of the account at risk on each.</p>
          </div>
        </Panel>
        <Panel title="One-year test" pad={false} right={<span className={`text-caption font-semibold ${t.passed ? "up" : "down"}`}>{t.passed ? "Passed" : "Not passed"}</span>}>
          <p className="border-b border-[var(--line)] px-4 py-2 text-caption text-[var(--muted)]">{dateShort(t.from)} to {dateShort(t.to)}, on prices its rules had not been set on. All four marks are needed to pass. The last one repeats the test 1,000 times with random buys and counts the runs that did at least as well. The Nifty 50 changed {pct(t.index)}.</p>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr><th>Mark</th><th>Measured</th><th>Needed</th><th className="l">Met</th></tr></thead>
              <tbody>{t.checks.map((c) => { const x = checkWords(c); return <tr key={c.name}><td>{c.name}</td><td className="num">{x.value}</td><td className="num text-[var(--muted)]">{x.needs}</td><td className={`l font-medium ${c.ok ? "up" : "down"}`}>{c.ok ? "Yes" : "No"}</td></tr>; })}</tbody>
            </table>
          </div>
        </Panel>
      </div>
      <Panel title="The test year, day by day" className="mt-3"><CompareChart data={t.days} name={a.name} /></Panel>
      <Panel title={`Trades in the test year · ${t.trades}`} className="mt-3" pad={false}>
        <details><summary className="cursor-pointer px-4 py-2.5 text-body-sm text-[var(--muted)]">Show all {t.trades} trades</summary><SoldTable trades={t.trade_list} /></details>
      </Panel>
    </>
  );
}
