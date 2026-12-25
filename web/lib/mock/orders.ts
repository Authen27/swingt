/** DEMO's order service and phone, kept in this browser only. Pure steps; nothing here can reach a broker or the database. */
import { json, type Codec } from "../browser-store";
import type { Limits, OrderInput, OrderRequest } from "../orders";

/** The same values as worker/order_limits.example.toml (a unit test compares them). */
export const DEMO_LIMITS: Limits = {
  capital: 1_000_000, maxLoss: 10_000, maxPositionPct: 20, maxLots: 1, ordersPerDay: 2, dayLoss: 20_000, openRiskPct: 6,
  priceBandPct: 2, optionPriceBandPct: 5, maxSpreadPct: 3, firstTime: "09:20", lastTime: "15:15", stockExpirySessions: 5,
};
export type DemoDesk = { stopped: boolean; orders: OrderRequest[] };
export const NEW_DESK: DemoDesk = { stopped: false, orders: [] };
export const DEMO_DESK_KEY = "swingt.orders.demo";
export const DEMO_DESK: Codec<DemoDesk> = {
  parse: (raw) => { const v = json<DemoDesk>().parse(raw); return v && Array.isArray(v.orders) ? { stopped: !!v.stopped, orders: v.orders } : undefined; },
  stringify: (v) => JSON.stringify({ ...v, orders: v.orders.slice(0, 20) }),
};

const NONE = { cancels: null, ticker: null, contract: null, side: null, qty: null, lotSize: null, price: null, stop: null, target: null, loss: null, tied: null };
const add = (d: DemoDesk, now: number, fields: Partial<OrderRequest>): DemoDesk => {
  const at = new Date(now).toISOString();
  return { ...d, orders: [{ ...NONE, id: 1 + Math.max(0, ...d.orders.map((o) => o.id)), createdAt: at, statusAt: at, action: "open", status: "asked", reason: "", ...fields }, ...d.orders] };
};
const set = (d: DemoDesk, now: number, id: number, status: OrderRequest["status"], reason: string): DemoDesk =>
  ({ ...d, orders: d.orders.map((o) => (o.id === id ? { ...o, status, reason, statusAt: new Date(now).toISOString() } : o)) });

/** Requests the phone didn't answer within 2 minutes have lapsed. */
export function settle(d: DemoDesk, now: number): DemoDesk {
  const late = d.orders.filter((o) => o.status === "asked" && now - Date.parse(o.createdAt) > 120_000);
  return late.reduce((s, o) => set(s, now, o.id, "lapsed", "Not approved within 2 minutes."), d);
}
export const ask = (d: DemoDesk, o: OrderInput, now: number) => add(settle(d, now), now, o);
export const cancel = (d: DemoDesk, id: number, now: number) => add(settle(d, now), now, { action: "cancel", cancels: id });

export function act(before: DemoDesk, id: number, what: "approve" | "reject", now: number): DemoDesk {
  const d = settle(before, now), o = d.orders.find((x) => x.id === id);
  if (o?.status !== "asked") return d;
  if (what === "reject") return set(d, now, id, "rejected", "You rejected it on your phone.");
  if (o.action === "cancel") return set(set(d, now, id, "sent", "Cancelled in the simulation."), now, o.cancels!, "cancelled", "You cancelled it.");
  return set(d, now, id, "sent", "Simulated. Nothing left this browser.");
}
export function stop(before: DemoDesk, now: number): DemoDesk {
  const d = { ...settle(before, now), stopped: true };
  return d.orders.filter((o) => o.action === "open").reduce((s, o) => (o.status === "asked" ? set(s, now, o.id, "refused", "New orders were stopped.")
    : o.status === "sent" ? set(s, now, o.id, "cancelled", "Cancelled because new orders were stopped.") : s), d);
}
