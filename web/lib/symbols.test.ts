import { describe, expect, it } from "vitest";
import { baseSymbol, findBySymbol, sameSymbol } from "./symbols";

describe("symbols", () => {
  it("drops the Indian exchange suffix and case only", () => {
    expect(baseSymbol("RELIANCE.NS")).toBe("RELIANCE");
    expect(baseSymbol("tcs.bo")).toBe("TCS");
    expect(baseSymbol(" AAPL ")).toBe("AAPL");
    expect(baseSymbol("M&M.NS")).toBe("M&M");
    expect(baseSymbol("BRK-B")).toBe("BRK-B");
    expect(baseSymbol("^NSEI")).toBe("^NSEI");
  });

  it("treats demo and live forms of a symbol as the same", () => {
    expect(sameSymbol("RELIANCE", "RELIANCE.NS")).toBe(true);
    expect(sameSymbol("TCS.NS", "TCS")).toBe(true);
    expect(sameSymbol("TCS", "TCSL")).toBe(false);
  });

  it("finds a row by exact ticker first, then by base symbol", () => {
    const rows = [{ ticker: "RELIANCE.NS" }, { ticker: "AAPL" }];
    expect(findBySymbol(rows, "RELIANCE")).toEqual({ ticker: "RELIANCE.NS" });
    expect(findBySymbol(rows, "AAPL")).toEqual({ ticker: "AAPL" });
    expect(findBySymbol(rows, "INFY")).toBeUndefined();
    const both = [{ ticker: "TCS" }, { ticker: "TCS.NS" }];
    expect(findBySymbol(both, "TCS.NS")).toEqual({ ticker: "TCS.NS" });
  });
});
