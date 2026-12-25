"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useMemo, useState } from "react";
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
import { baseSymbol } from "@/lib/symbols";
import ContractName from "@/components/fno/ContractName";
import { useContractPrices } from "@/components/fno/useContractPrices";
import { expired, EXPIRED, parseContract } from "@/lib/fno";
import { toStopPct, tradeProblem, tradeResult, type OpenTrade, type TradeInput } from "@/lib/journal";
import { closeTrade, deleteTrade, logTrade } from "./actions";
import { toast } from "@/lib/toast";
import { useStored, type Codec } from "@/lib/browser-store";

const NOTES = "swingt.journalNotes";
const MINE = "swingt.myTrades";
const MINE_OPEN = "swingt.myOpenTrades";
const SIGN_IN = "Sign in to save trades to your account.";

type Form = { ticker: string; market: "IN" | "US"; side: "LONG" | "SHORT"; strategy: string; date: string; entry: string; qty: string; stop: string;
  target: string; exit: string; exitDate: string; tags: string; notes: string; contract: string; lot: string };
const blank = (): Form => ({ ticker: "", market: "IN", side: "LONG", strategy: "55-day breakout", date: istToday(), entry: "", qty: "", stop: "",
  target: "", exit: "", exitDate: "", tags: "", notes: "", contract: "", lot: "" });
const toNum = (v: string) => (v.trim() === "" ? NaN : Number(v));
const toInput = (f: Form): TradeInput => ({
  ticker: f.ticker.trim(), market: f.market, side: f.side, strategy: f.strategy.trim(), entryDate: f.date,
  entry: toNum(f.entry) || 0, qty: toNum(f.qty) || 0, stop: f.stop.trim() ? toNum(f.stop) || 0 : null,
  target: f.target.trim() ? toNum(f.target) : null, exitPrice: f.exit.trim() ? toNum(f.exit) : null, exitDate: f.exitDate || null,
  notes: f.notes, tags: f.tags.split(",").map((v) => v.trim()).filter(Boolean),
  contract: f.contract || null, lotSize: f.contract ? toNum(f.lot) || null : null,
});
const nameOf = (t: { ticker: string; contract?: string | null }) => t.contract ?? t.ticker;
// Kept in this browser. Module constants, so an unchanged value keeps its identity between renders.
const listOf = <T,>(): Codec<T[]> => ({
  parse: (raw) => { try { const v = JSON.parse(raw); return Array.isArray(v) ? (v as T[]) : undefined; } catch { return undefined; } },
  stringify: (v) => JSON.stringify(v),
});
const TRADES = listOf<Trade>(), OPEN = listOf<OpenTrade>();
const NOTE_MAP: Codec<Record<string, string>> = {
  parse: (raw) => { try { const v = JSON.parse(raw); return v && typeof v === "object" && !Array.isArray(v) ? v : undefined; } catch { return undefined; } },
  stringify: (v) => JSON.stringify(v),
};
const NO_TRADES: Trade[] = [], NO_OPEN: OpenTrade[] = [], NO_NOTES: Record<string, string> = {};

/** Trade's "Log this trade" link: /journal?log=1&ticker=…&entry=…&stop=…&qty=… opens the form filled in. */
export type Prefill = { ticker: string; entry: string; stop: string; qty: string } & Partial<Pick<Form, "contract" | "lot" | "side" | "target" | "strategy">> | null;

/**
 * mode "live": trades are the owner's database rows (Server Actions in ./actions.ts), saved only when signed in.
 * mode "demo": sample trades plus trades kept in this browser.
 */
