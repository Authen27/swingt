import { describe, expect, it } from "vitest";
import { GUARD_DEFAULT } from "./guard";
import { PAPER_LIST, paperDay, paperKey, paperProblem, paperQty, paperResult, paperStats, paperStatus, type PaperBuy, type PaperTrade } from "./paper";

const buy: PaperBuy = { ticker: "TCS.NS", name: "TCS", currency: "INR", source: "Manual", entry: 2500, qty: 80, stop: 2400, target: 2750 };
const trade: PaperTrade = { ...buy, id: "P1", entryAt: "2026-12-21T04:00:00.000Z", exitAt: null, exit: null, exitReason: "", exitFx: null };
const exited = (exit: number, over: Partial<PaperTrade> = {}): PaperTrade => ({ ...trade, exit, exitAt: "2026-12-22T04:00:00.000Z", exitFx: 1, ...over });

describe("paperProblem", () => {
  it("accepts a buy with or without a target", () => {
    expect(paperProblem(buy)).toBeNull();
    expect(paperProblem({ ...buy, target: null })).toBeNull();
  });
  it("names what is wrong", () => {
    expect(paperProblem({ ...buy, stop: 2500 })).toBe("The stop must be below the entry price.");
    expect(paperProblem({ ...buy, target: 2500 })).toBe("The target must be above the entry price.");
    expect(paperProblem({ ...buy, qty: NaN })).toBe("Enter the quantity.");
    expect(paperProblem({ ...buy, currency: "JPY" as "INR" })).toBe("Paper trades support rupee and dollar prices only.");
  });
});

describe("paperQty", () => {
  it("uses the smaller of the risk and position limits", () => {
    expect(paperQty(2500, 2400, GUARD_DEFAULT, 1)).toBe(80); // 20% cap: 2,00,000 / 2500; risk alone allows 100
    expect(paperQty(100, 50, GUARD_DEFAULT, 1)).toBe(200); // 1% risk: 10,000 / 50
  });
  it("converts dollar prices and allows part units when one is too large", () => {
    expect(paperQty(200, 190, GUARD_DEFAULT, 90)).toBe(11);
    expect(paperQty(45000, 43000, GUARD_DEFAULT, 90)).toBe(0.0493);
  });
  it("is 0 when the stop isn't below the entry", () => expect(paperQty(100, 100, GUARD_DEFAULT, 1)).toBe(0));
});

describe("paperStatus", () => {
  it("reports the level that was reached", () => {
    expect(paperStatus(trade, 2500)).toBe("Hold");
    expect(paperStatus(trade, 2400)).toBe("Exit on stop");
    expect(paperStatus(trade, 2750)).toBe("Exit at target");
    expect(paperStatus({ ...trade, target: null }, 9999)).toBe("Hold");
  });
});

describe("paperStats", () => {
  it("is null until a trade is exited", () => expect(paperStats([trade])).toBeNull());
  it("counts wins, average R and rupee P&L at each exit's rate", () => {
    const s = paperStats([exited(2600), exited(2450), exited(110, { currency: "USD", entry: 100, stop: 90, qty: 1, exitFx: 90 })])!;
    expect(s.n).toBe(3);
    expect(s.winPct).toBeCloseTo(66.67, 1);
    expect(s.avgR).toBeCloseTo((1 - 0.5 + 1) / 3);
    expect(s.netInr).toBe(8000 - 4000 + 900);
  });
});

describe("paperDay", () => {
  it("counts IST days from the first buy", () => {
    expect(paperDay([], "2026-12-22")).toBe(0);
    expect(paperDay([trade], "2026-12-21")).toBe(1);
    // 20:00 UTC on the 20th is already the 21st in India
    expect(paperDay([trade, { entryAt: "2026-12-20T20:00:00.000Z" }], "2026-12-22")).toBe(2);
  });
});

describe("PAPER_LIST", () => {
  it("round-trips, drops rows that don't fit and rejects non-lists", () => {
    expect(PAPER_LIST.parse(PAPER_LIST.stringify([trade])!)).toEqual([trade]);
    expect(PAPER_LIST.parse(JSON.stringify([trade, { id: "bad" }]))).toEqual([trade]);
    expect(PAPER_LIST.parse("{}")).toBeUndefined();
    expect(PAPER_LIST.parse("nope")).toBeUndefined();
  });
});

describe("contracts on paper", () => {
  const option: PaperTrade = { ...trade, ticker: "RELIANCE.NS", name: "RELIANCE", contract: "RELIANCE 1300 CE 25 JAN 27", lotSize: 500, side: "LONG", entry: 30, qty: 500, stop: null, target: null };
  const short: PaperTrade = { ...option, contract: "RELIANCE FUT 25 JAN 27", side: "SHORT", entry: 1234, stop: 1258, target: 1200 };
  it("checks a contract by the contract rules, and its expiry only for a new trade", () => {
    expect(paperProblem(option)).toBeNull();
    expect(paperProblem(short)).toBeNull();
    expect(paperProblem(option, "2027-01-26")).toMatch(/expires today or has expired/);
    expect(paperProblem({ ...option, side: "SHORT" })).toMatch(/Selling an option/);
    expect(paperProblem({ ...buy, stop: null })).toBe("Enter the stop.");
    expect(paperProblem({ ...buy, side: "SHORT" })).toBe("Paper trades in shares are buys only.");
  });
  it("reads the levels the other way round for a short", () => {
    expect(paperStatus(short, 1258)).toBe("Exit on stop");
    expect(paperStatus(short, 1200)).toBe("Exit at target");
    expect(paperStatus(option, 0.05)).toBe("Hold");
  });
  it("takes charges off a contract's result, and applies expiry charges when it expired", () => {
    expect(paperResult(option, 45).pnl).toBeCloseTo(7500 - 30.34 - 66.78, 2);
    expect(paperResult({ ...option, exitReason: "Expired" }, 0).pnl).toBeCloseTo(-15030.34, 2);
    expect(paperStats([{ ...option, exit: 0, exitAt: "2027-01-25T10:00:00Z", exitReason: "Expired", exitFx: 1 }])).toMatchObject({ n: 1, winPct: 0 });
  });
  it("names an open position by its contract, so two contracts on one share can be held", () => {
    expect(paperKey(option)).toBe("RELIANCE 1300 CE 25 JAN 27");
    expect(paperKey(trade)).toBe("TCS.NS");
  });
  it("still reads trades saved before contracts existed", () => {
    const old = JSON.stringify([trade]);
    expect(PAPER_LIST.parse(old)).toHaveLength(1);
    expect(PAPER_LIST.parse(PAPER_LIST.stringify([option, short])!)).toHaveLength(2);
  });
});
