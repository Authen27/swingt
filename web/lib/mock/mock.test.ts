import { afterEach, describe, expect, it, vi } from "vitest";
import * as fno from "./fno";
import { parseContract } from "../fno";
import * as mock from "./index";

afterEach(() => vi.useRealTimers());

describe("demo data", () => {
  // Regression (PR #11): a trade's date moved by a day between Overview and Journal,
  // because dates were cut from the exact current time minus fractional days, in UTC.
  it("keeps every trade on the same date all day, in IST", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-07T18:31:00Z")); // 8 Dec, 00:01 IST
    const morning = mock.trades().map((t) => t.date);
    vi.setSystemTime(new Date("2026-12-08T18:29:00Z")); // 8 Dec, 23:59 IST
    const night = mock.trades().map((t) => t.date);
    expect(night).toEqual(morning);
    expect(morning[0]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(morning.every((d) => d <= "2026-12-08")).toBe(true);
  });

  it("ends the equity curve at the portfolio's value", () => {
    const total = mock.positions().reduce((a, p) => a + p.valueInr, 0);
    const curve = mock.equityCurve(90);
    expect(curve.at(-1)!.equity).toBeCloseTo(total, 0);
    expect(curve[0].bench).toBeCloseTo(curve[0].equity, 0); // benchmark starts where the portfolio starts
  });
});

describe("generated contracts", () => {
  it("name themselves the way Upstox does and settle after expiry", () => {
    for (const u of fno.underlyings()) for (const c of fno.contracts(u.ticker)) {
      expect(parseContract(c.symbol)).toMatchObject({ kind: c.kind, strike: c.strike, expiry: c.expiry });
      expect(c.ltp).toBeGreaterThan(0);
    }
    expect(fno.price(parseContract("RELIANCE 10 CE 24 NOV 26")!, "2026-12-25").settle).toBeGreaterThan(0);
    expect(fno.price(parseContract("RELIANCE 99999 CE 24 NOV 26")!, "2026-12-25").settle).toBe(0);
  });
});
