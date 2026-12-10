/** Small presentational pieces shared by server and client components (no hooks). */
import Link from "next/link";
import type { SignalSide } from "@/lib/model";
import { term, type Term } from "@/lib/glossary";
import { istDateTime } from "@/lib/format";

export function SignalBadge({ s }: { s: SignalSide | "Pending" | "Executed" | "Expired" | string }) {
  const c = s === "BUY" || s === "Executed" ? "bg-[var(--up-soft)] text-[var(--up)]"
    : s === "SELL" ? "bg-[var(--down-soft)] text-[var(--down)]"
    : s === "Pending" ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "bg-[var(--chip)] text-[var(--muted)]";
  return <span className={`inline-block rounded px-1.5 py-0.5 text-caption font-semibold tracking-wide ${c}`}>{s}</span>;
}

export function Spark({ data, className = "h-8 w-24", color }: { data: number[]; className?: string; color?: string }) {
  if (data.length < 2) return <div className={className} />;
  const min = Math.min(...data), max = Math.max(...data), w = 100, h = 30;
  const pts = data.map((v, i) => `${(i / (data.length - 1)) * w},${h - ((v - min) / (max - min || 1)) * h}`).join(" ");
  const up = data.at(-1)! >= data[0];
  const stroke = color ?? (up ? "var(--up)" : "var(--down)");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className={className} aria-hidden>
      <polyline points={`0,${h} ${pts} ${w},${h}`} fill={stroke} opacity={0.08} stroke="none" />
      <polyline points={pts} fill="none" stroke={stroke} strokeWidth={1.4} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export function PageHeader({ title, sub, right, asOf }: { title: string; sub?: string; right?: React.ReactNode; asOf?: string | null }) {
  return (
    <header className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-title font-semibold tracking-tight">{title}</h1>
        {sub && <p className="mt-0.5 text-body-sm text-[var(--muted)]">{sub}</p>}
      </div>
      <div className="flex items-center gap-2">
        {asOf !== undefined && <span className="text-caption text-[var(--muted)]">As of {istDateTime(asOf ?? new Date().toISOString())}</span>}
        {right}
      </div>
    </header>
  );
}

export function Kpi({ label, value, sub, cls = "", spark, hint }: { label: string; value: React.ReactNode; sub?: React.ReactNode; cls?: string; spark?: number[]; hint?: Term }) {
  const h = hint ? term(hint) : null;
  return (
    <div className="card flex items-end justify-between gap-2 p-3.5">
      <div className="min-w-0">
        <p className="text-caption font-medium text-[var(--muted)]"><span title={h?.title} className={h?.className}>{label}</span></p>
        <p className={`num mt-1 truncate text-[clamp(1.05rem,4.6vw,1.25rem)] leading-7 font-semibold ${cls}`}>{value}</p>
        {sub && <p className="mt-0.5 text-caption text-[var(--muted)]">{sub}</p>}
      </div>
      {spark && <Spark data={spark} className="hidden h-9 w-20 shrink-0 sm:block" />}
    </div>
  );
}

export function Panel({ title, right, children, className = "", pad = true }: { title?: React.ReactNode; right?: React.ReactNode; children: React.ReactNode; className?: string; pad?: boolean }) {
  return (
    <section className={`card overflow-clip ${className}`}>
      {title && (
        <div className="flex items-center justify-between border-b border-[var(--line)] px-4 py-2.5">
          <h2 className="text-body-sm font-semibold">{title}</h2>{right}
        </div>
      )}
      <div className={pad ? "p-4" : ""}>{children}</div>
    </section>
  );
}

/** An empty state: what's missing and why, and at most one next step. */
export function Empty({ children, action }: { children: React.ReactNode; action?: { href: string; label: string } }) {
  return (
    <div className="px-4 py-10 text-center text-body-sm text-[var(--muted)]">
      <p>{children}</p>
      {action && <Link href={action.href} className="btn mt-3 inline-flex">{action.label}</Link>}
    </div>
  );
}

/** Market pages with no rows in LIVE: the daily data run hasn't loaded anything yet. */
export const LIVE_EMPTY = "No market data yet. Prices and scores load after the daily data run. Switch the header to DEMO to explore with sample data.";

/** Pages that need positions, which LIVE doesn't track yet. */
export const NO_POSITIONS = "No open trades. Log a trade you placed in the Journal, leaving the exit empty, and it appears here at the latest price.";

export function ScoreBar({ v }: { v: number }) {
  const c = v >= 66 ? "var(--up)" : v <= 36 ? "var(--down)" : "var(--warn)";
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="h-1.5 w-12 overflow-hidden rounded bg-[var(--chip)]"><span className="block h-1.5 rounded" style={{ width: `${v}%`, background: c }} /></span>
      <span className="num w-6 text-right text-caption">{v}</span>
    </span>
  );
}
