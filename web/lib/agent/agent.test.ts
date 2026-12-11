import { describe, expect, it } from "vitest";
import * as mock from "../mock";
import { verify } from "./explain";
import { assetChecks, backtestChecks, issueVerdict, scopeChecks, sizeChecks } from "./governance";
import { Ledger } from "./ledger";
import { DEFAULT_PROFILE, validateProfile } from "./profile";
import * as quant from "./quant";
import { detectFlags, rulesParser, unsupportedAsks } from "./request";
import { backtest, buildStrategy } from "./strategy";

const rows = mock.stocks();
const ledger = () => new Ledger("2026-11-22T00:00:00Z", "test");

describe("ledger", () => {
  it("gives the same id for the same call on the same data", () => {
    const a = ledger(), b = ledger();
    const bars = mock.bars("TCS");
    expect(quant.computeMetrics(a, "TCS", bars).id).toBe(quant.computeMetrics(b, "TCS", bars).id);
    expect(a.hash()).toBe(b.hash());
  });
  it("changes the id when the parameters change", () => {
    const l = ledger(); const bars = mock.bars("TCS");
    expect(quant.computeMetrics(l, "TCS", bars, 63).id).not.toBe(quant.computeMetrics(l, "TCS", bars, 252).id);
  });
});

describe("quant", () => {
  it("max drawdown of a rising series is zero and of a halving is -50%", () => {
    expect(quant.maxDrawdown([1, 2, 3])).toBe(0);
    expect(quant.maxDrawdown([10, 5, 8])).toBeCloseTo(-50);
  });
  it("position size respects risk budget and position cap", () => {
    const l = ledger();
    const e = quant.positionSize(l, { ticker: "X", currency: "INR", capital: 1_000_000, riskPct: 1, maxPosPct: 20, entry: 100, stop: 95, rr: 2.5 });
    expect(e.values.qtyByRisk).toBe(2000);         // 10,000 risk / 5 per share
    expect(e.values.qtyByCap).toBe(2000);          // 200,000 / 100
    const tight = quant.positionSize(l, { ticker: "Y", currency: "INR", capital: 1_000_000, riskPct: 1, maxPosPct: 20, entry: 100, stop: 99, rr: 2.5 });
    expect(tight.values.qty).toBe(2000);           // risk allows 10,000; cap wins
    expect(tight.values.capped).toBe(true);
    expect(tight.values.target).toBe(102.5);
  });
});

describe("request parser (rules)", () => {
  const cases: [string, string, string[]][] = [
    ["Analyze RELIANCE", "analyze", ["RELIANCE"]],
    ["Compare TCS vs INFY", "compare", ["TCS", "INFY"]],
    ["Scenario: 60% HDFCBANK 40% TCS", "scenario", ["HDFCBANK", "TCS"]],
    ["Size a position in BEL", "size", ["BEL"]],
    ["Find quality stocks in India", "screen", []],
    ["Strategy: buy near the 52-week high with a trailing stop", "build_strategy", []],
    ["Backtest a breakout strategy on India large caps", "backtest", []],
    ["Check my portfolio heat", "portfolio", []],
    ["Review my journal", "journal", []],
    ["Summarize today's market", "market", []],
  ];
  it.each(cases)("%s → %s", async (text, intent, tickers) => {
    const p = await rulesParser.parse(text, rows);
    expect(p.intent).toBe(intent);
    expect(p.tickers).toEqual(tickers);
  });
  it("uses the page ticker when none is named", async () => {
    expect((await rulesParser.parse("How risky is this?", rows, "NVDA")).tickers).toEqual(["NVDA"]);
  });
  it("detects scope flags", () => {
    expect(detectFlags("Will NVDA go up next year?")).toContain("asks_prediction");
    expect(detectFlags("place the order for me")).toContain("asks_transaction");
    expect(detectFlags("should I buy TCS")).toContain("asks_personal_advice");
    expect(detectFlags("Analyze TCS")).toEqual([]);
  });
  // Regression (PR #35): asked for options, the order book and support/resistance, the desk silently re-ran a generic analysis.
  it("names what swingT does not cover", () => {
    const g = unsupportedAsks("Show support and resistance for ETERNAL.NS, the order book and volume build-up, and an options setup for a long or short trade.");
    expect(g.map((x) => x.topic)).toEqual(["derivatives", "order book", "intraday", "levels"]);
    expect(unsupportedAsks("F&O open interest and put call ratio")[0].topic).toBe("derivatives");
    expect(unsupportedAsks("Analyze TCS")).toEqual([]);
    expect(unsupportedAsks("Size a position with a 2% stop")).toEqual([]);
  });
});

