import { z } from "zod";
import { contractProblem, mostLost, orderCharges, parseContract, type Side } from "./fno";
import { istToday } from "./dates";
import { money, num } from "./format";

/** Orders the owner asks for on Trade (plan step 19.4): what the site shows and checks. Upstox's test mode only. The site
 *  can ask, watch and stop; the order service checks everything again and only the owner's phone can approve (guardrail 7). */

export const ORDER_STATUS = {
  waiting: "Checking", asked: "Waiting for your phone", sending: "Sending", sent: "Sent, test only", cancelled: "Cancelled",
  refused: "Refused", rejected: "Rejected", lapsed: "Lapsed", unclear: "No clear answer",
} as const;
export type OrderStatus = keyof typeof ORDER_STATUS;
export const UNDER_WAY: readonly OrderStatus[] = ["waiting", "asked", "sending"];
/** Counted as a new order today, whatever happened to it afterwards. */
const COUNTED: readonly OrderStatus[] = ["sending", "sent", "unclear", "cancelled"];

export const OrderInputSchema = z.strictObject({
  ticker: z.string().regex(/^(\^[A-Z]{1,19}|[A-Z0-9.&-]{1,17}\.NS)$/),
  contract: z.string().max(40).refine((s) => parseContract(s) != null).nullable(),
  side: z.enum(["LONG", "SHORT"]),
  qty: z.number().int().positive().max(1_000_000),
  lotSize: z.number().int().positive().max(1_000_000).nullable(),
  price: z.number().positive().max(10_000_000),
  stop: z.number().positive().max(10_000_000).nullable(),
  target: z.number().positive().max(10_000_000).nullable(),
});
export type OrderInput = z.infer<typeof OrderInputSchema>;

export type OrderRequest = {
  id: number; createdAt: string; statusAt: string; action: "open" | "cancel"; cancels: number | null; ticker: string | null; contract: string | null;
  side: Side | null; qty: number | null; lotSize: number | null; price: number | null; stop: number | null; target: number | null;
  status: OrderStatus; reason: string; loss: number | null; tied: number | null;
};
export type OrderRow = {
  id: number; created_at: string; status_at: string; action: string; cancels: number | null; ticker: string | null; contract: string | null; side: string | null;
  qty: number | null; lot_size: number | null; price: number | null; stop: number | null; target: number | null; status: string; reason: string; loss: number | null; tied: number | null;
};
export const ORDER_COLUMNS = "id,created_at,status_at,action,cancels,ticker,contract,side,qty,lot_size,price,stop,target,status,reason,loss,tied";
export const rowToOrder = (r: OrderRow): OrderRequest => ({
  id: r.id, createdAt: r.created_at, statusAt: r.status_at, action: r.action as OrderRequest["action"], cancels: r.cancels, ticker: r.ticker, contract: r.contract, side: r.side as Side | null,
  qty: r.qty, lotSize: r.lot_size, price: r.price, stop: r.stop, target: r.target, status: r.status as OrderStatus, reason: r.reason, loss: r.loss, tied: r.tied,
});
export const orderName = (o: { ticker: string | null; contract: string | null }) => o.contract ?? (o.ticker ?? "").replace(/\.NS$/, "");

// ---------------------------------------------------------------- the service
export type Limits = {
  capital: number; maxLoss: number; maxPositionPct: number; maxLots: number; ordersPerDay: number; dayLoss: number; openRiskPct: number;
  priceBandPct: number; optionPriceBandPct: number; maxSpreadPct: number; firstTime: string; lastTime: string; stockExpirySessions: number;
};
const n = z.number().positive(), hhmm = z.string().regex(/^\d\d:\d\d$/);
const LimitsRow = z.object({
  capital: n, max_loss: n, max_position_pct: n, max_lots: n, orders_per_day: n, day_loss: n, open_risk_pct: n, price_band_pct: n, option_price_band_pct: n,
  max_spread_pct: n, first_time: hhmm, last_time: hhmm, stock_expiry_sessions: n,
});
/** The copy of the limits file the service leaves for the site. Null when it isn't there or can't be read. */
export function limitsFrom(raw: unknown): Limits | null {
  const p = LimitsRow.safeParse(raw);
  if (!p.success) return null;
  const v = p.data;
  return { capital: v.capital, maxLoss: v.max_loss, maxPositionPct: v.max_position_pct, maxLots: v.max_lots, ordersPerDay: v.orders_per_day, dayLoss: v.day_loss, openRiskPct: v.open_risk_pct,
    priceBandPct: v.price_band_pct, optionPriceBandPct: v.option_price_band_pct, maxSpreadPct: v.max_spread_pct, firstTime: v.first_time, lastTime: v.last_time, stockExpirySessions: v.stock_expiry_sessions };
}
export type OrderService = { online: boolean; lastSeen: string | null; stopped: boolean; limits: Limits | null };
/** The service writes a sign of life every 15 seconds. */
export const serviceState = (r: { last_seen: string | null; stopped: boolean; limits: unknown }, now: Date): OrderService =>
  ({ online: r.last_seen != null && now.getTime() - Date.parse(r.last_seen) < 60_000, lastSeen: r.last_seen, stopped: r.stopped, limits: limitsFrom(r.limits) });
/** What Trade shows: the service (null when it was never set up) and the latest requests, newest first. */
export type OrderDesk = { service: OrderService | null; orders: OrderRequest[] };

