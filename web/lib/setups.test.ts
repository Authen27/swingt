import { describe, expect, it } from "vitest";
import { defaultStatus, setupToSignal, regimeLine, retOver } from "./setups";

describe("setupToSignal (LIVE v_setups rows)", () => {
  // Regression (PR #35): a setup that has not triggered showed "Stop ₹0.00 · Target ₹0.00" and status Expired.
  it("keeps stop and target empty until a setup triggers, and calls it near trigger", () => {
    const s = setupToSignal({ ticker: "ETERNAL.NS", setup: "breakout", status: "near", close: 406.65, trigger: 410, needs_pct: 0.82,
      stop: null, target: null, note: "needs ≥1.5× avg volume; 5d vol 1.3× avg", market: "IN", as_of: "2026-12-10", name: "Eternal" }, "INR");
    expect(s.stop).toBeNull();
    expect(s.target).toBeNull();
    expect(s.rr).toBeNull();
    expect(s.status).toBe("Near trigger");
    expect(s.entry).toBe(410);
    expect(s.rationale[0]).toMatch(/0\.8% above the last close/);
  });
  it("carries the worker's stop and target once triggered", () => {
    const s = setupToSignal({ ticker: "X.NS", setup: "pullback", status: "triggered", close: 100, trigger: 100, needs_pct: 0,
      stop: 94, target: 115, note: null, market: "IN", as_of: "2026-12-10", name: null }, "INR");
    expect([s.stop, s.target, s.status]).toEqual([94, 115, "Pending"]);
    expect(s.rr).toBeCloseTo(2.5);
  });
});

describe("defaultStatus", () => {
  // Regression (PR #38): Signals opened on "Pending" and said "No signals match" while three setups were near trigger.
  it("opens on near triggers when nothing is pending", () => {
    expect(defaultStatus([{ status: "Near trigger" }, { status: "Expired" }])).toBe("Near trigger");
    expect(defaultStatus([{ status: "Near trigger" }, { status: "Pending" }])).toBe("Pending");
    expect(defaultStatus([])).toBe("Pending");
  });
});

describe("regimeLine", () => {
  const r = (market: string, above: boolean) => ({ market, state: above ? "Above 200-day avg" : "Below 200-day avg" });
  // Regression (PR #35): with NIFTY above its average the line read "No new longs" for every market.
  it("names the markets on each side", () => {
    expect(regimeLine([r("NIFTY 50", true), r("S&P 500", false), r("GOLD", false)]))
      .toBe("New longs allowed: NIFTY 50. No new longs, manage exits only: S&P 500, GOLD.");
  });
  it("covers all above and all below", () => {
    expect(regimeLine([r("NIFTY 50", true)])).toMatch(/^All markets are above/);
    expect(regimeLine([r("NIFTY 50", false)])).toMatch(/^Every market is below/);
  });
});

describe("retOver", () => {
  it("returns the percentage move over n sessions, or null without enough history", () => {
    const closes = Array.from({ length: 300 }, (_, i) => 100 + i);
    expect(retOver(closes, 252)).toBeCloseTo((399 / 147 - 1) * 100);
    expect(retOver(closes.slice(0, 50), 63)).toBeNull();
  });
});
