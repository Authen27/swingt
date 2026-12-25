import type { Guard } from "./guard";

/** NSE futures and options (plan step 19.3): contract names, Upstox's charges, sizing in lots and results. Pure rules,
 *  used by the pages and again by the server. Nothing here can place an order (guardrail 7; asking for one is lib/orders.ts), and the Desk's share cost
 *  model (worker costs.py) is separate and unchanged (guardrail 6). */

export type Kind = "FUT" | "CE" | "PE";
export type Side = "LONG" | "SHORT";
export const KIND_NAME: Record<Kind, string> = { FUT: "Future", CE: "Call", PE: "Put" };

/** A contract with its latest stored price, as the pickers list it. */
export type Contract = {
  symbol: string; underlying: string; kind: Kind; strike: number | null; expiry: string; lotSize: number; marginPerLot: number | null;
  ltp: number | null; bid: number | null; ask: number | null; at: string;
};

export type ParsedContract = { symbol: string; name: string; underlying: string; kind: Kind; strike: number | null; expiry: string };

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
export const INDEX_UNDERLYING: Record<string, string> = { NIFTY: "^NSEI", BANKNIFTY: "^NSEBANK" };

/** "RELIANCE 1300 CE 25 JAN 27" or "NIFTY FUT 29 DEC 26" → its parts, or null. The name alone describes a contract, so a
 *  saved trade stays readable after the exchange drops the contract. */
