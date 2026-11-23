"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis, CartesianGrid } from "recharts";
import type { Trade } from "@/lib/model";
import { money, num, pct, tone } from "@/lib/format";
import { Empty, Kpi, Panel } from "@/components/kit";
import AskButton from "@/components/AskButton";
import { PageContext } from "@/components/shell/ShellContext";

const NOTES = "swingt.journalNotes";
const MINE = "swingt.myTrades";
const ymd = (d: Date) => d.toISOString().slice(0, 10);

export default function JournalClient({ trades: seed }: { trades: Trade[] }) {
  const [mine, setMine] = useState<Trade[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [day, setDay] = useState(ymd(new Date()));
  const [strategy, setStrategy] = useState("All strategies");
  const [tag, setTag] = useState("All tags");
  const [draft, setDraft] = useState("");
  const [saved, setSaved] = useState(false);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ ticker: "", strategy: "55-day breakout", entry: "", exit: "", qty: "", stop: "", date: ymd(new Date()), tags: "", notes: "" });

  useEffect(() => { try { setNotes(JSON.parse(localStorage.getItem(NOTES) ?? "{}")); setMine(JSON.parse(localStorage.getItem(MINE) ?? "[]")); } catch {} }, []);
  useEffect(() => { setDraft(notes[day] ?? ""); setSaved(false); }, [day, notes]);

  const trades = useMemo(() => [...mine, ...seed].sort((a, b) => b.date.localeCompare(a.date)), [mine, seed]);
  const strategies = ["All strategies", ...new Set(trades.map((t) => t.strategy))];
  const tags = ["All tags", ...new Set(trades.flatMap((t) => t.tags))];
  const shown = trades.filter((t) => (strategy === "All strategies" || t.strategy === strategy) && (tag === "All tags" || t.tags.includes(tag)));

  const stats = useMemo(() => {
    const w = shown.filter((t) => t.pnl > 0), l = shown.filter((t) => t.pnl <= 0);
    const gw = w.reduce((a, t) => a + t.pnl, 0), gl = Math.abs(l.reduce((a, t) => a + t.pnl, 0));
    let streak = 0; const first = shown[0] ? shown[0].pnl > 0 : null;
    for (const t of shown) { if ((t.pnl > 0) === first) streak++; else break; }
    return { n: shown.length, win: shown.length ? w.length / shown.length * 100 : 0, avgW: w.length ? gw / w.length : 0, avgL: l.length ? -gl / l.length : 0,
      pf: gl ? gw / gl : 0, best: shown.reduce((m, t) => Math.max(m, t.pnl), 0), worst: shown.reduce((m, t) => Math.min(m, t.pnl), 0),
      exp: shown.length ? shown.reduce((a, t) => a + t.r, 0) / shown.length : 0, streak, streakWin: first, net: gw - gl };
  }, [shown]);

  const curve = useMemo(() => { let c = 0; return [...shown].reverse().map((t) => ({ d: t.date, r: (c += t.r) })); }, [shown]);
  const byDay = useMemo(() => { const m = new Map<string, number>(); shown.forEach((t) => m.set(t.date, (m.get(t.date) ?? 0) + t.pnl)); return m; }, [shown]);

  const cells = useMemo(() => {
    const start = new Date(month); start.setDate(1 - start.getDay());
    return Array.from({ length: 42 }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d; });
  }, [month]);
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
      <PageContext data={{ page: "journal", trades: stats.n, winRate: Math.round(stats.win), profitFactor: Number(stats.pf.toFixed(2)) }} />
      <section className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        <Kpi label="Win rate" value={`${num(stats.win, 1)}%`} sub={`${stats.n} trades`} />
        <Kpi label="Avg win" value={money(stats.avgW, "INR", 0)} cls="up" />
        <Kpi label="Avg loss" value={money(stats.avgL, "INR", 0)} cls="down" />
        <Kpi label="Profit factor" value={num(stats.pf, 2)} cls={stats.pf >= 1 ? "up" : "down"} />
        <Kpi label="Expectancy" value={`${num(stats.exp, 2)}R`} cls={tone(stats.exp)} />
        <Kpi label="Best trade" value={money(stats.best, "INR", 0)} cls="up" />
        <Kpi label="Worst trade" value={money(stats.worst, "INR", 0)} cls="down" />
        <Kpi label="Current streak" value={`${stats.streak} ${stats.streakWin == null ? "—" : stats.streakWin ? "W" : "L"}`} cls={stats.streakWin ? "up" : "down"} sub={`Net ${money(stats.net, "INR", 0)}`} />
      </section>

      <div className="mt-3 grid gap-3 xl:grid-cols-3">
        <Panel title={month.toLocaleDateString("en-IN", { month: "long", year: "numeric" })} right={
          <div className="flex gap-1">
            <button className="btn" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))} aria-label="Previous month">‹</button>
            <button className="btn" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))} aria-label="Next month">›</button>
          </div>}>
          <div className="grid grid-cols-7 gap-1 text-center text-[10px] text-[var(--muted)]">{["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => <div key={d}>{d}</div>)}</div>
          <div className="mt-1 grid grid-cols-7 gap-1">
            {cells.map((d) => {
              const k = ymd(d), v = byDay.get(k), inMonth = d.getMonth() === month.getMonth();
              const a = v ? 15 + Math.min(1, Math.abs(v) / maxAbs) * 60 : 0;
              return (
                <button key={k} onClick={() => setDay(k)} title={v ? `${k}: ${money(v, "INR", 0)}` : k}
                  style={v ? { background: `color-mix(in srgb, ${v > 0 ? "var(--up)" : "var(--down)"} ${a}%, var(--panel))` } : undefined}
                  className={`aspect-square rounded-md border p-0.5 text-left text-[10px] ${day === k ? "border-[var(--accent)] ring-1 ring-[var(--accent)]" : "border-[var(--line)]"} ${inMonth ? "" : "opacity-35"}`}>
                  <span className="block">{d.getDate()}</span>
                  {v != null && <span className="num block truncate text-[9px] font-semibold">{v > 0 ? "+" : ""}{num(v / 1000, 1)}k</span>}
                  {notes[k] && <span className="block text-[8px] text-[var(--accent)]">●</span>}
                </button>
              );
            })}
          </div>
        </Panel>

        <Panel title={`Journal — ${day}`} right={<button className="btn btn-primary" onClick={saveNote}>{saved ? "Saved" : "Save"}</button>}>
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
                  <XAxis dataKey="d" hide /><YAxis orientation="right" width={40} tick={{ fontSize: 11, fill: "var(--muted)" }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={{ background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 8, fontSize: 12 }} formatter={(v) => [`${num(Number(v), 2)}R`, "Cumulative"]} />
                  <Area dataKey="r" stroke="var(--accent)" fill="var(--accent-soft)" strokeWidth={1.6} isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          ) : <Empty>No trades.</Empty>}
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
          <div className="max-h-[520px] overflow-auto">
            <table className="tbl">
              <thead><tr><th>Date</th><th className="l">Symbol</th><th className="l">Strategy</th><th>Entry</th><th>Exit</th><th>Qty</th><th>P&L</th><th>P&L %</th><th>R-multiple</th><th>Held</th><th className="l">Tags</th></tr></thead>
              <tbody>
                {shown.map((t) => (
                  <tr key={t.id} onClick={() => setDay(t.date)} className="cursor-pointer">
                    <td className="num text-[var(--muted)]">{t.date}</td>
                    <td className="l"><Link href={`/stock/${encodeURIComponent(t.ticker)}`} onClick={(e) => e.stopPropagation()} className="font-medium hover:text-[var(--accent)]">{t.ticker}</Link></td>
                    <td className="l text-[var(--muted)]">{t.strategy}</td><td className="num">{money(t.entry, t.currency)}</td><td className="num">{money(t.exit, t.currency)}</td><td className="num">{num(t.qty, 0)}</td>
                    <td className={`num ${tone(t.pnl)}`}>{money(t.pnl, "INR", 0)}</td><td className={`num ${tone(t.pnlPct)}`}>{pct(t.pnlPct)}</td>
                    <td className={`num font-medium ${tone(t.r)}`}>{num(t.r, 2)}R</td><td className="num">{t.holdDays}d</td>
                    <td className="l">{t.tags.map((g) => <span key={g} className="mr-1 rounded bg-[var(--chip)] px-1.5 py-0.5 text-[10px]">{g}</span>)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty>No closed trades found.</Empty>}
      </Panel>
    </>
  );
}
