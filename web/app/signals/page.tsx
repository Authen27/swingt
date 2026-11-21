import * as repo from "@/lib/repo";
import { num } from "@/lib/format";
import { Kpi, PageHeader } from "@/components/kit";
import AskButton from "@/components/AskButton";
import SignalsClient from "./SignalsClient";

export default async function SignalsPage() {
  const [sig, tr] = await Promise.all([repo.signals(), repo.trades()]);
  const today = new Date().toISOString().slice(0, 10);
  const recent = tr.filter((t) => Date.now() - new Date(t.date).getTime() < 30 * 864e5);
  const byStrat = new Map<string, number>(); recent.forEach((t) => byStrat.set(t.strategy, (byStrat.get(t.strategy) ?? 0) + t.r));
  const best = [...byStrat].sort((a, b) => b[1] - a[1])[0];
  const avgConf = sig.length ? sig.reduce((a, s) => a + s.confidence, 0) / sig.length : 0;
  return (
    <>
      <PageHeader title="Signals" sub="Rule-generated BUY / SELL signals across intraday, swing and long-term horizons." asOf={null}
        right={<AskButton prompt="Show top picks" agent="swing" label="Rank for me" />} />
      <section className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Signals today" value={num(sig.filter((s) => s.createdAt.slice(0, 10) === today).length, 0)} sub={`${sig.length} active`} />
        <Kpi label="Win rate (30d)" value={recent.length ? `${num(recent.filter((t) => t.pnl > 0).length / recent.length * 100, 0)}%` : "—"} sub={`${recent.length} closed trades`} />
        <Kpi label="Best strategy" value={<span className="text-base">{best?.[0] ?? "—"}</span>} sub={best ? `${num(best[1], 1)}R in 30 days` : ""} />
        <Kpi label="Avg confidence" value={`${num(avgConf, 0)}%`} sub="Score-weighted" />
      </section>
      <SignalsClient signals={sig} />
    </>
  );
}
