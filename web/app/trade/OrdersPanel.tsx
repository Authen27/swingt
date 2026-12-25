"use client";

import Link from "next/link";
import { useState } from "react";
import { Panel } from "@/components/kit";
import { istToday } from "@/lib/dates";
import { istDateTime, money, num } from "@/lib/format";
import { ORDER_STATUS, orderName, UNDER_WAY, type OrderRequest } from "@/lib/orders";
import { toast } from "@/lib/toast";
import type { Desk } from "./useOrderDesk";

const inr = (v: number | null, d = 0) => money(v, "INR", d);
const tone = (o: OrderRequest) => o.status === "sent" ? "bg-[var(--up-soft)] text-[var(--up)]" : o.status === "refused" || o.status === "unclear" ? "bg-[var(--down-soft)] text-[var(--down)]"
  : UNDER_WAY.includes(o.status) ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "bg-[var(--chip)] text-[var(--muted)]";
const what = (o: OrderRequest) => `${o.side === "SHORT" ? "Sell short" : "Buy"} ${num(o.qty, 0)} ${orderName(o)} at ${inr(o.price, 2)}`;

/** The requests, how each one ended, and the switch that stops new ones. In DEMO, the phone too. */
export default function OrdersPanel({ desk }: { desk: Desk }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const { service: s, orders } = desk;
  const [today] = useState(() => istToday());
  const run = async (job: () => ReturnType<Desk["stop"]>, done: string) => {
    setBusy(true); setErr(null);
    const r = await job().catch(() => ({ ok: false as const, error: "Couldn't reach the server. Try again in a moment." }));
    setBusy(false);
    if (r.ok) toast({ text: done, tone: "ok", ms: 6000 }); else setErr(r.error);
  };
  const cancelling = new Set(orders.filter((o) => o.action === "cancel" && UNDER_WAY.includes(o.status)).map((o) => o.cancels));
  const waiting = orders.filter((o) => o.status === "asked");
  return (
    <Panel title="Orders · test mode" className="lg:col-span-5" right={s && desk.canSend ? (s.stopped
      ? <span className="text-xs font-semibold text-[var(--down)]">New orders are stopped</span>
      : <button className="btn" disabled={busy} onClick={() => void run(desk.stop, "New orders are stopped. Allow them again from your phone.")}>Stop new orders</button>) : undefined}>
      <p className="text-body-sm">
        {!desk.canSend ? <><Link href="/login" className="text-[var(--accent)] hover:underline">Sign in</Link> to send orders for approval.</>
          : !desk.loaded ? "Looking for the order service…"
          : !s ? "The order service isn't set up yet, so nothing can be sent."
          : !s.online ? <span className="text-[var(--warn)]">The order service is offline, so nothing can be sent.{s.lastSeen ? ` Last seen ${istDateTime(s.lastSeen)}.` : ""}</span>
          : s.stopped ? "Unsent requests were withdrawn and open test orders cancelled. Only your phone can allow new orders again."
          : <>The order service is {desk.demo ? "simulated in this browser" : "running"}. Each order needs your approval on your phone.</>}
      </p>
      {err && <p role="alert" className="mt-2 text-caption down">{err}</p>}
      {desk.phone && (waiting.length > 0 || s?.stopped) && (
        <section aria-label="Simulated phone" className="mt-3 max-w-md rounded-xl border border-[var(--line)] bg-[var(--panel2)] p-3">
          <h3 className="text-caption font-semibold text-[var(--muted)]">Simulated phone</h3>
          {waiting.map((o) => {
            const of = o.action === "cancel" ? orders.find((x) => x.id === o.cancels) : null;
            return (
              <div key={o.id} className="mt-2 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-2.5 text-body-sm">
                <p>{of ? `Cancel order ${of.id}: ${what(of)}` : what(o)}</p>
                <p className="text-caption text-[var(--muted)]">Request {o.id}. Lapses 2 minutes after asking.</p>
                <div className="mt-2 flex gap-2">
                  <button className="btn btn-primary" onClick={() => desk.phone!.act(o.id, "approve")}>Approve request {o.id}</button>
                  <button className="btn" onClick={() => desk.phone!.act(o.id, "reject")}>Reject request {o.id}</button>
                </div>
              </div>
            );
          })}
          {s?.stopped && <button className="btn mt-2" onClick={desk.phone.resume}>Allow new orders</button>}
        </section>
      )}
      {orders.length > 0 && (
        <ul aria-label="Order requests" aria-live="polite" className="mt-3 divide-y divide-[var(--line)] border-t border-[var(--line)]">
          {orders.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-body-sm">
              <span className={`rounded px-1.5 py-0.5 text-caption font-semibold ${tone(o)}`}>{o.action === "cancel" && o.status === "sent" ? "Done" : ORDER_STATUS[o.status]}</span>
              <span className="font-medium">{o.id}. {o.action === "cancel" ? `Cancel order ${o.cancels}` : what(o)}</span>
              <span className="min-w-0 basis-full text-caption text-[var(--muted)] sm:basis-auto sm:flex-1">{istDateTime(o.statusAt)}{o.reason ? ` · ${o.reason}` : ""}</span>
              {o.action === "open" && o.status === "sent" && istToday(new Date(o.createdAt)) === today && (
                <button className="btn" disabled={busy || cancelling.has(o.id) || !s?.online} onClick={() => void run(() => desk.cancel(o.id), `Asked to cancel order ${o.id}. Answer on your phone.`)}>{cancelling.has(o.id) ? "Waiting for your phone" : `Cancel order ${o.id}`}</button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
