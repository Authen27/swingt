/** Algos that trade on paper by themselves (plan step 20.3): types, figures and the rules in plain words.
 *  Everything is worked out by the worker (worker/swingt/algo_paper.py) except the simple ratios here. */

/** What an account, all the shares held equally and the Nifty 50 are each worth at a day's close, from ₹5 lakh. */
export type AlgoDay = { d: string; worth: number; held: number; nifty: number };
export type AlgoTrade = {
  symbol: string; name?: string; entry_day: string; entry: number; qty: number; stop?: number; target?: number | null; last?: number;
  exit_day: string | null; exit: number | null; reason: string; pnl: number | null;
};
export type AlgoCheck = { name: string; ok: boolean; value: number; needs: number };
/** The one-year test every algo takes before it trades on paper. Percentages, after costs and tax. */
export type AlgoTest = { from: string; to: string; result: number; held: number; index: number; drawdown: number; trades: number; chance: number; passed: boolean };
export type AlgoTestFull = AlgoTest & { checks: AlgoCheck[]; days: AlgoDay[]; trade_list: AlgoTrade[] };
export type AlgoAccount = { started: string; lastDay: string; days: AlgoDay[]; trades: AlgoTrade[] };
type Base = { key: string; version: number; name: string; family: string; why: string; account: AlgoAccount | null };
export type AlgoSummary = Base & { test: AlgoTest };
export type Algo = Base & { test: AlgoTestFull; rules: AlgoRules };

export const START = 500_000;
const change = (v: number) => (v / START - 1) * 100;

export type AlgoFigures = { result: number; held: number; nifty: number; vsHeld: number; fall: number; open: number; sold: number; won: number };

/** Where an account stands: percentages since it started, and its deepest fall from a peak. */
export function figures(a: AlgoAccount): AlgoFigures {
  const last = a.days.at(-1) ?? { worth: START, held: START, nifty: START };
  let peak = START, fall = 0;
  for (const x of a.days) { peak = Math.max(peak, x.worth); fall = Math.max(fall, (1 - x.worth / peak) * 100); }
  const sold = a.trades.filter((t) => t.exit_day);
  return { result: change(last.worth), held: change(last.held), nifty: change(last.nifty), vsHeld: change(last.worth) - change(last.held), fall,
    open: a.trades.length - sold.length, sold: sold.length, won: sold.filter((t) => (t.pnl ?? 0) > 0).length };
}

const REASONS: Record<string, string> = {
  stop: "Stop", "trailing stop": "Trailing stop", "gap below stop": "Opened below its stop", target: "Target", time: "Held for its longest time",
  rule: "Its sell rule", "still held": "End of the test",
};
export const reasonLabel = (r: string) => REASONS[r] ?? r;

// ---------------------------------------------------------------- the rules in plain words
type Term = string | number | [string, ...unknown[]];
export type AlgoRules = {
  buy: unknown[]; rank: unknown; settings?: Record<string, number>;
  exit: { stop_atr: unknown; target_r?: unknown; trail?: unknown; max_days: unknown; sell?: unknown[] | null };
};

const PRICES: Record<string, string> = { open: "the day's open", high: "the day's high", low: "the day's low", close: "the close", volume: "the day's volume" };
const JOIN: Record<string, string> = { plus: "plus", minus: "minus", times: "times", over: "divided by" };
const days = (n: unknown) => `${n} ${n === 1 ? "day" : "days"}`;

function fill(x: unknown, settings: Record<string, number>): unknown {
  if (typeof x === "string" && x.startsWith("$")) return settings[x.slice(1)] ?? x;
  return Array.isArray(x) ? x.map((y) => fill(y, settings)) : x;
}

