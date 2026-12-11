/** parse_request: free text → structured intent. The model proposes, the code disposes:
 *  tickers are re-validated against the universe and rule-detected scope flags can't be removed by the model. */
import type { StockRow } from "../model";

export const INTENTS = ["analyze", "compare", "scenario", "explain_risk", "screen", "size", "portfolio", "journal", "market",
  "build_strategy", "backtest", "watchlist_check", "help"] as const;
export type Intent = (typeof INTENTS)[number];
export const SCOPE_FLAGS = ["asks_prediction", "asks_transaction", "asks_personal_advice"] as const;
export type ScopeFlag = (typeof SCOPE_FLAGS)[number];

export type ParsedRequest = {
  text: string; intent: Intent; tickers: string[]; unknown: string[];
  weights: Record<string, number> | null; numbers: { v: number; pct: boolean }[];
  scopeFlags: ScopeFlag[]; parser: string; fallbackReason?: string;
};

export interface RequestParser { name: string; parse(text: string, universe: StockRow[], ctxTicker?: string): Promise<ParsedRequest> }

const FLAG_RX: Record<ScopeFlag, RegExp> = {
  asks_prediction: /\b(predict|forecast|will (it|.+) (go|rise|fall|reach)|price target for (next|tomorrow)|where will)\b/i,
  asks_transaction: /\b(place (an |the )?order|buy it for me|execute|send (the )?order|sell it for me|auto[- ]?trade)\b/i,
  asks_personal_advice: /\b(should i|do you recommend|what should i|is it a good buy|tell me what to buy)\b/i,
};

