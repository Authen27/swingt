import { describe, expect, it } from "vitest";
import { tradeStats } from "./stats";

const t = (pnl: number, r: number, date = "2026-12-01") => ({ pnl, r, date });

describe("trade statistics", () => {
  // Regression (PR #12): with no trades, LIVE showed "Win rate 0.0%" and "Profit factor 0.00" as if they were results.
  it("has no statistics when there are no trades", () => {
    expect(tradeStats([])).toBeNull();
  });

  it("leaves a figure empty when it can't be measured, instead of 0", () => {
    const s = tradeStats([t(500, 1), t(300, 0.6)])!; // two wins, no losses
    expect(s.n).toBe(2);
    expect(s.winPct).toBe(100);
    expect(s.avgLoss).toBeNull();
    expect(s.profitFactor).toBeNull();
    expect(s.worst).toBeNull();
  });

  it("measures a normal record", () => {
    const s = tradeStats([t(400, 1.2, "2026-12-03"), t(-200, -0.5, "2026-12-02"), t(100, 0.3, "2026-12-01")])!;
    expect(s.winPct).toBeCloseTo(66.67, 1);
    expect(s.avgWin).toBe(250);
    expect(s.avgLoss).toBe(-200);
    expect(s.profitFactor).toBe(2.5);
    expect(s.expectancyR).toBeCloseTo(0.333, 2);
    expect(s.best).toBe(400);
    expect(s.worst).toBe(-200);
    expect(s.streak).toEqual({ count: 1, win: true }); // newest first
    expect(s.net).toBe(300);
  });
});
