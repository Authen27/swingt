/** DEMO algos: the real rules of a few, with generated trades and results. Same values all day, like the rest of lib/mock. */
import type { Algo, AlgoDay, AlgoRules, AlgoSummary, AlgoTestFull, AlgoTrade } from "../algos";
import { START } from "../algos";
import type { Bar } from "../model";
import { bars, indexBars, stocks } from "./index";

type Sample = { key: string; name: string; family: string; why: string; paper: boolean; hold: number; rules: AlgoRules };
const SAMPLES: Sample[] = [
  { key: "volume_level", name: "Volume-level pullback", family: "Volume", paper: true, hold: 14,
    why: "Buys a share in a rising trend when it falls back to the price where most of its volume of the last 60 days traded, then closes higher and above that price. Many holders paid about that price, so buyers may step in there again.",
    rules: { buy: [["within", 3, ["<", "low", ["times", 1.01, ["volume_level", 60]]]], [">", "close", ["volume_level", 60]], [">", "close", "open"], [">", ["sma", "close", 50], ["sma", "close", 200]]],
      rank: ["strength", 126], exit: { stop_atr: 2.5, trail: ["lowest", "low", 50], max_days: 60 } } },
  { key: "leaders", name: "Relative-strength leaders", family: "Trend", paper: true, hold: 22,
    why: "Buys shares that beat the Nifty by the most over the past months and are above their 50-day average, and sells once they drop to the weaker half. Shares that have led for months have often kept leading for a while.",
    rules: { buy: [[">", ["place", ["strength", 90]], 80], [">", ["strength", 90], 0], [">", "close", ["sma", "close", 50]]],
      rank: ["strength", 90], exit: { stop_atr: 3, max_days: 120, sell: [["<", ["place", ["strength", 90]], 50]] } } },
  { key: "rsi_divergence", name: "RSI divergence", family: "Reversal", paper: true, hold: 11,
    why: "Buys when a share has fallen below its low of the previous month within the last week, but its momentum was stronger at the new low than at the old one. A new low on weaker selling can mean that the fall is running out.",
    rules: { buy: [["<", ["ago", ["lowest", "low", 5], 1], ["ago", ["lowest", "low", 20], 6]], [">", ["at_low", ["rsi", 14], 5], ["ago", ["at_low", ["rsi", 14], 20], 5]]],
      rank: ["minus", ["at_low", ["rsi", 14], 5], ["ago", ["at_low", ["rsi", 14], 20], 5]], exit: { stop_atr: 3, trail: ["sma", "close", 50], max_days: 40 } } },
  { key: "range_low", name: "Range low", family: "Reversal", paper: true, hold: 9,
    why: "Buys a share that is moving sideways when it closes near the bottom of its price range of the last three months. In a sideways market buyers have often returned near the earlier lows, and a stop limits the loss if the range breaks.",
    rules: { buy: [["<", ["over", ["minus", "close", ["lowest", "low", 60]], ["minus", ["highest", "high", 60], ["lowest", "low", 60]]], 0.2]],
      rank: ["strength", 126], exit: { stop_atr: 3, trail: ["sma", "close", 50], max_days: 40 } } },
  { key: "crossover", name: "Average crossover", family: "Trend", paper: false, hold: 18,
    why: "Buys when a share's short average rises above its long one, which can mark the start of a trend.",
    rules: { buy: [["crosses_above", ["sma", "close", 20], ["sma", "close", 50]]], rank: ["strength", 63], exit: { stop_atr: 2.5, trail: ["ema", "close", 20], max_days: 60 } } },
  { key: "breakout_55", name: "55-day breakout", family: "Breakout", paper: false, hold: 12,
    why: "Buys when a share closes above its highest price of the last 55 days on heavy volume.",
    rules: { buy: [[">", "close", ["ago", ["highest", "high", 55], 1]], [">", ["over", "volume", ["sma", "volume", 20]], 1.5]], rank: ["strength", 63], exit: { stop_atr: 2, target_r: 2.5, max_days: 20 } } },
];

