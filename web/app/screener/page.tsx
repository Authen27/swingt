import * as repo from "@/lib/repo";
import { Empty, LIVE_EMPTY, PageHeader } from "@/components/kit";
import AskButton from "@/components/AskButton";
import ScreenerClient from "./ScreenerClient";

export default async function ScreenerPage() {
  const rows = await repo.stocks();
  return (
    <>
      <PageHeader title="Screener" sub="Nifty leaders and US large caps — technical and fundamental metrics with a composite signal." asOf={null}
        right={<AskButton prompt="Find quality stocks above the 200-day average" label="Ask for a screen" />} />
      {rows.length ? <ScreenerClient rows={rows} /> : <div className="card"><Empty>{LIVE_EMPTY}</Empty></div>}
    </>
  );
}