export default function JournalClient({ trades: seed, openTrades: serverOpen = [], mode = "demo", canSave = false, lastPrices = {}, prefill = null }: {
  trades: Trade[]; openTrades?: OpenTrade[]; mode?: "demo" | "live"; canSave?: boolean; lastPrices?: Record<string, number>; prefill?: Prefill;
}) {
  const router = useRouter();
  const live = mode === "live";
  const [mine, setMine] = useStored(MINE, NO_TRADES, TRADES);
  const [mineOpen, setMineOpen] = useStored(MINE_OPEN, NO_OPEN, OPEN);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Rows deleted but still undoable (database trades; browser trades are restored directly) and the just-saved symbol.
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const [fresh, setFresh] = useState<string | null>(null);
  useEffect(() => { if (!fresh) return; const t = setTimeout(() => setFresh(null), 1500); return () => clearTimeout(t); }, [fresh]);
  const [closing, setClosing] = useState<{ id: string; exit: string; date: string; reason: string; err: string | null } | null>(null);
  const [notes, setNotes] = useStored(NOTES, NO_NOTES, NOTE_MAP);
  // IST date strings so the UTC server and the IST browser render the same calendar (see lib/dates.ts).
  const [month, setMonth] = useState(() => istToday().slice(0, 7));
  const [day, setDay] = useState(() => istToday());
  const [strategy, setStrategy] = useState("All strategies");
  const [tag, setTag] = useState("All tags");
  // The note being typed for a day; until the owner types, the box shows that day's saved note.
  const [edit, setEdit] = useState<{ day: string; text: string } | null>(null);
  const draft = edit?.day === day ? edit.text : notes[day] ?? "";
  const [savedDay, setSavedDay] = useState<string | null>(null);
  const saved = savedDay === day;
  const [adding, setAdding] = useState(prefill != null);
  const [form, setForm] = useState<Form>(() => (prefill ? { ...blank(), ...prefill } : blank()));

  // In LIVE with sign-in, trades still in this browser are offered for moving to the account instead of mixed in.
  const local = !(live && canSave);
  const trades = useMemo(() => [...(local ? mine : []), ...seed].filter((t) => !hidden.has(t.id)).sort((a, b) => b.date.localeCompare(a.date)), [mine, seed, local, hidden]);
  const price = (t: string): number | null => lastPrices[t] ?? Object.entries(lastPrices).find(([k]) => baseSymbol(k) === baseSymbol(t))?.[1] ?? null;
  const contracts = useContractPrices([...(local ? mineOpen : []), ...(live ? serverOpen : [])].flatMap((t) => (t.contract ? [t.contract] : [])));
  const expiryOf = (t: OpenTrade) => { const c = t.contract ? parseContract(t.contract) : null; return c && expired(c.expiry, istToday()) ? c.expiry : null; };
  const open: OpenTrade[] = useMemo(() => (local ? mineOpen.map((t): OpenTrade => {
    const ltp = t.contract ? contracts[t.contract]?.price ?? null : price(t.ticker);
    const o = ltp == null ? null : tradeResult(t, ltp);
    return { ...t, ltp, pnl: o?.pnl ?? null, pnlPct: o?.pnlPct ?? null, toStopPct: toStopPct(t, ltp) };
  }) : []).concat(live ? serverOpen : []).filter((t) => !hidden.has(t.id)), [mineOpen, serverOpen, local, live, hidden, contracts]); // eslint-disable-line react-hooks/exhaustive-deps
  const toMove = live && canSave ? mine.length + mineOpen.length : 0;
  const strategies = ["All strategies", ...new Set(trades.map((t) => t.strategy))];
  const tags = ["All tags", ...new Set(trades.flatMap((t) => t.tags))];
  const shown = trades.filter((t) => (strategy === "All strategies" || t.strategy === strategy) && (tag === "All tags" || t.tags.includes(tag)));

  const stats = useMemo(() => tradeStats(shown), [shown]);
  const inr = (v: number | null | undefined) => (v == null ? "—" : money(v, "INR", 0));
  const none = "No closed trades yet";

  const curve = useMemo(() => {
    const out: { d: string; r: number }[] = [];
    let c = 0;
    for (const t of [...shown].reverse()) { c += t.r; out.push({ d: t.date, r: c }); }
    return out;
  }, [shown]);
  const byDay = useMemo(() => { const m = new Map<string, number>(); shown.forEach((t) => m.set(t.date, (m.get(t.date) ?? 0) + t.pnl)); return m; }, [shown]);

  const cells = useMemo(() => monthGrid(month), [month]);
  const maxAbs = Math.max(1, ...[...byDay.values()].map(Math.abs));

  const saveNote = () => { setNotes({ ...notes, [day]: draft }); setEdit(null); setSavedDay(day); };
  /** A trade saved in this browser (DEMO, or LIVE before signing in). */
  const keepLocally = (t: TradeInput) => {
    const ticker = t.ticker.toUpperCase(), cur = t.market === "US" ? "USD" : "INR";
    if (t.exitPrice != null && t.exitDate) {
      const o = tradeResult(t, t.exitPrice, t.settled);
      const tr: Trade = { id: `M${Date.now()}`, date: t.exitDate, ticker, name: ticker, market: t.market, strategy: t.strategy, side: t.side,
        entry: t.entry, exit: t.exitPrice, qty: t.qty, pnl: o.pnl, pnlPct: o.pnlPct, r: o.r,
        holdDays: Math.max(0, Math.round((Date.parse(t.exitDate) - Date.parse(t.entryDate)) / 864e5)), tags: t.tags, notes: t.notes, currency: cur,
        contract: t.contract, lotSize: t.lotSize, stop: t.stop, settled: t.settled };
      setMine([tr, ...mine]);
    } else {
      const ot: OpenTrade = { id: `M${Date.now()}`, ticker, market: t.market, side: t.side, strategy: t.strategy, entryDate: t.entryDate, entry: t.entry,
        qty: t.qty, stop: t.stop, target: t.target, ltp: null, pnl: null, pnlPct: null, toStopPct: null, days: 0, currency: cur, notes: t.notes, tags: t.tags,
        contract: t.contract, lotSize: t.lotSize };
      setMineOpen([ot, ...mineOpen]);
    }
  };

  const addTrade = async () => {
    const input = toInput(form);
    const problem = tradeProblem(input);
    if (problem) { setErr(problem); return; }
    if (live && !canSave) { setErr(SIGN_IN); return; }
    setErr(null);
    if (live) {
      setBusy(true);
      const r = await logTrade(input);
      setBusy(false);
      if (!r.ok) { setErr(r.error); return; }
      router.refresh();
    } else keepLocally(input);
    const shownTicker = input.contract ?? input.ticker.toUpperCase();
    setFresh(shownTicker);
    toast({ text: `Saved ${shownTicker} · ${input.exitPrice != null ? "closed" : "open"}`, tone: "ok", ms: 3000 });
    setAdding(false); setForm(blank());
  };

  const saveClose = async () => {
    if (!closing) return;
    const exit = toNum(closing.exit);
    const t = open.find((x) => x.id === closing.id);
    if (!t) return;
    if (!(t.contract ? exit >= 0 : exit > 0)) { setClosing({ ...closing, err: "Enter the exit price." }); return; }
    const settled = expiryOf(t) != null;
    if (closing.date < t.entryDate) { setClosing({ ...closing, err: "The exit date can't be before the entry date." }); return; }
    if (t.id.startsWith("S")) {
      setBusy(true);
      const r = await closeTrade({ id: Number(t.id.slice(1)), exitPrice: exit, exitDate: closing.date, reason: closing.reason.slice(0, 120) });
      setBusy(false);
      if (!r.ok) { setClosing({ ...closing, err: r.error }); return; }
      router.refresh();
    } else {
      setMineOpen(mineOpen.filter((x) => x.id !== t.id));
      keepLocally({ ticker: t.ticker, market: t.market as "IN" | "US", side: t.side, strategy: t.strategy, entryDate: t.entryDate, entry: t.entry, qty: t.qty,
        stop: t.stop, target: t.target, exitPrice: exit, exitDate: closing.date, notes: [t.notes, closing.reason].filter(Boolean).join(" · ").slice(0, 500), tags: t.tags,
        contract: t.contract, lotSize: t.lotSize, settled });
    }
    setClosing(null);
    // The ending of the trade's story: its result in plain numbers, no praise or blame (audit I9, guardrail 10).
    const o = tradeResult(t, exit, settled);
    toast({ text: `Closed ${nameOf(t)} · ${o.r > 0 ? "+" : ""}${num(o.r, 2)}R · ${o.pnl > 0 ? "+" : ""}${money(o.pnl, t.currency, 0)}`, tone: "ok", ms: 6000 });
    setFresh(nameOf(t));
  };

  /** Delete at once with a 5-second Undo, never a blocking dialog (audit I8). */
  const remove = (id: string, ticker: string) => {
    if (id.startsWith("S")) {
      // Database trade: hide it now, delete it when the notice expires unless Undo is pressed.
      setHidden((h) => new Set(h).add(id));
      toast({
        text: `Deleted ${ticker}`, action: { label: "Undo", run: () => setHidden((h) => { const n = new Set(h); n.delete(id); return n; }) },
        onExpire: async () => {
          const r = await deleteTrade(Number(id.slice(1)));
          if (!r.ok) { setHidden((h) => { const n = new Set(h); n.delete(id); return n; }); toast({ text: r.error, tone: "error" }); return; }
          router.refresh();
        },
      });
      return;
    }
    // Browser trade: remove it now and put it back on Undo.
    const wasOpen = mineOpen.find((x) => x.id === id), wasClosed = mine.find((x) => x.id === id);
    setMineOpen(mineOpen.filter((x) => x.id !== id));
    setMine(mine.filter((x) => x.id !== id));
    toast({
      text: `Deleted ${ticker}`,
      action: { label: "Undo", run: () => {
        if (wasOpen) setMineOpen((cur) => (cur.some((x) => x.id === id) ? cur : [wasOpen, ...cur]));
        if (wasClosed) setMine((cur) => (cur.some((x) => x.id === id) ? cur : [wasClosed, ...cur]));
      } },
    });
  };

  /** LIVE, signed in: move trades kept in this browser to the account, then forget the browser copies. */
  const moveToAccount = async () => {
    setBusy(true);
    const failed: string[] = [];
    for (const t of mine) {
      // The stop isn't kept with a browser trade; it follows exactly from the R multiple it was saved with.
      const stop = t.contract ? t.stop ?? null : t.r ? (t.side === "LONG" ? t.entry - (t.exit - t.entry) / t.r : t.entry + (t.entry - t.exit) / t.r) : NaN;
      if (stop !== null && !(stop > 0)) { failed.push(nameOf(t)); continue; }
      const r = await logTrade({ ticker: t.ticker, market: t.market === "US" ? "US" : "IN", side: t.side, strategy: t.strategy || "Logged trade",
        entryDate: t.holdDays ? new Date(Date.parse(t.date) - t.holdDays * 864e5).toISOString().slice(0, 10) : t.date, entry: t.entry, qty: t.qty,
        stop: stop === null ? null : Math.round(stop * 100) / 100, target: null, exitPrice: t.exit, exitDate: t.date, notes: t.notes, tags: t.tags,
        contract: t.contract, lotSize: t.lotSize, settled: t.settled });
      if (!r.ok) failed.push(nameOf(t));
    }
    for (const t of mineOpen) {
      const r = await logTrade({ ticker: t.ticker, market: t.market === "US" ? "US" : "IN", side: t.side, strategy: t.strategy, entryDate: t.entryDate,
        entry: t.entry, qty: t.qty, stop: t.stop, target: t.target, exitPrice: null, exitDate: null, notes: t.notes, tags: t.tags,
        contract: t.contract, lotSize: t.lotSize });
      if (!r.ok) failed.push(nameOf(t));
    }
    setBusy(false);
    if (failed.length) { setErr(`Couldn't move ${failed.join(", ")}. They're still in this browser.`); return; }
    setMine([]); setMineOpen([]);
    router.refresh();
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
            <button className="btn min-h-8 min-w-8" onClick={() => setMonth(addMonths(month, -1))} aria-label="Previous month">‹</button>
            <button className="btn min-h-8 min-w-8" onClick={() => setMonth(addMonths(month, 1))} aria-label="Next month">›</button>
          </div>}>
          <div className="grid grid-cols-7 gap-1 text-center text-caption text-[var(--muted)]">{["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => <div key={d}>{d}</div>)}</div>
          <div className="mt-1 grid grid-cols-7 gap-1">
            {cells.map((k) => {
              const v = byDay.get(k), inMonth = k.startsWith(month);
              const a = v ? 15 + Math.min(1, Math.abs(v) / maxAbs) * 60 : 0;
              return (
                <button key={k} onClick={() => setDay(k)} title={v ? `${dateShort(k)}: ${money(v, "INR", 0)}` : dateShort(k)}
                  style={v ? { background: `color-mix(in srgb, ${v > 0 ? "var(--up)" : "var(--down)"} ${a}%, var(--panel))` } : undefined}
                  className={`aspect-square rounded-md border p-0.5 text-left text-caption ${day === k ? "border-[var(--accent)] ring-1 ring-[var(--accent)]" : "border-[var(--line)]"} ${inMonth ? "" : "opacity-35"}`}>
                  <time dateTime={k} className="block">{Number(k.slice(8))}</time>
                  {v != null && <span className="num block truncate text-caption font-semibold">{signedInrK(v)}</span>}
                  {notes[k] && <span className="block text-caption text-[var(--accent)]">●</span>}
                </button>
              );
            })}
          </div>
        </Panel>

        <Panel title={`Journal — ${dateHeading(day)}`} right={<button className="btn btn-primary" onClick={saveNote}>{saved ? "Saved" : "Save"}</button>}>
          <textarea value={draft} onChange={(e) => { setEdit({ day, text: e.target.value }); setSavedDay(null); }} rows={9} className="input w-full resize-y"
            placeholder="Pre-market plan, what went right, what to fix. Saved in this browser." aria-label="Journal note" />
          <div className="mt-2 space-y-1">
            {trades.filter((t) => t.date === day).map((t) => (
              <p key={t.id} className="flex justify-between text-xs"><span>{nameOf(t)} · {t.strategy}</span><span className={`num ${tone(t.pnl)}`}>{money(t.pnl, "INR", 0)} · {num(t.r, 2)}R</span></p>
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
                  <XAxis dataKey="d" hide /><YAxis orientation="right" width={56} tick={{ fontSize: 12, fill: "var(--muted)" }} tickFormatter={(v) => `${num(Number(v), 0)}R`} axisLine={false} tickLine={false}
                    label={{ value: "R, cumulative", angle: 90, position: "insideRight", fontSize: 12, fill: "var(--muted)" }} />
                  <Tooltip contentStyle={{ background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 8, fontSize: 12 }} formatter={(v) => [`${num(Number(v), 2)}R`, "Cumulative"]} />
                  <Area dataKey="r" stroke="var(--accent)" fill="var(--accent-soft)" strokeWidth={1.6} isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          ) : <Empty>No closed trades to chart yet.</Empty>}
        </Panel>
      </div>

      {toMove > 0 && (
        <div className="card mt-3 flex flex-wrap items-center justify-between gap-2 p-3 text-body-sm">
          <span>{toMove} trade{toMove > 1 ? "s are" : " is"} saved only in this browser. Move {toMove > 1 ? "them" : "it"} to your account to see {toMove > 1 ? "them" : "it"} on every device.</span>
          <button className="btn btn-primary" disabled={busy} onClick={moveToAccount}>Move to my account</button>
        </div>
      )}
      {live && !canSave && (
        <p className="mt-3 text-body-sm text-[var(--muted)]"><Link href="/login" className="text-[var(--accent)] hover:underline">Sign in</Link> to save trades to your account and see them on every device. Until then, trades you log stay in this browser.</p>
      )}

      <Panel title={`Open trades · ${open.length}`} className="mt-3" pad={false}>
        {open.length ? (
          <div className="overflow-x-auto xl:overflow-visible">
            <table className="tbl">
              <thead><tr><th>Symbol</th><th className="l">Side</th><th>Opened</th><th>Entry</th><th>Qty</th><th>Stop</th><th>Target</th><th>Last price</th><th>P&L</th><th>To stop</th><th>Days</th><th /></tr></thead>
              <tbody>
                {open.map((t) => (
                  <Fragment key={t.id}>
                    <tr className={fresh && nameOf(t).toUpperCase().startsWith(fresh) ? "row-new" : undefined}>
                      <td>{t.contract ? <ContractName t={t} open /> : <Link href={stockHref(t.ticker, "journal")} className="font-medium hover:text-[var(--accent)]">{t.ticker}</Link>}<div className="text-caption text-[var(--muted)]">{t.strategy}</div></td>
                      <td className="l">{t.side === "LONG" ? "Long" : "Short"}</td>
                      <td className="num text-[var(--muted)]"><time dateTime={t.entryDate}>{dateShort(t.entryDate)}</time></td>
                      <td className="num">{money(t.entry, t.currency)}</td><td className="num">{num(t.qty, 0)}</td>
                      <td className="num down">{t.stop == null ? "—" : money(t.stop, t.currency)}</td><td className="num up">{t.target == null ? "—" : money(t.target, t.currency)}</td>
                      <td className="num">{expiryOf(t) ? EXPIRED : t.ltp == null ? "—" : money(t.ltp, t.currency)}</td>
                      <td className={`num ${tone(t.pnl)}`}>{t.pnl == null ? "—" : `${money(t.pnl, t.currency, 0)} (${pct(t.pnlPct)})`}</td>
                      <td className={`num ${t.toStopPct != null && t.toStopPct < 2 ? "font-semibold down" : ""}`}>{t.toStopPct == null ? "—" : pct(t.toStopPct, 1, false)}</td>
                      <td className="num">{t.days}d</td>
                      <td><div className="flex justify-end gap-1">
                        <button className="btn" aria-label={`Close ${nameOf(t)}`} onClick={() => { const e = expiryOf(t), s = e ? contracts[t.contract!]?.settle : null;
                          setClosing({ id: t.id, exit: s == null ? "" : s.toFixed(2), date: e ?? istToday(), reason: e ? EXPIRED : "", err: null }); }}>Close</button>
                        <button className="min-h-8 min-w-8 rounded text-[var(--muted)] hover:bg-[var(--down-soft)] hover:text-[var(--down)]" aria-label={`Delete ${nameOf(t)}`} onClick={() => remove(t.id, nameOf(t))}>✕</button>
                      </div></td>
                    </tr>
                    {closing?.id === t.id && (
                      <tr className="bg-[var(--panel2)]">
                        <td colSpan={12} className="l">
                          <div className="flex flex-wrap items-end gap-2 py-1 text-caption">
                            <span className="flex flex-col gap-0.5"><label htmlFor="close-exit" className="text-[var(--muted)]">Exit price</label>
                              <input id="close-exit" inputMode="decimal" value={closing.exit} onChange={(e) => setClosing({ ...closing, exit: e.target.value.replace(/[^\d.]/g, ""), err: null })} className="input num w-28" /></span>
                            <span className="flex flex-col gap-0.5"><label htmlFor="close-date" className="text-[var(--muted)]">Date closed</label>
                              <input id="close-date" type="date" value={closing.date} onChange={(e) => setClosing({ ...closing, date: e.target.value, err: null })} className="input" /></span>
                            {!expiryOf(t) && <span className="flex flex-col gap-0.5"><label htmlFor="close-reason" className="text-[var(--muted)]">Reason (optional)</label>
                              <input id="close-reason" value={closing.reason} maxLength={120} placeholder="e.g. Stop hit" onChange={(e) => setClosing({ ...closing, reason: e.target.value })} className="input w-48" /></span>}
                            <button className="btn btn-primary" disabled={busy} onClick={saveClose}>{busy ? "Saving…" : "Save close"}</button>
                            <button className="btn" onClick={() => setClosing(null)}>Cancel</button>
                            {expiryOf(t) && <p className="w-full text-[var(--muted)]">This contract has expired. {contracts[t.contract!]?.settle == null ? "Enter the price it settled at; 0 if it expired worthless." : "The price is an estimate from the closing price that day; use the figure on your contract note if it differs."}</p>}
                            {closing.err && <p role="alert" className="down">{closing.err}</p>}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty>No open trades. Use Log trade to record a trade you placed; leave the exit empty while it&apos;s open.</Empty>}
      </Panel>

      <Panel title="Trade log" className="mt-3" pad={false} right={
        <div className="flex flex-wrap gap-2">
          <select className="input" value={strategy} onChange={(e) => setStrategy(e.target.value)} aria-label="Strategy">{strategies.map((s) => <option key={s}>{s}</option>)}</select>
          <select className="input" value={tag} onChange={(e) => setTag(e.target.value)} aria-label="Tag">{tags.map((s) => <option key={s}>{s}</option>)}</select>
          <button className="btn btn-primary" onClick={() => { setAdding(!adding); setErr(null); }}>{adding ? "Cancel" : "Log trade"}</button>
        </div>}>
        {adding && (
          <div className="border-b border-[var(--line)] bg-[var(--panel2)] p-3">
            {form.contract && <p className="mb-2 text-body-sm"><span className="font-medium">{form.contract}</span> <span className="text-[var(--muted)]">· {form.side === "SHORT" ? "short" : "bought"} · lots of {form.lot}</span>{" "}
              <button className="text-[var(--accent)] hover:underline" onClick={() => setForm(blank())}>Log a share instead</button></p>}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
              {([["Symbol", "ticker", "e.g. RELIANCE"], ["Date opened", "date", ""], ["Entry", "entry", "e.g. 1450"], ["Qty", "qty", "e.g. 10"], ["Initial stop", "stop", "e.g. 1390"],
                ["Target (optional)", "target", ""], ["Strategy name", "strategy", ""], ["Exit price (if closed)", "exit", ""], ["Date closed", "exitDate", ""], ["Tags (comma)", "tags", ""], ["Notes", "notes", ""]] as const).filter(([, k]) => !form.contract || k !== "ticker").map(([l, k, ph]) => (
                <label key={k} className={`text-caption ${k === "notes" ? "lg:col-span-2" : ""}`}><span className="text-[var(--muted)]">{k === "stop" && form.contract && !form.contract.includes(" FUT ") ? "Initial stop (optional)" : l}</span>
                  <input type={k === "date" || k === "exitDate" ? "date" : "text"} inputMode={["entry", "qty", "stop", "target", "exit"].includes(k) ? "decimal" : undefined}
                    placeholder={form.contract ? "" : ph} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} className="input mt-0.5 w-full" /></label>
              ))}
              {!form.contract && <><label className="text-caption"><span className="text-[var(--muted)]">Market</span>
                <select value={form.market} onChange={(e) => setForm({ ...form, market: e.target.value as Form["market"] })} className="input mt-0.5 w-full">
                  <option value="IN">India</option><option value="US">US</option></select></label>
              <label className="text-caption"><span className="text-[var(--muted)]">Side</span>
                <select value={form.side} onChange={(e) => setForm({ ...form, side: e.target.value as Form["side"] })} className="input mt-0.5 w-full">
                  <option value="LONG">Long</option><option value="SHORT">Short</option></select></label></>}
              <div className="flex items-end"><button className="btn btn-primary w-full" disabled={busy} onClick={addTrade}>{busy ? "Saving…" : "Save trade"}</button></div>
            </div>
            <p className="mt-2 text-caption text-[var(--muted)]">Leave the exit empty for a trade that&apos;s still open; close it later from Open trades. swingT records trades you placed with your broker; it never places them.{form.contract ? " Results are after an estimate of Upstox's charges and taxes." : ""}</p>
            {err && <p role="alert" className="mt-1 text-caption down">{err}</p>}
          </div>
        )}
        {!adding && err && <p role="alert" className="px-4 py-2 text-caption down">{err}</p>}
        {shown.length ? (
          <div className="overflow-x-auto xl:overflow-visible">
            <table className="tbl">
              <thead><tr><th>Date</th><th className="l">Symbol</th><th className="l">Strategy</th><th>Entry</th><th>Exit</th><th>Qty</th><th>P&L</th><th>P&L %</th><th><span title={term("r").title} className={term("r").className}>R-multiple</span></th><th><span title={term("held").title} className={term("held").className}>Held</span></th><th className="l">Tags</th><th /></tr></thead>
              <tbody>
                {shown.map((t) => (
                  <tr key={t.id} onClick={() => setDay(t.date)} className={`cursor-pointer ${fresh && nameOf(t).toUpperCase().startsWith(fresh) ? "row-new" : ""}`}>
                    <td className="num text-[var(--muted)]"><time dateTime={t.date}>{dateShort(t.date)}</time></td>
                    <td className="l">{t.contract ? <ContractName t={t} /> : <Link href={stockHref(t.ticker, "journal")} onClick={(e) => e.stopPropagation()} className="font-medium hover:text-[var(--accent)]">{t.ticker}</Link>}</td>
                    <td className="l text-[var(--muted)]">{t.strategy}</td><td className="num">{money(t.entry, t.currency)}</td><td className="num">{money(t.exit, t.currency)}</td><td className="num">{num(t.qty, 0)}</td>
                    <td className={`num ${tone(t.pnl)}`}>{money(t.pnl, "INR", 0)}</td><td className={`num ${tone(t.pnlPct)}`}>{pct(t.pnlPct)}</td>
                    <td className={`num font-medium ${tone(t.r)}`}>{num(t.r, 2)}R</td><td className="num">{t.holdDays}d</td>
                    <td className="l">{t.tags.map((g) => <span key={g} className="mr-1 rounded bg-[var(--chip)] px-1.5 py-0.5 text-caption">{g}</span>)}</td>
                    <td>{(t.id.startsWith("S") || t.id.startsWith("M")) && (
                      <button className="min-h-8 min-w-8 rounded text-[var(--muted)] hover:bg-[var(--down-soft)] hover:text-[var(--down)]" aria-label={`Delete ${nameOf(t)} trade from ${dateShort(t.date)}`}
                        onClick={(e) => { e.stopPropagation(); remove(t.id, nameOf(t)); }}>✕</button>)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty>{trades.length ? "No closed trades match these filters." : live && canSave ? "No closed trades yet. Close an open trade, or log one with its exit, to start your statistics." : "No closed trades yet. Use Log trade to record a trade you placed; it starts your statistics."}</Empty>}
      </Panel>
    </>
  );
}
