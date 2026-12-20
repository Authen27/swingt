import type { Metadata } from "next";
import * as repo from "@/lib/repo";
import { num } from "@/lib/format";
import { istDaysAgo, istToday } from "@/lib/dates";
import { Kpi, PageHeader } from "@/components/kit";
import AskButton from "@/components/AskButton";
import SignalsClient from "./SignalsClient";

export const metadata: Metadata = { title: "Signals" };

export default async function SignalsPage() {
  const [sig, tr] = await Promise.all([repo.signals(), repo.trades()]);
  const today = istToday();
  const pending = sig.filter((s) => s.status === "Pending").length; // same count and filter as Overview
  const since = istDaysAgo(30); // trades closed in the last 30 days (dates are IST calendar days)
  const recent = tr.filter((t) => t.date > since);
  const byStrat = new Map<string, number>(); recent.forEach((t) => byStrat.set(t.strategy, (byStrat.get(t.strategy) ?? 0) + t.r));
  const best = [...byStrat].sort((a, b) => b[1] - a[1])[0];
  const avgConf = sig.length ? sig.reduce((a, s) => a + s.confidence, 0) / sig.length : 0;
  return (
    <>
      <PageHeader title="Signals" sub="Entries the rules found, each with a stop and a target, across intraday, swing and long-term horizons. A signal stays pending until it fills or expires." asOf={null}
        right={<AskButton prompt="Show top picks" agent="swing" label="Rank for me" />} />
      <section className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Pending signals" value={num(pending, 0)}
          sub={`${num(sig.filter((s) => istToday(new Date(s.createdAt)) === today).length, 0)} new today · ${num(sig.length, 0)} in total`} />
        <Kpi label="Win rate, 30 days" value={recent.length ? `${num(recent.filter((t) => t.pnl > 0).length / recent.length * 100, 0)}%` : "—"} sub={`${recent.length} of your closed trades, last 30 days`} />
        <Kpi label="Best strategy" value={<span className="text-base">{best?.[0] ?? "—"}</span>} sub={best ? `${num(best[1], 1)}R in 30 days` : ""} />
        <Kpi label="Avg confidence" value={`${num(avgConf, 0)}%`} sub="Score-weighted" />
      </section>
      <SignalsClient signals={sig} />
    </>
  );
}
