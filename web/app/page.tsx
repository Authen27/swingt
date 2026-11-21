import Link from "next/link";
import { latestAsOf, regimes, screener, setups, type ScreenRow } from "@/lib/data";
import { CURRENCY_BY_MARKET, money, num, pct, tone } from "@/lib/format";
import { MARKET_NAMES } from "@/lib/labels";
import { Empty, NO_DATA, PageHeader } from "@/components/ui";

export const revalidate = 300;

function Movers({ title, rows }: { title: string; rows: ScreenRow[] }) {
  return (
    <div className="card overflow-hidden">
      <h3 className="border-b border-[var(--line)] px-4 py-2 text-sm font-medium">{title}</h3>
      <table className="tbl w-full text-sm">
        <tbody>
          {rows.map((r) => (
            <tr key={r.ticker}>
              <td><Link className="hover:underline" href={`/stock/${encodeURIComponent(r.ticker)}`}>{r.name ?? r.ticker}</Link>
                <span className="ml-1 text-xs text-[var(--muted)]">{r.market}</span></td>
              <td>{money(r.close, CURRENCY_BY_MARKET[r.market])}</td>
              <td className={tone(r.chg_1d_pct)}>{pct(r.chg_1d_pct)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default async function Overview() {
  const [asOf, reg, rows, st] = await Promise.all([latestAsOf(), regimes(), screener(), setups()]);
  if (!asOf) {
    return (<><PageHeader title="Overview" asOf={null} /><Empty>{NO_DATA}</Empty></>);
  }
  const byMarket = (m: string) => rows.filter((r) => r.market === m);
  const sorted = [...rows].filter((r) => r.chg_1d_pct !== null).sort((a, b) => b.chg_1d_pct! - a.chg_1d_pct!);
  const triggered = st.filter((s) => s.status === "triggered");
  const near = st.filter((s) => s.status === "near");

  return (
    <>
      <PageHeader title="Overview" sub="Market regime, breadth and movers across the watchlist." asOf={asOf} />

      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {reg.map((r) => {
          const m = byMarket(r.market);
          const above = m.filter((x) => x.above_200dma).length;
          return (
            <div key={r.market} className="card p-4">
              <div className="flex items-center justify-between">
                <p className="font-medium">{MARKET_NAMES[r.market] ?? r.market}</p>
                <span className={`rounded px-2 py-0.5 text-xs font-medium ${
                  r.state === "risk-on" ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200"
                  : r.state === "risk-off" ? "bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-200"
                  : "bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300"}`}>
                  {r.state === "risk-on" ? "Above 200-day avg" : r.state === "risk-off" ? "Below 200-day avg" : "Not enough data"}
                </span>
              </div>
              <p className="mt-2 text-xl font-semibold">{num(r.close, 2)}
                <span className={`ml-2 text-sm ${tone(r.chg_1d_pct)}`}>{pct(r.chg_1d_pct)}</span></p>
              <p className="mt-1 text-xs text-[var(--muted)]">
                {pct(r.dist_pct)} from 200-day avg · {m.length ? `${above}/${m.length} names above their own` : "no names"}
                {r.stale && <span className="ml-1 text-amber-600">· stale</span>}
              </p>
            </div>
          );
        })}
      </section>

      <section className="mt-6 grid gap-3 sm:grid-cols-3">
        <Link href="/setups" className="card p-4 hover:border-[var(--accent)]">
          <p className="text-xs text-[var(--muted)]">Setups triggered today</p>
          <p className="mt-1 text-xl font-semibold">{triggered.length}</p>
          <p className="text-xs text-[var(--muted)]">{triggered.slice(0, 4).map((s) => s.ticker).join(", ") || "None"}</p>
        </Link>
        <Link href="/setups" className="card p-4 hover:border-[var(--accent)]">
          <p className="text-xs text-[var(--muted)]">Within 2% of a trigger</p>
          <p className="mt-1 text-xl font-semibold">{near.length}</p>
          <p className="text-xs text-[var(--muted)]">{near.slice(0, 4).map((s) => s.ticker).join(", ") || "None"}</p>
        </Link>
        <div className="card p-4">
          <p className="text-xs text-[var(--muted)]">New 52-week highs / lows</p>
          <p className="mt-1 text-xl font-semibold">{rows.filter((r) => r.new_52w_high).length} / {rows.filter((r) => r.new_52w_low).length}</p>
          <p className="text-xs text-[var(--muted)]">{rows.length} names tracked</p>
        </div>
      </section>

      <section className="mt-6 grid gap-3 md:grid-cols-2">
        <Movers title="Top gainers (1 day)" rows={sorted.slice(0, 8)} />
        <Movers title="Top decliners (1 day)" rows={sorted.slice(-8).reverse()} />
      </section>
    </>
  );
}
