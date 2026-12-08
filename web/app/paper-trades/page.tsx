import * as repo from "@/lib/repo";
import { money, num, tone } from "@/lib/format";
import { Kpi, PageHeader } from "@/components/kit";
import PaperClient from "./PaperClient";

export default async function PaperPage() {
  const [pos, rows, tr] = await Promise.all([repo.paperPositions(), repo.stocks(), repo.trades()]);
  const pnl = pos.reduce((a, p) => a + p.pnl * (p.currency === "USD" ? 88.4 : 1), 0);
  const paper = tr.filter((t) => t.strategy === "Opening range breakout" || t.strategy === "BTST momentum");
  const day = 18;
  return (
    <>
      <PageHeader title="Paper Trade Loop" sub="Morning scan → paper trade → re-analyze every 30 minutes → close. Simulated only: no orders are sent. Aim for 30 days of paper results before trading a strategy yourself." asOf={null} />
      <section className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Open paper P&L" value={money(pnl, "INR", 0)} cls={tone(pnl)} sub={`${pos.length} positions`} />
        <Kpi label="Paper win rate" value={paper.length ? `${num(paper.filter((t) => t.pnl > 0).length / paper.length * 100, 0)}%` : "—"} sub={`${paper.length} closed paper trades`} />
        <Kpi label="Avg R" value={paper.length ? num(paper.reduce((a, t) => a + t.r, 0) / paper.length, 2) : "—"} sub="per closed paper trade" />
        <div className="card p-3.5">
          <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--muted)]">Paper track record</p>
          <p className="num mt-1 text-xl font-semibold">Day {day} / 30</p>
          <div className="mt-2 h-1.5 rounded bg-[var(--chip)]"><div className="h-1.5 rounded bg-[var(--accent)]" style={{ width: `${day / 30 * 100}%` }} /></div>
        </div>
      </section>
      <PaperClient positions={pos} candidates={rows.filter((r) => r.signal === "BUY").sort((a, b) => b.score - a.score)} />
    </>
  );
}
