import { describe, expect, it } from "vitest";
import { normalizeTicker, openToPosition, outcome, rowToOpen, rowToTrade, tradeProblem, tradeResult, type PositionRow, type TradeInput } from "./journal";

const base: TradeInput = {
  ticker: "RELIANCE", market: "IN", side: "LONG", strategy: "55-day breakout", entryDate: "2026-12-01",
  entry: 1450, qty: 10, stop: 1390, target: null, exitPrice: null, exitDate: null, notes: "", tags: [],
};

describe("tradeProblem", () => {
  // Regression (PR #23): Add silently did nothing without an exit price, so an open trade couldn't be logged.
  it("accepts an open trade with no exit and no target", () => {
    expect(tradeProblem(base)).toBeNull();
  });
  it("accepts a closed trade and a short trade", () => {
    expect(tradeProblem({ ...base, exitPrice: 1520, exitDate: "2026-12-05" })).toBeNull();
    expect(tradeProblem({ ...base, side: "SHORT", stop: 1500, target: 1300 })).toBeNull();
  });
  it("says what is missing or wrong in plain words", () => {
    expect(tradeProblem({ ...base, qty: 0 })).toBe("Enter the quantity.");
    expect(tradeProblem({ ...base, ticker: "" })).toBe("Enter the symbol, for example RELIANCE.");
    expect(tradeProblem({ ...base, stop: 1500 })).toBe("For a long trade, the stop must be below the entry.");
    expect(tradeProblem({ ...base, side: "SHORT", stop: 1400 })).toBe("For a short trade, the stop must be above the entry.");
    expect(tradeProblem({ ...base, target: 1400 })).toBe("For a long trade, the target must be above the entry.");
    expect(tradeProblem({ ...base, exitPrice: 1500 })).toBe("Give both the exit price and the exit date, or leave both empty for an open trade.");
    expect(tradeProblem({ ...base, exitPrice: 1500, exitDate: "2026-11-01" })).toBe("The exit date can't be before the entry date.");
  });
  it("rejects symbols with odd characters", () => {
    expect(tradeProblem({ ...base, ticker: "RELI'; drop" })).toBe("Enter the symbol, for example RELIANCE.");
  });
});

describe("normalizeTicker", () => {
  it("adds the NSE suffix to Indian symbols only", () => {
    expect(normalizeTicker("reliance", "IN")).toBe("RELIANCE.NS");
    expect(normalizeTicker("TCS.BO", "IN")).toBe("TCS.BO");
    expect(normalizeTicker("aapl", "US")).toBe("AAPL");
  });
});

describe("outcome", () => {
  it("measures long and short trades in money, percent and R", () => {
    expect(outcome({ side: "LONG", entry: 100, at: 110, qty: 10, stop: 95 })).toEqual({ pnl: 100, pnlPct: 10, r: 2 });
    expect(outcome({ side: "SHORT", entry: 100, at: 90, qty: 10, stop: 105 })).toEqual({ pnl: 100, pnlPct: 10, r: 2 });
  });
});

const row: PositionRow = {
  id: 7, ticker: "RELIANCE.NS", market: "IN", setup: "Breakout", side: "LONG", entry_date: "2026-12-01", entry: 100, qty: 10,
  stop: 95, initial_stop: 95, target: 120, status: "closed", exit_date: "2026-12-06", exit_price: 110, exit_reason: null,
  fx_to_inr: 1, pnl_inr: 100, r_multiple: 2, notes: "", tags: ["a"],
};

describe("rows", () => {
  it("turns a closed row into a Journal trade", () => {
    expect(rowToTrade(row)).toMatchObject({ id: "S7", date: "2026-12-06", pnl: 100, r: 2, holdDays: 5, currency: "INR" });
  });
  it("describes an open trade against its stop and values it in rupees", () => {
    const open = rowToOpen({ ...row, status: "open", exit_date: null, exit_price: null }, 104, "2026-12-10");
    expect(open).toMatchObject({ pnl: 40, days: 9 });
    expect(open.toStopPct).toBeCloseTo(8.65, 1);
    expect(openToPosition(open, 84)).toMatchObject({ valueInr: 1040, avg: 100, ltp: 104 });
    const us = rowToOpen({ ...row, market: "US", ticker: "AAPL", status: "open", exit_date: null, exit_price: null }, 104, "2026-12-10");
    expect(openToPosition(us, 84)?.valueInr).toBe(1040 * 84);
    expect(openToPosition(rowToOpen({ ...row, status: "open" }, null, "2026-12-10"), 84)).toBeNull();
  });
});

describe("contracts in the Journal", () => {
  const option: TradeInput = { ...base, ticker: "RELIANCE", contract: "RELIANCE 1300 CE 25 JAN 27", lotSize: 500, entry: 30, qty: 500, stop: null };
  const optionRow: PositionRow = { ...row, contract: option.contract!, lot_size: 500, entry: 30, qty: 500, stop: null, initial_stop: null, target: null,
    exit_price: 0, exit_reason: "Expired", pnl_inr: -15030.34, r_multiple: -1 };
  it("takes a bought option without a stop, and one that expired worthless", () => {
    expect(tradeProblem(option)).toBeNull();
    expect(tradeProblem({ ...option, exitPrice: 0, exitDate: "2027-01-25" })).toBeNull();
  });
  it("still wants a stop for shares and futures, and never a zero exit for a share", () => {
    expect(tradeProblem({ ...base, stop: null })).toBe("Enter the initial stop.");
    expect(tradeProblem({ ...option, contract: "RELIANCE FUT 25 JAN 27" })).toBe("A future needs a stop.");
    expect(tradeProblem({ ...base, exitPrice: 0, exitDate: "2026-12-05" })).toBe("The exit must be a positive price.");
  });
  it("works out results after charges for a contract, before charges for a share", () => {
    expect(tradeResult(option, 0, true)).toMatchObject({ charges: 30.34 });
    expect(tradeResult(base, 1510)).toEqual({ pnl: 600, pnlPct: (60 / 1450) * 100, r: 1, charges: 0 });
  });
  it("reads contract rows back", () => {
    expect(rowToTrade(optionRow)).toMatchObject({ contract: "RELIANCE 1300 CE 25 JAN 27", exit: 0, pnl: -15030.34, r: -1 });
    const open = rowToOpen({ ...optionRow, status: "open", exit_date: null, exit_price: null }, 45, "2026-12-25");
    expect(open).toMatchObject({ contract: "RELIANCE 1300 CE 25 JAN 27", stop: null, toStopPct: null });
    expect(open.pnl).toBeCloseTo(7500 - 30.34 - 66.78, 2);
  });
  it("keeps contracts out of Portfolio totals, which are for shares", () => {
    expect(openToPosition(rowToOpen({ ...optionRow, status: "open", exit_date: null, exit_price: null }, 45, "2026-12-25"), 84)).toBeNull();
  });
});
