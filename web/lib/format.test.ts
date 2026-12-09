import { describe, expect, it } from "vitest";
import { big, dateHeading, dateShort, dateTick, signedInrK } from "./format";

describe("big", () => {
  it("uses crore, lakh or plain rupees by size", () => {
    expect(big(37_128_000_000)).toBe("₹3,713 Cr");
    expect(big(582_591)).toBe("₹5.83 L");
    expect(big(61_000)).toBe("₹61,000");
    expect(big(-2_500_000)).toBe("-₹25.00 L");
  });
  // Regression (PR #19): market cap read "₹13,26,000 Cr".
  it("writes a lakh crore or more as lakh Cr", () => {
    expect(big(13_260_000_000_000)).toBe("₹13.26 lakh Cr");
    expect(big(3_712_800_000_000)).toBe("₹3.71 lakh Cr");
  });
  it("keeps B/T for other currencies", () => {
    expect(big(428e9, "USD")).toBe("$428.0B");
  });
});

// Regression (PR #19): dates were written five ways (2026-12-07, 08 Dec, Tuesday 8 December 2026, …).
describe("dates", () => {
  it("formats a calendar date for tables, headings and chart axes", () => {
    expect(dateShort("2026-12-08")).toBe("8 Dec 2026");
    expect(dateHeading("2026-12-08")).toBe("Tue, 8 Dec");
    expect(dateTick("2026-12-08")).toBe("08 Dec");
  });
  it("reads timestamps in IST, so 18:45 UTC is already the next day", () => {
    expect(dateShort("2026-12-07T18:45:00Z")).toBe("8 Dec 2026");
    expect(dateShort("2026-12-07T18:15:00Z")).toBe("7 Dec 2026");
  });
  it("shows a dash for a missing date", () => {
    expect(dateShort(null)).toBe("—");
    expect(dateShort("not a date")).toBe("—");
  });
});

describe("signedInrK", () => {
  it("keeps the sign and the currency on compact amounts", () => {
    expect(signedInrK(-2400)).toBe("−₹2.4k");
    expect(signedInrK(1250)).toBe("+₹1.3k");
  });
});
