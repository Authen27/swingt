/** Closed-trade statistics for the Journal. No trades gives null, and a figure that can't be measured
 *  (no losses → no profit factor) is null, so the page shows "—" instead of a 0 that reads as a result. */
export type TradeLike = { pnl: number; r: number; date: string };
export type TradeStats = {
  n: number; winPct: number; avgWin: number | null; avgLoss: number | null; profitFactor: number | null;
  expectancyR: number; best: number | null; worst: number | null; streak: { count: number; win: boolean }; net: number;
};

/** Trades newest first. */
export function tradeStats(trades: TradeLike[]): TradeStats | null {
  if (!trades.length) return null;
  const wins = trades.filter((t) => t.pnl > 0), losses = trades.filter((t) => t.pnl <= 0);
  const gw = wins.reduce((a, t) => a + t.pnl, 0), gl = Math.abs(losses.reduce((a, t) => a + t.pnl, 0));
  const first = trades[0].pnl > 0;
  let count = 0;
  for (const t of trades) { if ((t.pnl > 0) === first) count++; else break; }
  return {
    n: trades.length,
    winPct: (wins.length / trades.length) * 100,
    avgWin: wins.length ? gw / wins.length : null,
    avgLoss: losses.length ? -gl / losses.length : null,
    profitFactor: gl ? gw / gl : null,
    expectancyR: trades.reduce((a, t) => a + t.r, 0) / trades.length,
    best: wins.length ? Math.max(...wins.map((t) => t.pnl)) : null,
    worst: losses.length ? Math.min(...losses.map((t) => t.pnl)) : null,
    streak: { count, win: first },
    net: gw - gl,
  };
}
