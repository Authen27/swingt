import type { Metadata } from "next";
import * as repo from "@/lib/repo";
import { PageHeader } from "@/components/kit";
import AskButton from "@/components/AskButton";
import JournalClient from "./JournalClient";

export const metadata: Metadata = { title: "Journal" };

export default async function JournalPage() {
  const trades = await repo.trades();
  return (
    <>
      <PageHeader title="Journal" sub="Calendar, trade log, daily notes and performance statistics." right={<AskButton prompt="Review my journal" label="Coach me" />} />
      <JournalClient trades={trades} />
    </>
  );
}
