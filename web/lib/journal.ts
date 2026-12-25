import { z } from "zod";
import type { Market, Position, Trade } from "./model";
import { contractProblem, contractResult, EXPIRED, parseContract, type Side } from "./fno";

/** Trades the owner placed with their broker and logs in the Journal (plan step 12.2b). swingT never places
 *  orders (guardrail 7): these rules only check and describe what the owner already did. */

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-10.");
const price = z.number().finite().positive();

export const TradeInputSchema = z.object({
  ticker: z.string().trim().min(1).max(20).regex(/^[A-Za-z0-9.&^-]+$/),
  market: z.enum(["IN", "US"]),
  side: z.enum(["LONG", "SHORT"]),
  strategy: z.string().trim().min(1).max(60),
  entryDate: day,
  entry: price,
  qty: z.number().finite().positive().max(1e9),
  /** Only a bought option can go without one: its cost is the most it can lose. */
  stop: price.nullable(),
  target: price.nullable(),
  exitPrice: z.number().finite().nonnegative().nullable(),
  exitDate: day.nullable(),
  notes: z.string().max(500),
  tags: z.array(z.string().trim().min(1).max(24)).max(10),
  /** A futures or options contract, named as Upstox shows it; `ticker` is then its underlying share or index. */
  contract: z.string().max(40).nullish(),
  lotSize: z.number().int().positive().nullish(),
  /** The contract ran to expiry instead of being sold, so expiry charges apply. */
  settled: z.boolean().optional(),
});
export type TradeInput = z.infer<typeof TradeInputSchema>;

export const CloseInputSchema = z.object({
  id: z.number().int().positive(),
  exitPrice: z.number().finite().nonnegative(),
  exitDate: day,
  reason: z.string().max(120),
});
export type CloseInput = z.infer<typeof CloseInputSchema>;

/** The first thing wrong with a trade, in plain words, or null. Used by the form and again by the server. */
export function tradeProblem(t: TradeInput): string | null {
  const r = TradeInputSchema.safeParse(t);
  if (!r.success) {
    const k = String(r.error.issues[0]?.path[0] ?? "");
    const what: Record<string, string> = {
      ticker: "Enter the symbol, for example RELIANCE.", strategy: "Name the strategy.", entryDate: "Enter the entry date.",
      entry: "Enter the entry price.", qty: "Enter the quantity.", stop: "Enter the initial stop.",
      target: "The target must be a positive price.", exitPrice: "The exit must be a positive price.", exitDate: "Enter the exit date.",
      notes: "Keep notes under 500 characters.", tags: "Use at most 10 short tags.",
    };
    return what[k] ?? "Check the trade details.";
  }
  const long = t.side === "LONG";
  if (t.contract) {
    const problem = contractProblem({ contract: t.contract, side: t.side, entry: t.entry, stop: t.stop, target: t.target, qty: t.qty, lotSize: t.lotSize ?? null }, null);
    if (problem) return problem;
  } else if (t.stop == null) return "Enter the initial stop.";
  else if (long ? t.stop >= t.entry : t.stop <= t.entry) return `For a ${long ? "long" : "short"} trade, the stop must be ${long ? "below" : "above"} the entry.`;
  if (t.exitPrice === 0 && !t.contract) return "The exit must be a positive price.";
  if (t.target != null && (long ? t.target <= t.entry : t.target >= t.entry)) return `For a ${long ? "long" : "short"} trade, the target must be ${long ? "above" : "below"} the entry.`;
  if ((t.exitPrice == null) !== (t.exitDate == null)) return "Give both the exit price and the exit date, or leave both empty for an open trade.";
  if (t.exitDate && t.exitDate < t.entryDate) return "The exit date can't be before the entry date.";
  return null;
}

/** Indian symbols are stored with the NSE suffix so they match live prices (RELIANCE → RELIANCE.NS). */
export function normalizeTicker(ticker: string, market: Market): string {
  const t = ticker.trim().toUpperCase();
  return market === "IN" && !/\.(NS|BO)$/.test(t) ? `${t}.NS` : t;
}

/** Profit, return and R multiple of a trade at a given price (the exit, or the last price while open). */
export function outcome(o: { side: "LONG" | "SHORT"; entry: number; at: number; qty: number; stop: number }) {
  const dir = o.side === "LONG" ? 1 : -1;
  const per = (o.at - o.entry) * dir;
  const risk = Math.abs(o.entry - o.stop);
  return { pnl: per * o.qty, pnlPct: (per / o.entry) * 100, r: risk > 0 ? per / risk : 0 };
}

