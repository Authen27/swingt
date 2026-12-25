"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useMemo, useRef, useState } from "react";
import type { Mode, StockRow } from "@/lib/model";
import { dateShort, istDateTime, money, num, pct, tone } from "@/lib/format";
import { Empty, Kpi, Panel } from "@/components/kit";
import AskButton from "@/components/AskButton";
import ContractName from "@/components/fno/ContractName";
import { useContractPrices } from "@/components/fno/useContractPrices";
import { useLivePrices } from "@/components/live/LiveQuotes";
import { PageContext } from "@/components/shell/ShellContext";
import { useStored } from "@/lib/browser-store";
import { istToday } from "@/lib/dates";
import { expired, EXPIRED, overLimit, parseContract } from "@/lib/fno";
import { term } from "@/lib/glossary";
import { GUARD, GUARD_DEFAULT, GUARD_KEY } from "@/lib/guard";
import { stockHref } from "@/lib/links";
import { PAPER_LIST, paperDay, paperKey, paperProblem, paperQty, paperResult, paperStats, paperStatus, type PaperBuy, type PaperSource, type PaperTrade } from "@/lib/paper";
import { findBySymbol, sameSymbol } from "@/lib/symbols";
import { toast } from "@/lib/toast";
import { deletePaper, exitPaper, movePaper, openPaper } from "./actions";

const SCHEDULE = ["08:30 Intraday scan", "10:00", "10:30", "11:30", "12:30", "13:30", "14:30", "14:45 BTST scan", "15:00"];
const NONE: PaperTrade[] = [];
/** Starting points for a paper buy without a triggered setup; the owner can change both. The reward matches Trade's default. */
const DEFAULT_STOP_PCT = 5, DEFAULT_REWARD = 2.5;

type Scan = "Intraday" | "BTST";
type Draft = { sym: string; source: PaperSource; base: number; stop: string; target: string; qty: string; own: { target: boolean; qty: boolean } };
const EMPTY_DRAFT: Draft = { sym: "", source: "Manual", base: 0, stop: "", target: "", qty: "", own: { target: false, qty: false } };
const digits = (s: string) => s.replace(/[^\d.]/g, "");
const toNum = (s: string) => (s.trim() === "" ? NaN : Number(s));
const isSample = (id: string) => id.startsWith("sample-");
const qtyText = (q: number) => num(q, Number.isInteger(q) ? 0 : 4);

/**
 * Paper trades live in one of two places: the owner's account (LIVE and signed in), or this browser (DEMO, and LIVE
 * before signing in). DEMO and LIVE keep separate browser lists because DEMO prices are generated. DEMO also shows
 * sample trades; exiting one saves the exit in the browser.
 */
