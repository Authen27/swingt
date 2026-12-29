import type { Metadata } from "next";
import { Empty, PageHeader } from "@/components/kit";

export const metadata: Metadata = { title: "Algo not found" };

/** Shown when /algos/<name> has no such algo, or nobody is signed in to see it in LIVE. */
export default function AlgoNotFound() {
  return (
    <>
      <PageHeader title="Algo not found" />
      <div className="card"><Empty action={{ href: "/algos", label: "Open algos" }}>We couldn&apos;t find that algo. In LIVE you need to be signed in to see yours.</Empty></div>
    </>
  );
}
