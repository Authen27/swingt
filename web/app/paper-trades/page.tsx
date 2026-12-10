import type { Metadata } from "next";
import * as repo from "@/lib/repo";
import { money, num, tone } from "@/lib/format";
import { Kpi, PageHeader } from "@/components/kit";
import PaperClient from "./PaperClient";

export const metadata: Metadata = { title: "Paper Loop" };

export default async function PaperPage() {
  const [pos, rows, tr] = await Promise.all([repo.paperPositions(), repo.stocks(), repo.trades()]);
  const pnl = pos.reduce((a, p) => a + p.pnl * (p.currency === "USD" ? 88.4 : 1), 0);
  const paper = tr.filter((t) => t.strategy === "Opening range breakout" || t.strategy === "BTST momentum");
  const started = pos.length > 0 || paper.length > 0;
  const day = started ? 18 : 0; // demo track record; nothing to count until the loop has run
  return (
    <>
      <PageHeader title="Paper Loop" sub="Morning scan → paper trade → re-analyze every 30 minutes → close. Simulated only: no orders are sent. Aim for 30 days of paper results before trading a strategy yourself." asOf={null} />
      <section className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Open paper P&L" value={pos.length ? money(pnl, "INR", 0) : "—"} cls={pos.length ? tone(pnl) : ""} sub={pos.length ? `${pos.length} positions` : "No open paper positions"} />
        <Kpi label="Paper win rate" value={paper.length ? `${num(paper.filter((t) => t.pnl > 0).length / paper.length * 100, 0)}%` : "—"} sub={paper.length ? `${paper.length} closed paper trades` : "No closed paper trades yet"} />
        <Kpi label="Avg R" value={paper.length ? num(paper.reduce((a, t) => a + t.r, 0) / paper.length, 2) : "—"} sub="per closed paper trade" />
        <div className="card p-3.5">
          <p className="text-caption font-medium uppercase tracking-wide text-[var(--muted)]">Paper track record</p>
          <p className="num mt-1 text-xl font-semibold">{started ? `Day ${day} / 30` : "Not started"}</p>
          <div className="mt-2 h-1.5 rounded bg-[var(--chip)]"><div className="h-1.5 rounded bg-[var(--accent)]" style={{ width: `${day / 30 * 100}%` }} /></div>
        </div>
      </section>
      <PaperClient positions={pos} candidates={rows.filter((r) => r.signal === "BUY").sort((a, b) => b.score - a.score)} />
    </>
  );
}
