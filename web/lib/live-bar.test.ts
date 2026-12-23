import { describe, expect, it } from "vitest";
import type { Bar } from "./model";
import { mergeLiveBar, sessionDate, seeTick } from "./live-bar";

const bar = (d: string, o: number, h: number, l: number, c: number): Bar => ({ d, open: o, high: h, low: l, close: c, volume: 1000 });
const BARS = [bar("2026-12-17", 100, 105, 99, 104), bar("2026-12-18", 104, 108, 103, 106)]; // Thursday, Friday
const tick = (session: string, price: number, seen?: { first: number; high: number; low: number }) =>
  ({ session, price, seen: seen ? { session, ...seen } : undefined });

describe("sessionDate", () => {
  it("uses the exchange's own calendar day", () => {
    // 20:00 UTC on Monday is still Monday in New York and already Tuesday in Mumbai.
    expect(sessionDate("AAPL", "2026-12-21T20:00:00Z")).toBe("2026-12-21");
    expect(sessionDate("TCS.NS", "2026-12-21T20:00:00Z")).toBe("2026-12-22");
    // 01:00 UTC on Tuesday is still Monday evening in New York.
    expect(sessionDate("AAPL", "2026-12-22T01:00:00Z")).toBe("2026-12-21");
    expect(sessionDate("^NSEI", "2026-12-21T04:00:00Z")).toBe("2026-12-21");
    expect(sessionDate("7203.T", "2026-12-21T23:30:00Z")).toBe("2026-12-22");
  });
  it("counts a weekend price as Friday's, except for crypto", () => {
    expect(sessionDate("TCS.NS", "2026-12-19T06:00:00Z")).toBe("2026-12-18");
    expect(sessionDate("TCS.NS", "2026-12-20T06:00:00Z")).toBe("2026-12-18");
    expect(sessionDate("BTC-USD", "2026-12-20T06:00:00Z")).toBe("2026-12-20");
  });
  it("gives null for an unreadable time", () => expect(sessionDate("TCS.NS", "")).toBeNull());
});

describe("mergeLiveBar", () => {
  it("leaves the bars alone without a quote (none, or stale)", () => {
    expect(mergeLiveBar(BARS, null)).toEqual({ bars: BARS, change: "none" });
  });
  it("same session: moves the close and keeps the real open, high and low", () => {
    const r = mergeLiveBar(BARS, tick("2026-12-18", 107));
    expect(r.change).toBe("updated");
    expect(r.bars).toHaveLength(2);
    expect(r.bars[1]).toEqual({ ...BARS[1], close: 107 });
  });
  it("same session: widens the high and low, also by prices seen earlier", () => {
    expect(mergeLiveBar(BARS, tick("2026-12-18", 9999)).bars[1]).toMatchObject({ open: 104, high: 9999, low: 103, close: 9999 });
    expect(mergeLiveBar(BARS, tick("2026-12-18", 105, { first: 106, high: 110, low: 101 })).bars[1]).toMatchObject({ high: 110, low: 101, close: 105 });
  });
  it("later session: adds a bar built only from prices seen, with no volume", () => {
    const r = mergeLiveBar(BARS, tick("2026-12-21", 111, { first: 109, high: 112, low: 108 }));
    expect(r.change).toBe("added");
    expect(r.bars).toHaveLength(3);
    expect(r.bars[2]).toEqual({ d: "2026-12-21", open: 109, high: 112, low: 108, close: 111, volume: 0 });
  });
  it("later session with one price: open, high, low and close are that price", () => {
    expect(mergeLiveBar(BARS, tick("2026-12-21", 111)).bars[2]).toMatchObject({ open: 111, high: 111, low: 111, close: 111 });
  });
  it("keeps every stored bar at its index when one is added, so drawn lines stay put", () => {
    const r = mergeLiveBar(BARS, tick("2026-12-21", 111));
    expect(r.bars.slice(0, 2)).toEqual(BARS);
  });
  it("ignores a quote from an older session than the newest bar", () => {
    expect(mergeLiveBar(BARS, tick("2026-12-17", 50))).toEqual({ bars: BARS, change: "none" });
  });
  it("ignores prices seen in another session", () => {
    const r = mergeLiveBar(BARS, { session: "2026-12-18", price: 107, seen: { session: "2026-12-17", first: 1, high: 900, low: 1 } });
    expect(r.bars[1]).toMatchObject({ high: 108, low: 103 });
  });
  it("stays empty without stored history", () => {
    expect(mergeLiveBar([], tick("2026-12-21", 111))).toEqual({ bars: [], change: "none" });
  });
  it("does not change its input", () => {
    const copy = structuredClone(BARS);
    mergeLiveBar(BARS, tick("2026-12-18", 9999));
    expect(BARS).toEqual(copy);
  });
});

describe("seeTick", () => {
  it("remembers the first, highest and lowest price of one session", () => {
    let s = seeTick(undefined, "2026-12-21", 100);
    s = seeTick(s, "2026-12-21", 104);
    s = seeTick(s, "2026-12-21", 98);
    expect(s).toEqual({ session: "2026-12-21", first: 100, high: 104, low: 98 });
  });
  it("starts again in a new session", () => {
    expect(seeTick({ session: "2026-12-18", first: 1, high: 2, low: 1 }, "2026-12-21", 100)).toEqual({ session: "2026-12-21", first: 100, high: 100, low: 100 });
  });
});
