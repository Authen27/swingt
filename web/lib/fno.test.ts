import { describe, expect, it } from "vitest";
import { GUARD_DEFAULT } from "./guard";
import { breakEvenAtExpiry, contractProblem, contractResult, daysToExpiry, expired, lotsThatFit, moneyTied, mostLost, orderCharges, overLimit, parseContract, settlementPrice } from "./fno";

describe("parseContract", () => {
  it("reads Upstox's contract names", () => {
    expect(parseContract("RELIANCE 1300 CE 25 JAN 27")).toEqual({ symbol: "RELIANCE 1300 CE 25 JAN 27", name: "RELIANCE", kind: "CE", strike: 1300, expiry: "2027-01-25", underlying: "RELIANCE.NS" });
    expect(parseContract("NIFTY FUT 29 DEC 26")).toMatchObject({ kind: "FUT", strike: null, expiry: "2026-12-29", underlying: "^NSEI" });
    expect(parseContract("BANKNIFTY 57000 PE 23 FEB 27")).toMatchObject({ underlying: "^NSEBANK", kind: "PE" });
    expect(parseContract("M&M FUT 25 JAN 27")).toMatchObject({ underlying: "M&M.NS" });
    expect(parseContract("BAJAJ-AUTO 252.5 PE 25 JAN 27")).toMatchObject({ strike: 252.5 });
  });
  it("refuses anything else", () => {
    for (const s of ["RELIANCE", "RELIANCE CE 25 JAN 27", "RELIANCE 1300 FUT 25 JAN 27", "X FUT 31 FEB 27", "X FUT 25 ABC 27", ""]) expect(parseContract(s)).toBeNull();
  });
});

describe("orderCharges", () => {
  // Totals from Upstox's own charge calculator on 2026-12-25.
  it.each([
    ["FUT", "BUY", 25406, 65, 92.29], ["FUT", "SELL", 25406, 65, 884.96],
    ["FUT", "BUY", 1234, 500, 49.26], ["FUT", "SELL", 1234, 500, 345.42],
    ["CE", "BUY", 30, 500, 30.34], ["CE", "SELL", 30, 500, 52.39],
    ["PE", "BUY", 200, 65, 29.44], ["PE", "SELL", 200, 65, 48.55],
    ["PE", "BUY", 2.5, 500, 24.16], ["PE", "SELL", 2.5, 500, 26],
  ] as const)("%s %s at %d × %d costs ₹%d", (kind, action, price, qty, total) => {
    expect(orderCharges(kind, action, price, qty)).toBeCloseTo(total, 2);
  });
  it("is nothing at a zero price", () => expect(orderCharges("CE", "SELL", 0, 500)).toBe(0));
});

const call = { kind: "CE", side: "LONG", entry: 30, stop: null, qty: 500 } as const;
const fut = { kind: "FUT", side: "LONG", entry: 1234, stop: 1210, qty: 500 } as const;

describe("risk", () => {
  it("counts a bought option at its full cost, with or without a stop", () => {
    expect(mostLost(call)).toBeCloseTo(15030.34, 2);
    expect(mostLost({ ...call, stop: 20 })).toBeCloseTo(15030.34, 2);
  });
  it("counts a future to its stop, with charges both ways", () => {
    expect(mostLost(fut)).toBeCloseTo(24 * 500 + 49.26 + orderCharges("FUT", "SELL", 1210, 500), 2);
    const short = { ...fut, side: "SHORT", stop: 1258 } as const;
    expect(mostLost(short)).toBeCloseTo(24 * 500 + 345.42 + orderCharges("FUT", "BUY", 1258, 500), 2);
  });
  it("ties up the premium for an option and the margin for a future", () => {
    expect(moneyTied({ kind: "CE", entry: 30, lots: 2, lotSize: 500, marginPerLot: null })).toBe(30000);
    expect(moneyTied({ kind: "FUT", entry: 1234, lots: 2, lotSize: 500, marginPerLot: 109640 })).toBe(219280);
    expect(moneyTied({ kind: "FUT", entry: 1234, lots: 1, lotSize: 500, marginPerLot: null })).toBeNull();
  });
  it("finds the most lots inside both limits", () => {
    const g = GUARD_DEFAULT; // ₹10,000 at risk, ₹2,00,000 tied up
    expect(lotsThatFit({ kind: "CE", side: "LONG", entry: 5, stop: null, lotSize: 500, marginPerLot: null }, g)).toBe(3); // 4 lots cost ₹10,000 before charges
    expect(lotsThatFit({ kind: "CE", side: "LONG", entry: 30, stop: null, lotSize: 500, marginPerLot: null }, g)).toBe(0);
    expect(lotsThatFit({ kind: "FUT", side: "LONG", entry: 1234, stop: 1230, lotSize: 500, marginPerLot: 109640 }, g)).toBe(1); // margin caps it
    expect(lotsThatFit({ kind: "FUT", side: "LONG", entry: 1234, stop: 1230, lotSize: 500, marginPerLot: null }, g)).toBe(0); // unknown margin never fits
  });
});

