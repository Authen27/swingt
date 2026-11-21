import { createClient } from "@/lib/supabase/server";
import { istDateTime, num } from "@/lib/format";
import { Empty, PageHeader } from "@/components/ui";
import { latestAsOf } from "@/lib/data";

export const revalidate = 60;

type Job = { id: number; job: string; started_at: string; finished_at: string | null; status: string; detail: Record<string, unknown> };

export default async function SystemPage() {
  const sb = await createClient();
  const [asOf, jobs, prices, inst] = await Promise.all([
    latestAsOf(),
    sb.from("job_runs").select("id,job,started_at,finished_at,status,detail").order("started_at", { ascending: false }).limit(30),
    sb.from("prices_daily").select("ticker", { count: "exact", head: true }),
    sb.from("instruments").select("ticker", { count: "exact", head: true }),
  ]);
  const rows = (jobs.data ?? []) as Job[];
  const latest = new Map<string, Job>();
  rows.forEach((j) => { if (!latest.has(j.job)) latest.set(j.job, j); });

  return (
    <>
      <PageHeader title="System" sub="Worker jobs and data volume." asOf={asOf} />
      <section className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3">
        <div className="card p-4"><p className="text-xs text-[var(--muted)]">Symbols tracked</p><p className="text-xl font-semibold">{num(inst.count ?? 0, 0)}</p></div>
        <div className="card p-4"><p className="text-xs text-[var(--muted)]">Price rows stored</p><p className="text-xl font-semibold">{num(prices.count ?? 0, 0)}</p></div>
        <div className="card p-4"><p className="text-xs text-[var(--muted)]">Jobs</p>
          <a className="text-sm text-[var(--accent)] hover:underline" href="https://github.com/Authen27/swingt/actions/workflows/jobs.yml" target="_blank" rel="noreferrer">Open in GitHub Actions →</a></div>
      </section>
      {rows.length ? (
        <div className="card overflow-x-auto">
          <table className="tbl w-full text-sm">
            <thead><tr><th>Job</th><th>Started</th><th>Took</th><th>Status</th><th>Detail</th></tr></thead>
            <tbody>
              {[...latest.values()].map((j) => (
                <tr key={j.id}>
                  <td>{j.job}</td>
                  <td>{istDateTime(j.started_at)}</td>
                  <td>{j.finished_at ? `${num((new Date(j.finished_at).getTime() - new Date(j.started_at).getTime()) / 1000, 0)} s` : "running"}</td>
                  <td className={j.status === "ok" ? "text-emerald-600" : j.status === "failed" ? "text-rose-600" : "text-amber-600"}>{j.status}</td>
                  <td className="max-w-md truncate text-left text-xs text-[var(--muted)]">
                    {Object.entries(j.detail ?? {}).filter(([k]) => !["missing", "failed"].includes(k)).map(([k, v]) => `${k}: ${String(v)}`).join(" · ")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <Empty>No job has run yet.</Empty>}
    </>
  );
}
