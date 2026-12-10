import type { Metadata } from "next";
import * as repo from "@/lib/repo";
import { Empty, LIVE_EMPTY, PageHeader, Panel } from "@/components/kit";
import StockTable from "@/components/StockTable";
import AskButton from "@/components/AskButton";
import { term } from "@/lib/glossary";

export const metadata: Metadata = { title: "Swing Leaders" };

export default async function SwingLeadersPage() {
  const rows = await repo.stocks();
  const template = rows.filter((r) => r.above200 && r.above50 && (r.pctFrom52wHigh ?? -99) >= -25 && (r.rsVsBench ?? -1) > 0);
  const breakouts = rows.filter((r) => r.setup === "Breakout");
  const pullbacks = rows.filter((r) => r.setup === "Pullback");
  return (
    <>
      <PageHeader title="Swing Leaders" sub="Stocks leading their index over one to three months: trend-template leaders, 55-day breakouts and pullbacks in uptrends." asOf={null}
        right={<AskButton prompt="Show breakouts" agent="swing" label="Ask the swing agent" />} />
      {!rows.length ? <div className="card"><Empty>{LIVE_EMPTY}</Empty></div> : (
        <div className="space-y-3">
          <Panel title={<><span title={term("trendTemplate").title} className={term("trendTemplate").className}>Trend-template leaders</span> · {template.length}</>} pad={false}
            right={<span className="text-caption text-[var(--muted)]">Above 50 & 200-day avg · within 25% of 52W high · beating index</span>}>
            <StockTable from="swing-picks" rows={template} cols={["price", "chgPct", "ret1m", "ret3m", "rsVsBench", "pctFrom52wHigh", "rsi", "volX", "score", "signal"]} initialSort="rsVsBench" />
          </Panel>
          <div className="grid gap-3 xl:grid-cols-2">
            <Panel title={`Breakouts · ${breakouts.length}`} pad={false}>
              <StockTable from="swing-picks" rows={breakouts} cols={["price", "chgPct", "volX", "pctFrom52wHigh", "score", "signal"]} initialSort="volX" />
            </Panel>
            <Panel title={`Pullbacks in uptrend · ${pullbacks.length}`} pad={false}>
              <StockTable from="swing-picks" rows={pullbacks} cols={["price", "chgPct", "rsi", "ret1m", "score", "signal"]} initialSort="score" />
            </Panel>
          </div>
        </div>
      )}
    </>
  );
}
