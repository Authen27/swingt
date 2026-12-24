import type { Metadata } from "next";
import * as repo from "@/lib/repo";
import { getMode } from "@/lib/mode";
import { istDateTime, num } from "@/lib/format";
import { Empty, Kpi, PageHeader, Panel } from "@/components/kit";
import { jobName, jobStatus } from "@/lib/labels";
import { LATE_AFTER_HOURS } from "@/lib/jobs";
import type { JobRun } from "@/lib/model";
import PasscodePanel from "@/components/account/PasscodePanel";
import pkg from "@/package.json"; // server component: only the version string reaches the page

export const metadata: Metadata = { title: "System" };

/** What to show for a job: "late" outranks its last run's status, because that run is no longer the latest one due. */
const state = (j: JobRun) => (j.lateSince ? "late" : j.status);

export default async function SystemPage() {
  const [jobs, mode, rows] = await Promise.all([repo.jobs(), getMode(), repo.stocks()]);
  const failed = jobs.filter((j) => state(j) === "failed").length;
  const late = jobs.filter((j) => state(j) === "late").map((j) => jobName(j.job));
  const problems = [failed && `${failed} failed`, late.length && `${late.length} late`].filter(Boolean).join(" · ");
  const bedrock = !!process.env.BEDROCK_MODEL_ID; // presence only; the value never reaches the page
  return (
    <>
      <PageHeader title="System" sub="Data source, worker jobs and agent provider status."
        right={<a href="https://github.com/Authen27/swingt/blob/main/CHANGELOG.md" target="_blank" rel="noreferrer"
          className="rounded border border-[var(--line)] px-1.5 py-0.5 font-mono text-caption text-[var(--muted)] hover:text-[var(--accent)]"
          title="Release notes">Version {pkg.version}</a>} />
      <section className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Data mode" value={mode === "demo" ? "Demo" : "Live"} sub={mode === "demo" ? "Generated values" : "Supabase"} cls={mode === "demo" ? "text-[var(--warn)]" : "up"} />
        <Kpi label="Symbols" value={num(rows.length, 0)} sub="in the screener" />
        <Kpi label="Jobs" value={num(jobs.length, 0)} sub={problems || (jobs.length ? "All on time" : "None run yet")} cls={failed ? "down" : late.length ? "text-[var(--warn)]" : ""} />
        <Kpi label="Agent provider" value={bedrock ? "Bedrock" : "Built-in rules"} sub={bedrock ? "Rules take over if Bedrock fails" : "Bedrock not connected"} />
      </section>
      <Panel title="Latest run per job" pad={false} right={<a className="text-xs text-[var(--accent)] hover:underline" href="https://github.com/Authen27/swingt/actions/workflows/jobs.yml" target="_blank" rel="noreferrer">GitHub Actions ↗</a>}>
        {late.length > 0 && (
          <p className="border-b border-[var(--line)] px-4 py-2 text-caption text-[var(--muted)]">
            <span className="text-[var(--warn)]">Late: {late.join(", ")}.</span>{" "}
            A late job hasn&apos;t started {LATE_AFTER_HOURS} hours after it was due, so what it updates may be out of date. GitHub Actions shows why and can start it by hand.
            If every job is late, <a className="text-[var(--accent)] hover:underline" href="https://github.com/settings/billing" target="_blank" rel="noreferrer">check GitHub billing ↗</a>.
          </p>
        )}
        {jobs.length ? (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr><th>Job</th><th>Started</th><th>Duration</th><th className="l">Status</th><th className="l">Detail</th></tr></thead>
              <tbody>
                {jobs.map((j) => (
                  <tr key={j.job}>
                    <td className="font-medium">{jobName(j.job)}</td><td className="num">{istDateTime(j.startedAt)}</td>
                    <td className="num">{!j.startedAt ? "—" : j.seconds == null ? "running" : `${num(j.seconds, 0)} s`}</td>
                    <td className={`l font-medium ${state(j) === "ok" ? "up" : state(j) === "failed" ? "down" : "text-[var(--warn)]"}`}>{jobStatus(state(j))}</td>
                    <td className="l max-w-md truncate text-[var(--muted)]">
                      {j.lateSince ? `Due ${istDateTime(j.lateSince)}, not started since · ${j.startedAt ? `last run: ${jobStatus(j.status)}` : "no run recorded"}` : j.detail}
                    </td>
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
