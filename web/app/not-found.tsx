import type { Metadata } from "next";
import { Empty, PageHeader } from "@/components/kit";

export const metadata: Metadata = { title: "Page not found" };

/** Any unknown address: says what happened and offers a way back. */
export default function NotFound() {
  return (
    <>
      <PageHeader title="Page not found" />
      <div className="card">
        <Empty action={{ href: "/overview", label: "Open overview" }}>We couldn&apos;t find that page. Use the menu, or start from the overview.</Empty>
      </div>
    </>
  );
}