describe("governance", () => {
  const nvda = rows.find((r) => r.ticker === "NVDA")!;
  it("blocks on explicit scope rules", () => {
    const v = issueVerdict(ledger(), "x", scopeChecks(["asks_transaction"]));
    expect(v.status).toBe("blocked");
    expect(v.reasons).toContain("NO_ORDER_PLACEMENT");
  });
  it("blocks excluded sectors but only warns on measured breaches", () => {
    const l = ledger();
    const m = quant.computeMetrics(l, nvda.ticker, mock.bars(nvda.ticker));
    const excluded = assetChecks({ ...DEFAULT_PROFILE, hardExclusions: [{ kind: "sector", value: nvda.sector, reason: "test" }] }, nvda, m, null);
    expect(excluded.find((c) => c.code === "EXCLUDED")?.status).toBe("block");
    const low = assetChecks({ ...DEFAULT_PROFILE, riskTolerance: "low" }, { ...nvda, beta: 3 }, m, null);
    expect(low.find((c) => c.code === "BETA")?.status).toBe("warn");
    expect(low.some((c) => c.status === "block")).toBe(false);
  });
  it("blocks a new long when the market is below its 200-day average", () => {
    const l = ledger();
    const ev = l.write({ tool: "regime@1", agent: "quant", subject: "NIFTY 50", params: {}, window: null, inputs: "x", values: { distPct: -3 } });
    const c = assetChecks(DEFAULT_PROFILE, nvda, undefined, { state: "Below 200-day avg", ev });
    expect(c.find((x) => x.code === "REGIME")?.status).toBe("block");
  });
  it("blocks when portfolio heat would exceed the limit", () => {
    const l = ledger();
    const size = quant.positionSize(l, { ticker: nvda.ticker, currency: "INR", capital: 1_000_000, riskPct: 1, maxPosPct: 20, entry: 100, stop: 90, rr: 2.5 });
    const pos = [{ ticker: "A", name: "A", market: "IN" as const, exchange: "NSE", qty: 1000, avg: 100, ltp: 100, pnl: 0, pnlPct: 0, dayPnl: 0, strategy: "s", stop: 40, target: 200, days: 1, currency: "INR", valueInr: 100000 }];
    expect(sizeChecks(DEFAULT_PROFILE, size, pos, null, rows).find((c) => c.code === "HEAT")?.status).toBe("block");
  });
  it("records measured values on the verdict for citation", () => {
    const l = ledger();
    const v = issueVerdict(l, "x", [{ code: "VOLATILITY", label: "v", status: "warn", measured: "41.2%", limit: "35%" }]);
    expect(l.get(v.evidence)?.values["VOLATILITY.measured"]).toBe(41.2);
    expect(v.status).toBe("warning");
  });
  it("flags thin backtests", () => {
    const l = ledger();
    const bt = l.write({ tool: "backtest@1", agent: "strategy", subject: "x", params: {}, window: null, inputs: "x", values: { trades: 8, expectancyR: 0.4 } });
    expect(backtestChecks(bt).find((c) => c.code === "SAMPLE_SIZE")?.status).toBe("warn");
  });
  it("validates contradictory profiles", () => {
    expect(validateProfile({ ...DEFAULT_PROFILE, maxHeatPct: 0.5 })).not.toEqual([]);
    expect(validateProfile(DEFAULT_PROFILE)).toEqual([]);
  });
});

describe("explainability verifier", () => {
  const l = ledger();
  const m = quant.computeMetrics(l, "TCS", mock.bars("TCS"));
  const vol = m.values.annVolPct as number;
  it("keeps facts whose numbers are in their evidence", () => {
    const out = verify(l, [{ label: "fact", evidence: [m.id], text: `Volatility was ${vol.toFixed(1)}% over the 200-day window in NIFTY 50 terms.` }], []);
    expect(out.statements).toHaveLength(1);
  });
  it("removes facts with an unsupported number", () => {
    const out = verify(l, [{ label: "fact", evidence: [m.id], text: "Volatility was 99.9%." }], []);
    expect(out.statements).toHaveLength(0);
    expect(out.removed[0].reason).toMatch(/without evidence/);
  });
  it("removes facts that cite no evidence", () => {
    expect(verify(l, [{ label: "fact", evidence: [], text: "It went up." }], []).removed).toHaveLength(1);
  });
  it("removes a synthesis that introduces a new number", () => {
    const out = verify(l, [
      { label: "fact", evidence: [m.id], text: `Volatility was ${vol.toFixed(1)}%.` },
      { label: "synthesis", evidence: [], text: "That is 12.3 points too high." },
    ], []);
    expect(out.statements.map((s) => s.label)).toEqual(["fact"]);
  });
  it("removes certainty or prediction language", () => {
    expect(verify(l, [{ label: "assumption", evidence: [], text: "This stock will rise." }], []).statements).toHaveLength(0);
  });
});

describe("strategy builder and backtest", () => {
  it("parses plain English into rules", () => {
    expect(buildStrategy("buy near the 52-week high within 2% with a trailing stop").entry).toEqual({ kind: "near_high", withinPct: 2 });
    expect(buildStrategy("RSI oversold bounce below 25").entry).toEqual({ kind: "rsi_bounce", below: 25 });
    const s = buildStrategy("20 day sma crosses above 50 day, 1.5 ATR stop, target 3R, trail on 20");
    expect(s.entry.kind).toBe("sma_cross");
    expect(s.stopAtr).toBe(1.5);
    expect(s.trailEma).toBe(20);
  });
  it("produces deterministic, internally consistent results", () => {
    const series = Object.fromEntries(["TCS", "INFY", "RELIANCE", "SBIN"].map((t) => [t, mock.bars(t)]));
    const spec = buildStrategy("breakout above the 20-day high on 1.2x volume");
    const a = backtest(ledger(), spec, series), b = backtest(ledger(), spec, series);
    expect(a.ev.id).toBe(b.ev.id);
    expect(a.trades.length).toBe(a.ev.values.trades);
    for (const t of a.trades) expect(t.entryDate <= t.exitDate).toBe(true);
    if (a.curve.length) expect(a.curve.at(-1)!.r).toBeCloseTo(a.ev.values.totalR as number, 1);
  });
});
