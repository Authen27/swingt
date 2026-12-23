import { describe, expect, it } from "vitest";
import { ageText, demoPrice, demoSeen, feedLabel, feedSummary, freshness, fromRow, upsertQuote, type LiveQuote } from "./live";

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
  it("keeps the first, highest and lowest price seen in the session with the quote", () => {
    let m = upsertQuote({}, q("TCS.NS", 10, "2026-11-23T05:58:00Z"));
    m = upsertQuote(m, q("TCS.NS", 12, "2026-11-23T05:58:30Z"));
    m = upsertQuote(m, q("TCS.NS", 9, "2026-11-23T05:59:00Z"));
    expect(m["TCS.NS"].seen).toEqual({ session: "2026-11-23", first: 10, high: 12, low: 9 });
  });
  it("demo: the prices seen cover every simulated step so far", () => {
    const all = [1, 2, 3, 4].map((s) => demoPrice(100, "TCS", s));
    expect(demoSeen(100, "TCS", 4, "2026-11-23")).toEqual({ session: "2026-11-23", first: all[0], high: Math.max(...all), low: Math.min(...all) });
  });
  it("writes an age in words", () => {
    expect(ageText(20)).toBe("less than a minute ago");
    expect(ageText(60)).toBe("1 minute ago");
    expect(ageText(5 * 60)).toBe("5 minutes ago");
    expect(ageText(3 * 3600 + 100)).toBe("3 hours ago");
    expect(ageText(1275243)).toBe("14 days ago"); // Regression (plan 17.10): read "1275243s ago"
    expect(ageText(86400)).toBe("1 day ago");
  });
  it("labels the feed, and says so when prices stopped", () => {
    const live = { A: q("A", 1, "2026-11-23T05:59:50Z") }, old = { A: q("A", 1, "2026-11-08T05:00:00Z") };
    expect(feedLabel(live, 0, true).text).toBe("Prices: connecting");
    expect(feedLabel(live, NOW, false).text).toBe("Prices: connecting");
    expect(feedLabel({}, NOW, true).text).toBe("Prices: no data");
    expect(feedLabel(live, NOW, true)).toMatchObject({ text: "Prices: 1 live", on: true });
    expect(feedLabel(old, NOW, true)).toMatchObject({ text: "Prices stopped 15 days ago", on: false });
    expect(feedLabel(old, NOW, true).title).toContain("stopped updating 15 days ago");
  });
});
