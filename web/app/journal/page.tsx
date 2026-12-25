import type { Metadata } from "next";
import * as repo from "@/lib/repo";
import { PageHeader } from "@/components/kit";
import AskButton from "@/components/AskButton";
import JournalClient, { type Prefill } from "./JournalClient";
import { parseContract } from "@/lib/fno";
import { getMode } from "@/lib/mode";
import { getOwner } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Journal" };

export default async function JournalPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [mode, sp] = await Promise.all([getMode(), searchParams]);
  // Trade's "Log this trade" link opens the form filled in.
  const v = (k: string) => { const x = sp[k]; return (Array.isArray(x) ? x[0] ?? "" : x ?? "").slice(0, 40); };
  const contract = parseContract(v("contract")) ? v("contract") : "";
  const prefill: Prefill = v("log") === "1" ? { ticker: v("ticker").toUpperCase(), entry: v("entry"), stop: v("stop"), qty: v("qty"),
    ...(contract ? { contract, lot: v("lot"), side: v("side") === "SHORT" ? "SHORT" as const : "LONG" as const, target: v("target"), strategy: "Futures & options" } : {}) } : null;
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
      <JournalClient trades={trades} openTrades={openTrades} mode={mode} canSave={canSave} lastPrices={lastPrices} prefill={prefill} />
    </>
  );
}