function value(t: Term): string {
  if (typeof t === "number") return String(t);
  if (typeof t === "string") return PRICES[t] ?? t;
  const [op, a, b] = t as [string, Term, Term];
  const of = (x: Term) => (x === "close" ? "" : ` of ${value(x)}`);
  const part = (x: Term) => (Array.isArray(x) && x[0] in JOIN ? `(${value(x)})` : value(x));
  switch (op) {
    case "sma": return `the ${b}-day average${of(a)}`;
    case "ema": return `the ${b}-day average${of(a)} that weighs recent days more`;
    case "highest": return a === "high" ? `the highest price of the last ${days(b)}` : `the highest value${of(a) || " of the close"} in the last ${days(b)}`;
    case "lowest": return a === "low" ? `the lowest price of the last ${days(b)}` : `the lowest value${of(a) || " of the close"} in the last ${days(b)}`;
    case "ago": return `${value(a)}, as it was ${days(b)} earlier`;
    case "change": return `the change in ${value(a)} over ${days(b)} (%)`;
    case "spread": return `how widely ${value(a)} moved over ${days(b)}`;
    case "rank_in": return `where ${value(a)} ranks among its last ${days(b)} (100 is the highest)`;
    case "rsi": return `RSI (${a})`;
    case "atr": return `the usual daily range (${days(a)})`;
    case "strength": return `the share's return beyond the Nifty over ${days(a)} (%)`;
    case "place": return `the share's rank among all shares by ${value(a).replace("the share's ", "its ").replace(" (%)", "")} (100 is the highest)`;
    case "index": return `the Nifty's figure for ${value(a)}`;
    case "at_low": return `${value(a)} on the day of the lowest price of the ${days(b)} before`;
    case "volume_level": return `the price at which most volume of the last ${days(a)} traded`;
    default: return op in JOIN ? `${part(a)} ${JOIN[op]} ${part(b)}` : op;
  }
}

function condition(c: unknown): string {
  const [op, a, b] = c as [string, Term, Term];
  if (op === "within") return `at some point in the last ${days(a)}: ${condition(b)}`;
  if (op === "not") return `not true: ${condition(a)}`;
  const verb = { ">": "is above", "<": "is below", crosses_above: "rises above", crosses_below: "falls below" }[op] ?? op;
  return `${value(a)} ${verb} ${value(b)}`;
}

const sentence = (s: string) => `${s.replace(/[a-z]/i, (c) => c.toUpperCase())}.`;

/** The exact rules, one sentence each. */
export function ruleWords(r: AlgoRules): { buy: string[]; sell: string[]; first: string } {
  const f = (x: unknown) => fill(x, r.settings ?? {});
  const e = r.exit, stop = f(e.stop_atr), sell = (f(e.sell ?? []) as unknown[]).map(condition);
  return {
    buy: (f(r.buy) as unknown[]).map((c) => sentence(condition(c))),
    sell: [
      `Stop: ${stop} times the usual daily range below the buying price.`,
      ...(e.target_r != null ? [`Target: ${f(e.target_r)} times the amount risked.`] : []),
      ...(e.trail != null ? [`Trailing stop: once the price is up by the amount risked, the stop follows ${value(f(e.trail) as Term)}, and never moves down.`] : []),
      ...(sell.length ? [`At the next open when ${sell.join(", and ")}.`] : []),
      `After ${days(f(e.max_days))} at the latest.`,
    ],
    first: sentence(`when more shares qualify than fit, the highest first by ${value(f(r.rank) as Term)}`),
  };
}

/** One check of the one-year test, as shown: what it measured and what it needed. */
export function checkWords(c: AlgoCheck): { value: string; needs: string } {
  const p = (v: number, d = 1) => `${v.toFixed(d)}%`;
  if (c.name === "Enough trades") return { value: String(c.value), needs: `At least ${c.needs}` };
  if (c.name === "Not explained by luck") return { value: `${p(c.value * 100, c.value < 0.01 ? 1 : 0)} of random runs`, needs: `At most ${p(c.needs * 100)}` };
  if (c.name === "Fall from its peak") return { value: p(c.value), needs: `At most ${p(c.needs, 0)}` };
  return { value: p(c.value), needs: `More than ${p(c.needs)}` };
}
