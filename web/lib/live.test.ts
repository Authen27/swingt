import { describe, expect, it } from "vitest";
import { demoPrice, feedSummary, freshness, fromRow, upsertQuote, type LiveQuote } from "./live";

const NOW = Date.parse("2026-11-23T06:00:00Z");
const q = (t: string, ltp: number, ts: string): LiveQuote => ({ ticker: t, ltp, prevClose: null, chgPct: null, source: "x", ts, updatedAt: ts });

describe("live quotes", () => {
  it("parses rows and rejects bad prices", () => {
    expect(fromRow({ ticker: "TCS.NS", ltp: 3500, prev_close: 3450, chg_pct: 1.45, source: "upstox", ts: "t", updated_at: "u" }))
      .toEqual({ ticker: "TCS.NS", ltp: 3500, prevClose: 3450, chgPct: 1.45, source: "upstox", ts: "t", updatedAt: "u" });
    expect(fromRow({ ticker: "X", ltp: 0 })).toBeNull();
    expect(fromRow({ ltp: 5 })).toBeNull();
  });
  it("grades freshness by age", () => {
    expect(freshness("2026-11-23T05:59:00Z", NOW)).toBe("live");
    expect(freshness("2026-11-23T05:50:00Z", NOW)).toBe("delayed");
    expect(freshness("2026-11-23T04:00:00Z", NOW)).toBe("stale");
    expect(freshness("", NOW)).toBe("stale");
  });
  it("ignores out-of-order ticks", () => {
    const m = upsertQuote({}, q("A", 10, "2026-11-23T05:59:30Z"));
    expect(upsertQuote(m, q("A", 9, "2026-11-23T05:59:00Z")).A.ltp).toBe(10);
    expect(upsertQuote(m, q("A", 11, "2026-11-23T05:59:45Z")).A.ltp).toBe(11);
  });
  it("summarises the feed", () => {
    const m = { A: q("A", 1, "2026-11-23T05:59:50Z"), B: q("B", 1, "2026-11-23T05:00:00Z") };
    expect(feedSummary(m, NOW)).toEqual({ count: 2, live: 1, lastAgeS: 10 });
    expect(feedSummary({}, NOW)).toEqual({ count: 0, live: 0, lastAgeS: null });
  });
  it("demo wobble is deterministic and small", () => {
    expect(demoPrice(100, "TCS", 3)).toBe(demoPrice(100, "TCS", 3));
    for (let s = 0; s < 50; s++) expect(Math.abs(demoPrice(100, "TCS", s) - 100)).toBeLessThanOrEqual(0.2 + 1e-9);
  });
});
