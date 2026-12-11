import type { Metadata } from "next";
import Link from "next/link";
import * as repo from "@/lib/repo";
import { stockDetail } from "@/lib/repo";
import { big, money, num, pct, tone } from "@/lib/format";
import { Empty, LIVE_EMPTY, PageHeader, ScoreBar, SignalBadge, Spark } from "@/components/kit";
import AskButton from "@/components/AskButton";
import { stockHref } from "@/lib/links";

export const metadata: Metadata = { title: "Picks" };

export default async function PicksPage() {
  const [rows, sig] = await Promise.all([repo.stocks(), repo.signals()]);
  const picks = rows.filter((r) => r.signal === "BUY").sort((a, b) => b.score - a.score).slice(0, 12);
  const sparks = await Promise.all(picks.map(async (p) => (await stockDetail(p.ticker)).bars.slice(-60).map((b) => b.close)));
  return (
    <>
      <PageHeader title="Picks" sub="Only the highest-scored stocks with a BUY label, India and US, ranked once a day. A shortlist, not a set of entries." asOf={null}
        right={<AskButton prompt="Show top picks" label="Explain the ranking" />} />
      {picks.length ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {picks.map((p, i) => {
            const s = sig.find((x) => x.ticker === p.ticker && x.side === "BUY");
            return (
              <article key={p.ticker} className="card flex flex-col p-4">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="text-caption text-[var(--muted)]">#{i + 1} · {p.market === "IN" ? "India" : "US"} · {p.sector}</p>
                    <Link href={stockHref(p.ticker, "picks")} className="text-base font-semibold hover:text-[var(--accent)]">{p.ticker}</Link>
                    <p className="text-xs text-[var(--muted)]">{p.name}</p>
                  </div>
                  <div className="text-right"><SignalBadge s="BUY" /><div className="mt-1"><ScoreBar v={p.score} /></div></div>
                </div>
                <div className="mt-2 flex items-end justify-between">
                  <p className="num text-lg font-semibold">{money(p.price, p.currency)} <span className={`text-xs ${tone(p.chgPct)}`}>{pct(p.chgPct, 2)}</span></p>
                  <Spark data={sparks[i]} className="h-10 w-28" />
                </div>
                <dl className="mt-3 grid grid-cols-4 gap-2 text-center text-caption">
                  {[["1M", pct(p.ret1m)], ["RSI", num(p.rsi, 0)], ["P/E", num(p.pe, 1)], ["ROE", pct(p.roe, 0, false)]].map(([k, v]) => (
                    <div key={k} className="rounded bg-[var(--panel2)] py-1"><dt className="text-[var(--muted)]">{k}</dt><dd className="num font-medium">{v}</dd></div>
                  ))}
                </dl>
                {s && (s.stop == null ? <p className="num mt-2 text-caption text-[var(--muted)]">Near trigger at {money(s.entry, s.currency)} · stop and target are set when it triggers</p>
                  : <p className="num mt-2 text-caption text-[var(--muted)]">Plan: entry {money(s.entry, s.currency)} · stop <span className="down">{money(s.stop, s.currency)}</span> · target <span className="up">{money(s.target, s.currency)}</span></p>)}
                <div className="mt-auto flex gap-2 pt-3">
                  <Link href={`/trade?ticker=${encodeURIComponent(p.ticker)}&entry=${p.price.toFixed(2)}${s?.stop != null ? `&stop=${s.stop.toFixed(2)}` : ""}`} className="btn">Size position</Link>
                  <AskButton prompt={`Analyze ${p.ticker}`} agent="swing" label="Why this pick?" />
                  <span className="ml-auto self-center text-caption text-[var(--muted)]">{big(p.mcap, p.currency)}</span>
                </div>
              </article>
            );
          })}
        </div>
      ) : <div className="card"><Empty>{rows.length ? "No BUY labels today." : LIVE_EMPTY}</Empty></div>}
    </>
  );
}