// ---------------------------------------------------------------- charges and checks
/** One delivery order in rupees, as the worker works it out: the shared cost settings (local/config.yaml) with ₹20 brokerage. */
export function shareCharges(action: "BUY" | "SELL", price: number, qty: number): number {
  const value = price * qty, brokerage = 20, exchange = (value * 0.00297) / 100, sebi = (value * 10) / 1e7;
  return brokerage + (value * 0.1) / 100 + exchange + sebi + (brokerage + exchange + sebi) * 0.18 + (action === "BUY" ? (value * 0.015) / 100 : 15.93) + (value * 0.1) / 100;
}
const kindOf = (o: OrderInput) => (o.contract ? parseContract(o.contract)?.kind ?? null : null);

export function orderCostInOut(o: OrderInput): number {
  const kind = kindOf(o), one = (a: "BUY" | "SELL") => (kind ? orderCharges(kind, a, o.price, o.qty) : shareCharges(a, o.price, o.qty));
  return one("BUY") + one("SELL");
}
/** The most the order can lose, charges included. A fast move can skip past a stop. */
export function orderLoss(o: OrderInput): number {
  const kind = kindOf(o);
  if (kind) return mostLost({ kind, side: o.side, entry: o.price, stop: o.stop, qty: o.qty });
  return (o.price - (o.stop ?? 0)) * o.qty + shareCharges("BUY", o.price, o.qty) + shareCharges("SELL", o.stop ?? 0, o.qty);
}
/** Cost, or margin for a future (null when it isn't known). */
export const orderTied = (o: OrderInput, margin: number | null) => (kindOf(o) === "FUT" ? margin : o.price * o.qty);

/** The first thing wrong with the order itself, or null. */
export function orderProblem(o: OrderInput, today: string): string | null {
  if (o.contract) return contractProblem({ contract: o.contract, side: o.side, entry: o.price, stop: o.stop, target: o.target, qty: o.qty, lotSize: o.lotSize }, today);
  if (o.side !== "LONG") return "Shares can only be bought. To sell short, use a future.";
  if (!Number.isInteger(o.qty) || o.qty < 1) return "Enter a whole number of shares.";
  if (!(o.price > 0)) return "Enter the entry price.";
  if (o.stop == null || !(o.stop < o.price)) return "Shares need a stop below the entry price.";
  if (o.target != null && !(o.target > o.price)) return "The target must be above the entry price.";
  return null;
}

/** Weekdays from today to a date, both included. Holidays aren't known here; the service counts them. */
function weekdaysTo(date: string, today: string): number {
  let count = 0;
  for (let t = Date.parse(today); t <= Date.parse(date); t += 864e5) if (![0, 6].includes(new Date(t).getUTCDay())) count++;
  return count;
}
const IST_CLOCK = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false });

export type OrderCheck = { name: string; ok: boolean; text: string };
export type CheckContext = { limits: Limits; orders: OrderRequest[]; stopped: boolean; now: Date; margin: number | null; bid: number | null; ask: number | null; anyHours?: boolean };

/** The limits the site can check by itself. The service repeats these with live prices and adds the rest. */
export function orderChecks(o: OrderInput, c: CheckContext): OrderCheck[] {
  const inr = (v: number, d = 0) => money(v, "INR", d), l = c.limits, today = istToday(c.now), out: OrderCheck[] = [];
  const add = (name: string, ok: boolean, text: string) => out.push({ name, ok, text });
  const loss = orderLoss(o), tied = orderTied(o, c.margin), most = (l.capital * l.maxPositionPct) / 100;
  const sent = c.orders.filter((r) => r.action === "open" && COUNTED.includes(r.status) && istToday(new Date(r.createdAt)) === today);
  if (c.stopped) add("New orders", false, "stopped; allow them again from your phone");
  add("Most it can lose", loss <= l.maxLoss, `${inr(loss)}, limit ${inr(l.maxLoss)}`);
  add("Size", tied != null && tied <= most, tied == null ? "the margin isn't known yet" : `${inr(tied)}, limit ${inr(most)}`);
  const p = o.contract ? parseContract(o.contract) : null;
  if (p && o.lotSize) {
    const lots = o.qty / o.lotSize, left = weekdaysTo(p.expiry, today), index = p.underlying.startsWith("^");
    add("Lots", Number.isInteger(lots) && lots <= l.maxLots, `${num(lots, 0)}, limit ${num(l.maxLots, 0)}`);
    add("Expiry", p.expiry > today && (index || left > l.stockExpirySessions), index ? "not on expiry day" : `about ${left} trading days left, needs more than ${l.stockExpirySessions}`);
  }
  if (c.bid && c.ask) {
    const mid = (c.bid + c.ask) / 2, band = p && p.kind !== "FUT" ? l.optionPriceBandPct : l.priceBandPct, away = Math.abs(o.price / mid - 1) * 100, gap = ((c.ask - c.bid) / mid) * 100;
    add("Price", away <= band, `${num(away, 1)}% from the last price, limit ${band}%`);
    add("Bid and ask", gap <= l.maxSpreadPct, `${num(gap, 1)}% apart, limit ${l.maxSpreadPct}%`);
  }
  if (!c.anyHours) {
    const at = IST_CLOCK.format(c.now), day = new Date(`${today}T00:00:00Z`).getUTCDay();
    add("Hours", day !== 0 && day !== 6 && at >= l.firstTime && at <= l.lastTime, `${l.firstTime} to ${l.lastTime} IST on trading days`);
  }
  add("Orders today", sent.length < l.ordersPerDay, `${sent.length} sent, limit ${l.ordersPerDay}`);
  add("One at a time", !sent.some((r) => r.status !== "cancelled" && orderName(r) === orderName(o)), `one order a day for ${orderName(o)}`);
  return out;
}
