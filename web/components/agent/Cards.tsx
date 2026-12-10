"use client";

import Link from "next/link";
import type { AgentCard } from "@/lib/agent/types";
import { big, dateShort, money, num, pct, tone } from "@/lib/format";
import { SignalBadge, Spark } from "@/components/kit";

const Frame = ({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) => (
  <div className="overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--panel)]">
    <div className="flex items-center justify-between border-b border-[var(--line)] bg-[var(--panel2)] px-3 py-1.5">
      <span className="text-caption font-semibold uppercase tracking-wide text-[var(--muted)]">{title}</span>{action}
    </div>
    <div className="p-3">{children}</div>
  </div>
);
const open = (t: string) => <Link href={`/stock/${encodeURIComponent(t)}`} className="text-caption text-[var(--accent)] hover:underline">Open ↗</Link>;

export default function Card({ card }: { card: AgentCard }) {
  switch (card.kind) {
    case "stocks":
      return (
        <Frame title={card.title} action={<Link href="/screener" className="text-caption text-[var(--accent)] hover:underline">Screener ↗</Link>}>
          {card.rows.length === 0 ? <p className="text-xs text-[var(--muted)]">No matches.</p> : (
            <table className="w-full text-xs">
              <tbody>
                {card.rows.map((r) => (
                  <tr key={r.ticker} className="border-b border-[var(--line)] last:border-0">
                    <td className="py-1.5"><Link href={`/stock/${encodeURIComponent(r.ticker)}`} className="font-medium hover:underline">{r.ticker}</Link>
                      <div className="max-w-[140px] truncate text-caption text-[var(--muted)]">{r.name}</div></td>
                    <td className="num text-right">{money(r.price, r.currency)}</td>
                    <td className={`num text-right ${tone(r.chgPct)}`}>{pct(r.chgPct)}</td>
                    <td className="num text-right text-[var(--muted)]">{num(r.score, 0)}</td>
                    <td className="pl-2 text-right"><SignalBadge s={r.signal} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Frame>
      );
    case "stock": {
      const s = card.row;
      return (
        <Frame title={`${s.ticker} · snapshot`} action={open(s.ticker)}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-sm font-semibold">{s.name}</p>
              <p className="num text-lg">{money(s.price, s.currency)} <span className={`text-xs ${tone(s.chgPct)}`}>{pct(s.chgPct)}</span></p>
            </div>
            <div className="text-right"><SignalBadge s={s.signal} /><p className="mt-1 text-caption text-[var(--muted)]">Score {s.score}/100</p></div>
          </div>
          <Spark data={card.spark} className="mt-2 h-14 w-full" />
          <ul className="mt-2 grid grid-cols-1 gap-1 text-xs">
            {card.checks.map((c) => (
              <li key={c.label} className="flex items-center justify-between">
                <span className="flex items-center gap-1.5"><span className={c.ok == null ? "text-[var(--muted)]" : c.ok ? "up" : "down"}>{c.ok == null ? "○" : c.ok ? "✓" : "✕"}</span>{c.label}</span>
                <span className="num text-[var(--muted)]">{c.value}</span>
              </li>
            ))}
          </ul>
        </Frame>
      );
    }
    case "sizing":
      return (
        <Frame title="Position size" action={<Link href="/trade" className="text-caption text-[var(--accent)] hover:underline">Calculator ↗</Link>}>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div><p className="text-caption text-[var(--muted)]">Quantity</p><p className="num text-lg font-semibold">{num(card.qty, 0)}</p></div>
            <div><p className="text-caption text-[var(--muted)]">Risk at stop</p><p className="num text-lg font-semibold down">{money(card.riskAmt, card.currency, 0)}</p></div>
            <div><p className="text-caption text-[var(--muted)]">Position value</p><p className="num text-lg font-semibold">{money(card.value, card.currency, 0)}</p></div>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
            {[["Entry", money(card.entry, card.currency)], ["Stop", money(card.stop, card.currency)], ["Target (2.5R)", money(card.target, card.currency)],
              ["Risk per trade", `${card.riskPct}% of ${money(card.capital, card.currency, 0)}`], ["Share of capital", `${num(card.pctOfCapital, 1)}%`], ["Reward : risk", `${card.rr} : 1`]]
              .map(([k, v]) => <div key={k} className="flex justify-between"><span className="text-[var(--muted)]">{k}</span><span className="num">{v}</span></div>)}
          </div>
        </Frame>
      );
    case "portfolio":
      return (
        <Frame title="Portfolio risk" action={<Link href="/portfolio" className="text-caption text-[var(--accent)] hover:underline">Portfolio ↗</Link>}>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div><p className="text-caption text-[var(--muted)]">Value</p><p className="num font-semibold">{big(card.totalInr)}</p></div>
            <div><p className="text-caption text-[var(--muted)]">Day P&L</p><p className={`num font-semibold ${tone(card.dayPnlInr)}`}>{money(card.dayPnlInr, "INR", 0)}</p></div>
            <div><p className="text-caption text-[var(--muted)]">Heat</p><p className={`num font-semibold ${card.heatPct > 6 ? "down" : ""}`}>{num(card.heatPct, 1)}%</p></div>
          </div>
          <div className="mt-3 space-y-1">
            {card.bySector.map((s) => (
              <div key={s.name} className="text-xs">
                <div className="flex justify-between"><span>{s.name}</span><span className="num text-[var(--muted)]">{num(s.pct, 1)}%</span></div>
                <div className="h-1.5 rounded bg-[var(--chip)]"><div className="h-1.5 rounded bg-[var(--accent)]" style={{ width: `${s.pct}%` }} /></div>
              </div>
            ))}
          </div>
          <ul className="mt-3 list-disc space-y-0.5 pl-4 text-xs">{card.flags.map((f) => <li key={f}>{f}</li>)}</ul>
        </Frame>
      );
    case "compare":
      return (
        <Frame title={`${card.a.ticker} vs ${card.b.ticker}`}>
          <table className="w-full text-xs">
            <thead><tr className="text-caption text-[var(--muted)]"><th className="text-left font-medium">Metric</th><th className="text-right font-medium">{card.a.ticker}</th><th className="text-right font-medium">{card.b.ticker}</th></tr></thead>
            <tbody>
              {card.rows.map((r) => (
                <tr key={r.label} className="border-t border-[var(--line)]">
                  <td className="py-1">{r.label}</td>
                  <td className={`num text-right ${r.better === "a" ? "font-semibold up" : ""}`}>{r.a}</td>
                  <td className={`num text-right ${r.better === "b" ? "font-semibold up" : ""}`}>{r.b}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Frame>
      );
    case "journal":
      return (
        <Frame title="Journal review" action={<Link href="/journal" className="text-caption text-[var(--accent)] hover:underline">Journal ↗</Link>}>
          <div className="grid grid-cols-4 gap-2 text-center">
            {[["Trades", num(card.trades, 0)], ["Win rate", `${num(card.winRate, 0)}%`], ["Profit factor", num(card.profitFactor, 2)], ["Avg R", num(card.avgR, 2)]]
              .map(([k, v]) => <div key={k}><p className="text-caption text-[var(--muted)]">{k}</p><p className="num font-semibold">{v}</p></div>)}
          </div>
          <p className="mt-2 text-xs"><span className="text-[var(--muted)]">Best strategy:</span> {card.bestStrategy} · <span className="text-[var(--muted)]">Costliest tag:</span> {card.worstTag}</p>
          <ul className="mt-2 list-disc space-y-0.5 pl-4 text-xs">{card.lessons.map((l) => <li key={l}>{l}</li>)}</ul>
        </Frame>
      );
    case "market":
      return (
        <Frame title="Market brief" action={<Link href="/briefing" className="text-caption text-[var(--accent)] hover:underline">Briefing ↗</Link>}>
          <div className="grid grid-cols-2 gap-2">
            {card.items.map((i) => (
              <div key={i.name} className="rounded-md bg-[var(--panel2)] px-2 py-1.5">
                <p className="text-caption text-[var(--muted)]">{i.name}</p>
                <p className="num text-sm font-semibold">{i.value} <span className={`text-xs ${tone(i.chg)}`}>{pct(i.chg, 2)}</span></p>
              </div>
            ))}
          </div>
          <div className="mt-3 flex h-2 overflow-hidden rounded">
            <div className="bg-[var(--up)]" style={{ width: `${card.breadth.buy / card.breadth.total * 100}%` }} />
            <div className="bg-[var(--chip)]" style={{ width: `${card.breadth.hold / card.breadth.total * 100}%` }} />
            <div className="bg-[var(--down)]" style={{ width: `${card.breadth.sell / card.breadth.total * 100}%` }} />
          </div>
          <p className="mt-1 text-caption text-[var(--muted)]">BUY {card.breadth.buy} · HOLD {card.breadth.hold} · SELL {card.breadth.sell}</p>
          <ul className="mt-2 list-disc space-y-0.5 pl-4 text-xs">{card.notes.map((l) => <li key={l}>{l}</li>)}</ul>
        </Frame>
      );
    case "watchlist":
      return (
        <Frame title={card.title} action={<Link href="/watchlist" className="text-caption text-[var(--accent)] hover:underline">Watchlist ↗</Link>}>
          <table className="w-full text-xs">
            <thead><tr className="text-caption text-[var(--muted)]"><th className="text-left font-medium">Symbol</th><th className="text-right font-medium">Move</th>
              <th className="text-right font-medium">Index</th><th className="text-right font-medium">Relative</th><th className="text-right font-medium">Usual</th></tr></thead>
            <tbody>
              {card.rows.map((r) => (
                <tr key={r.ticker} className="border-t border-[var(--line)] align-top">
                  <td className="py-1.5"><Link href={`/stock/${encodeURIComponent(r.ticker)}`} className="font-medium hover:underline">{r.ticker}</Link>
                    <div className="text-caption text-[var(--muted)]">{money(r.close, r.currency)}</div>
                    {r.flags.map((f) => <div key={f} className="text-caption text-[var(--warn)]">{f}</div>)}</td>
                  <td className={`num py-1.5 text-right ${tone(r.movePct)}`}>{pct(r.movePct)}</td>
                  <td className="num py-1.5 text-right text-[var(--muted)]" title={r.index ?? "No home index"}>{r.index ? pct(r.indexMovePct) : "—"}</td>
                  <td className={`num py-1.5 text-right ${tone(r.excessPct)}`}>{pct(r.excessPct)}</td>
                  <td className="num py-1.5 text-right text-[var(--muted)]">±{pct(r.typicalPct, 1, false)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-caption text-[var(--muted)]">Closes{card.asOf ? ` to ${card.asOf}` : ""}. Relative = move minus the home index over the same sessions. Usual = the name&apos;s typical move over that span.</p>
          {card.notes.length > 0 && <ul className="mt-1 list-disc space-y-0.5 pl-4 text-caption text-[var(--muted)]">{card.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
        </Frame>
      );
    case "verdict": {
      const tone2 = card.status === "compliant" ? "bg-[var(--up-soft)] text-[var(--up)]" : card.status === "warning" ? "bg-[var(--warn-soft)] text-[var(--warn)]" : "bg-[var(--down-soft)] text-[var(--down)]";
      const icon = (s: string) => (s === "pass" ? <span className="up">✓</span> : s === "warn" ? <span className="text-[var(--warn)]">!</span> : s === "block" ? <span className="down">✕</span> : <span className="text-[var(--muted)]">i</span>);
      return (
        <Frame title={`Governance · ${card.subject}`} action={<span className={`rounded px-1.5 py-0.5 text-caption font-bold uppercase ${tone2}`}>{card.status}</span>}>
          <ul className="space-y-1 text-xs">
            {card.checks.map((c, i) => (
              <li key={i} className="flex items-start gap-2">
                <span className="w-3 shrink-0 text-center">{icon(c.status)}</span>
                <span className="flex-1">{c.label}</span>
                {c.measured && <span className="num whitespace-nowrap text-[var(--muted)]">{c.measured}{c.limit ? ` / ${c.limit}` : ""}</span>}
              </li>
            ))}
          </ul>
          {card.alternative && <p className="mt-2 rounded bg-[var(--panel2)] px-2 py-1 text-xs"><span className="text-[var(--muted)]">Alternative: </span>{card.alternative}</p>}
          <p className="mt-2 text-caption text-[var(--muted)]">{card.policyNote}</p>
        </Frame>
      );
    }
    case "explanation": {
      const chip: Record<string, string> = { fact: "bg-[var(--accent-soft)] text-[var(--accent)]", assumption: "bg-[var(--chip)] text-[var(--muted)]", synthesis: "bg-[var(--warn-soft)] text-[var(--warn)]", conclusion: "bg-[var(--up-soft)] text-[var(--up)]" };
      return (
        <Frame title="Verified explanation" action={<span className="text-caption text-[var(--muted)]">{card.statements.length} kept · {card.removed.length} removed</span>}>
          <ul className="space-y-1.5 text-xs">
            {card.statements.map((s, i) => (
              <li key={i} className="flex gap-2"><span className={`h-fit shrink-0 rounded px-1 py-px text-caption font-semibold uppercase ${chip[s.label]}`}>{s.label}</span>
                <span>{s.text}{s.evidence.length > 0 && <span className="num ml-1 text-caption text-[var(--muted)]">[{s.evidence.map((e) => e.slice(3, 7)).join(", ")}]</span>}</span></li>
            ))}
          </ul>
          {card.removed.length > 0 && <details className="mt-2 text-caption"><summary className="cursor-pointer text-[var(--muted)]">Removed by the verifier</summary>
            <ul className="mt-1 list-disc pl-4">{card.removed.map((r, i) => <li key={i}><s>{r.text}</s> <span className="text-[var(--down)]">— {r.reason}</span></li>)}</ul></details>}
          <details className="mt-2 text-caption"><summary className="cursor-pointer text-[var(--muted)]">Limits and assumptions</summary>
            <ul className="mt-1 list-disc pl-4">{card.limits.map((l) => <li key={l}>{l}</li>)}</ul></details>
        </Frame>
      );
    }
    case "evidence":
      return (
        <details className="rounded-lg border border-[var(--line)] bg-[var(--panel)] text-xs">
          <summary className="cursor-pointer px-3 py-1.5 text-caption font-semibold uppercase tracking-wide text-[var(--muted)]">Evidence ledger · {card.entries.length} entries · run {card.runHash}</summary>
          <div className="space-y-2 border-t border-[var(--line)] p-3">
            <p className="text-caption text-[var(--muted)]">Request interpreted by: {card.parser}</p>
            {card.entries.map((e) => (
              <div key={e.id} className="rounded bg-[var(--panel2)] p-2">
                <p className="flex justify-between"><span className="num font-medium">{e.id}</span><span className="text-caption text-[var(--muted)]">{e.agent} · {e.tool}</span></p>
                <p className="text-caption text-[var(--muted)]">{e.subject} · {e.window} · {e.source}</p>
                <p className="num mt-1 break-words text-caption">{Object.entries(e.values).map(([k, v]) => `${k}=${v}`).join("  ")}</p>
                {e.notes.map((n) => <p key={n} className="text-caption text-[var(--warn)]">{n}</p>)}
              </div>
            ))}
          </div>
        </details>
      );
    case "stress":
      return (
        <Frame title={`Sensitivity to the period · ${card.ticker}`}>
          <table className="w-full text-xs"><thead><tr className="text-caption text-[var(--muted)]"><th className="text-left font-medium">Window</th><th className="text-right font-medium">Return</th><th className="text-right font-medium">Volatility</th><th className="text-right font-medium">Max drawdown</th></tr></thead>
            <tbody>{card.rows.map((r) => <tr key={r.window} className="border-t border-[var(--line)]"><td className="py-1">{r.window}</td><td className={`num text-right ${tone(r.returnPct)}`}>{pct(r.returnPct)}</td><td className="num text-right">{pct(r.volPct, 1, false)}</td><td className="num text-right down">{pct(r.ddPct)}</td></tr>)}</tbody></table>
        </Frame>
      );
    case "scenario":
      return (
        <Frame title="Portfolio scenario · simulated">
          <div className="flex flex-wrap gap-1.5">{card.weights.map((w) => <span key={w.ticker} className="rounded bg-[var(--chip)] px-2 py-0.5 text-xs">{w.ticker} <span className="num">{w.pct}%</span></span>)}</div>
          <div className="mt-2 grid grid-cols-3 gap-2 text-center text-xs">
            <div><p className="text-caption text-[var(--muted)]">1Y return</p><p className={`num font-semibold ${tone(card.returnPct)}`}>{pct(card.returnPct)}</p></div>
            <div><p className="text-caption text-[var(--muted)]">Volatility</p><p className="num font-semibold">{pct(card.volPct, 1, false)}</p></div>
            <div><p className="text-caption text-[var(--muted)]">Max drawdown</p><p className="num font-semibold down">{pct(card.ddPct)}</p></div>
          </div>
          <p className="mt-2 text-caption text-[var(--muted)]">Correlation (6M): {card.correlations.map((c) => `${c.pair.replace("~", "/")} ${num(c.value, 2)}`).join(" · ")}</p>
        </Frame>
      );
    case "strategy":
      return (
        <Frame title={`Strategy · ${card.name}`}>
          <ol className="list-decimal space-y-0.5 pl-4 text-xs">{card.rules.map((r) => <li key={r}>{r}</li>)}</ol>
          <details className="mt-2 text-caption"><summary className="cursor-pointer text-[var(--muted)]">Test assumptions</summary><ul className="mt-1 list-disc pl-4">{card.assumptions.map((a) => <li key={a}>{a}</li>)}</ul></details>
        </Frame>
      );
    case "backtest":
      return (
        <Frame title={`Backtest · ${card.name} · ${card.universe} symbols`}>
          <div className="grid grid-cols-3 gap-2 text-center text-xs">
            {[["Trades", num(card.trades, 0), ""], ["Win rate", pct(card.winRatePct, 1, false), ""], ["Profit factor", num(card.profitFactor, 2), ""],
              ["Expectancy", `${num(card.expectancyR, 2)}R`, tone(card.expectancyR)], ["Equity", pct(card.equityReturnPct), tone(card.equityReturnPct)], ["Max DD", pct(card.maxDrawdownPct), "down"]]
              .map(([k, v, c]) => <div key={k} className="rounded bg-[var(--panel2)] py-1"><p className="text-caption text-[var(--muted)]">{k}</p><p className={`num font-semibold ${c}`}>{v}</p></div>)}
          </div>
          <p className="mt-2 text-caption text-[var(--muted)]">Cumulative R</p>
          <Spark data={card.curve.map((p) => p.r)} className="h-14 w-full" />
          <table className="mt-2 w-full text-caption"><tbody>{card.sample.map((t, i) => (
            <tr key={i} className="border-t border-[var(--line)]"><td className="py-0.5 font-medium">{t.ticker}</td><td className="num text-[var(--muted)]">{dateShort(t.entryDate)} → {dateShort(t.exitDate)}</td><td className="text-[var(--muted)]">{t.reason}</td><td className={`num text-right ${tone(t.r)}`}>{num(t.r, 2)}R</td></tr>))}</tbody></table>
        </Frame>
      );
    case "ticket":
      return (
        <Frame title="Order ticket · enter it yourself">
          <p className="num text-sm font-semibold"><span className={card.side === "BUY" ? "up" : "down"}>{card.side}</span> {num(card.qty, 0)} × {card.ticker} @ {money(card.entry, card.currency)}</p>
          <p className="num text-xs text-[var(--muted)]">Stop-loss {money(card.stop, card.currency)} · Target {money(card.target, card.currency)}</p>
          <p className="mt-1 text-caption text-[var(--muted)]">Place this with {card.broker}. swingT never sends orders; log the fill in the Journal.</p>
        </Frame>
      );
    case "plan":
      return (
        <Frame title={card.title}>
          <ul className="space-y-1 text-xs">{card.steps.map((s) => <li key={s.text} className="flex gap-2"><span className="text-[var(--muted)]">☐</span>{s.text}</li>)}</ul>
        </Frame>
      );
  }
}
