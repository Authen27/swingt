import type { Metadata } from "next";
import * as repo from "@/lib/repo";
import { getMode } from "@/lib/mode";
import { istDateTime, num } from "@/lib/format";
import { Empty, Kpi, PageHeader, Panel } from "@/components/kit";
import { jobName, jobStatus } from "@/lib/labels";
import PasscodePanel from "@/components/account/PasscodePanel";
import pkg from "@/package.json"; // server component: only the version string reaches the page

export const metadata: Metadata = { title: "System" };

export default async function SystemPage() {
  const [jobs, mode, rows, desk] = await Promise.all([repo.jobs(), getMode(), repo.stocks(), repo.orderDesk()]);
  const s = desk.service;
  const [orders, ordersSub, ordersTone] = mode === "demo" ? ["Simulated", "Try it on Trade", "text-[var(--warn)]"] : !s ? ["Not set up", "Test mode only", ""]
    : !s.online ? ["Offline", s.lastSeen ? `Last seen ${istDateTime(s.lastSeen)}` : "Never started", "text-[var(--warn)]"] : s.stopped ? ["Stopped", "Allow new orders from your phone", "down"] : ["Running", "Test mode: no real orders", "up"];
  const failed = jobs.filter((j) => j.status === "failed").length;
  const bedrock = !!process.env.BEDROCK_MODEL_ID; // presence only; the value never reaches the page
  return (
    <>
      <PageHeader title="System" sub="Data source, worker jobs and agent provider status."
        right={<a href="https://github.com/Authen27/swingt/blob/main/CHANGELOG.md" target="_blank" rel="noreferrer"
          className="rounded border border-[var(--line)] px-1.5 py-0.5 font-mono text-caption text-[var(--muted)] hover:text-[var(--accent)]"
          title="Release notes">Version {pkg.version}</a>} />
      <section className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Kpi label="Data mode" value={mode === "demo" ? "Demo" : "Live"} sub={mode === "demo" ? "Generated values" : "Supabase"} cls={mode === "demo" ? "text-[var(--warn)]" : "up"} />
        <Kpi label="Symbols" value={num(rows.length, 0)} sub="in the screener" />
        <Kpi label="Jobs" value={num(jobs.length, 0)} sub={failed ? `${failed} failed` : "All healthy"} cls={failed ? "down" : ""} />
        <Kpi label="Agent provider" value={bedrock ? "Bedrock" : "Built-in rules"} sub={bedrock ? "Rules take over if Bedrock fails" : "Bedrock not connected"} />
        <Kpi label="Order service" value={orders} sub={ordersSub} cls={ordersTone} />
      </section>
      <Panel title="Latest run per job" pad={false} right={<a className="text-xs text-[var(--accent)] hover:underline" href="https://github.com/Authen27/swingt/actions/workflows/jobs.yml" target="_blank" rel="noreferrer">GitHub Actions ↗</a>}>
        {jobs.length ? (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr><th>Job</th><th>Started</th><th>Duration</th><th className="l">Status</th><th className="l">Detail</th></tr></thead>
              <tbody>
                {jobs.map((j) => (
                  <tr key={j.job}>
                    <td className="font-medium">{jobName(j.job)}</td><td className="num">{istDateTime(j.startedAt)}</td>
                    <td className="num">{j.seconds == null ? "running" : `${num(j.seconds, 0)} s`}</td>
                    <td className={`l font-medium ${j.status === "ok" ? "up" : j.status === "failed" ? "down" : "text-[var(--warn)]"}`}>{jobStatus(j.status)}</td>
                    <td className="l max-w-md truncate text-[var(--muted)]">{j.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty>No job has run yet. Jobs run on a schedule in GitHub Actions once its Supabase secrets are set.</Empty>}
      </Panel>
      <PasscodePanel />
    </>
  );
}
