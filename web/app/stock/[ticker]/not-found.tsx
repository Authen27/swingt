import type { Metadata } from "next";
import { Empty, PageHeader } from "@/components/kit";

export const metadata: Metadata = { title: "Symbol not found" };

/** Shown when /stock/<symbol> has no such symbol: says what happened and offers a way back. */
export default function StockNotFound() {
  return (
    <>
      <PageHeader title="Symbol not found" />
      <div className="card">
        <Empty action={{ href: "/screener", label: "Open screener" }}>We couldn&apos;t find that symbol. Check it or search the screener.</Empty>
      </div>
    </>
  );
}
