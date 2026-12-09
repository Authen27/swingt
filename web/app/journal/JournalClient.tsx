"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis, CartesianGrid } from "recharts";
import type { Trade } from "@/lib/model";
import { dateHeading, dateShort, money, num, pct, signedInrK, tone } from "@/lib/format";
import { addMonths, istToday, monthGrid, monthLabel } from "@/lib/dates";
import { tradeStats } from "@/lib/stats";
import { Empty, Kpi, Panel } from "@/components/kit";
import AskButton from "@/components/AskButton";
import { PageContext } from "@/components/shell/ShellContext";
import { term } from "@/lib/glossary";
import { stockHref } from "@/lib/links";

const NOTES = "swingt.journalNotes";
const MINE = "swingt.myTrades";

export default function JournalClient({ trades: seed }: { trades: Trade[] }) {
  const [mine, setMine] = useState<Trade[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  // IST date strings so the UTC server and the IST browser render the same calendar (see lib/dates.ts).
  const [month, setMonth] = useState(() => istToday().slice(0, 7));
  const [day, setDay] = useState(() => istToday());
  const [strategy, setStrategy] = useState("All strategies");
  const [tag, setTag] = useState("All tags");
  const [draft, setDraft] = useState("");
  const [saved, setSaved] = useState(false);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ ticker: "", strategy: "55-day breakout", entry: "", exit: "", qty: "", stop: "", date: istToday(), tags: "", notes: "" });

  useEffect(() => { try { setNotes(JSON.parse(localStorage.getItem(NOTES) ?? "{}")); setMine(JSON.parse(localStorage.getItem(MINE) ?? "[]")); } catch {} }, []);
  // Trade's "Log this trade" opens the form filled in: /journal?log=1&ticker=…&entry=…&stop=…&qty=…
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get("log") !== "1") return;
    const v = (k: string) => (q.get(k) ?? "").slice(0, 24);
    setForm((f) => ({ ...f, ticker: v("ticker").toUpperCase(), entry: v("entry"), stop: v("stop"), qty: v("qty") }));
    setAdding(true);
  }, []);
  useEffect(() => { setDraft(notes[day] ?? ""); setSaved(false); }, [day, notes]);

  const trades = useMemo(() => [...mine, ...seed].sort((a, b) => b.date.localeCompare(a.date)), [mine, seed]);
  const strategies = ["All strategies", ...new Set(trades.map((t) => t.strategy))];
  const tags = ["All tags", ...new Set(trades.flatMap((t) => t.tags))];
  const shown = trades.filter((t) => (strategy === "All strategies" || t.strategy === strategy) && (tag === "All tags" || t.tags.includes(tag)));

  const stats = useMemo(() => tradeStats(shown), [shown]);
  const inr = (v: number | null | undefined) => (v == null ? "—" : money(v, "INR", 0));
  const none = "No closed trades yet";

  const curve = useMemo(() => { let c = 0; return [...shown].reverse().map((t) => ({ d: t.date, r: (c += t.r) })); }, [shown]);
  const byDay = useMemo(() => { const m = new Map<string, number>(); shown.forEach((t) => m.set(t.date, (m.get(t.date) ?? 0) + t.pnl)); return m; }, [shown]);

  const cells = useMemo(() => monthGrid(month), [month]);
  const maxAbs = Math.max(1, ...[...byDay.values()].map(Math.abs));

  const saveNote = () => { const n = { ...notes, [day]: draft }; setNotes(n); try { localStorage.setItem(NOTES, JSON.stringify(n)); } catch {} setSaved(true); };
  const addTrade = () => {
    const e = Number(form.entry), x = Number(form.exit), q = Number(form.qty), s = Number(form.stop);
    if (!form.ticker || !(e > 0 && x > 0 && q > 0)) return;
    const t: Trade = { id: `M${Date.now()}`, date: form.date, ticker: form.ticker.toUpperCase(), name: form.ticker.toUpperCase(), market: "IN", strategy: form.strategy, side: "LONG",
      entry: e, exit: x, qty: q, pnl: (x - e) * q, pnlPct: (x / e - 1) * 100, r: s > 0 && s < e ? (x - e) / (e - s) : 0, holdDays: 0,
      tags: form.tags.split(",").map((v) => v.trim()).filter(Boolean), notes: form.notes, currency: "INR" };
    const n = [t, ...mine]; setMine(n); try { localStorage.setItem(MINE, JSON.stringify(n)); } catch {}
    setAdding(false); setForm({ ...form, ticker: "", entry: "", exit: "", qty: "", stop: "", tags: "", notes: "" });
  };

  return (
    <>
      <PageContext data={{ page: "journal", trades: stats?.n ?? 0, winRate: stats ? Math.round(stats.winPct) : null, profitFactor: stats?.profitFactor == null ? null : Number(stats.profitFactor.toFixed(2)) }} />
      <section className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        <Kpi label="Win rate" value={stats ? `${num(stats.winPct, 1)}%` : "—"} sub={stats ? `all ${stats.n} closed trades` : none} />
        <Kpi label="Avg win" value={inr(stats?.avgWin)} cls={stats?.avgWin != null ? "up" : ""} />
        <Kpi label="Avg loss" value={inr(stats?.avgLoss)} cls={stats?.avgLoss != null ? "down" : ""} />
        <Kpi label="Profit factor" value={stats?.profitFactor == null ? "—" : num(stats.profitFactor, 2)} cls={stats?.profitFactor == null ? "" : stats.profitFactor >= 1 ? "up" : "down"}
          sub={stats && stats.profitFactor == null ? "No losing trades yet" : undefined} />
        <Kpi label="Expectancy" hint="expectancy" value={stats ? `${num(stats.expectancyR, 2)}R` : "—"} cls={stats ? tone(stats.expectancyR) : ""} />
        <Kpi label="Best trade" value={inr(stats?.best)} cls={stats?.best != null ? "up" : ""} />
        <Kpi label="Worst trade" value={inr(stats?.worst)} cls={stats?.worst != null ? "down" : ""} />
        <Kpi label="Current streak" value={stats ? `${stats.streak.count} ${stats.streak.win ? "W" : "L"}` : "—"} cls={stats ? (stats.streak.win ? "up" : "down") : ""}
          sub={stats ? `Net ${money(stats.net, "INR", 0)}` : none} />
      </section>

      <div className="mt-3 grid gap-3 xl:grid-cols-3">
        <Panel title={monthLabel(month)} right={
          <div className="flex gap-1">
            <button className="btn" onClick={() => setMonth(addMonths(month, -1))} aria-label="Previous month">‹</button>
            <button className="btn" onClick={() => setMonth(addMonths(month, 1))} aria-label="Next month">›</button>
          </div>}>
          <div className="grid grid-cols-7 gap-1 text-center text-[10px] text-[var(--muted)]">{["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => <div key={d}>{d}</div>)}</div>
          <div className="mt-1 grid grid-cols-7 gap-1">
            {cells.map((k) => {
              const v = byDay.get(k), inMonth = k.startsWith(month);
              const a = v ? 15 + Math.min(1, Math.abs(v) / maxAbs) * 60 : 0;
              return (
                <button key={k} onClick={() => setDay(k)} title={v ? `${dateShort(k)}: ${money(v, "INR", 0)}` : dateShort(k)}
                  style={v ? { background: `color-mix(in srgb, ${v > 0 ? "var(--up)" : "var(--down)"} ${a}%, var(--panel))` } : undefined}
                  className={`aspect-square rounded-md border p-0.5 text-left text-[10px] ${day === k ? "border-[var(--accent)] ring-1 ring-[var(--accent)]" : "border-[var(--line)]"} ${inMonth ? "" : "opacity-35"}`}>
                  <time dateTime={k} className="block">{Number(k.slice(8))}</time>
                  {v != null && <span className="num block truncate text-[9px] font-semibold">{signedInrK(v)}</span>}
                  {notes[k] && <span className="block text-[8px] text-[var(--accent)]">●</span>}
                </button>
              );
            })}
          </div>
        </Panel>

        <Panel title={`Journal — ${dateHeading(day)}`} right={<button className="btn btn-primary" onClick={saveNote}>{saved ? "Saved" : "Save"}</button>}>
          <textarea value={draft} onChange={(e) => { setDraft(e.target.value); setSaved(false); }} rows={9} className="input w-full resize-y"
            placeholder="Pre-market plan, what went right, what to fix. Saved in this browser." aria-label="Journal note" />
          <div className="mt-2 space-y-1">
            {trades.filter((t) => t.date === day).map((t) => (
              <p key={t.id} className="flex justify-between text-xs"><span>{t.ticker} · {t.strategy}</span><span className={`num ${tone(t.pnl)}`}>{money(t.pnl, "INR", 0)} · {num(t.r, 2)}R</span></p>
            ))}
          </div>
          <div className="mt-2"><AskButton prompt="Review my journal" agent="risk" label="Review with agent" /></div>
        </Panel>

        <Panel title="Cumulative R">
          {curve.length ? (
            <div className="h-[260px]">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={curve} margin={{ top: 6, right: 4, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
                  <XAxis dataKey="d" hide /><YAxis orientation="right" width={56} tick={{ fontSize: 11, fill: "var(--muted)" }} tickFormatter={(v) => `${num(Number(v), 0)}R`} axisLine={false} tickLine={false}
                    label={{ value: "R, cumulative", angle: 90, position: "insideRight", fontSize: 11, fill: "var(--muted)" }} />
                  <Tooltip contentStyle={{ background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 8, fontSize: 12 }} formatter={(v) => [`${num(Number(v), 2)}R`, "Cumulative"]} />
                  <Area dataKey="r" stroke="var(--accent)" fill="var(--accent-soft)" strokeWidth={1.6} isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          ) : <Empty>No closed trades to chart yet.</Empty>}
        </Panel>
      </div>

      <Panel title="Trade log" className="mt-3" pad={false} right={
        <div className="flex flex-wrap gap-2">
          <select className="input" value={strategy} onChange={(e) => setStrategy(e.target.value)} aria-label="Strategy">{strategies.map((s) => <option key={s}>{s}</option>)}</select>
          <select className="input" value={tag} onChange={(e) => setTag(e.target.value)} aria-label="Tag">{tags.map((s) => <option key={s}>{s}</option>)}</select>
          <button className="btn btn-primary" onClick={() => setAdding(!adding)}>{adding ? "Cancel" : "Log trade"}</button>
        </div>}>
        {adding && (
          <div className="grid grid-cols-2 gap-2 border-b border-[var(--line)] bg-[var(--panel2)] p-3 sm:grid-cols-4 lg:grid-cols-9">
            {([["Symbol", "ticker"], ["Date", "date"], ["Entry", "entry"], ["Exit", "exit"], ["Qty", "qty"], ["Initial stop", "stop"], ["Tags (comma)", "tags"], ["Notes", "notes"]] as const).map(([l, k]) => (
              <label key={k} className={`text-[11px] ${k === "notes" ? "lg:col-span-2" : ""}`}><span className="text-[var(--muted)]">{l}</span>
                <input type={k === "date" ? "date" : "text"} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} className="input mt-0.5 w-full" /></label>
            ))}
            <div className="flex items-end"><button className="btn btn-primary w-full" onClick={addTrade}>Add</button></div>
          </div>
        )}
        {shown.length ? (
          <div className="overflow-x-auto xl:overflow-visible">
            <table className="tbl">
              <thead><tr><th>Date</th><th className="l">Symbol</th><th className="l">Strategy</th><th>Entry</th><th>Exit</th><th>Qty</th><th>P&L</th><th>P&L %</th><th><span title={term("r").title} className={term("r").className}>R-multiple</span></th><th><span title={term("held").title} className={term("held").className}>Held</span></th><th className="l">Tags</th></tr></thead>
              <tbody>
                {shown.map((t) => (
                  <tr key={t.id} onClick={() => setDay(t.date)} className="cursor-pointer">
                    <td className="num text-[var(--muted)]"><time dateTime={t.date}>{dateShort(t.date)}</time></td>
                    <td className="l"><Link href={stockHref(t.ticker, "journal")} onClick={(e) => e.stopPropagation()} className="font-medium hover:text-[var(--accent)]">{t.ticker}</Link></td>
                    <td className="l text-[var(--muted)]">{t.strategy}</td><td className="num">{money(t.entry, t.currency)}</td><td className="num">{money(t.exit, t.currency)}</td><td className="num">{num(t.qty, 0)}</td>
                    <td className={`num ${tone(t.pnl)}`}>{money(t.pnl, "INR", 0)}</td><td className={`num ${tone(t.pnlPct)}`}>{pct(t.pnlPct)}</td>
                    <td className={`num font-medium ${tone(t.r)}`}>{num(t.r, 2)}R</td><td className="num">{t.holdDays}d</td>
                    <td className="l">{t.tags.map((g) => <span key={g} className="mr-1 rounded bg-[var(--chip)] px-1.5 py-0.5 text-[10px]">{g}</span>)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty>{trades.length ? "No closed trades match these filters." : "No closed trades yet. Use Log trade to record a trade you placed; it is saved in this browser and starts your statistics."}</Empty>}
      </Panel>
    </>
  );
}
