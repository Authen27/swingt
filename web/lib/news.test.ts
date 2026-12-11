import { describe, expect, it } from "vitest";
import { bestImpact, IMPACT_TEXT, moverRows, sourceText, themeText, trackLine, viewFor, VIEW_LABEL, type Impact, type NewsItem } from "./news";

const imp = (symbol: string, horizon: Impact["horizon"], label: Impact["label"] = "usual"): Impact =>
  ({ symbol, horizon, label, direction: "up", retPct: 1, excessPct: 1, typicalPct: 1.5, z: 0.7, final: horizon !== "now" });
const item = (id: number, symbols: string[], publishedAt: string, impacts: Impact[] = []): NewsItem =>
  ({ id, source: "finnhub", kind: "news", url: "https://example.com", headline: `h${id}`, summary: "", publishedAt, symbols, sectors: [], themes: [], impacts, views: [] });

describe("news labels", () => {
  it("has plain text for every label and theme", () => {
    expect(Object.values(IMPACT_TEXT).every((t) => !t.includes("_"))).toBe(true);
    expect(themeText("crude-oil")).toBe("Crude oil");
    expect(themeText("new-theme")).toBe("New theme");
    expect(sourceText("rss:Reuters")).toBe("Reuters");
    expect(sourceText("sec")).toBe("SEC filing");
  });
});

describe("analyst views", () => {
  it("finds the view for a target and carries the required label", () => {
    const n = { ...item(1, ["A"], "2026-12-10T05:00:00Z"), views: [
      { kind: "symbol" as const, target: "A", direction: "up" as const, horizon: 5 as const, confidence: "low" as const, reason: "r" }] };
    expect(viewFor(n, "symbol", "A")?.direction).toBe("up");
    expect(viewFor(n, "sector", "A")).toBeNull();
    expect(VIEW_LABEL).toBe("Analyst view, a forecast, not advice");
  });
});

describe("trackLine", () => {
  const t = (grp: string, value: string, hits: number, misses: number) => ({ grp, value, views: hits + misses + 1, hits, misses, unclear: 1 });
  it("needs ten judged views before it shows a hit rate", () => {
    expect(trackLine([], "high")).toBe("Track record: not enough history yet.");
    expect(trackLine([t("all", "all", 5, 4)], "high")).toBe("Track record: not enough history yet.");
  });
  it("prefers the view's confidence level, else all views", () => {
    const rec = [t("all", "all", 14, 8), t("confidence", "medium", 7, 5), t("confidence", "high", 2, 3)];
    expect(trackLine(rec, "medium")).toBe("Track record: right 7 of 12 judged for medium-confidence views.");
    expect(trackLine(rec, "high")).toBe("Track record: right 14 of 22 judged for all views.");
  });
});

describe("bestImpact", () => {
  it("prefers 5 sessions, then the next session, then so far", () => {
    const n = item(1, ["A"], "2026-12-10T05:00:00Z", [imp("A", "now"), imp("A", "1d", "large_after"), imp("B", "5d")]);
    expect(bestImpact(n, "A")?.horizon).toBe("1d");
    expect(bestImpact(n, "B")?.horizon).toBe("5d");
    expect(bestImpact(n, "C")).toBeNull();
  });
});

describe("moverRows", () => {
  const stocks = [
    { ticker: "A", name: "Alpha", chgPct: 0.2, market: "IN" }, { ticker: "B", name: "Beta", chgPct: -4.1, market: "IN" },
    { ticker: "C", name: "Gamma", chgPct: 3.0, market: "US" }, { ticker: "D", name: "Delta", chgPct: 0.1, market: "IN" },
  ];
  const news = [item(1, ["B"], "2026-12-10T05:00:00Z"), item(2, ["B"], "2026-12-11T05:00:00Z"), item(3, ["B"], "2026-12-09T05:00:00Z")];

  it("puts open trades and the watchlist first, then the largest moves either way", () => {
    const rows = moverRows(stocks, news, ["D", "A"], ["A"], { IN: 0.5, US: -0.5 }, 3);
    expect(rows.map((r) => [r.ticker, r.why])).toEqual([["A", "open trade"], ["D", "watchlist"], ["B", "mover"]]);
  });
  it("caps each group so the watchlist and the day's movers always show", () => {
    const rows = moverRows(stocks, news, ["D"], ["A", "B", "C"], {}, 4, 2);
    expect(rows.map((r) => [r.ticker, r.why])).toEqual([["B", "open trade"], ["C", "open trade"], ["D", "watchlist"], ["A", "mover"]]);
  });
  it("measures the move against the market's index and keeps the newest headlines", () => {
    const [b] = moverRows(stocks, news, [], [], { IN: 0.5 }, 1);
    expect(b.vsIndex).toBeCloseTo(-4.6);
    expect(b.news.map((n) => n.id)).toEqual([2, 1]);
    expect(moverRows(stocks, news, [], [], {}, 2)[1].vsIndex).toBeNull();
  });
  it("skips symbols that are not in the universe", () => {
    expect(moverRows(stocks, [], ["ZZZ"], [], {}, 1)[0].ticker).toBe("B");
  });
});
