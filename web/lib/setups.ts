/** LIVE mappings for the Desk's setups and market trend (dry run 2026-12-11). Pure, so they are unit-tested. */
import type { Market, Signal } from "./model";

export type SetupRow = {
  ticker: string; setup: string; status: string; close: number | null; trigger: number | null; needs_pct: number | null;
  stop: number | null; target: number | null; note: string | null; market: string; as_of: string; name: string | null;
};

/** A v_setups row as a signal. A setup that has not triggered has no stop or target yet: the worker sets them
 *  only when it triggers, so they stay empty here rather than reading as ₹0. */
export function setupToSignal(s: SetupRow, currency: string): Signal {
  const triggered = s.status === "triggered";
  const entry = s.trigger ?? s.close ?? 0;
  const stop = triggered ? s.stop : null, target = triggered ? s.target : null;
  const rr = stop != null && target != null && entry > stop ? (target - entry) / (entry - stop) : null;
  const near = !triggered && s.needs_pct != null ? `Triggers on a close at ${s.needs_pct.toFixed(1)}% above the last close.` : null;
  return {
    id: `${s.ticker}-${s.setup}`, ticker: s.ticker, name: s.name ?? s.ticker, market: (s.market === "US" ? "US" : "IN") as Market,
    horizon: "Swing", side: "BUY", strategy: s.setup === "breakout" ? "55-day breakout" : "Pullback to 20-day avg",
    entry, stop, target, rr, confidence: triggered ? 70 : 55,
    status: triggered ? "Pending" : "Near trigger", createdAt: s.as_of, currency,
    rationale: [near, s.note ?? "Rule-based setup from the Desk engine"].filter((x): x is string => !!x),
  };
}

/** The Signals page's first status filter: Pending when anything is pending, else Near trigger when something is
 *  close, else Pending. Before the open there is often nothing pending but several near triggers (dry run 2026-12-11). */
export function defaultStatus(signals: Pick<Signal, "status">[]): Signal["status"] {
  if (signals.some((s) => s.status === "Pending")) return "Pending";
  return signals.some((s) => s.status === "Near trigger") ? "Near trigger" : "Pending";
}

/** One line on where new longs are allowed, naming the markets on each side of their 200-day average. */
export function regimeLine(regimes: { market: string; state: string }[]): string {
  const above = regimes.filter((r) => r.state.startsWith("Above")).map((r) => r.market);
  const below = regimes.filter((r) => !r.state.startsWith("Above")).map((r) => r.market);
  if (!below.length) return "All markets are above their 200-day average. New long entries are allowed under the Desk rules.";
  if (!above.length) return "Every market is below its 200-day average. No new longs. Manage exits only.";
  return `New longs allowed: ${above.join(", ")}. No new longs, manage exits only: ${below.join(", ")}.`;
}

/** Percentage move over the last n sessions, or null without n + 1 closes. */
export function retOver(closes: number[], n: number): number | null {
  return closes.length > n ? (closes[closes.length - 1] / closes[closes.length - 1 - n] - 1) * 100 : null;
}
