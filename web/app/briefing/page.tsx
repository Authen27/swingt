import type { Metadata } from "next";
import Link from "next/link";
import * as repo from "@/lib/repo";
import { pct, tone } from "@/lib/format";
import { Empty, LIVE_EMPTY, PageHeader, Panel, SignalBadge } from "@/components/kit";
import AskButton from "@/components/AskButton";
import { stockHref } from "@/lib/links";

export const metadata: Metadata = { title: "Briefing" };

const TONE: Record<string, string> = {
  action: "border-l-[var(--down)]", watch: "border-l-[var(--warn)]", ok: "border-l-[var(--up)]", block: "border-l-[var(--accent)]",
};

export default async function BriefingPage() {
  const [b, st, sig] = await Promise.all([repo.briefing(), repo.stocks(), repo.signals()]);
  if (!b) return (<><PageHeader title="Briefing" asOf={null} /><div className="card"><Empty>{LIVE_EMPTY}</Empty></div></>);
  const top = [...st].filter((s) => s.signal === "BUY").sort((a, z) => z.score - a.score).slice(0, 5);
  const weak = [...st].filter((s) => s.signal === "SELL").sort((a, z) => a.score - z.score).slice(0, 5);
  const day = new Date(b.date).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

  return (
    <>
      <PageHeader title="Briefing" sub={day} right={<AskButton prompt="Summarize today's market" agent="macro" label="Ask the macro agent" />} />
      <div className="grid gap-3 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-2">
          <Panel title="Market regime">
            <div className="grid gap-2 sm:grid-cols-2">
              {b.regimes.map((r) => (
                <div key={r.market} className="rounded-md bg-[var(--panel2)] p-3">
                  <p className="text-[11px] uppercase tracking-wide text-[var(--muted)]">{r.market}</p>
                  <p className={`text-sm font-semibold ${r.state.startsWith("Above") ? "up" : "down"}`}>{r.state}</p>
                  <p className="text-xs text-[var(--muted)]">{r.note}</p>
                </div>
              ))}
            </div>
            <p className="mt-3 text-[13px]">{b.regimes.every((r) => r.state.startsWith("Above")) ? "Both markets are in uptrends. New long entries are allowed under the Desk rules." : "At least one market is below its 200-day average. No new longs there. Manage exits only."}</p>
          </Panel>
          {b.sections.map((s) => (
            <section key={s.title} className={`card border-l-4 p-4 ${TONE[s.tone]}`}>
              <h2 className="mb-1.5 text-[13px] font-semibold">{s.title}</h2>
              <ul className="list-disc space-y-1 pl-5 text-[13px]">{s.lines.map((l) => <li key={l}>{l}</li>)}</ul>
            </section>
          ))}
        </div>
        <div className="space-y-3">
          <Panel title="Strongest BUY labels" pad={false}>
            {top.length ? <ul className="divide-y divide-[var(--line)]">{top.map((s) => (
              <li key={s.ticker} className="flex items-center justify-between px-4 py-2 text-[13px]">
                <Link href={stockHref(s.ticker, "briefing")} className="font-medium hover:text-[var(--accent)]">{s.ticker}</Link>
                <span className="flex items-center gap-2"><span className={`num text-xs ${tone(s.ret1m)}`}>{pct(s.ret1m)} 1M</span><SignalBadge s="BUY" /></span>
              </li>))}</ul> : <Empty>None.</Empty>}
          </Panel>
          <Panel title="Weakest — SELL labels" pad={false}>
            {weak.length ? <ul className="divide-y divide-[var(--line)]">{weak.map((s) => (
              <li key={s.ticker} className="flex items-center justify-between px-4 py-2 text-[13px]">
                <Link href={stockHref(s.ticker, "briefing")} className="font-medium hover:text-[var(--accent)]">{s.ticker}</Link>
                <span className="flex items-center gap-2"><span className={`num text-xs ${tone(s.ret1m)}`}>{pct(s.ret1m)} 1M</span><SignalBadge s="SELL" /></span>
              </li>))}</ul> : <Empty>None.</Empty>}
          </Panel>
          <Panel title="Today's agenda">
            <ol className="list-decimal space-y-1 pl-5 text-[13px]">
              <li>Check stops on open positions (Portfolio).</li>
              <li>Review {sig.filter((s) => s.status === "Pending").length} pending signals.</li>
              <li>Run the intraday scan at 08:30 IST (Paper Loop).</li>
              <li>Write the journal entry after the close.</li>
            </ol>
          </Panel>
        </div>
      </div>
    </>
  );
}