export default function PaperClient({ trades: seed, rows, levels, fx, mode, canSave }: {
  trades: PaperTrade[]; rows: StockRow[]; levels: Record<string, { stop: number; target: number | null }>; fx: number | null; mode: Mode; canSave: boolean;
}) {
  const router = useRouter();
  const latest = useLivePrices();
  const [mine, setMine] = useStored(`swingt.paper.${mode}`, NONE, PAPER_LIST);
  const [guard] = useStored(GUARD_KEY, GUARD_DEFAULT, GUARD);
  const [today] = useState(() => istToday());
  const [scan, setScan] = useState<Scan>("Intraday");
  const [running, setRunning] = useState(false);
  const [picks, setPicks] = useState<StockRow[]>([]);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [exiting, setExiting] = useState<{ id: string; price: string; reason: string; err: string | null } | null>(null);
  // Account trades deleted but still undoable.
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const form = useRef<HTMLDivElement>(null);

  const all = useMemo(() => {
    const list = canSave ? seed : [...mine, ...seed.filter((s) => !mine.some((m) => m.id === s.id))];
    return list.filter((t) => !hidden.has(t.id));
  }, [canSave, mine, seed, hidden]);
  const open = all.filter((t) => t.exitAt == null).sort((a, b) => b.entryAt.localeCompare(a.entryAt));
  const closed = all.filter((t) => t.exitAt != null).sort((a, b) => b.exitAt!.localeCompare(a.exitAt!));
  const stats = paperStats(closed);
  const day = paperDay(all, today);
  const rateOf = (currency: string) => (currency === "INR" ? 1 : fx);
  const priceOf = (ticker: string) => { const r = findBySymbol(rows, ticker); return r ? latest(r.ticker, r.price, r.chgPct) : null; };
  const holds = (ticker: string) => open.some((t) => !t.contract && sameSymbol(t.ticker, ticker));
  const contracts = useContractPrices(open.flatMap((t) => (t.contract ? [t.contract] : [])));
  const hasExpired = (t: PaperTrade) => { const c = t.contract ? parseContract(t.contract) : null; return c != null && expired(c.expiry, today); };

  const isOver = (t: PaperTrade) => { const c = t.contract ? parseContract(t.contract) : null; return c != null && overLimit({ ...t, kind: c.kind, side: t.side ?? "LONG" }, guard); };

  const valued = open.map((t) => { const p = (t.contract ? contracts[t.contract]?.price : priceOf(t.ticker)?.price) ?? null; return { t, last: p, o: p == null ? null : paperResult(t, p) }; });
  const priced = valued.filter((v) => v.o && rateOf(v.t.currency) != null);
  const openPnl = priced.reduce((a, v) => a + v.o!.pnl * rateOf(v.t.currency)!, 0);

  const row = draft.sym ? findBySymbol(rows, draft.sym.trim()) : undefined;
  const quote = row ? latest(row.ticker, row.price, row.chgPct) : null;
  const priceNote = quote?.state === "live" ? (mode === "demo" ? "simulated price" : "live price") : quote?.state === "delayed" ? "delayed price" : "last close";

  /** Fill in target and quantity from the stop, unless the owner typed their own. */
  const derive = (d: Draft, currency: string, setTarget?: number | null): Draft => {
    const stop = toNum(d.stop), ok = stop > 0 && stop < d.base;
    return { ...d,
      target: d.own.target ? d.target : ok ? (setTarget ?? d.base + (d.base - stop) * DEFAULT_REWARD).toFixed(2) : "",
      qty: d.own.qty ? d.qty : ok ? String(paperQty(d.base, stop, guard, rateOf(currency) ?? 0) || "") : "" };
  };
  const pick = (sym: string, source: PaperSource) => {
    setErr(null);
    const r = sym.trim() ? findBySymbol(rows, sym.trim()) : undefined;
    if (!r) { setDraft({ ...EMPTY_DRAFT, sym, source }); return; }
    const base = latest(r.ticker, r.price, r.chgPct).price, rule = levels[r.ticker];
    const useRule = rule && rule.stop < base && (rule.target == null || rule.target > base);
    setDraft(derive({ ...EMPTY_DRAFT, sym, source, base, stop: (useRule ? rule.stop : base * (1 - DEFAULT_STOP_PCT / 100)).toFixed(2) }, r.currency, useRule ? rule.target : null));
  };
  const pickFromScan = (r: StockRow) => {
    pick(r.ticker, scan === "Intraday" ? "Intraday scan" : "BTST scan");
    form.current?.scrollIntoView({ block: "nearest" });
    form.current?.querySelector<HTMLInputElement>("#paper-qty")?.focus();
  };

  const buy = async () => {
    if (!row || !quote) { setErr("Pick a symbol from the list."); return; }
    const input: PaperBuy = { ticker: row.ticker, name: row.name.slice(0, 120), currency: row.currency as PaperBuy["currency"], source: draft.source,
      entry: Math.round(quote.price * 100) / 100, qty: toNum(draft.qty), stop: toNum(draft.stop), target: draft.target.trim() ? toNum(draft.target) : null };
    const problem = holds(row.ticker) ? `You already hold a paper position in ${row.ticker}. Exit it first.` : paperProblem(input);
    if (problem) { setErr(problem); return; }
    setErr(null);
    if (canSave) {
      setBusy(true);
      const r = await openPaper(input);
      setBusy(false);
      if (!r.ok) { setErr(r.error); return; }
      router.refresh();
    } else {
      setMine((cur) => [{ ...input, id: `P${Date.now()}`, entryAt: new Date().toISOString(), exitAt: null, exit: null, exitReason: "", exitFx: null }, ...cur]);
    }
    toast({ text: `Paper buy saved · ${qtyText(input.qty)} ${row.ticker} at ${money(input.entry, input.currency)}`, tone: "ok" });
    setDraft(EMPTY_DRAFT);
  };

  const startExit = (t: PaperTrade, last: number | null) => {
    if (hasExpired(t)) { const s = contracts[t.contract!]?.settle; setExiting({ id: t.id, price: s == null ? "" : s.toFixed(2), reason: EXPIRED, err: null }); return; }
    const s = last == null ? "Hold" : paperStatus(t, last);
    setExiting({ id: t.id, price: last == null ? "" : last.toFixed(2), reason: s === "Exit on stop" ? "Stop reached" : s === "Exit at target" ? "Target reached" : "", err: null });
  };
  const saveExit = async () => {
    const t = exiting && open.find((x) => x.id === exiting.id);
    if (!exiting || !t) return;
    const exit = toNum(exiting.price), reason = exiting.reason.trim();
    if (!(t.contract ? exit >= 0 : exit > 0)) { setExiting({ ...exiting, err: "Enter the exit price." }); return; }
    if (canSave) {
      setBusy(true);
      const r = await exitPaper({ id: Number(t.id.slice(1)), exit, reason });
      setBusy(false);
      if (!r.ok) { setExiting({ ...exiting, err: r.error }); return; }
      router.refresh();
    } else {
      const exitFx = rateOf(t.currency);
      if (exitFx == null) { setExiting({ ...exiting, err: "No USD/INR rate yet, so this trade can't be valued. Try after the next data run." }); return; }
      const done: PaperTrade = { ...t, exit, exitAt: new Date().toISOString(), exitReason: reason, exitFx };
      setMine((cur) => [done, ...cur.filter((x) => x.id !== t.id)]);
    }
    setExiting(null);
    const o = paperResult(t, exit);
    toast({ text: `Exited ${paperKey(t)} · ${o.r > 0 ? "+" : ""}${num(o.r, 2)}R · ${o.pnl > 0 ? "+" : ""}${money(o.pnl, t.currency, 0)}`, tone: "ok", ms: 6000 });
  };

  /** Delete at once with Undo, like the Journal (audit I8). */
  const remove = (t: PaperTrade) => {
    if (!canSave) {
      setMine((cur) => cur.filter((x) => x.id !== t.id));
      toast({ text: `Deleted ${paperKey(t)}`, action: { label: "Undo", run: () => setMine((cur) => (cur.some((x) => x.id === t.id) ? cur : [t, ...cur])) } });
      return;
    }
    const show = () => setHidden((h) => { const n = new Set(h); n.delete(t.id); return n; });
    setHidden((h) => new Set(h).add(t.id));
    toast({ text: `Deleted ${paperKey(t)}`, action: { label: "Undo", run: show }, onExpire: async () => {
      const r = await deletePaper(Number(t.id.slice(1)));
      if (!r.ok) { show(); toast({ text: r.error, tone: "error" }); return; }
      router.refresh();
    } });
  };
  const moveToAccount = async () => {
    setBusy(true);
    const r = await movePaper(mine);
    setBusy(false);
    if (!r.ok) { toast({ text: r.error, tone: "error", ms: 8000 }); return; }
    setMine([]);
    router.refresh();
  };

  const run = (k: Scan) => {
    setRunning(true); setScan(k);
    const buys = rows.filter((r) => r.signal === "BUY").sort((a, b) => b.score - a.score);
    setTimeout(() => {
      const list = k === "Intraday" ? buys.filter((c) => (c.volX ?? 0) > 1.1).slice(0, 5) : buys.filter((c) => c.chgPct > 0).slice(0, 4);
      setPicks(list.length ? list : buys.slice(0, 4)); setRunning(false);
    }, 900);
  };
  const nowMin = (() => { const p = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date()).split(":"); return Number(p[0]) * 60 + Number(p[1]); })();
  const deleteButton = (t: PaperTrade) => !isSample(t.id) && (
    <button className="min-h-8 min-w-8 rounded text-[var(--muted)] hover:bg-[var(--down-soft)] hover:text-[var(--down)]" aria-label={`Delete ${paperKey(t)}`} onClick={() => remove(t)}>✕</button>
  );

  return (
    <>
      <PageContext data={{ page: "paper", open: open.map(paperKey) }} />
      <section className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Open paper P&L" value={priced.length ? money(openPnl, "INR", 0) : "—"} cls={priced.length ? tone(openPnl) : ""}
          sub={!open.length ? "No open paper positions" : priced.length < open.length ? `${priced.length} of ${open.length} positions have a price` : `${open.length} position${open.length > 1 ? "s" : ""}`} />
        <Kpi label="Paper win rate" value={stats ? `${num(stats.winPct, 0)}%` : "—"} sub={stats ? `${stats.n} closed paper trade${stats.n > 1 ? "s" : ""}` : "No closed paper trades yet"} />
        <Kpi label="Avg R" value={stats ? num(stats.avgR, 2) : "—"} sub={stats ? `Net ${money(stats.netInr, "INR", 0)}` : "per closed paper trade"} />
        <div className="card p-3.5">
          <p className="text-caption font-medium uppercase tracking-wide text-[var(--muted)]">Paper track record</p>
          <p className="num mt-1 text-xl font-semibold">{day ? `Day ${day} / 30` : "Not started"}</p>
          <div className="mt-2 h-1.5 rounded bg-[var(--chip)]"><div className="h-1.5 rounded bg-[var(--accent)]" style={{ width: `${Math.min(100, (day / 30) * 100)}%` }} /></div>
        </div>
      </section>

      <Panel title="Today's loop" right={<span className="text-caption text-[var(--muted)]">IST · simulated, no orders sent</span>}>
        <ol className="flex flex-wrap gap-x-4 gap-y-1">
          {SCHEDULE.map((s) => {
            const [h, m] = s.slice(0, 5).split(":").map(Number);
            const past = h * 60 + m <= nowMin;
            return <li key={s} className={`text-caption ${past ? "text-[var(--up)]" : "text-[var(--muted)]"}`}>{past ? "✓ " : ""}{s.length > 5 ? s : `${s} re-check`}</li>;
          })}
        </ol>
      </Panel>

      <div className="mt-3 grid gap-3">
        <Panel title="Morning picks" right={
          <div className="flex gap-1.5">
            <button className="btn" disabled={running} onClick={() => run("Intraday")}>Intraday scan</button>
            <button className="btn" disabled={running} onClick={() => run("BTST")} title={term("btst").title}>BTST scan</button>
          </div>}>
          {running ? <p className="py-6 text-center text-xs text-[var(--muted)]"><span className="dot">●</span> Scanning {scan} candidates…</p>
            : picks.length ? (
              <ul className="divide-y divide-[var(--line)]">
                {picks.map((p) => (
                  <li key={p.ticker} className="flex items-center justify-between py-2">
                    <div><Link href={stockHref(p.ticker, "paper-trades")} className="text-body-sm font-medium hover:text-[var(--accent)]">{p.ticker}</Link>
                      <p className="text-caption text-[var(--muted)]">{scan} · vol {num(p.volX, 1)}× · RSI {num(p.rsi, 0)}</p></div>
                    <div className="flex items-center gap-2">
                      <span className={`num text-xs ${tone(p.chgPct)}`}>{pct(p.chgPct, 2)}</span>
                      <button className="btn" disabled={holds(p.ticker)} aria-label={holds(p.ticker) ? `${p.ticker} is held` : `Paper buy ${p.ticker}`} onClick={() => pickFromScan(p)}>{holds(p.ticker) ? "Held" : "Paper buy"}</button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : <Empty>Run a scan to see candidates, or enter any symbol below.</Empty>}
        </Panel>

        <Panel title="New paper buy" right={<span className="text-caption text-[var(--muted)]">{canSave ? "Saved to your account" : "Saved in this browser"}</span>}>
          <div ref={form}>
            <form className="flex flex-wrap items-end gap-2 text-caption" onSubmit={(e) => { e.preventDefault(); void buy(); }}>
              <label className="flex flex-col gap-0.5"><span className="text-[var(--muted)]">Symbol</span>
                <input list="paper-symbols" value={draft.sym} onChange={(e) => pick(e.target.value.toUpperCase(), "Manual")} placeholder="e.g. INFY" className="input w-36" autoComplete="off" /></label>
              <datalist id="paper-symbols">{rows.map((r) => <option key={r.ticker} value={r.ticker}>{r.name}</option>)}</datalist>
              {row && quote && (<>
                <div className="flex flex-col gap-0.5"><span className="text-[var(--muted)]">Entry ({priceNote})</span><span className="num flex h-8 items-center text-body-sm font-medium">{money(quote.price, row.currency)}</span></div>
                <label className="flex flex-col gap-0.5"><span className="text-[var(--muted)]">Qty</span>
                  <input id="paper-qty" inputMode="decimal" value={draft.qty} onChange={(e) => setDraft({ ...draft, qty: digits(e.target.value), own: { ...draft.own, qty: true } })} className="input num w-24" /></label>
                <label className="flex flex-col gap-0.5"><span className="text-[var(--muted)]">Stop</span>
                  <input inputMode="decimal" value={draft.stop} onChange={(e) => setDraft(derive({ ...draft, stop: digits(e.target.value) }, row.currency))} className="input num w-28" /></label>
                <label className="flex flex-col gap-0.5"><span className="text-[var(--muted)]">Target (optional)</span>
                  <input inputMode="decimal" value={draft.target} onChange={(e) => setDraft({ ...draft, target: digits(e.target.value), own: { ...draft.own, target: true } })} className="input num w-28" /></label>
              </>)}
              <button type="submit" className="btn btn-primary" disabled={!row || busy}>{busy ? "Saving…" : "Save paper buy"}</button>
              {row && <button type="button" className="btn" onClick={() => { setDraft(EMPTY_DRAFT); setErr(null); }}>Cancel</button>}
            </form>
            {err && <p role="alert" className="mt-2 text-caption down">{err}</p>}
            <p className="mt-2 text-caption text-[var(--muted)]">
              {draft.sym && !row ? "Pick a symbol from the list."
                : row && levels[row.ticker] && Number(draft.stop) === Number(levels[row.ticker].stop.toFixed(2)) ? "Stop and target come from this stock's triggered setup. Quantity follows your limits on Trade."
                : `The stop starts ${DEFAULT_STOP_PCT}% below the price and the target at ${DEFAULT_REWARD} times the risk; change them to fit your plan. Quantity follows your limits on Trade.`}
            </p>
          </div>
        </Panel>

        {mode === "live" && !canSave && (
          <p className="text-body-sm text-[var(--muted)]">Paper trades are saved in this browser only. <Link href="/login" className="text-[var(--accent)] hover:underline">Sign in</Link> to save them to your account and see them on every device.</p>
        )}
        {canSave && mine.length > 0 && (
          <div className="card flex flex-wrap items-center justify-between gap-2 p-3 text-body-sm">
            <span>{mine.length} paper trade{mine.length > 1 ? "s are" : " is"} saved only in this browser.</span>
            <button className="btn btn-primary" disabled={busy} onClick={moveToAccount}>Move to my account</button>
          </div>
        )}

        <Panel title={`Open paper positions · ${open.length}`} pad={false}
          right={<AskButton prompt="Check my portfolio heat" agent="risk" label="Re-analyze" />}>
          {open.length ? (
            <div className="overflow-x-auto xl:overflow-visible">
              <table className="tbl">
                <thead><tr><th>Symbol</th><th className="l">Source</th><th>Opened</th><th>Qty</th><th>Entry</th><th><span title={term("ltp").title} className={term("ltp").className}>Last price</span></th><th>P&L</th><th>Stop</th><th>Target</th><th className="l">Status</th><th>Actions</th></tr></thead>
                <tbody>
                  {valued.map(({ t, last, o }) => {
                    const status = hasExpired(t) ? EXPIRED : last == null ? null : paperStatus(t, last);
                    return (
                      <Fragment key={t.id}>
                        <tr>
                          <td>{t.contract ? <ContractName t={t} open over={isOver(t)} /> : <Link href={stockHref(t.ticker, "paper-trades")} className="font-medium hover:text-[var(--accent)]">{t.ticker}</Link>}{isSample(t.id) && <div className="text-caption text-[var(--muted)]">Sample</div>}</td>
                          <td className="l text-[var(--muted)]">{t.source}</td>
                          <td className="num text-caption text-[var(--muted)]">{istDateTime(t.entryAt)}</td>
                          <td className="num">{qtyText(t.qty)}</td>
                          <td className="num">{money(t.entry, t.currency)}</td><td className="num">{last == null ? "—" : money(last, t.currency)}</td>
                          <td className={`num ${tone(o?.pnl)}`}>{o ? <>{money(o.pnl, t.currency, 0)}<div className="text-caption">{pct(o.pnlPct, 2)}</div></> : "—"}</td>
                          <td className="num down">{t.stop == null ? "—" : money(t.stop, t.currency)}</td><td className="num up">{t.target == null ? "—" : money(t.target, t.currency)}</td>
                          <td className={`l font-medium ${status === "Exit on stop" ? "down" : status === "Exit at target" ? "up" : ""}`}>{status ?? "No price"}</td>
                          <td><div className="flex justify-end gap-1">
                            <button className="btn" aria-label={`Exit ${paperKey(t)}`} onClick={() => startExit(t, last)}>Exit</button>{deleteButton(t)}
                          </div></td>
                        </tr>
                        {exiting?.id === t.id && (
                          <tr className="bg-[var(--panel2)]">
                            <td colSpan={11} className="l">
                              <form className="flex flex-wrap items-end gap-2 py-1 text-caption" onSubmit={(e) => { e.preventDefault(); void saveExit(); }}>
                                <label className="flex flex-col gap-0.5"><span className="text-[var(--muted)]">Exit price</span>
                                  <input autoFocus inputMode="decimal" value={exiting.price} onChange={(e) => setExiting({ ...exiting, price: digits(e.target.value), err: null })} className="input num w-28" /></label>
                                {!hasExpired(t) && <label className="flex flex-col gap-0.5"><span className="text-[var(--muted)]">Reason (optional)</span>
                                  <input value={exiting.reason} maxLength={120} placeholder="e.g. Stop reached" onChange={(e) => setExiting({ ...exiting, reason: e.target.value })} className="input w-48" /></label>}
                                <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? "Saving…" : "Save exit"}</button>
                                <button type="button" className="btn" onClick={() => setExiting(null)}>Cancel</button>
                                {hasExpired(t) && <p className="w-full text-[var(--muted)]">This contract has expired. {contracts[t.contract!]?.settle == null ? "Enter the price it settled at; 0 if it expired worthless." : "The price is an estimate from the closing price that day; correct it if the exchange settled at another price."}</p>}
                                {exiting.err && <p role="alert" className="down">{exiting.err}</p>}
                              </form>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : <Empty>No paper positions open.</Empty>}
        </Panel>

        <Panel title={`Closed paper trades · ${closed.length}`} pad={false}>
          {closed.length ? (
            <div className="overflow-x-auto xl:overflow-visible">
              <table className="tbl">
                <thead><tr><th>Exited</th><th className="l">Symbol</th><th className="l">Source</th><th>Entry</th><th>Exit</th><th>Qty</th><th>P&L (₹)</th><th>Return</th><th>Result in R</th><th className="l">Reason</th><th /></tr></thead>
                <tbody>
                  {closed.map((t) => {
                    const o = paperResult(t, t.exit!), inr = o.pnl * (t.exitFx ?? 1);
                    return (
                      <tr key={t.id}>
                        <td className="num text-[var(--muted)]"><time dateTime={t.exitAt!}>{dateShort(istToday(new Date(t.exitAt!)))}</time></td>
                        <td className="l">{t.contract ? <ContractName t={t} /> : <Link href={stockHref(t.ticker, "paper-trades")} className="font-medium hover:text-[var(--accent)]">{t.ticker}</Link>}{isSample(t.id) && <div className="text-caption text-[var(--muted)]">Sample</div>}</td>
                        <td className="l text-[var(--muted)]">{t.source}</td>
                        <td className="num">{money(t.entry, t.currency)}</td><td className="num">{money(t.exit, t.currency)}</td><td className="num">{qtyText(t.qty)}</td>
                        <td className={`num ${tone(inr)}`}>{money(inr, "INR", 0)}</td><td className={`num ${tone(o.pnlPct)}`}>{pct(o.pnlPct)}</td><td className={`num ${tone(o.r)}`}>{num(o.r, 2)}R</td>
                        <td className="l text-[var(--muted)]">{t.exitReason || "—"}</td><td>{deleteButton(t)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : <Empty>No closed paper trades yet. Exit an open position to see its result here.</Empty>}
          <p className="border-t border-[var(--line)] px-4 py-2 text-caption text-[var(--muted)]">Results use the prices you entered. Share results leave out brokerage, taxes and slippage, so real trades would earn less. Futures and options results take off an estimate of Upstox&apos;s charges and taxes, but not slippage.</p>
        </Panel>
      </div>
    </>
  );
}
