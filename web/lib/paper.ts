import { z } from "zod";
import type { Codec } from "./browser-store";
import type { Guard } from "./guard";
import { istToday } from "./dates";
import { outcome } from "./journal";

/** Paper trades (plan step 12.4): simulated buys the owner opens and exits. Never sent to a broker (guardrail 7), and
 *  kept apart from the Journal's real trades. Signed in on LIVE they are saved to the account; otherwise in the browser. */

export const PAPER_SOURCES = ["Intraday scan", "BTST scan", "Swing scan", "Manual"] as const;
export type PaperSource = (typeof PAPER_SOURCES)[number];

const price = z.number().finite().positive();
const fields = {
  ticker: z.string().trim().toUpperCase().regex(/^[A-Z0-9.&^=-]{1,20}$/),
  name: z.string().max(120),
  currency: z.enum(["INR", "USD"]),
  source: z.enum(PAPER_SOURCES),
  entry: price,
  qty: z.number().finite().positive().max(1e9),
  stop: price,
  target: price.nullable(),
};
export const PaperBuySchema = z.object(fields);
export type PaperBuy = z.infer<typeof PaperBuySchema>;

export const PaperExitSchema = z.object({ id: z.number().int().positive(), exit: price, reason: z.string().max(120) });

export const PaperTradeSchema = z.object({
  ...fields,
  id: z.string().min(1).max(60),
  entryAt: z.iso.datetime({ offset: true }),
  exitAt: z.iso.datetime({ offset: true }).nullable(),
  exit: price.nullable(),
  exitReason: z.string().max(120),
  /** Rupees per unit of `currency` at the exit. */
  exitFx: price.nullable(),
});
export type PaperTrade = z.infer<typeof PaperTradeSchema>;

/** The first thing wrong with a paper buy, in plain words, or null. Used by the form and again by the server. */
export function paperProblem(t: PaperBuy): string | null {
  const r = PaperBuySchema.safeParse(t);
  if (!r.success) {
    const what: Record<string, string> = {
      ticker: "Pick a symbol from the list.", currency: "Paper trades support rupee and dollar prices only.",
      entry: "There is no price for this symbol yet.", qty: "Enter the quantity.", stop: "Enter the stop.", target: "The target must be a positive price.",
    };
    return what[String(r.error.issues[0]?.path[0] ?? "")] ?? "Check the trade details.";
  }
  if (t.stop >= t.entry) return "The stop must be below the entry price.";
  if (t.target != null && t.target <= t.entry) return "The target must be above the entry price.";
  return null;
}

/** Most units the Trade page's limits allow: the risk per trade over the stop distance, capped by the largest position.
 *  Whole units, or four decimals when one unit is already too large (crypto). */
export function paperQty(entry: number, stop: number, g: Guard, fx: number): number {
  const per = entry - stop;
  if (!(entry > 0 && stop > 0 && per > 0 && fx > 0)) return 0;
  const q = Math.min((g.capital * g.riskPct) / 100 / (per * fx), (g.capital * g.maxPosPct) / 100 / (entry * fx));
  return q >= 1 ? Math.floor(q) : Math.floor(q * 1e4) / 1e4;
}

/** Where an open paper trade stands at the last price. It states a level that was reached; the owner decides the exit. */
export function paperStatus(t: Pick<PaperTrade, "stop" | "target">, last: number): "Hold" | "Exit on stop" | "Exit at target" {
  if (last <= t.stop) return "Exit on stop";
  return t.target != null && last >= t.target ? "Exit at target" : "Hold";
}

export const paperResult = (t: PaperTrade, at: number) => outcome({ side: "LONG", entry: t.entry, at, qty: t.qty, stop: t.stop });

/** Results of exited paper trades. P&L is in rupees at the rate stored with each exit. */
export function paperStats(closed: PaperTrade[]): { n: number; winPct: number; avgR: number; netInr: number } | null {
  const done = closed.filter((t) => t.exit != null);
  if (!done.length) return null;
  const r = done.map((t) => ({ ...paperResult(t, t.exit!), fx: t.exitFx ?? 1 }));
  return {
    n: done.length, winPct: (r.filter((x) => x.pnl > 0).length / done.length) * 100,
    avgR: r.reduce((a, x) => a + x.r, 0) / done.length, netInr: r.reduce((a, x) => a + x.pnl * x.fx, 0),
  };
}

/** Day of the 30-day paper track record: calendar days (IST) since the first paper buy, counting it. 0 before any. */
export function paperDay(trades: Pick<PaperTrade, "entryAt">[], today: string): number {
  if (!trades.length) return 0;
  const first = trades.map((t) => istToday(new Date(t.entryAt))).sort()[0];
  return Math.max(1, Math.round((Date.parse(today) - Date.parse(first)) / 864e5) + 1);
}

/** Paper trades kept in this browser. Entries that don't fit are dropped, so one bad row can't hide the rest. */
export const PAPER_LIST: Codec<PaperTrade[]> = {
  parse: (raw) => {
    try {
      const v: unknown = JSON.parse(raw);
      return Array.isArray(v) ? v.flatMap((x) => { const r = PaperTradeSchema.safeParse(x); return r.success ? [r.data] : []; }) : undefined;
    } catch { return undefined; }
  },
  stringify: (v) => JSON.stringify(v),
};

export type PaperRow = {
  id: number; ticker: string; name: string; currency: string; source: string; entry_at: string; entry: number; qty: number; stop: number;
  target: number | null; exit_at: string | null; exit_price: number | null; exit_reason: string; exit_fx: number | null;
};

export const rowToPaper = (r: PaperRow): PaperTrade => ({
  id: `S${r.id}`, ticker: r.ticker, name: r.name, currency: r.currency as PaperTrade["currency"], source: r.source as PaperSource,
  entryAt: r.entry_at, entry: r.entry, qty: r.qty, stop: r.stop, target: r.target,
  exitAt: r.exit_at, exit: r.exit_price, exitReason: r.exit_reason, exitFx: r.exit_fx,
});
