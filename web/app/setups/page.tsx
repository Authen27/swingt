import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { latestAsOf, setups, type SetupRow } from "@/lib/data";
import { CURRENCY_BY_MARKET, money, num, pct } from "@/lib/format";
import { MARKET_NAMES, SETUP_NAMES } from "@/lib/labels";
import { Empty, NO_DATA, PageHeader } from "@/components/ui";

export const revalidate = 300;

type Edge = { market: string; setup: string; horizon: number; times_seen: number; pct_higher: number | null; median_ret: number | null; worst_decile: number | null };

function Table({ rows, triggered }: { rows: SetupRow[]; triggered: boolean }) {
  if (!rows.length) return <Empty>None at the last close.</Empty>;
  return (
    <div className="card overflow-x-auto">
      <table className="tbl w-full text-sm">
        <thead><tr><th>Name</th><th>Setup</th><th>Market trend</th><th>Close</th>
          {triggered ? <><th>Stop</th><th>Target</th></> : <><th>Trigger</th><th>Move needed</th></>}<th>Note</th></tr></thead>
        <tbody>
          {rows.map((r) => {
            const c = CURRENCY_BY_MARKET[r.market];
            return (
              <tr key={`${r.ticker}-${r.setup}`}>
                <td><Link href={`/stock/${encodeURIComponent(r.ticker)}`} className="font-medium hover:underline">{r.name ?? r.ticker}</Link>
                  <div className="text-xs text-[var(--muted)]">{r.ticker}</div></td>
                <td>{SETUP_NAMES[r.setup] ?? r.setup}</td>
                <td>{r.regime === "risk-on" ? "Above 200-day avg" : r.regime === "risk-off" ? "Below — no new longs" : "—"}</td>
                <td>{money(r.close, c)}</td>
                {triggered ? <><td>{money(r.stop, c)}</td><td>{money(r.target, c)}</td></>
                  : <><td>{money(r.trigger, c)}</td><td>{pct(r.needs_pct, 2, false)}</td></>}
                <td className="text-xs text-[var(--muted)]">{r.note ?? ""}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default async function SetupsPage() {
  const sb = await createClient();
  const [asOf, rows] = await Promise.all([latestAsOf(), setups()]);
  const edge = asOf ? ((await sb.from("setup_edge").select("*").eq("as_of", asOf).order("market").order("horizon")).data ?? []) as Edge[] : [];
  if (!asOf) return (<><PageHeader title="Setups" asOf={null} /><Empty>{NO_DATA}</Empty></>);

  return (
    <>
      <PageHeader title="Setups" sub="Rule-based entries from the Desk: breakout above the 55-day high on volume, or a pullback that reclaims the 20-day average in an uptrend." asOf={asOf} />
      <h2 className="mb-2 font-medium">Triggered at the last close</h2>
      <Table rows={rows.filter((r) => r.status === "triggered")} triggered />
      <h2 className="mb-2 mt-6 font-medium">Within 2% of a trigger</h2>
      <Table rows={rows.filter((r) => r.status === "near")} triggered={false} />

      <h2 className="mb-1 mt-6 font-medium">How these setups have behaved on this data</h2>
      <p className="mb-2 text-xs text-[var(--muted)]">Share of past signals where price was higher N sessions later, against any day as the base rate. Past behaviour, not a forecast.</p>
      {edge.length ? (
        <div className="card overflow-x-auto">
          <table className="tbl w-full text-sm">
            <thead><tr><th>Market</th><th>Setup</th><th>Sessions</th><th>Times seen</th><th>% higher after</th><th>Median return</th><th>Worst 10%</th></tr></thead>
            <tbody>
              {edge.filter((e) => e.times_seen > 0).map((e) => (
                <tr key={`${e.market}-${e.setup}-${e.horizon}`}>
                  <td>{MARKET_NAMES[e.market] ?? e.market}</td><td>{SETUP_NAMES[e.setup] ?? e.setup}</td><td>{e.horizon}</td>
                  <td>{num(e.times_seen, 0)}</td><td>{pct(e.pct_higher, 1, false)}</td><td>{pct(e.median_ret, 2)}</td><td>{pct(e.worst_decile, 2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <Empty>No history computed yet.</Empty>}
    </>
  );
}
