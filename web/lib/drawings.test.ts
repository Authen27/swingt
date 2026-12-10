import { describe, expect, it } from "vitest";
import { drawingsKey, nearestIndex, parseDrawings, type Drawing } from "./drawings";

const h: Drawing = { id: "1", kind: "h", p: 1450, note: "Support", color: "up" };
const v: Drawing = { id: "2", kind: "v", d: "2026-11-02", note: "", color: "accent" };
const t: Drawing = { id: "3", kind: "t", a: { d: "2026-10-01", p: 1400 }, b: { d: "2026-11-20", p: 1500 }, note: "Rising trend", color: "accent" };

describe("drawings", () => {
  it("keeps one list per symbol in either data mode", () => {
    expect(drawingsKey("TCS")).toBe(drawingsKey("tcs.ns"));
    expect(drawingsKey("AAPL")).not.toBe(drawingsKey("TCS"));
  });

  it("reads back what was saved", () => {
    expect(parseDrawings(JSON.stringify([h, v, t]))).toEqual([h, v, t]);
  });

  it("drops anything malformed instead of breaking the chart", () => {
    const bad = [h, { kind: "h", p: "x" }, { id: "9", kind: "v", d: "yesterday", note: "", color: "accent" }, { ...t, color: "pink" }, null];
    expect(parseDrawings(JSON.stringify(bad))).toEqual([h]);
    expect(parseDrawings("not json")).toEqual([]);
    expect(parseDrawings(null)).toEqual([]);
  });

  it("caps note length", () => {
    expect(parseDrawings(JSON.stringify([{ ...h, note: "x".repeat(200) }]))).toEqual([]);
  });

  it("finds the nearest trading day for a typed date", () => {
    const days = ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-09"];
    expect(nearestIndex(days, "2026-11-03")).toBe(1);
    expect(nearestIndex(days, "2026-11-07")).toBe(3); // 2 days to the 9th, 3 back to the 4th
    expect(nearestIndex(days, "2026-11-06")).toBe(2); // 2 days back to the 4th, 3 on to the 9th
    expect(nearestIndex(days, "2026-01-01")).toBe(0);
    expect(nearestIndex(days, "2027-01-01")).toBe(3);
  });
});

describe("drawings in the account (12.3)", () => {
  it("accepts a valid list and rejects more than 50 lines or a malformed one", async () => {
    const { DrawingsSchema, cleanDrawings, drawingsSymbol } = await import("./drawings");
    expect(DrawingsSchema.safeParse([h, v, t]).success).toBe(true);
    expect(DrawingsSchema.safeParse(Array.from({ length: 51 }, (_, i) => ({ ...h, id: String(i) }))).success).toBe(false);
    expect(DrawingsSchema.safeParse([{ ...h, p: -1 }]).success).toBe(false);
    expect(cleanDrawings([h, { nope: 1 }, v])).toEqual([h, v]);
    expect(cleanDrawings("x")).toEqual([]);
    expect(drawingsSymbol("tcs.ns")).toBe("TCS");
  });
});
