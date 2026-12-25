"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { money, num } from "@/lib/format";
import { Panel } from "@/components/kit";
import AskButton from "@/components/AskButton";
import { PageContext } from "@/components/shell/ShellContext";
import { useStored } from "@/lib/browser-store";
import { GUARD, GUARD_DEFAULT, GUARD_KEY } from "@/lib/guard";
import { normalizeTicker } from "@/lib/journal";
import type { Mode } from "@/lib/model";
import type { OrderInput } from "@/lib/orders";
import FnoTicket from "./FnoTicket";
import OrderReview from "./OrderReview";
import OrdersPanel from "./OrdersPanel";
import { useOrderDesk } from "./useOrderDesk";

export default function TradeClient({ init, underlyings, mode, canSave }: {
  init: { ticker?: string; entry?: string; stop?: string; fno?: boolean }; underlyings: { ticker: string; name: string }[]; mode: Mode; canSave: boolean;
}) {
  const [fno, setFno] = useState(init.fno ?? false);
  const [g, save] = useStored(GUARD_KEY, GUARD_DEFAULT, GUARD);
  const [edit, setEdit] = useState(false);
  const [side, setSide] = useState<"LONG" | "SHORT">("LONG");
  const [copied, setCopied] = useState(false);
  const [ticker, setTicker] = useState(init.ticker ?? "");
  const [entry, setEntry] = useState(init.entry ?? "");
  const [stop, setStop] = useState(init.stop ?? "");
  const [rr, setRr] = useState("2.5");
  const desk = useOrderDesk(mode, canSave);
  const [review, setReview] = useState(false);
  const [typedQty, setTypedQty] = useState<{ ticker: string; qty: string } | null>(null); // belongs to one symbol

  const r = useMemo(() => {
    const e = Number(entry), s = Number(stop), k = Number(rr) || 2.5;
    if (!(e > 0 && s > 0) || e === s || (side === "LONG" ? s > e : s < e)) return null;
    const per = Math.abs(e - s), riskAmt = g.capital * g.riskPct / 100;
    const byRisk = Math.floor(riskAmt / per), byCap = Math.floor(g.capital * g.maxPosPct / 100 / e);
    const qty = Math.max(0, Math.min(byRisk, byCap));
    return { qty, byRisk, byCap, per, risk: qty * per, value: qty * e, pct: qty * e / g.capital * 100, target: side === "LONG" ? e + per * k : e - per * k, stopPct: per / e * 100, k };
  }, [entry, stop, rr, side, g]);

  // A stop on the wrong side of the entry gets its own message, not the general hint.
  const e = Number(entry), s = Number(stop);
  const stopError = e > 0 && s > 0 && (side === "LONG" ? s >= e : s <= e)
    ? `For a ${side === "LONG" ? "long" : "short"} trade, the stop must be ${side === "LONG" ? "below" : "above"} the entry (${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(e)}).`
    : null;
  const details = r ? `${side === "LONG" ? "Long" : "Short"} ${ticker || "symbol"} · Qty ${r.qty} · Entry ${money(e, g.currency)} · Stop ${money(s, g.currency)} · Target ${money(r.target, g.currency)} — not sent anywhere; place it yourself with your broker.` : "";
  const copy = async () => { try { await navigator.clipboard.writeText(details); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch {} };
  const logHref = r ? `/journal?${new URLSearchParams({ log: "1", ticker, entry, stop, qty: String(r.qty) })}` : "/journal";
  const orderQty = typedQty?.ticker === ticker ? typedQty.qty : r ? String(r.qty) : "";
  const order: OrderInput | null = r && side === "LONG" && ticker ? { ticker: normalizeTicker(ticker, "IN"), contract: null, side: "LONG", qty: Number(orderQty), lotSize: null, price: e, stop: s, target: Math.round(r.target * 100) / 100 } : null;

  const field = (label: string, v: string, set: (s: string) => void, ph = "") => (
    <label className="block text-xs"><span className="text-[var(--muted)]">{label}</span>
      <input inputMode="decimal" value={v} onChange={(e) => set(e.target.value.replace(/[^\d.]/g, ""))} placeholder={ph} className="input num mt-1 w-full" /></label>
  );

  return (
    <>
      <PageContext data={{ page: "trade", ticker: ticker || undefined, entry, stop }} />
      <div className="grid gap-3 lg:grid-cols-5">
        <Panel title="Position sizer" className="lg:col-span-3" right={
          <div className="inline-flex overflow-hidden rounded-md border border-[var(--line)] text-xs font-semibold" role="group" aria-label="What to trade">
            {([[false, "Shares"], [true, "Futures & options"]] as const).map(([v, name]) => (
              <button key={name} onClick={() => setFno(v)} aria-pressed={fno === v}
                className={`px-3 py-1.5 ${fno === v ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "text-[var(--muted)] hover:bg-[var(--chip)]"}`}>{name}</button>
            ))}
          </div>}>
          {fno ? <FnoTicket underlyings={underlyings} guard={g} mode={mode} canSave={canSave} desk={desk} /> : (<>
          {/* A neutral direction switch, written like the header's DEMO/LIVE toggle: this is a calculator, not an order ticket. */}
          <div className="mb-3 inline-flex overflow-hidden rounded-md border border-[var(--line)] text-xs font-semibold" role="group" aria-label="Trade direction">
            {(["LONG", "SHORT"] as const).map((v) => (
              <button key={v} onClick={() => setSide(v)} aria-pressed={side === v}
                className={`px-4 py-1.5 ${side === v ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "text-[var(--muted)] hover:bg-[var(--chip)]"}`}>
                {v === "LONG" ? "Long" : "Short"}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <label className="block text-xs"><span className="text-[var(--muted)]">Symbol</span>
              <input value={ticker} onChange={(e) => setTicker(e.target.value.toUpperCase())} className="input mt-1 w-full" placeholder="e.g. RELIANCE" /></label>
            {field("Entry", entry, setEntry, "e.g. 1450")}
            <div>
              {field("Stop-loss", stop, setStop, side === "LONG" ? "e.g. 1390" : "e.g. 1510")}
              {stopError && <p role="alert" className="mt-1 text-caption text-[var(--down)]">{stopError}</p>}
            </div>
            {field("Reward : risk", rr, setRr, "e.g. 2.5")}
          </div>
          {r ? (
            <div className="mt-4">
              <div className="grid grid-cols-3 gap-3 rounded-lg bg-[var(--panel2)] p-4 text-center">
                <div><p className="text-caption text-[var(--muted)]">Max quantity at your limits</p><p className="num text-2xl font-semibold">{num(r.qty, 0)}</p></div>
                <div><p className="text-caption text-[var(--muted)]">Loss if stopped</p><p className="num text-2xl font-semibold down">{money(r.risk, g.currency, 0)}</p></div>
                <div><p className="text-caption text-[var(--muted)]">Position value</p><p className="num text-2xl font-semibold">{money(r.value, g.currency, 0)}</p></div>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1.5 text-body-sm sm:grid-cols-3">
                {[["Target", money(r.target, g.currency)], ["Stop distance", `${num(r.stopPct, 2)}%`], ["Risk per share", money(r.per, g.currency)],
                  ["Share of capital", `${num(r.pct, 1)}%`], ["Qty by risk", num(r.byRisk, 0)], ["Qty by position cap", num(r.byCap, 0)]].map(([k, v]) => (
                  <div key={k} className="flex justify-between border-b border-[var(--line)] py-1"><dt className="text-[var(--muted)]">{k}</dt><dd className="num">{v}</dd></div>
                ))}
              </dl>
              {r.byCap < r.byRisk && <p className="mt-2 text-xs text-[var(--warn)]">Capped by the {g.maxPosPct}% single-position limit.</p>}
              <div className="mt-3 flex flex-wrap gap-2">
                {order && <button className="btn" aria-expanded={review} onClick={() => { setTypedQty(null); setReview(!review); }}>Review order</button>}
                <Link href={logHref} className="btn">Log this trade</Link>
                <button className="btn" onClick={copy}>{copied ? "Copied" : "Copy order details"}</button>
                {ticker && <AskButton prompt={`Analyze ${ticker}`} agent="risk" label="Sanity-check with Risk Manager" />}
              </div>
              {review && order && (
                <OrderReview order={order} desk={desk} onClose={() => setReview(false)}>
                  <label className="mt-2 block w-36 text-xs"><span className="text-[var(--muted)]">Shares to buy (NSE)</span>
                    <input inputMode="numeric" value={orderQty} onChange={(x) => setTypedQty({ ticker, qty: x.target.value.replace(/\D/g, "") })} className="input num mt-1 w-full" /></label>
                </OrderReview>
              )}
            </div>
          ) : !stopError && <p className="mt-4 text-body-sm text-[var(--muted)]">Enter an entry and a stop-loss {side === "LONG" ? "below" : "above"} it to see the most you can hold within your limits.</p>}
          </>)}
          <p className="mt-4 rounded-md border border-[var(--line)] p-2.5 text-caption text-[var(--muted)]">Orders run in Upstox&apos;s test mode: no real order reaches the exchange, and each test order needs your approval on your phone. Place real trades yourself with your broker (Upstox for NSE/BSE; your US broker for US stocks), then log them in the Journal.</p>
        </Panel>

        <Panel title="Capital & guardrails" className="lg:col-span-2" right={<button className="btn" onClick={() => setEdit(!edit)}>{edit ? "Done" : "Edit"}</button>}>
          {([["Planning capital", "capital", money(g.capital, g.currency, 0)], ["Risk per trade (%)", "riskPct", `${g.riskPct}%`], ["Max single position (%)", "maxPosPct", `${g.maxPosPct}%`], ["Max portfolio heat (%)", "maxHeatPct", `${g.maxHeatPct}%`]] as const).map(([l, k, v]) => (
            <div key={k} className="flex items-center justify-between border-b border-[var(--line)] py-2 text-body-sm last:border-0">
              <span className="text-[var(--muted)]">{l}</span>
              {edit ? <input aria-label={l} className="input num w-32 text-right" value={g[k]} inputMode="decimal" onChange={(e) => save({ ...g, [k]: Number(e.target.value.replace(/[^\d.]/g, "")) || 0 })} />
                : <span className="num font-medium">{v}</span>}
            </div>
          ))}
          <p className="mt-3 text-caption text-[var(--muted)]">Saved in this browser. Planning capital is the amount you size trades against; it is separate from your current portfolio value. Defaults follow the Desk rules: 1% risk per trade, 20% max position, 6% max heat.</p>
        </Panel>

        <OrdersPanel desk={desk} />
      </div>
    </>
  );
}