/** A trade's result at a price. Shares: before charges. Contracts: after Upstox's charges, with `settled` when it ran to expiry. */
export function tradeResult(t: { contract?: string | null; side: Side; entry: number; qty: number; stop: number | null }, at: number, settled = false) {
  const c = t.contract ? parseContract(t.contract) : null;
  if (c) return contractResult({ kind: c.kind, side: t.side, entry: t.entry, stop: t.stop, qty: t.qty, at, settled });
  return { ...outcome({ side: t.side, entry: t.entry, at, qty: t.qty, stop: t.stop ?? t.entry }), charges: 0 };
}

const daysBetween = (a: string, b: string) => Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 864e5));
export const currencyOf = (m: string) => (m === "US" ? "USD" : "INR");

/** A swing_positions row as the database returns it. */
export type PositionRow = {
  id: number; ticker: string; market: string; setup: string; side: "LONG" | "SHORT"; entry_date: string; entry: number; qty: number;
  contract?: string | null; lot_size?: number | null;
  stop: number | null; initial_stop: number | null; target: number | null; status: "open" | "closed"; exit_date: string | null; exit_price: number | null;
  exit_reason: string | null; fx_to_inr: number; pnl_inr: number | null; r_multiple: number | null; notes: string; tags: string[];
};

/** A closed row → a Journal trade. P&L is in rupees (US trades use the USD/INR rate stored when closed). */
export function rowToTrade(r: PositionRow): Trade {
  const o = tradeResult({ contract: r.contract, side: r.side, entry: r.entry, qty: r.qty, stop: r.initial_stop }, r.exit_price!, r.exit_reason === EXPIRED);
  return {
    id: `S${r.id}`, date: r.exit_date!, ticker: r.ticker, name: r.ticker, market: r.market as Market, strategy: r.setup, side: r.side,
    entry: r.entry, exit: r.exit_price!, qty: r.qty, pnl: r.pnl_inr ?? o.pnl * r.fx_to_inr, pnlPct: o.pnlPct, r: r.r_multiple ?? o.r,
    holdDays: daysBetween(r.entry_date, r.exit_date!), tags: r.tags, notes: r.notes, currency: currencyOf(r.market), contract: r.contract ?? null, lotSize: r.lot_size ?? null, stop: r.initial_stop, settled: r.exit_reason === EXPIRED,
  };
}

/** An open trade as the Journal lists it: where it stands against its stop at the last price. */
export type OpenTrade = {
  id: string; ticker: string; market: Market; side: "LONG" | "SHORT"; strategy: string; entryDate: string; entry: number; qty: number;
  stop: number | null; target: number | null; ltp: number | null; pnl: number | null; pnlPct: number | null; toStopPct: number | null;
  days: number; currency: string; notes: string; tags: string[]; contract?: string | null; lotSize?: number | null;
};

/** How far the last price is from the stop, in percent of the price. Null without a price or a stop. */
export function toStopPct(t: { side: Side; stop: number | null }, ltp: number | null): number | null {
  if (!ltp || t.stop == null) return null;
  return ((t.side === "LONG" ? ltp - t.stop : t.stop - ltp) / ltp) * 100;
}

export function rowToOpen(r: PositionRow, ltp: number | null, today: string): OpenTrade {
  const o = ltp == null ? null : tradeResult(r, ltp);
  return {
    id: `S${r.id}`, ticker: r.ticker, market: r.market as Market, side: r.side, strategy: r.setup, entryDate: r.entry_date, entry: r.entry,
    qty: r.qty, stop: r.stop, target: r.target, ltp, pnl: o?.pnl ?? null, pnlPct: o?.pnlPct ?? null, toStopPct: toStopPct(r, ltp),
    days: daysBetween(r.entry_date, today), currency: currencyOf(r.market), notes: r.notes, tags: r.tags,
    contract: r.contract ?? null, lotSize: r.lot_size ?? null,
  };
}

/** An open share trade with a known price → a Portfolio position (value in rupees). Contracts are left out: a future's
 *  contract value isn't money held, so it would distort every total. They stay in the Journal. */
export function openToPosition(t: OpenTrade, fx: number): Position | null {
  if (t.contract || t.stop == null || t.ltp == null || t.pnl == null || t.pnlPct == null) return null;
  const rate = t.market === "US" ? fx : 1;
  return {
    ticker: t.ticker, name: t.ticker, market: t.market, exchange: t.market === "US" ? "US" : "NSE", qty: t.qty, avg: t.entry, ltp: t.ltp,
    pnl: t.pnl, pnlPct: t.pnlPct, dayPnl: 0, strategy: t.strategy, stop: t.stop, target: t.target, days: t.days,
    currency: t.currency, valueInr: t.ltp * t.qty * rate,
  };
}
