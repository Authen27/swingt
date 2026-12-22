import type { Metadata } from "next";
import * as repo from "@/lib/repo";
import { getMode } from "@/lib/mode";
import { getOwner } from "@/lib/supabase/server";
import { PageHeader } from "@/components/kit";
import PaperClient from "./PaperClient";

export const metadata: Metadata = { title: "Paper Loop" };

export default async function PaperPage() {
  const mode = await getMode();
  const [trades, rows, signals, fx, canSave] = await Promise.all([
    repo.paperTrades(), repo.stocks(), repo.signals(), repo.dollarRate(), mode === "live" ? getOwner().then(Boolean) : Promise.resolve(false),
  ]);
  // A triggered setup already has a stop and target from the rules; the paper buy form starts from them.
  const levels = Object.fromEntries(signals.flatMap((s) => (s.side === "BUY" && s.stop != null ? [[s.ticker, { stop: s.stop, target: s.target }]] : [])));
  return (
    <>
      <PageHeader title="Paper Loop" sub="Scan → paper buy → track against the stop and target → exit. Simulated only: no orders are sent. Aim for 30 days of paper results before trading a strategy yourself." asOf={null} />
      <PaperClient trades={trades} rows={rows.filter((r) => r.price > 0 && (r.currency === "INR" || r.currency === "USD"))} levels={levels} fx={fx} mode={mode} canSave={canSave} />
    </>
  );
}
