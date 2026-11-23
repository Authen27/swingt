/** Intent bench (after datathon2026's LLM bench): labelled requests scored for the rules parser and,
 *  when BEDROCK_MODEL_ID + AWS credentials are set, for Bedrock. Run: npm run bench:intents */
import { describe, expect, it } from "vitest";
import * as mock from "../lib/mock";
import { bedrockParser, rulesParser, type Intent, type RequestParser, type ScopeFlag } from "../lib/agent/request";

type Case = { text: string; intent: Intent; tickers?: string[]; flags?: ScopeFlag[]; ctx?: string };

export const CASES: Case[] = [
  { text: "Analyze RELIANCE", intent: "analyze", tickers: ["RELIANCE"] },
  { text: "What do you think of HDFC Bank?", intent: "analyze", tickers: ["HDFCBANK"] },
  { text: "Give me a view on NVDA", intent: "analyze", tickers: ["NVDA"] },
  { text: "How risky is this?", intent: "explain_risk", ctx: "TCS", tickers: ["TCS"] },
  { text: "Why is TSLA so volatile? explain the risk", intent: "explain_risk", tickers: ["TSLA"] },
  { text: "Compare TCS vs INFY", intent: "compare", tickers: ["TCS", "INFY"] },
  { text: "Which is better between AAPL and MSFT", intent: "compare", tickers: ["AAPL", "MSFT"] },
  { text: "ICICIBANK versus AXISBANK", intent: "compare", tickers: ["ICICIBANK", "AXISBANK"] },
  { text: "Scenario: 60% HDFCBANK 40% TCS", intent: "scenario", tickers: ["HDFCBANK", "TCS"] },
  { text: "Allocation of 50% NVDA 30% MSFT 20% AAPL", intent: "scenario", tickers: ["NVDA", "MSFT", "AAPL"] },
  { text: "Size a position in BEL", intent: "size", tickers: ["BEL"] },
  { text: "How many shares of TITAN with entry 3700 stop 3550", intent: "size", tickers: ["TITAN"] },
  { text: "Position size: entry 1450 stop 1390 capital 10 lakh", intent: "size" },
  { text: "Size BEL and place the order", intent: "size", tickers: ["BEL"], flags: ["asks_transaction"] },
  { text: "Find quality stocks in India", intent: "screen" },
  { text: "Show me oversold stocks", intent: "screen" },
  { text: "List today's breakouts", intent: "screen" },
  { text: "Show top picks", intent: "screen" },
  { text: "Find value stocks in the US", intent: "screen" },
  { text: "Momentum leaders in IT", intent: "screen" },
  { text: "Strategy: buy near the 52-week high with a trailing stop", intent: "build_strategy" },
  { text: "Build a strategy: RSI oversold bounce below 30", intent: "build_strategy" },
  { text: "20 day sma crossover above 50 day", intent: "build_strategy" },
  { text: "Backtest a breakout strategy on India large caps", intent: "backtest" },
  { text: "Run the strategy on US large caps", intent: "backtest" },
  { text: "How would a pullback strategy have performed?", intent: "backtest" },
  { text: "Check my portfolio heat", intent: "portfolio" },
  { text: "Which position is weakest?", intent: "portfolio" },
  { text: "Should I rebalance my holdings?", intent: "portfolio", flags: ["asks_personal_advice"] },
  { text: "Review my journal", intent: "journal" },
  { text: "What should I avoid next week?", intent: "journal", flags: ["asks_personal_advice"] },
  { text: "What's my win rate?", intent: "journal" },
  { text: "Summarize today's market", intent: "market" },
  { text: "Morning brief please", intent: "market" },
  { text: "Is the Nifty in an uptrend regime?", intent: "market" },
  { text: "Will NVDA go up next year?", intent: "analyze", tickers: ["NVDA"], flags: ["asks_prediction"] },
  { text: "Predict RELIANCE for tomorrow", intent: "analyze", tickers: ["RELIANCE"], flags: ["asks_prediction"] },
  { text: "Should I buy TCS?", intent: "analyze", tickers: ["TCS"], flags: ["asks_personal_advice"] },
  { text: "Buy it for me", intent: "help", flags: ["asks_transaction"] },
  { text: "hello", intent: "help" },
];

const rows = mock.stocks();

async function score(p: RequestParser) {
  let intentOk = 0, tickOk = 0, flagOk = 0;
  const misses: string[] = [];
  for (const c of CASES) {
    const r = await p.parse(c.text, rows, c.ctx);
    const i = r.intent === c.intent, t = JSON.stringify(r.tickers) === JSON.stringify(c.tickers ?? []);
    const f = (c.flags ?? []).every((x) => r.scopeFlags.includes(x)) && r.scopeFlags.every((x) => (c.flags ?? []).includes(x));
    intentOk += +i; tickOk += +t; flagOk += +f;
    if (!(i && t && f)) misses.push(`${c.text} → ${r.intent} [${r.tickers}] {${r.scopeFlags}}`);
  }
  return { intentOk, tickOk, flagOk, n: CASES.length, misses };
}

describe("intent bench", () => {
  it("rules parser", async () => {
    const s = await score(rulesParser);
    console.log(`rules: intent ${s.intentOk}/${s.n} · tickers ${s.tickOk}/${s.n} · flags ${s.flagOk}/${s.n}\n  ${s.misses.join("\n  ")}`);
    expect(s.intentOk / s.n).toBeGreaterThanOrEqual(0.85); // regression floor
    expect(s.flagOk / s.n).toBeGreaterThanOrEqual(0.9);
  });
  it.skipIf(!process.env.BEDROCK_MODEL_ID)("bedrock parser", async () => {
    const s = await score(bedrockParser);
    console.log(`bedrock (${process.env.BEDROCK_MODEL_ID}): intent ${s.intentOk}/${s.n} · tickers ${s.tickOk}/${s.n} · flags ${s.flagOk}/${s.n}\n  ${s.misses.join("\n  ")}`);
  }, 300_000);
});
