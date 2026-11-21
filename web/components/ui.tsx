import { istDateTime } from "@/lib/format";

export function PageHeader({ title, sub, asOf }: { title: string; sub?: string; asOf?: string | null }) {
  const old = asOf ? Date.now() - new Date(asOf).getTime() > 36 * 3600e3 : false;
  return (
    <header className="mb-5 flex flex-wrap items-end justify-between gap-2">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {sub && <p className="mt-1 text-sm text-[var(--muted)]">{sub}</p>}
      </div>
      <p className="text-xs text-[var(--muted)]">
        Data as of {istDateTime(asOf)}
        {old && <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">older than 36h</span>}
      </p>
    </header>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="card p-6 text-sm text-[var(--muted)]">{children}</div>;
}

export function Stat({ label, value, sub, cls = "" }: { label: string; value: React.ReactNode; sub?: React.ReactNode; cls?: string }) {
  return (
    <div className="card p-4">
      <p className="text-xs text-[var(--muted)]">{label}</p>
      <p className={`mt-1 text-xl font-semibold ${cls}`}>{value}</p>
      {sub && <p className="mt-0.5 text-xs text-[var(--muted)]">{sub}</p>}
    </div>
  );
}

export const NO_DATA = "No data yet. The worker hasn't run against this database — see System for job status.";
