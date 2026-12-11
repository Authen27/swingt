"use client";

import Link from "next/link";
import { Fragment, useMemo, useState } from "react";
import { defaultStatus } from "@/lib/setups";
import type { Signal } from "@/lib/model";
import { istDateTime, money, num } from "@/lib/format";
import { HORIZON_LABEL, term } from "@/lib/glossary";
import { Empty, SignalBadge } from "@/components/kit";
import AskButton from "@/components/AskButton";
import { PageContext } from "@/components/shell/ShellContext";
import { stockHref } from "@/lib/links";

export default function SignalsClient({ signals }: { signals: Signal[] }) {
  const [tab, setTab] = useState<"All" | Signal["horizon"]>("All");
  const [market, setMarket] = useState<"All" | "IN" | "US">("All");
  const [status, setStatus] = useState<"All" | Signal["status"]>(() => defaultStatus(signals));
  const [open, setOpen] = useState<string | null>(null);
  const rows = useMemo(() => signals.filter((s) => (tab === "All" || s.horizon === tab) && (market === "All" || s.market === market) && (status === "All" || s.status === status))
    .sort((a, b) => b.confidence - a.confidence), [signals, tab, market, status]);
  const seg = <T extends string>(name: string, v: T, set: (x: T) => void, opts: T[], labels?: Record<string, string>) => (
    <div role="group" aria-label={name} className="flex items-center gap-1.5">
      <span className="text-caption text-[var(--muted)]">{name}</span>
      <div className="flex overflow-hidden rounded-md border border-[var(--line)]">
      {opts.map((o) => <button key={o} onClick={() => set(o)} aria-pressed={v === o} className={`px-3 py-1.5 text-xs ${v === o ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]" : "text-[var(--muted)] hover:bg-[var(--chip)]"}`}>{labels?.[o] ?? o}</button>)}
      </div>
    </div>
  );

  return (
    <>
      <PageContext data={{ page: "signals", tab, market, status, shown: rows.length }} />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {seg("Horizon", tab, setTab, ["All", "Intraday", "Swing", "Longterm"], HORIZON_LABEL)}
        {seg("Market", market, setMarket, ["All", "IN", "US"], { IN: "India", US: "US" })}
        {seg("Status", status, setStatus, ["Pending", "Near trigger", "Executed", "Expired", "All"])}
        <span className="ml-auto text-caption text-[var(--muted)]">{rows.length} signals</span>
      </div>
      <div className="card overflow-x-auto">
        {rows.length ? (
          <table className="tbl">
            <thead><tr><th>Symbol</th><th className="l">Horizon</th><th className="l">Strategy</th><th>Side</th><th>Entry</th><th>Stop</th><th>Target</th><th title={term("rr").title}><span className={term("rr").className}>R:R</span></th><th title={term("confidence").title}><span className={term("confidence").className}>Confidence</span></th><th className="l">Status</th><th>Created</th><th /></tr></thead>
            <tbody>
              {rows.map((s) => (
                <Fragment key={s.id}>
                  <tr className="cursor-pointer" onClick={() => setOpen(open === s.id ? null : s.id)}>
                    <td><Link href={stockHref(s.ticker, "signals")} onClick={(e) => e.stopPropagation()} className="font-medium hover:text-[var(--accent)]">{s.ticker}</Link>
                      <div className="max-w-[160px] truncate text-caption text-[var(--muted)]">{s.name}</div></td>
                    <td className="l">{HORIZON_LABEL[s.horizon] ?? s.horizon}</td><td className="l text-[var(--muted)]">{s.strategy}</td><td><SignalBadge s={s.side} /></td>
                    <td className="num">{money(s.entry, s.currency)}</td>{s.stop == null ? <td colSpan={2} className="text-caption text-[var(--muted)]">Set when it triggers</td>
                      : <><td className="num down">{money(s.stop, s.currency)}</td><td className="num up">{money(s.target, s.currency)}</td></>}
                    <td className="num">{num(s.rr, 1)}</td>
                    <td><span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-14 rounded bg-[var(--chip)]"><span className="block h-1.5 rounded bg-[var(--accent)]" style={{ width: `${s.confidence}%` }} /></span><span className="num text-caption">{s.confidence}%</span></span></td>
                    <td className="l"><SignalBadge s={s.status} /></td><td className="num text-caption text-[var(--muted)]">{istDateTime(s.createdAt)}</td>
                    <td className="text-[var(--muted)]">{open === s.id ? "▴" : "▾"}</td>
                  </tr>
                  {open === s.id && (
                    <tr><td colSpan={12} className="l bg-[var(--panel2)]">
                      <div className="flex flex-wrap items-start justify-between gap-3 py-1 whitespace-normal">
                        <ul className="list-disc space-y-0.5 pl-5 text-xs">{s.rationale.map((r) => <li key={r}>{r}</li>)}</ul>
                        <div className="flex gap-2">
                          <Link href={`/trade?ticker=${encodeURIComponent(s.ticker)}&entry=${s.entry.toFixed(2)}${s.stop != null ? `&stop=${s.stop.toFixed(2)}` : ""}`} className="btn">Size it</Link>
                          <AskButton prompt={`Analyze ${s.ticker}`} agent={s.horizon === "Longterm" ? "value" : "swing"} label="Ask agent" />
                        </div>
                      </div>
                    </td></tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        ) : <Empty>No signals match the current filter.</Empty>}
      </div>
    </>
  );
}