const sellReason = (r: AlgoRules, up: boolean) => (r.exit.sell ? "rule" : r.exit.trail ? "trailing stop" : up ? "target" : "stop");

/** An account over the last n sessions: up to five shares at a time, each bought at an open and sold `hold` sessions later. */
function account(s: Sample, n: number, sellAll: boolean): { days: AlgoDay[]; trades: AlgoTrade[] } {
  const list = stocks().filter((x) => x.market === "IN").map((x) => ({ x, b: bars(x.ticker).slice(-n) }));
  const nifty = indexBars("NIFTY 50").slice(-n), dates = list[0].b.map((b) => b.d), seed = s.key.length * 7 + s.hold;
  const own: { t: AlgoTrade; b: Bar[]; from: number; to: number }[] = [];
  for (let slot = 0; slot < 5; slot++) {
    for (let from = 1 + slot * 2, k = 0; from < n - 1; from += s.hold + 3 + slot, k++) {
      const { x, b } = list[(seed + slot * 5 + k * 11) % list.length], to = from + s.hold + (slot % 3), done = sellAll ? Math.min(to, n - 1) : to;
      if (own.some((o) => o.b === b && o.to >= from)) continue;
      const entry = b[from].open, qty = Math.floor(80_000 / entry) || 1, sold = done < n ? b[done].close : null;
      own.push({ b, from, to: done, t: { symbol: x.ticker, name: x.name, entry_day: dates[from], entry, qty, stop: entry * 0.93, target: null, last: b[n - 1].close,
        exit_day: sold ? dates[done] : null, exit: sold, reason: !sold ? "" : done !== to ? "still held" : sellReason(s.rules, sold > entry), pnl: sold ? (sold - entry) * qty - 180 : null } });
    }
  }
  const days = dates.map((d, i) => ({
    d, worth: START + own.reduce((a, o) => a + (i < o.from ? 0 : o.t.pnl != null && i >= o.to ? o.t.pnl : (o.b[i].close - o.t.entry) * o.t.qty), 0),
    held: i ? list.reduce((a, l) => a + (START / list.length) * (l.b[i].close / l.b[1].open), 0) : START, nifty: i ? START * (nifty[i].close / nifty[1].open) : START,
  }));
  return { days, trades: own.map((o) => o.t).sort((a, b) => b.entry_day.localeCompare(a.entry_day)) };
}

function build(s: Sample): Algo {
  const year = account(s, 245, true), end = year.days.at(-1)!, pc = (v: number) => (v / START - 1) * 100;
  let peak = START, drawdown = 0;
  for (const x of year.days) { peak = Math.max(peak, x.worth); drawdown = Math.max(drawdown, (1 - x.worth / peak) * 100); }
  const t = { result: pc(end.worth), held: pc(end.held), index: pc(end.nifty), drawdown, trades: year.trades.length, chance: 0.12 + (s.hold % 7) / 10 };
  const checks = [
    { name: "Enough trades", ok: t.trades >= 30, value: t.trades, needs: 30 }, { name: "Beats holding the same shares", ok: t.result > t.held, value: t.result, needs: t.held },
    { name: "Fall from its peak", ok: t.drawdown <= 20, value: t.drawdown, needs: 20 }, { name: "Not explained by luck", ok: false, value: t.chance, needs: 0.005 },
  ];
  const test: AlgoTestFull = { ...t, from: year.days[0].d, to: end.d, checks, passed: false, days: year.days, trade_list: year.trades };
  const paper = s.paper ? account(s, 45, false) : null;
  return { key: s.key, version: 1, name: s.name, family: s.family, why: s.why, rules: s.rules, test,
    account: paper && { started: paper.days[0].d, lastDay: paper.days.at(-1)!.d, ...paper } };
}

export const algos = (): AlgoSummary[] => SAMPLES.map(build);
export function algo(key: string): Algo | null { const s = SAMPLES.find((x) => x.key === key); return s ? build(s) : null; }
