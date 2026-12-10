import type { Metadata } from "next";
import Link from "next/link";
import * as repo from "@/lib/repo";
import { num, pct, tone } from "@/lib/format";
import { Empty, LIVE_EMPTY, PageHeader, Panel } from "@/components/kit";
import { BarsH } from "@/components/charts/Charts";
import AskButton from "@/components/AskButton";
import { stockHref } from "@/lib/links";

export const metadata: Metadata = { title: "Research" };

const heat = (v: number) => {
  const a = Math.min(1, Math.abs(v) / 3);
  return v >= 0 ? `color-mix(in srgb, var(--up) ${15 + a * 65}%, var(--panel))` : `color-mix(in srgb, var(--down) ${15 + a * 65}%, var(--panel))`;
};

export default async function ResearchPage() {
  const rows = await repo.stocks();
  if (!rows.length) return (<><PageHeader title="Research" asOf={null} /><div className="card"><Empty>{LIVE_EMPTY}</Empty></div></>);
  const sectors = [...new Set(rows.map((r) => r.sector))].map((name) => {
    const g = rows.filter((r) => r.sector === name);
    const avg = (f: (r: (typeof g)[number]) => number | null) => { const v = g.map(f).filter((x): x is number => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0; };
    return { name, n: g.length, d1: avg((r) => r.chgPct), m1: avg((r) => r.ret1m), m3: avg((r) => r.ret3m), pe: avg((r) => r.pe), roe: avg((r) => r.roe), above: g.filter((r) => r.above200).length / g.length * 100 };
  }).sort((a, b) => b.m1 - a.m1);

  return (
    <>
      <PageHeader title="Research" sub="Sector rotation, market heatmap and agent deep dives." asOf={null}
        right={<AskButton prompt="Which sectors are leading and what does that imply for allocation?" agent="macro" label="Sector view" />} />
      <div className="grid gap-3 xl:grid-cols-5">
        <Panel title="Sector performance — 1 month" className="xl:col-span-2"><BarsH data={sectors.map((s) => ({ name: s.name, value: Number(s.m1.toFixed(2)) }))} height={Math.max(220, sectors.length * 26)} /></Panel>
        <Panel title="Heatmap — today's change" className="xl:col-span-3">
          <div className="grid grid-cols-3 gap-1 sm:grid-cols-5 lg:grid-cols-7">
            {[...rows].sort((a, b) => (b.mcap ?? 0) - (a.mcap ?? 0)).map((r) => (
              <Link key={r.ticker} href={stockHref(r.ticker, "research")} style={{ background: heat(r.chgPct) }}
                className="rounded px-1.5 py-2 text-center hover:ring-2 hover:ring-[var(--accent)]" title={`${r.name} ${pct(r.chgPct, 2)}`}>
                <p className="truncate text-caption font-semibold">{r.ticker}</p>
                <p className="num text-caption">{pct(r.chgPct, 2)}</p>
              </Link>
            ))}
          </div>
        </Panel>
      </div>
      <Panel title="Sector table" className="mt-3" pad={false}>
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>Sector</th><th>Symbols</th><th>1 day</th><th>1 month</th><th>3 months</th><th>Avg P/E</th><th>Avg ROE</th><th>Above 200-day</th><th /></tr></thead>
            <tbody>
              {sectors.map((s) => (
                <tr key={s.name}>
                  <td className="font-medium">{s.name}</td><td className="num">{s.n}</td>
                  <td className={`num ${tone(s.d1)}`}>{pct(s.d1, 2)}</td><td className={`num ${tone(s.m1)}`}>{pct(s.m1)}</td><td className={`num ${tone(s.m3)}`}>{pct(s.m3)}</td>
                  <td className="num">{num(s.pe, 1)}</td><td className="num">{pct(s.roe, 1, false)}</td><td className="num">{num(s.above, 0)}%</td>
                  <td className="w-8"><AskButton compact prompt={`Find ${s.name} stocks above the 200-day average`} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      <Panel title="Deep dives" className="mt-3">
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {[["swing", "Trend-template leaders", "Show breakouts"], ["value", "Quality at a fair price", "Show value stocks with quality"],
            ["risk", "Portfolio stress check", "Check my portfolio heat"], ["macro", "Market regime and breadth", "Summarize today's market"]].map(([a, t, p]) => (
            <div key={t} className="rounded-md border border-[var(--line)] p-3">
              <p className="text-body-sm font-medium">{t}</p><p className="mb-2 text-xs text-[var(--muted)]">{p}</p>
              <AskButton prompt={p} agent={a} label="Run deep dive" />
            </div>
          ))}
        </div>
      </Panel>
    </>
  );
}
