/** Plain-language definitions of the trading terms shown on screen (UX audit F7, plan step 10.5).
 *  Shown as the native `title` tooltip — the project's existing pattern — with a dotted underline,
 *  so every page explains a term with the same words. Owner decision 2026-12-08: hover only for now. */
export const GLOSSARY = {
  r: "R: a trade's result in units of what it risked to the stop. +2R made twice the amount risked; −1R lost exactly that amount.",
  rr: "Reward : risk: how far the target is from the entry, compared with how far the stop is. 2.5 means the target is 2.5 times the stop distance.",
  expectancy: "Expectancy: the average result per closed trade, in R.",
  ltp: "Last price: the most recent traded price.",
  btst: "BTST: buy today, sell tomorrow. A position held overnight and closed in the next session.",
  rsi: "RSI (14): relative strength index over 14 sessions, from 0 to 100. Above 70 is often read as stretched, below 30 as washed out.",
  high52w: "From 52-week high: how far the price is below its highest close of the past year.",
  volX: "Volume vs 20-day average: today's volume divided by the average of the last 20 sessions. 1.5× means 50% above normal.",
  rsVsIndex: "Relative strength vs index: the stock's 3-month return minus its home index's 3-month return.",
  trendTemplate: "Trend template: price above its 50- and 200-day averages, within 25% of its 52-week high, and beating its index.",
  heat: "Portfolio heat: what you would lose if every open position hit its stop, as a share of the portfolio.",
  confidence: "Confidence: how strongly the score supports this signal's side, from 40% to 95%. It comes from the rules and is not a probability of profit.",
  score: "Score: trend, momentum and quality combined, 0 to 100. The label is BUY at 66 and above, SELL at 36 and below, HOLD between.",
  held: "Held: days between entry and exit.",
} as const;

export type Term = keyof typeof GLOSSARY;

/** Props for any element that shows a term: its definition on hover, marked with a dotted underline. */
export function term(k: Term): { title: string; className: string } {
  return { title: GLOSSARY[k], className: "cursor-help underline decoration-dotted decoration-[var(--muted)] underline-offset-2" };
}

/** Horizon names as the owner reads them; the data keeps its own values. */
export const HORIZON_LABEL: Record<string, string> = { Intraday: "Intraday", Swing: "Swing", Longterm: "Long-term" };
