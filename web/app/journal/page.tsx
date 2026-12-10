import type { Metadata } from "next";
import * as repo from "@/lib/repo";
import { PageHeader } from "@/components/kit";
import AskButton from "@/components/AskButton";
import JournalClient from "./JournalClient";
import { getMode } from "@/lib/mode";
import { getOwner } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Journal" };

export default async function JournalPage() {
  const mode = await getMode();
  const [trades, openTrades, canSave, stocks] = await Promise.all([
    repo.trades(), repo.openTrades(),
    mode === "live" ? getOwner().then(Boolean) : Promise.resolve(false),
    mode === "demo" ? repo.stocks() : Promise.resolve([]),
  ]);
  // DEMO only: sample prices for trades kept in the browser. LIVE open trades come priced from the database.
  const lastPrices = Object.fromEntries(stocks.map((r) => [r.ticker, r.price]));
  return (
    <>
      <PageHeader title="Journal" sub="Calendar, trade log, daily notes and performance statistics." right={<AskButton prompt="Review my journal" label="Coach me" />} />
      <JournalClient trades={trades} openTrades={openTrades} mode={mode} canSave={canSave} lastPrices={lastPrices} />
    </>
  );
}