describe("overLimit", () => {
  it("marks a held contract that can lose, or costs, more than the limits", () => {
    expect(overLimit(call, GUARD_DEFAULT)).toBe(true); // ₹15,030 against ₹10,000
    expect(overLimit({ ...call, entry: 5 }, GUARD_DEFAULT)).toBe(false);
    expect(overLimit({ ...call, entry: 5 }, { ...GUARD_DEFAULT, maxPosPct: 0.1 })).toBe(true);
    expect(overLimit(fut, GUARD_DEFAULT)).toBe(true);
    expect(overLimit({ ...fut, stop: 1230 }, GUARD_DEFAULT)).toBe(false);
  });
});

describe("contractProblem", () => {
  const ok = { contract: "RELIANCE 1300 CE 25 JAN 27", side: "LONG", entry: 30, stop: null, target: null, qty: 500, lotSize: 500 } as const;
  it("accepts a bought option without a stop", () => expect(contractProblem(ok, "2026-12-25")).toBeNull());
  it("names what is wrong", () => {
    const f = { ...ok, contract: "RELIANCE FUT 25 JAN 27", entry: 1234, stop: 1210 } as const;
    expect(contractProblem(f, "2026-12-25")).toBeNull();
    expect(contractProblem({ ...ok, side: "SHORT" }, "2026-12-25")).toBe("Selling an option on its own isn't supported. Buy it, or pick the future.");
    expect(contractProblem({ ...f, stop: null }, "2026-12-25")).toBe("A future needs a stop.");
    expect(contractProblem({ ...f, stop: 1240 }, "2026-12-25")).toBe("The stop must be below the entry price.");
    expect(contractProblem({ ...f, side: "SHORT" }, "2026-12-25")).toBe("The stop must be above the entry price.");
    expect(contractProblem({ ...f, side: "SHORT", stop: 1250, target: 1300 }, "2026-12-25")).toBe("The target must be below the entry price.");
    expect(contractProblem({ ...ok, qty: 750 }, "2026-12-25")).toBe("Use whole lots of 500.");
    expect(contractProblem({ ...ok, contract: "RELIANCE" }, "2026-12-25")).toBe("Pick a contract from the list.");
  });
  it("refuses a new contract on or after its expiry day, but not when only recording one", () => {
    expect(contractProblem(ok, "2027-01-25")).toBe("This contract expires today or has expired. Pick a later expiry.");
    expect(contractProblem(ok, null)).toBeNull();
  });
});

describe("contractResult", () => {
  it("takes charges off, and measures R against the most that could be lost", () => {
    const o = contractResult({ ...call, at: 45, settled: false });
    expect(o.charges).toBeCloseTo(30.34 + orderCharges("CE", "SELL", 45, 500), 2);
    expect(o.pnl).toBeCloseTo(7500 - o.charges, 2);
    expect(o.r).toBeCloseTo(o.pnl / 15030.34, 4);
    expect(o.pnlPct).toBeCloseTo((o.pnl / 15000) * 100, 4);
  });
  it("handles a short future", () => {
    const o = contractResult({ kind: "FUT", side: "SHORT", entry: 1234, stop: 1258, qty: 500, at: 1210, settled: false });
    expect(o.charges).toBeCloseTo(345.42 + orderCharges("FUT", "BUY", 1210, 500), 2);
    expect(o.pnl).toBeCloseTo(12000 - o.charges, 2);
  });
  it("loses exactly the most that can be lost when an option expires worthless", () => {
    const o = contractResult({ ...call, at: 0, settled: true });
    expect(o.pnl).toBeCloseTo(-15030.34, 2);
    expect(o.r).toBeCloseTo(-1, 6);
  });
  it("charges exercise tax on the value at expiry", () => {
    const o = contractResult({ ...call, at: 40, settled: true });
    expect(o.charges).toBeCloseTo(30.34 + 0.0015 * 40 * 500 + 23.6, 2); // tax, then ₹20 brokerage with GST
  });
});

describe("expiry", () => {
  it("breaks even where the settlement value pays back the cost and every charge", () => {
    for (const [kind, strike] of [["CE", 1300], ["PE", 1300]] as const) {
      const spot = breakEvenAtExpiry({ kind, strike, entry: 30, qty: 500 });
      expect(kind === "CE" ? spot : 2600 - spot).toBeCloseTo(1330.15, 1);
      const at = Math.abs(spot - strike);
      expect(contractResult({ kind, side: "LONG", entry: 30, stop: null, qty: 500, at, settled: true }).pnl).toBeCloseTo(0, 1);
    }
  });
  it("counts days and knows when a contract has expired", () => {
    expect(daysToExpiry("2027-01-25", "2026-12-25")).toBe(31);
    expect(expired("2026-12-24", "2026-12-25")).toBe(true);
    expect(expired("2026-12-25", "2026-12-25")).toBe(false);
  });
  it("settles at the value the underlying's price gives it", () => {
    expect(settlementPrice({ kind: "CE", strike: 1300 }, 1342.5)).toBe(42.5);
    expect(settlementPrice({ kind: "CE", strike: 1300 }, 1290)).toBe(0);
    expect(settlementPrice({ kind: "PE", strike: 1300 }, 1290)).toBe(10);
    expect(settlementPrice({ kind: "FUT", strike: null }, 1290)).toBe(1290);
  });
});
