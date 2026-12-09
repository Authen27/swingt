import type { Metadata } from "next";
import * as repo from "@/lib/repo";
import { Empty, LIVE_EMPTY, PageHeader } from "@/components/kit";
import WatchlistClient from "./WatchlistClient";

export const metadata: Metadata = { title: "Watchlist" };

export default async function WatchlistPage() {
  const rows = await repo.stocks();
  return (
    <>
      <PageHeader title="Watchlist" sub="Only the stocks you saved, with price, momentum and score label." asOf={null} />
      {rows.length ? <WatchlistClient rows={rows} /> : <div className="card"><Empty>{LIVE_EMPTY}</Empty></div>}
    </>
  );
}
