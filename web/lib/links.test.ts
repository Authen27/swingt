import { describe, expect, it } from "vitest";
import { backTo, stockHref } from "./links";

describe("stockHref", () => {
  it("adds the source page when given", () => {
    expect(stockHref("TCS", "watchlist")).toBe("/stock/TCS?from=watchlist");
    expect(stockHref("M&M.NS")).toBe("/stock/M%26M.NS");
  });
});

describe("backTo", () => {
  it("returns the nav page the link came from", () => {
    expect(backTo("watchlist")).toMatchObject({ href: "/watchlist", label: "Watchlist" });
    expect(backTo("swing-picks")).toMatchObject({ href: "/swing-picks", label: "Swing Leaders" });
  });
  it("falls back to Screener for missing or unknown sources", () => {
    for (const v of [undefined, "", "evil.example", "//evil.example", "stock/TCS", ["picks", "x"]]) {
      const r = backTo(v as string);
      if (Array.isArray(v)) expect(r.href).toBe("/picks");
      else expect(r.href).toBe("/screener");
    }
  });
});
