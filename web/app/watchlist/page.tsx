import * as repo from "@/lib/repo";
import { Empty, LIVE_EMPTY, PageHeader } from "@/components/kit";
import WatchlistClient from "./WatchlistClient";

export default async function WatchlistPage() {
  const rows = await repo.stocks();
  return (
    <>
      <PageHeader title="Watchlist" sub="Symbols you follow, with price, momentum and signal." asOf={null} />
      {rows.length ? <WatchlistClient rows={rows} /> : <div className="card"><Empty>{LIVE_EMPTY}</Empty></div>}
    </>
  );
}
