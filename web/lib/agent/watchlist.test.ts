import { describe, expect, it } from "vitest";
import * as mock from "../mock";
import type { Bar } from "../model";
import { verify } from "./explain";
import { Ledger } from "./ledger";
import { homeIndex, moveVsIndex, rankWatchlist, windowSessions } from "./watchlist";
import { rulesParser } from "./request";

const ledger = () => new Ledger("2026-12-07T00:00:00Z", "test");
const day = (i: number) => new Date(Date.UTC(2026, 0, 1) + i * 864e5).toISOString().slice(0, 10);
/** Bars from a list of closes, one per day. */
const series = (closes: number[], skip: number[] = []): Bar[] =>
  closes.map((c, i) => ({ d: day(i), open: c, high: c, low: c, close: c, volume: 1 })).filter((_, i) => !skip.includes(i));
/** A gentle zig-zag so the typical move is small but not zero. */
const calm = (n: number, base = 100) => Array.from({ length: n }, (_, i) => base * (1 + (i % 2 ? 0.002 : -0.002)));

describe("watchlist check", () => {
  it("flags a jump far beyond the name's usual move against its index", () => {
    const name = [...calm(80), 112];               // +12% on the last day
    const idx = [...calm(80, 1000), 1000 * 1.002 * 1.01];
    const e = moveVsIndex(ledger(), "TCS", series(name), "NIFTY 50", series(idx), 1);
    expect(e.values.returnPct).toBeCloseTo(11.78, 1);
    expect(e.values.indexReturnPct).toBeCloseTo(1, 1);
    expect(e.values.excessPct).toBeCloseTo(10.78, 1);
    expect(e.values.thresholdPct as number).toBeLessThanOrEqual(10);
    expect(e.values.bigMove).toBe(true);
    expect(e.window).toMatchObject({ to: day(80), observations: 1 });
  });

  it("does not flag a calm name and caps the threshold at 10%", () => {
    const e = moveVsIndex(ledger(), "X", series(calm(80)), "NIFTY 50", series(calm(80, 1000)), 1);
    expect(e.values.bigMove).toBe(false);
    const wild = Array.from({ length: 80 }, (_, i) => 100 * (i % 2 ? 1.2 : 0.85));
    expect(moveVsIndex(ledger(), "W", series(wild), "NIFTY 50", series(calm(80, 1000)), 1).values.thresholdPct).toBe(10);
  });

  it("measures the name and its index over the same dates", () => {
    const name = [...calm(80), 110];
    const idx = [...calm(80, 1000), 1010];
    // the index has no bar on day 79, so the window starts at day 78 for both
    const e = moveVsIndex(ledger(), "TCS", series(name), "NIFTY 50", series(idx, [79]), 1);
    expect(e.window?.from).toBe(day(78));
    expect(e.values.returnPct).toBeCloseTo((110 / name[78] - 1) * 100, 1);
  });

  it("shows the plain move when the market has no index", () => {
    const e = moveVsIndex(ledger(), "BTC-USD", series([...calm(80), 105]), null, [], 1);
    expect(e.values.indexReturnPct).toBeNull();
    expect(e.values.excessPct).toBeNull();
    expect(e.notes.join(" ")).toMatch(/no home index/i);
  });

  it("notes a cross of the 200-day average and of RSI 70", () => {
    const up = [...Array.from({ length: 220 }, () => 100), 101, 103, 106, 110, 115];
    const e = moveVsIndex(ledger(), "UP", series(up), "NIFTY 50", series(Array.from({ length: 225 }, () => 1000)), 5);
    expect(e.values.crossed200).toBe("above");
    expect(e.values.rsiCross).toBe("above 70");
  });

  it("ranks flagged names first and marks the largest move", () => {
    const l = ledger();
    const big = moveVsIndex(l, "BIG", series([...calm(80), 112]), "NIFTY 50", series(calm(81, 1000)), 1);
    const calmE = moveVsIndex(l, "CALM", series(calm(81)), "NIFTY 50", series(calm(81, 1000)), 1);
    const rows = rankWatchlist([calmE, big]);
    expect(rows.map((r) => r.ticker)).toEqual(["BIG", "CALM"]);
    expect(rows[0].flags).toEqual(expect.arrayContaining(["Moved beyond its usual range", "Largest move in the list"]));
    expect(rows[1].flags).toEqual([]);
  });

  it("states only numbers the verifier can trace to the evidence", () => {
    const l = ledger();
    const e = moveVsIndex(l, "BIG", series([...calm(80), 112]), "NIFTY 50", series(calm(81, 1000)), 1);
    const [row] = rankWatchlist([e]);
    const out = verify(l, [{ label: "fact", evidence: [e.id], text: row.statement }], []);
    expect(out.removed).toEqual([]);
  });

  it("picks the home index from the market and reads the window from the question", () => {
    expect(homeIndex({ market: "IN", exchange: "NSE" })).toBe("NIFTY 50");
    expect(homeIndex({ market: "US", exchange: "NASDAQ" })).toBe("S&P 500");
    expect(homeIndex({ market: "IN", exchange: "UK" })).toBe("FTSE 100");
    expect(homeIndex({ market: "IN", exchange: "CRYPTO" })).toBeNull();
    expect(windowSessions("What changed on my watchlist?")).toBe(1);
    expect(windowSessions("check my watchlist this week")).toBe(5);
    expect(windowSessions("watchlist moves this month")).toBe(21);
  });

  it("recognises the request", async () => {
    const rows = mock.stocks();
    for (const q of ["What changed on my watchlist?", "check my watchlist this week", "Morning check"])
      expect((await rulesParser.parse(q, rows)).intent).toBe("watchlist_check");
  });
});
