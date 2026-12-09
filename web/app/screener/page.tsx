import type { Metadata } from "next";
import * as repo from "@/lib/repo";
import { Empty, LIVE_EMPTY, PageHeader } from "@/components/kit";
import AskButton from "@/components/AskButton";
import ScreenerClient from "./ScreenerClient";

export const metadata: Metadata = { title: "Screener" };

export default async function ScreenerPage() {
  const rows = await repo.stocks();
  return (
    <>
      <PageHeader title="Screener" sub="Every stock in the universe, India and US, with its technical and fundamental figures. Filter and sort to find candidates." asOf={null}
        right={<AskButton prompt="Find quality stocks above the 200-day average" label="Ask for a screen" />} />
      {rows.length ? <ScreenerClient rows={rows} /> : <div className="card"><Empty>{LIVE_EMPTY}</Empty></div>}
    </>
  );
}