export function parseContract(symbol: string): ParsedContract | null {
  const m = /^([A-Z0-9&-]{1,20}) (?:(FUT)|(\d{1,7}(?:\.\d{1,2})?) (CE|PE)) (\d{2}) ([A-Z]{3}) (\d{2})$/.exec(symbol);
  if (!m) return null;
  const month = MONTHS.indexOf(m[6]);
  if (month < 0) return null;
  const expiry = `20${m[7]}-${String(month + 1).padStart(2, "0")}-${m[5]}`;
  const d = new Date(`${expiry}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== expiry) return null;
  return { symbol, name: m[1], underlying: INDEX_UNDERLYING[m[1]] ?? `${m[1]}.NS`, kind: (m[2] ?? m[4]) as Kind, strike: m[3] ? Number(m[3]) : null, expiry };
}

export const contractSymbol = (name: string, kind: Kind, strike: number | null, expiry: string) =>
  `${name} ${kind === "FUT" ? "FUT" : `${strike} ${kind}`} ${expiry.slice(8)} ${MONTHS[Number(expiry.slice(5, 7)) - 1]} ${expiry.slice(2, 4)}`;

// ---------------------------------------------------------------- charges
/** Upstox's NSE F&O rates, in percent of the traded value (the premium for options). Tax rates from 1 April 2026, exchange
 *  charges from 1 March 2026: https://upstox.com/brokerage-charges/. Checked against its calculator on 2026-12-25. */
const RATES = {
  brokerage: 20, futuresBrokeragePct: 0.05, gstPct: 18,
  FUT: { exchange: 0.00183, sellTax: 0.05, stamp: 0.002 },
  OPT: { exchange: 0.03553, sellTax: 0.15, stamp: 0.003, exerciseTax: 0.15 },
};
const paise = (v: number) => Math.round((v + 1e-9) * 100) / 100;

/** Everything Upstox charges for one order, in rupees. */
export function orderCharges(kind: Kind, action: "BUY" | "SELL", price: number, qty: number): number {
  const value = price * qty;
  if (!(value > 0)) return 0;
  const r = kind === "FUT" ? RATES.FUT : RATES.OPT;
  const brokerage = kind === "FUT" ? Math.min(RATES.brokerage, paise((value * RATES.futuresBrokeragePct) / 100)) : RATES.brokerage;
  const exchange = paise((value * r.exchange) / 100);
  const gst = paise(((brokerage + exchange) * RATES.gstPct) / 100);
  const tax = action === "SELL" ? paise((value * r.sellTax) / 100) : paise((value * r.stamp) / 100);
  return paise(brokerage + exchange + gst + tax);
}

/** An estimate of what expiry costs: nothing for a worthless option; otherwise brokerage with GST, and the tax. */
function settlementCharges(kind: Kind, side: Side, price: number, qty: number): number {
  if (kind === "FUT") return orderCharges(kind, side === "LONG" ? "SELL" : "BUY", price, qty);
  return price > 0 ? paise(RATES.brokerage * (1 + RATES.gstPct / 100) + (price * qty * RATES.OPT.exerciseTax) / 100) : 0;
}

// ---------------------------------------------------------------- risk and size
type Leg = { kind: Kind; side: Side; entry: number; stop: number | null; qty: number };
const opening = (side: Side) => (side === "LONG" ? "BUY" : "SELL") as "BUY" | "SELL";
const closing = (side: Side) => (side === "LONG" ? "SELL" : "BUY") as "BUY" | "SELL";

/** The most a trade can lose, charges included: a bought option's full cost, or a future's distance to its stop. A stop can
 *  be skipped in a fast move, so a future can lose more. */
export function mostLost(t: Leg): number {
  const open = orderCharges(t.kind, opening(t.side), t.entry, t.qty);
  if (t.kind !== "FUT") return t.entry * t.qty + open;
  const stop = t.stop ?? 0;
  return Math.abs(t.entry - stop) * t.qty + open + orderCharges(t.kind, closing(t.side), stop, t.qty);
}

/** Money a position ties up: the premium for an option, the margin for a future (null when it isn't known yet). */
export function moneyTied(p: { kind: Kind; entry: number; lots: number; lotSize: number; marginPerLot: number | null }): number | null {
  if (p.kind !== "FUT") return p.entry * p.lots * p.lotSize;
  return p.marginPerLot == null ? null : p.marginPerLot * p.lots;
}

export const riskLimit = (g: Guard) => (g.capital * g.riskPct) / 100;
export const sizeLimit = (g: Guard) => (g.capital * g.maxPosPct) / 100;

/** Most lots inside both of the Trade page's limits. 0 when one lot is already too large, or its margin isn't known. */
export function lotsThatFit(p: { kind: Kind; side: Side; entry: number; stop: number | null; lotSize: number; marginPerLot: number | null }, g: Guard): number {
  const fits = (lots: number) => {
    const tied = moneyTied({ ...p, lots });
    return tied != null && tied <= sizeLimit(g) && mostLost({ ...p, qty: lots * p.lotSize }) <= riskLimit(g);
  };
  const one = moneyTied({ ...p, lots: 1 });
  if (!one || !(one > 0)) return 0;
  let lots = Math.floor(sizeLimit(g) / one);
  const perLot = p.kind === "FUT" ? Math.abs(p.entry - (p.stop ?? 0)) * p.lotSize : p.entry * p.lotSize;
  if (perLot > 0) lots = Math.min(lots, Math.floor(riskLimit(g) / perLot));
  while (lots > 0 && !fits(lots)) lots--;
  return Math.max(0, lots);
}

/** Whether a trade already taken can lose more than the loss limit, or an option cost more than the size limit. A future's
 *  margin isn't stored with the trade, so only its loss is checked. */
export const overLimit = (t: Leg, g: Guard) => mostLost(t) > riskLimit(g) || (t.kind !== "FUT" && t.entry * t.qty > sizeLimit(g));

/** The first thing wrong with a contract trade, in plain words, or null. Pass today's date for a new position; null when
 *  recording one that already happened. */
export function contractProblem(t: { contract: string; side: Side; entry: number; stop: number | null; target: number | null; qty: number; lotSize: number | null }, today: string | null): string | null {
  const c = parseContract(t.contract);
  if (!c || !t.lotSize || !(t.lotSize > 0)) return "Pick a contract from the list.";
  if (c.kind !== "FUT" && t.side === "SHORT") return "Selling an option on its own isn't supported. Buy it, or pick the future.";
  if (today && c.expiry <= today) return "This contract expires today or has expired. Pick a later expiry.";
  if (!(t.entry > 0)) return "Enter the entry price.";
  if (!(t.qty > 0) || t.qty % t.lotSize !== 0) return `Use whole lots of ${t.lotSize}.`;
  if (t.stop == null) { if (c.kind === "FUT") return "A future needs a stop."; }
  else if (t.side === "LONG" ? !(t.stop < t.entry) : !(t.stop > t.entry)) return `The stop must be ${t.side === "LONG" ? "below" : "above"} the entry price.`;
  if (t.target != null && (t.side === "LONG" ? !(t.target > t.entry) : !(t.target < t.entry))) return `The target must be ${t.side === "LONG" ? "above" : "below"} the entry price.`;
  return null;
}

// ---------------------------------------------------------------- results and expiry
/** A trade's result at a price, after charges. `settled` when the contract ran to expiry instead of being sold. R is
 *  measured against the most that could be lost; the return against the premium, or a future's contract value. */
export function contractResult(t: Leg & { at: number; settled: boolean }): { pnl: number; pnlPct: number; r: number; charges: number } {
  const charges = orderCharges(t.kind, opening(t.side), t.entry, t.qty)
    + (t.settled ? settlementCharges(t.kind, t.side, t.at, t.qty) : orderCharges(t.kind, closing(t.side), t.at, t.qty));
  const pnl = (t.at - t.entry) * (t.side === "LONG" ? 1 : -1) * t.qty - charges;
  return { pnl, pnlPct: (pnl / (t.entry * t.qty)) * 100, r: pnl / mostLost(t), charges };
}

/** The underlying's price at which a bought option, held to expiry, pays back its cost and every charge. */
export function breakEvenAtExpiry(t: { kind: "CE" | "PE"; strike: number; entry: number; qty: number }): number {
  const cost = mostLost({ ...t, side: "LONG", stop: null }) + RATES.brokerage * (1 + RATES.gstPct / 100);
  const value = cost / (t.qty * (1 - RATES.OPT.exerciseTax / 100));
  return t.kind === "CE" ? t.strike + value : t.strike - value;
}

export const daysToExpiry = (expiry: string, today: string) => Math.round((Date.parse(expiry) - Date.parse(today)) / 864e5);
export const expired = (expiry: string, today: string) => expiry < today;
/** The reason saved with a contract that ran to expiry; results use it to apply expiry charges. */
export const EXPIRED = "Expired";

/** What a contract is worth at expiry when the underlying is at `spot`. */
export function settlementPrice(c: { kind: Kind; strike: number | null }, spot: number): number {
  if (c.kind === "FUT") return spot;
  return paise(Math.max(0, c.kind === "CE" ? spot - c.strike! : c.strike! - spot));
}
