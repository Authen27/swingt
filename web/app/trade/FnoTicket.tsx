"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import type { Mode } from "@/lib/model";
import { dateShort, istDateTime, money, num } from "@/lib/format";
import { useStored } from "@/lib/browser-store";
import { istToday } from "@/lib/dates";
import { breakEvenAtExpiry, contractProblem, daysToExpiry, KIND_NAME, lotsThatFit, moneyTied, mostLost, orderCharges, riskLimit, sizeLimit, type Contract, type Kind, type Side } from "@/lib/fno";
import type { Guard } from "@/lib/guard";
import { PAPER_LIST, paperKey, type PaperBuy, type PaperTrade } from "@/lib/paper";
import { toast } from "@/lib/toast";
import { openPaper } from "@/app/paper-trades/actions";
import { loadContracts } from "./actions";
import OrderReview from "./OrderReview";
import type { Desk } from "./useOrderDesk";

const NONE: PaperTrade[] = [];
const digits = (s: string) => s.replace(/[^\d.]/g, "");
/** Values the owner typed for one contract. Another contract starts from its own price again. */
type Typed = { sym: string; entry?: string; stop?: string; target?: string; lots?: string };

/** Pick an NSE contract, size it in lots against the limits, then paper trade it, log it, or ask for a test order. */
export default function FnoTicket({ underlyings, guard, mode, canSave, desk }: { underlyings: { ticker: string; name: string }[]; guard: Guard; mode: Mode; canSave: boolean; desk: Desk }) {
  const [mine, setMine] = useStored(`swingt.paper.${mode}`, NONE, PAPER_LIST);
  const [under, setUnder] = useState("");
  const [list, setList] = useState<Contract[] | null>(null);
  const [kind, setKind] = useState<Kind>("FUT");
  const [side, setSide] = useState<Side>("LONG");
  const [expiry, setExpiry] = useState("");
  const [strike, setStrike] = useState("");
  const [typed, setTyped] = useState<Typed>({ sym: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [review, setReview] = useState(""); // the contract under review
  const [today] = useState(() => istToday());
  const asked = useRef("");

  const choose = async (ticker: string) => {
    asked.current = ticker;
    setUnder(ticker); setList(null); setErr(null); setStrike(""); setExpiry("");
    if (!ticker) return;
    try {
      const got = await loadContracts(ticker);
      if (asked.current === ticker) setList(got);
    } catch { if (asked.current === ticker) { setList([]); setErr("Couldn't load the contracts. Choose it again in a moment."); } }
  };

  const ofKind = (list ?? []).filter((c) => c.kind === kind);
  const expiries = [...new Set(ofKind.map((c) => c.expiry))].sort();
  const atExpiry = ofKind.filter((c) => c.expiry === (expiries.includes(expiry) ? expiry : expiries[0]));
  const strikes = atExpiry.flatMap((c) => (c.strike == null ? [] : [c.strike])).sort((a, b) => a - b);
  // Stored strikes sit either side of the underlying's price, so the middle one is nearest to it.
  const c = kind === "FUT" ? atExpiry[0] : atExpiry.find((x) => String(x.strike) === strike) ?? atExpiry.find((x) => x.strike === strikes[Math.floor(strikes.length / 2)]);

  const dir: Side = kind === "FUT" ? side : "LONG"; // an option is only ever bought
  const own = c && typed.sym === c.symbol ? typed : { sym: c?.symbol ?? "" };
  const type = (v: Partial<Typed>) => { setErr(null); setTyped({ ...own, ...v }); };
  const quoted = c ? (dir === "LONG" ? c.ask : c.bid) ?? c.ltp : null;
  const entryText = own.entry ?? (quoted ? String(quoted) : "");
  const entry = Number(entryText), stop = own.stop?.trim() ? Number(own.stop) : null, target = own.target?.trim() ? Number(own.target) : null;
  const needsStop = kind === "FUT" && stop == null;
  const fit = c && entry > 0 && !needsStop ? lotsThatFit({ kind, side: dir, entry, stop, lotSize: c.lotSize, marginPerLot: c.marginPerLot }, guard) : 0;
  const lotsText = own.lots ?? String(Math.max(1, fit));
  const lots = Number(lotsText), qty = c ? lots * c.lotSize : 0;
  const problem = c ? contractProblem({ contract: c.symbol, side: dir, entry, stop, target, qty, lotSize: c.lotSize }, today) : null;
  const loss = c && !problem ? mostLost({ kind, side: dir, entry, stop, qty }) : null;
  const oneLot = c && !problem ? mostLost({ kind, side: dir, entry, stop, qty: c.lotSize }) : null;
  const tied = c && !problem ? moneyTied({ kind, entry, lots, lotSize: c.lotSize, marginPerLot: c.marginPerLot }) : null;
  const tiedOne = c && !problem ? moneyTied({ kind, entry, lots: 1, lotSize: c.lotSize, marginPerLot: c.marginPerLot }) : null;
  const inOut = c && !problem ? orderCharges(kind, dir === "LONG" ? "BUY" : "SELL", entry, qty) + orderCharges(kind, dir === "LONG" ? "SELL" : "BUY", entry, qty) : 0;
  const days = c ? daysToExpiry(c.expiry, today) : 0;
  const inr = (v: number | null, d = 0) => money(v, "INR", d);

  const input = (): PaperBuy => ({ ticker: c!.underlying, name: (underlyings.find((u) => u.ticker === under)?.name ?? "").slice(0, 120), currency: "INR", source: "Manual",
    entry, qty, stop, target, side: dir, contract: c!.symbol, lotSize: c!.lotSize });
  const paper = async () => {
    if (!c || problem) return;
    if (!canSave && mine.some((t) => t.exitAt == null && paperKey(t) === c.symbol)) { setErr(`You already hold a paper position in ${c.symbol}. Exit it first.`); return; }
    if (canSave) {
      setBusy(true);
      const r = await openPaper(input());
      setBusy(false);
      if (!r.ok) { setErr(r.error); return; }
    } else {
      setMine((cur) => [{ ...input(), id: `P${Date.now()}`, entryAt: new Date().toISOString(), exitAt: null, exit: null, exitReason: "", exitFx: null }, ...cur]);
    }
    setErr(null);
    toast({ text: `Paper trade saved · ${lots} lot${lots > 1 ? "s" : ""} of ${c.symbol} at ${inr(entry, 2)}. See it on Paper Loop.`, tone: "ok", ms: 6000 });
  };
  const copy = async () => {
    const text = `${dir === "LONG" ? "Buy" : "Sell short"} ${c!.symbol} · ${lots} lot${lots > 1 ? "s" : ""} (${num(qty, 0)}) · Entry ${inr(entry, 2)}${stop == null ? "" : ` · Stop ${inr(stop, 2)}`}${target == null ? "" : ` · Target ${inr(target, 2)}`} — not sent anywhere; place it yourself with your broker.`;
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch {}
  };
  const logHref = c ? `/journal?${new URLSearchParams({ log: "1", ticker: c.underlying, contract: c.symbol, lot: String(c.lotSize), side: dir, entry: String(entry), stop: stop == null ? "" : String(stop), target: target == null ? "" : String(target), qty: String(qty) })}` : "/journal";

  if (!underlyings.length) return (
    <p className="text-body-sm text-[var(--muted)]">{mode === "live" && !canSave
      ? <><Link href="/login" className="text-[var(--accent)] hover:underline">Sign in</Link> to see futures and options. Their prices are for your own use only, so they aren&apos;t shown to anyone else.</>
      : "No contracts yet. They load with the morning data run."}</p>
  );

  return (
    <>
      <div className="mb-3 flex flex-wrap gap-2">
        <div className="inline-flex overflow-hidden rounded-md border border-[var(--line)] text-xs font-semibold" role="group" aria-label="Contract type">
          {(["FUT", "CE", "PE"] as const).map((k) => (
            <button key={k} onClick={() => { setKind(k); setErr(null); }} aria-pressed={kind === k} className={`px-4 py-1.5 ${kind === k ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "text-[var(--muted)] hover:bg-[var(--chip)]"}`}>{KIND_NAME[k]}</button>
          ))}
        </div>
        {kind === "FUT" && (
          <div className="inline-flex overflow-hidden rounded-md border border-[var(--line)] text-xs font-semibold" role="group" aria-label="Trade direction">
            {(["LONG", "SHORT"] as const).map((v) => (
              <button key={v} onClick={() => { setSide(v); setErr(null); }} aria-pressed={side === v} className={`px-4 py-1.5 ${side === v ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "text-[var(--muted)] hover:bg-[var(--chip)]"}`}>{v === "LONG" ? "Long" : "Short"}</button>
            ))}
          </div>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-3 xl:grid-cols-4">
        <label className="block text-xs"><span className="text-[var(--muted)]">Share or index</span>
          <select value={under} onChange={(e) => void choose(e.target.value)} className="input mt-1 w-full"><option value="">Choose…</option>{underlyings.map((u) => <option key={u.ticker} value={u.ticker}>{u.name}</option>)}</select></label>
        <label className="block text-xs"><span className="text-[var(--muted)]">Expiry</span>
          <select value={c?.expiry ?? ""} disabled={!c} onChange={(e) => setExpiry(e.target.value)} className="input mt-1 w-full">{expiries.map((e) => <option key={e} value={e}>{dateShort(e)}</option>)}</select></label>
        {kind !== "FUT" && <label className="block text-xs"><span className="text-[var(--muted)]">Strike</span>
          <select value={c?.strike ?? ""} disabled={!c} onChange={(e) => setStrike(e.target.value)} className="input num mt-1 w-full">{strikes.map((s) => <option key={s} value={s}>{num(s, Number.isInteger(s) ? 0 : 2)}</option>)}</select></label>}
        <label className="block text-xs"><span className="text-[var(--muted)]">Lots{c ? ` (${num(c.lotSize, 0)} each)` : ""}</span>
          <input inputMode="numeric" value={c ? lotsText : ""} disabled={!c} onChange={(e) => type({ lots: e.target.value.replace(/\D/g, "") })} className="input num mt-1 w-full" /></label>
        <label className="block text-xs"><span className="text-[var(--muted)]">{kind === "FUT" ? "Entry" : "Entry (premium)"}</span>
          <input inputMode="decimal" value={entryText} disabled={!c} onChange={(e) => type({ entry: digits(e.target.value) })} className="input num mt-1 w-full" /></label>
        <label className="block text-xs"><span className="text-[var(--muted)]">{kind === "FUT" ? "Stop-loss" : "Stop-loss (optional)"}</span>
          <input inputMode="decimal" value={own.stop ?? ""} disabled={!c} onChange={(e) => type({ stop: digits(e.target.value) })} className="input num mt-1 w-full" /></label>
        <label className="block text-xs"><span className="text-[var(--muted)]">Target (optional)</span>
          <input inputMode="decimal" value={own.target ?? ""} disabled={!c} onChange={(e) => type({ target: digits(e.target.value) })} className="input num mt-1 w-full" /></label>
      </div>

      {!under ? <p className="mt-4 text-body-sm text-[var(--muted)]">Choose a share or index to see its contracts.</p>
        : !list ? <p className="mt-4 text-body-sm text-[var(--muted)]">Loading contracts…</p>
        : !c ? <p className="mt-4 text-body-sm text-[var(--muted)]">{err ?? "No priced contracts of this type yet. Prices load while the price bridge runs in market hours."}</p>
        : (<>
          <p className="mt-3 text-caption text-[var(--muted)]"><span className="font-medium text-[var(--foreground)]">{c.symbol}</span> · expires in {days} day{days === 1 ? "" : "s"} · price from {istDateTime(c.at)}</p>
          {problem ? (needsStop
            ? <p className="mt-3 text-body-sm text-[var(--muted)]">Enter a stop-loss {dir === "LONG" ? "below" : "above"} the entry to see what one lot can lose.</p>
            : <p role="alert" className="mt-3 text-caption text-[var(--down)]">{problem}</p>) : (
            <div className="mt-3">
              <div className="grid grid-cols-3 items-end gap-2 rounded-lg bg-[var(--panel2)] px-2 py-4 text-center sm:gap-3 sm:px-4">
                <div><p className="text-caption text-[var(--muted)]">Most lots at your limits</p><p className="num text-lg font-semibold sm:text-2xl">{num(fit, 0)}</p></div>
                <div><p className="text-caption text-[var(--muted)]">{kind === "FUT" ? "Loss if stopped" : "Most you can lose"}</p><p className="num text-lg font-semibold sm:text-2xl down">{inr(loss)}</p></div>
                <div><p className="text-caption text-[var(--muted)]">{kind === "FUT" ? "Margin needed" : "Cost"}</p><p className="num text-lg font-semibold sm:text-2xl">{inr(tied)}</p></div>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1.5 text-body-sm lg:grid-cols-1 xl:grid-cols-2">
                {[["Quantity", num(qty, 0)], ["Contract value", inr(kind === "FUT" ? entry * qty : c.strike! * qty)], ["Charges, in and out", inr(inOut)],
                  kind === "FUT" ? ["Break-even move", inr(inOut / qty, 2)] : ["Break-even at expiry", inr(breakEvenAtExpiry({ kind, strike: c.strike!, entry, qty }), 2)], ["Your loss limit", inr(riskLimit(guard))], ["Your size limit", inr(sizeLimit(guard))]].map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-2 border-b border-[var(--line)] py-1"><dt className="text-[var(--muted)]">{k}</dt><dd className="num">{v}</dd></div>
                ))}
              </dl>
              {fit < 1 && <p className="mt-2 text-xs text-[var(--warn)]">No lot fits your limits. {oneLot! > riskLimit(guard)
                ? `One lot can lose ${inr(oneLot)}; your limit is ${inr(riskLimit(guard))}.`
                : tiedOne == null ? "The margin for this contract isn't known yet." : `One lot ties up ${inr(tiedOne)}; your limit is ${inr(sizeLimit(guard))}.`} You can still paper trade it.</p>}
              {fit >= 1 && lots > fit && <p className="mt-2 text-xs text-[var(--warn)]">{lots} lots is over your limits; {fit} fit{fit === 1 ? "s" : ""}.</p>}
              {kind === "FUT" && <p className="mt-2 text-caption text-[var(--muted)]">A fast move can skip past a stop, so a future can lose more than this.</p>}
              <div className="mt-3 flex flex-wrap gap-2">
                <button className="btn btn-primary" disabled={busy} onClick={() => void paper()}>{busy ? "Saving…" : "Paper trade it"}</button>
                <button className="btn" aria-expanded={review === c.symbol} onClick={() => setReview(review === c.symbol ? "" : c.symbol)}>Review order</button>
                <Link href={logHref} className="btn">Log this trade</Link>
                <button className="btn" onClick={() => void copy()}>{copied ? "Copied" : "Copy order details"}</button>
              </div>
              {review === c.symbol && <OrderReview desk={desk} onClose={() => setReview("")} margin={tied} bid={c.bid} ask={c.ask}
                order={{ ticker: c.underlying.startsWith("^") || c.underlying.endsWith(".NS") ? c.underlying : `${c.underlying}.NS`, contract: c.symbol, side: dir, qty, lotSize: c.lotSize, price: entry, stop, target }} />}
            </div>
          )}
          {err && <p role="alert" className="mt-2 text-caption down">{err}</p>}
        </>)}
    </>
  );
}
