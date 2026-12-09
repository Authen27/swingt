import type { Metadata } from "next";
import { PageHeader } from "@/components/kit";
import TradeClient from "./TradeClient";

export const metadata: Metadata = { title: "Trade" };

export default async function TradePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  return (
    <>
      <PageHeader title="Trade" sub="Risk calculator: size every position from the stop, not from conviction." />
      <TradeClient init={{ ticker: sp.ticker, entry: sp.entry, stop: sp.stop }} />
    </>
  );
}
