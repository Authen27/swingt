import type { Metadata } from "next";
import Link from "next/link";
import * as repo from "@/lib/repo";
import { getMode } from "@/lib/mode";
import { getOwner } from "@/lib/supabase/server";
import { figures } from "@/lib/algos";
import { dateShort, num, pct, tone } from "@/lib/format";
import { Empty, Kpi, PageHeader, Panel } from "@/components/kit";

export const metadata: Metadata = { title: "Algos" };

const SUB = "Sets of rules that trade on paper by themselves, each with its own pretend ₹5 lakh. No orders are sent, and nothing here changes Signals or Trade.";

export default async function AlgosPage() {
  const [list, mode] = await Promise.all([repo.algos(), getMode()]);
  if (!list.length) {
    const signedOut = mode === "live" && !(await getOwner());
    return (
      <>
        <PageHeader title="Algos" sub={SUB} />
        <div className="card">
          {signedOut ? <Empty action={{ href: "/login", label: "Sign in" }}>Your algos show here once you sign in. Switch the header to DEMO to see the page with sample data.</Empty>
            : <Empty>No algos yet. They start with the next daily run after the market closes.</Empty>}
        </div>
      </>
    );
  }
  const paper = list.flatMap((a) => (a.account ? [{ a, f: figures(a.account), acc: a.account }] : [])).sort((x, y) => y.f.result - x.f.result);
  const dropped = list.filter((a) => !a.account).sort((x, y) => y.test.result - x.test.result);
  const lead = paper[0], ahead = paper.filter((x) => x.f.vsHeld > 0).length, passed = paper.filter((x) => x.a.test.passed).length;
  return (
    <>
      <PageHeader title="Algos" sub={SUB} right={lead && <span className="text-caption text-[var(--muted)]">Prices up to {dateShort(lead.acc.lastDay)}</span>} />
      {lead && (
        <section className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi label="Trading on paper" value={num(paper.length, 0)} sub={`Since ${dateShort(lead.acc.started)}`} />
          <Kpi label="Ahead of holding" value={`${ahead} of ${paper.length}`} sub="Better than holding all the shares equally" />
          <Kpi label="Same shares held" value={pct(lead.f.held)} cls={tone(lead.f.held)} sub="All tracked NSE shares, equally" />
          <Kpi label="Nifty 50" value={pct(lead.f.nifty)} cls={tone(lead.f.nifty)} sub="Over the same days" />
        </section>
      )}
      <Panel title={`On paper · ${paper.length}`} pad={false}>
        <p className="border-b border-[var(--line)] px-4 py-2 text-caption text-[var(--muted)]">
          {passed ? `${passed} of ${paper.length} passed the one-year test.` : "None of these passed the one-year test."} They trade on paper to see how they do on prices nobody had seen when their rules were set. Results are after costs and tax.
        </p>
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>Algo</th><th className="l">Kind</th><th>Paper result</th><th>Against holding</th><th>Deepest fall</th><th>Open</th><th>Sold</th><th>One-year test</th><th className="l">Passed</th></tr></thead>
            <tbody>
              {paper.map(({ a, f }) => (
                <tr key={a.key}>
                  <td><Link href={`/algos/${a.key}`} className="font-medium hover:text-[var(--accent)]">{a.name}</Link></td>
                  <td className="l text-[var(--muted)]">{a.family}</td>
                  <td className={`num ${tone(f.result)}`}>{pct(f.result)}</td><td className={`num ${tone(f.vsHeld)}`}>{pct(f.vsHeld)}</td>
                  <td className="num">{pct(f.fall, 1, false)}</td><td className="num">{f.open}</td><td className="num">{f.sold}</td>
                  <td className={`num ${tone(a.test.result)}`}>{pct(a.test.result)}</td><td className="l">{a.test.passed ? "Yes" : "No"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      {dropped.length > 0 && (
        <Panel title={`Dropped after the one-year test · ${dropped.length}`} pad={false} className="mt-3">
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr><th>Algo</th><th className="l">Kind</th><th>One-year test</th><th>Same shares held</th><th>Deepest fall</th><th>Trades</th><th>Random runs as good</th></tr></thead>
              <tbody>
                {dropped.map((a) => (
                  <tr key={a.key}>
                    <td><Link href={`/algos/${a.key}`} className="font-medium hover:text-[var(--accent)]">{a.name}</Link></td>
                    <td className="l text-[var(--muted)]">{a.family}</td><td className={`num ${tone(a.test.result)}`}>{pct(a.test.result)}</td>
                    <td className="num">{pct(a.test.held)}</td><td className="num">{pct(a.test.drawdown, 1, false)}</td><td className="num">{a.test.trades}</td>
                    <td className="num">{pct(a.test.chance * 100, 0, false)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </>
  );
}
