import type { Metadata } from "next";
import { PageHeader } from "@/components/kit";
import * as repo from "@/lib/repo";
import { getMode } from "@/lib/mode";
import { getOwner } from "@/lib/supabase/server";
import TradeClient from "./TradeClient";

export const metadata: Metadata = { title: "Trade" };

export default async function TradePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const [sp, mode] = await Promise.all([searchParams, getMode()]);
  const [underlyings, canSave] = await Promise.all([repo.fnoUnderlyings(), mode === "live" ? getOwner().then(Boolean) : Promise.resolve(false)]);
  return (
    <>
      <PageHeader title="Trade" sub="Risk calculator: size every position from the stop, not from conviction." />
      <TradeClient init={{ ticker: sp.ticker, entry: sp.entry, stop: sp.stop, fno: sp.type === "fno" }} underlyings={underlyings} mode={mode} canSave={canSave} />
    </>
  );
}