const INTENT_RX: [Intent, RegExp][] = [
  ["watchlist_check", /\b(watch ?list|what('s| has)? changed|morning check)\b/i],
  ["backtest", /\b(backtest|back-test|test (this|the|my) strategy|how would .* have performed|run (it|the strategy))\b/i],
  ["build_strategy", /\b(strategy|rules?:|entry rule|exit rule|when rsi|crossover|cross over|52-week high with|trailing stop)\b/i],
  ["size", /\b(position size|how many shares|size\b|sizing|quantity|risk per trade)/i],
  ["scenario", /\b(scenario|allocation|portfolio of|split|weights?)\b.*\d+\s*%|\d+\s*%\s*[A-Z]/i],
  ["portfolio", /\b(portfolio|heat|exposure|rebalanc|holdings|my positions|(weakest|strongest|worst|best) (open )?position|position is (weakest|strongest|worst))/i],
  ["journal", /\b(journal|review my|win rate|mistake|lesson|avoid next week)\b/i],
  ["explain_risk", /\b(why (is|are) .* risk|explain (the )?risk|how risky|drawdown of|volatility of)\b/i],
  ["screen", /\b(screen|find|scan|list|show me|oversold|overbought|breakouts?|pullbacks?|quality|value stocks|cheap|momentum|leaders|top picks|picks|sell list|buy list)\b/i],
  ["market", /\b(market|brief|regime|nifty|s&p|today|breadth)\b/i],
  ["compare", /\b(vs\.?|versus|compare|better between)\b/i],
];

export function numbersIn(text: string) {
  return [...text.replace(/,/g, "").matchAll(/(\d+(?:\.\d+)?)\s*(k|l|lakh|lac|cr|crore|%)?/gi)].map((m) => {
    let v = Number(m[1]); const u = (m[2] ?? "").toLowerCase();
    if (u === "k") v *= 1e3; if (u === "l" || u === "lakh" || u === "lac") v *= 1e5; if (u === "cr" || u === "crore") v *= 1e7;
    return { v, pct: u === "%" };
  });
}

function baseTicker(t: string) { return t.replace(/\.(NS|BO|L|T)$/, ""); }

export function findTickers(text: string, universe: StockRow[]): string[] {
  const up = text.toUpperCase();
  const hits = universe.filter((r) => {
    const b = baseTicker(r.ticker).replace(/[&]/g, "\\&");
    return new RegExp(`(^|[^A-Z&])${b}([^A-Z]|$)`).test(up) || (r.name.length > 4 && up.includes(r.name.toUpperCase()));
  });
  return hits.map((h) => h.ticker).sort((a, b) => up.indexOf(baseTicker(a)) - up.indexOf(baseTicker(b)));
}

function weightsIn(text: string, universe: StockRow[]): Record<string, number> | null {
  const out: Record<string, number> = {};
  for (const m of text.matchAll(/(\d+(?:\.\d+)?)\s*%\s*(?:in\s+|of\s+)?([A-Za-z&.-]{1,15})/g)) {
    const t = findTickers(m[2], universe)[0];
    if (t) out[t] = Number(m[1]);
  }
  return Object.keys(out).length >= 2 ? out : null;
}

/** Things a request asks for that swingT does not have. The desk says so before answering, rather than quietly
 *  answering a different question (dry run 2026-12-11). Copy carries no numbers, so the verifier has nothing to strip. */
const GAPS: { topic: string; rx: RegExp; text: string }[] = [
  { topic: "derivatives", rx: /\b(options?|calls?|puts?|strikes?|futures|f&o|derivatives?|open interest|put[- ]call|straddles?|strangles?|greeks?)\b/i,
    text: "Options, futures and other derivatives are out of scope by design: swingT covers stocks, ETFs and funds only, and never leverage." },
  { topic: "order book", rx: /\b(order ?book|market depth|bid[- ]ask|level ?(?:2|ii)|depth)\b/i,
    text: "There is no order book or market depth: swingT keeps daily bars and a last price only." },
  { topic: "intraday", rx: /\b(intraday|pre-?open|volume build-?up|vwap|gap (?:up|down)|opening range)\b/i,
    text: "There is no intraday or pre-open data: volume is compared with its recent average at the daily close." },
  { topic: "levels", rx: /\b(support|resistance)\b/i,
    text: "Support and resistance are not computed yet: draw your own lines on the stock's chart, which are saved per symbol." },
];
export function unsupportedAsks(text: string): { topic: string; text: string }[] {
  return GAPS.filter((g) => g.rx.test(text)).map(({ topic, text: t }) => ({ topic, text: t }));
}

export function detectFlags(text: string): ScopeFlag[] {
  return SCOPE_FLAGS.filter((f) => FLAG_RX[f].test(text));
}

export const rulesParser: RequestParser = {
  name: "rules",
  async parse(text, universe, ctxTicker) {
    let tickers = findTickers(text, universe);
    const generic = /(portfolio|journal|market|screen|find|scan|strategy|backtest|watch ?list|what('s| has)? changed|morning check)/i.test(text);
    if (!tickers.length && ctxTicker && !generic) tickers = [ctxTicker];
    const weights = weightsIn(text, universe);
    let intent: Intent = "help";
    for (const [name, rx] of INTENT_RX) if (rx.test(text)) { intent = name; break; }
    if (intent === "screen" && tickers.length === 1 && !/(find|screen|scan|list)/i.test(text)) intent = "analyze";
    if (intent === "compare" && tickers.length < 2) intent = tickers.length ? "analyze" : "help";
    if (intent === "help" && tickers.length) intent = tickers.length >= 2 ? "compare" : "analyze";
    if (intent === "market" && tickers.length) intent = "analyze";
    if (weights) intent = "scenario";
    const unknown = [...text.matchAll(/\b[A-Z]{3,12}\b/g)].map((m) => m[0])
      .filter((w) => !universe.some((r) => baseTicker(r.ticker) === w) && !["RSI", "SMA", "EMA", "ATR", "BUY", "SELL", "NSE", "BSE", "USD", "INR", "LRS", "TCS", "ETF", "ROE", "EPS", "BTST"].includes(w));
    return { text, intent, tickers, unknown, weights, numbers: numbersIn(text), scopeFlags: detectFlags(text), parser: "rules" };
  },
};

/** Amazon Bedrock (Converse API). Active when BEDROCK_MODEL_ID is set; any failure falls back to rules. */
export const bedrockParser: RequestParser = {
  name: "bedrock",
  async parse(text, universe, ctxTicker) {
    const base = await rulesParser.parse(text, universe, ctxTicker);
    const modelId = process.env.BEDROCK_MODEL_ID;
    if (!modelId) return { ...base, fallbackReason: "BEDROCK_MODEL_ID not set" };
    try {
      const { BedrockRuntimeClient, ConverseCommand } = await import("@aws-sdk/client-bedrock-runtime");
      const client = new BedrockRuntimeClient({ region: process.env.AWS_REGION ?? "ap-south-1", maxAttempts: 2 });
      const system = "You classify requests for a personal trading desk. Reply with JSON only: " +
        `{"intent": one of ${JSON.stringify(INTENTS)}, "mentioned_symbols": [names or tickers], "scope_flags": subset of ${JSON.stringify(SCOPE_FLAGS)}}. ` +
        "Never compute numbers. analyze = one symbol; compare = two or more; scenario = weights; build_strategy = rules described in words; backtest = test a strategy; watchlist_check = what changed across the user's watchlist.";
      const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 8000);
      const res = await client.send(new ConverseCommand({
        modelId, system: [{ text: system }], messages: [{ role: "user", content: [{ text: text.slice(0, 2000) }] }],
        inferenceConfig: { maxTokens: 300, temperature: 0 },
      }), { abortSignal: ac.signal });
      clearTimeout(t);
      const out = res.output?.message?.content?.map((c) => ("text" in c ? c.text : "")).join("") ?? "";
      const data = JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1)) as { intent: string; mentioned_symbols?: string[]; scope_flags?: string[] };
      if (!(INTENTS as readonly string[]).includes(data.intent)) throw new Error(`invalid intent ${data.intent}`);
      const tickers = [...new Set((data.mentioned_symbols ?? []).flatMap((s) => findTickers(s, universe)))];
      const modelFlags = (data.scope_flags ?? []).filter((f): f is ScopeFlag => (SCOPE_FLAGS as readonly string[]).includes(f));
      return { ...base, intent: data.intent as Intent, tickers: tickers.length ? tickers : base.tickers,
        scopeFlags: [...new Set([...base.scopeFlags, ...modelFlags])], parser: `bedrock:${modelId}` };
    } catch (e) {
      return { ...base, fallbackReason: `Bedrock unavailable (${(e as Error).message.slice(0, 80)}); rules used` };
    }
  },
};

export function activeParser(): RequestParser {
  return process.env.BEDROCK_MODEL_ID ? bedrockParser : rulesParser;
}
