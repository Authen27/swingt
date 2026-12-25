"use client";

import { useState } from "react";
import { useNow } from "@/lib/browser-store";
import { istToday } from "@/lib/dates";
import { money, num } from "@/lib/format";
import { orderChecks, orderCostInOut, orderLoss, orderName, orderProblem, orderTied, type OrderInput } from "@/lib/orders";
import { parseContract } from "@/lib/fno";
import { toast } from "@/lib/toast";
import type { Desk } from "./useOrderDesk";

/** What will be asked for, which limits it passes, and the button that asks. It can't approve: that happens on the phone. */
export default function OrderReview({ order: o, desk, margin = null, bid = null, ask = null, onClose, children }: {
  order: OrderInput; desk: Desk; margin?: number | null; bid?: number | null; ask?: number | null; onClose: () => void; children?: React.ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const now = new Date(useNow(10_000));
  const { service } = desk, inr = (v: number | null, d = 0) => money(v, "INR", d);
  const problem = orderProblem(o, istToday(now));
  const checks = !problem && service?.limits ? orderChecks(o, { limits: service.limits, orders: desk.orders, stopped: service.stopped, now, margin, bid, ask, anyHours: desk.demo }) : [];
  const why = !desk.canSend ? "Sign in to send orders for approval." : !desk.loaded ? "Looking for the order service…" : !service ? "The order service isn't set up yet."
    : !service.online ? "The order service isn't running, so nothing can be sent." : !service.limits ? "The order service hasn't shared its limits yet."
    : problem ?? (checks.some((c) => !c.ok) ? "It's over a limit, so it can't be sent. Limits are changed on the order server, not here." : null);
  const kind = o.contract ? parseContract(o.contract)?.kind : null;
  const send = async () => {
    setBusy(true); setErr(null);
    const r = await desk.send(o).catch(() => ({ ok: false as const, error: "Couldn't reach the server. Try again in a moment." }));
    setBusy(false);
    if (!r.ok) { setErr(r.error); return; }
    toast({ text: `Asked for approval: ${orderName(o)}. Answer on your phone within 2 minutes.`, tone: "ok", ms: 6000 });
    onClose();
  };
  return (
    <section aria-label="Review order" className="mt-3 rounded-lg border border-[var(--line)] p-3">
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-body-sm font-semibold">{o.side === "LONG" ? "Buy" : "Sell short"} {num(o.qty, 0)} {orderName(o)} at {inr(o.price, 2)}</h3>
        <span className="shrink-0 rounded bg-[var(--chip)] px-1.5 py-0.5 text-caption font-semibold text-[var(--warn)]">Test mode</span>
      </div>
      <p className="mt-0.5 text-caption text-[var(--muted)]">Limit order, good for today.{o.stop != null || o.target != null ? ` ${[o.stop != null && `Stop ${inr(o.stop, 2)}`, o.target != null && `Target ${inr(o.target, 2)}`].filter(Boolean).join(" · ")}: used for the limits, not sent in test mode.` : ""}</p>
      {children}
      {!problem && (
        <dl className="mt-2 grid grid-cols-1 gap-x-6 text-body-sm sm:grid-cols-3">
          {[[kind === "CE" || kind === "PE" ? "Most you can lose" : "Loss if stopped", inr(orderLoss(o))], [kind === "FUT" ? "Margin" : "Cost", inr(orderTied(o, margin))], [kind ? "Charges, in and out" : "Charges and slippage", inr(orderCostInOut(o))]].map(([k, v]) => (
            <div key={k} className="flex justify-between gap-2 border-b border-[var(--line)] py-1"><dt className="text-[var(--muted)]">{k}</dt><dd className="num">{v}</dd></div>
          ))}
        </dl>
      )}
      {checks.length > 0 && (
        <ul aria-label="Limits" className="mt-2 grid gap-x-6 gap-y-1 text-caption sm:grid-cols-2">
          {checks.map((c) => <li key={c.name} className="flex gap-1.5"><span className={`w-9 shrink-0 font-semibold ${c.ok ? "up" : "down"}`}>{c.ok ? "OK" : "Over"}</span><span><span className="font-medium">{c.name}:</span> <span className="text-[var(--muted)]">{c.text}</span></span></li>)}
        </ul>
      )}
      <p className="mt-2 text-caption text-[var(--muted)]">{desk.demo ? "DEMO: the service and the phone are simulated in this browser, and market hours are ignored." : "The order service checks it again with live prices, your open positions and today's result, then asks on your phone."}</p>
      {why && <p className={`mt-2 text-caption ${checks.some((c) => !c.ok) || problem ? "text-[var(--down)]" : "text-[var(--warn)]"}`}>{why}</p>}
      {err && <p role="alert" className="mt-2 text-caption down">{err}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <button className="btn btn-primary" disabled={busy || why != null} onClick={() => void send()}>{busy ? "Asking…" : "Send for approval"}</button>
        <button className="btn" onClick={onClose}>Close review</button>
      </div>
    </section>
  );
}
