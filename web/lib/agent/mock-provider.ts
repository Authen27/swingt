/** Scripted agent: detects an intent, "uses tools" over the same data the pages show, and returns
 *  outcome cards. Stands in until the AWS AI connection is wired behind AgentProvider. */
import { getAgent } from "../agents";
import * as repo from "../repo";
import type { StockRow } from "../model";
import type { AgentCard, AgentEvent, AgentProvider, AgentRequest } from "./types";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const f1 = (v: number | null | undefined, d = 1) => (v == null ? "—" : v.toFixed(d));
const sgn = (v: number | null | undefined, d = 1) => (v == null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(d)}%`);

type Intent = "analyze" | "screen" | "size" | "portfolio" | "compare" | "journal" | "market" | "signals" | "help";

function findTickers(text: string, rows: StockRow[]): StockRow[] {
  const t = text.toUpperCase();
  const hits = rows.filter((r) => {
    const base = r.ticker.replace(/\.(NS|BO|L|T)$/, "");
    return new RegExp(`(^|[^A-Z&])${base.replace(/[&]/g, "\\&")}([^A-Z]|$)`).test(t) || t.includes(r.name.toUpperCase());
  });
  return hits.sort((a, b) => t.indexOf(a.ticker.replace(/\..*/, "")) - t.indexOf(b.ticker.replace(/\..*/, "")));
}

function detect(text: string, tickers: StockRow[]): Intent {
  const q = text.toLowerCase();
  if (/\b(vs|versus|compare)\b/.test(q) && tickers.length >= 2) return "compare";
  if (/(position size|how many shares|size (a|the|my)|sizing|qty|quantity|risk per trade)/.test(q)) return "size";
  if (/(portfolio|heat|exposure|allocation|rebalanc|holdings|my positions)/.test(q)) return "portfolio";
  if (/(journal|review my|performance|win rate|mistake|lesson|trades last)/.test(q)) return "journal";
  if (/(screen|find|scan|list|show me|oversold|overbought|breakout|quality|value|cheap|momentum|leaders)/.test(q) && tickers.length === 0) return "screen";
  if (/(signal|pick|what to buy|buy list|sell list)/.test(q) && tickers.length === 0) return "signals";
  if (/(market|brief|regime|nifty|s&p|today|breadth)/.test(q) && tickers.length === 0) return "market";
  if (tickers.length >= 1) return "analyze";
  return "help";
}

function lens(agent: string) {
  return ({
    swing: "Swing lens (trend template, volume, tight stops)",
    value: "Value & quality lens (returns on capital, valuation, balance sheet)",
    risk: "Risk lens (position size, stop distance, portfolio heat)",
    macro: "Macro lens (regime, breadth, asset mix)",
    funds: "Funds lens (costs, index alternatives)",
    compliance: "Compliance lens (LRS, TCS, US-situs)",
  } as Record<string, string>)[agent] ?? "Desk lens (rules first, next actions)";
}

function trim(r: StockRow) {
  return { ticker: r.ticker, name: r.name, market: r.market, currency: r.currency, price: r.price, chgPct: r.chgPct, rsi: r.rsi, ret1m: r.ret1m, score: r.score, signal: r.signal, pe: r.pe, roe: r.roe, setup: r.setup };
}

function numbersIn(text: string) { return [...text.replace(/,/g, "").matchAll(/(\d+(?:\.\d+)?)\s*(k|l|lakh|lac|cr|crore|%)?/gi)].map((m) => {
  let v = Number(m[1]); const u = (m[2] ?? "").toLowerCase();
  if (u === "k") v *= 1e3; if (u === "l" || u === "lakh" || u === "lac") v *= 1e5; if (u === "cr" || u === "crore") v *= 1e7;
  return { v, pct: u === "%" };
}); }

export const mockProvider: AgentProvider = {
  id: "mock",
  label: "Mock agent (demo)",
  async *stream(req: AgentRequest): AsyncGenerator<AgentEvent> {
    const agent = getAgent(req.agent);
    const last = req.messages.at(-1)?.content ?? "";
    let step = 0;
    async function* tool(text: string, run: () => Promise<string | undefined> | string | undefined): AsyncGenerator<AgentEvent> {
      const id = `s${++step}`;
      yield { type: "step", id, text };
      await sleep(260 + Math.random() * 380);
      const detail = await run();
      yield { type: "step_done", id, detail };
    }

    let rows: StockRow[] = [];
    yield* tool("Reading screener data", async () => { rows = await repo.stocks(); return `${rows.length} symbols`; });
    const ctxTicker = typeof req.pageContext.ticker === "string" ? rows.find((r) => r.ticker === req.pageContext.ticker) : undefined;
    let tickers = findTickers(last, rows);
    if (!tickers.length && ctxTicker && !/(portfolio|journal|market|screen|find|scan)/i.test(last)) tickers = [ctxTicker];
    const intent = detect(last, tickers);
    yield { type: "intent", intent };
    yield* tool(`Routing to ${agent.name} · ${lens(agent.id)}`, () => intent);

    const cards: AgentCard[] = [];
    let text = "";
    let followups: string[] = [];

    if (!rows.length && intent !== "help" && intent !== "size") {
      yield { type: "text", text: "There is no data for this mode yet. Switch the header to DEMO, or run the worker jobs to load live data." };
      yield { type: "done" };
      return;
    }

    switch (intent) {
      case "analyze": {
        const s = tickers[0];
        let bars: { close: number }[] = [];
        yield* tool(`Loading price history for ${s.ticker}`, async () => { bars = (await repo.stockDetail(s.ticker)).bars; return `${bars.length} sessions`; });
        yield* tool("Computing trend, momentum and relative strength", () => `RSI ${f1(s.rsi, 0)}, score ${s.score}`);
        const checks = [
          { label: "Above 200-day average", ok: s.above200, value: s.above200 == null ? "—" : s.above200 ? "Yes" : "No" },
          { label: "Above 50-day average", ok: s.above50, value: s.above50 == null ? "—" : s.above50 ? "Yes" : "No" },
          { label: "Within 25% of 52-week high", ok: s.pctFrom52wHigh == null ? null : s.pctFrom52wHigh >= -25, value: sgn(s.pctFrom52wHigh) },
          { label: "Beating benchmark (3 months)", ok: s.rsVsBench == null ? null : s.rsVsBench > 0, value: sgn(s.rsVsBench) },
          { label: "Return on equity ≥ 15%", ok: s.roe == null ? null : s.roe >= 15, value: s.roe == null ? "—" : `${f1(s.roe)}%` },
          { label: "Debt / equity ≤ 1×", ok: s.de == null ? null : s.de <= 100, value: s.de == null ? "—" : `${(s.de / 100).toFixed(2)}×` },
        ];
        const pass = checks.filter((c) => c.ok).length;
        cards.push({ kind: "stock", row: s, spark: bars.slice(-90).map((b) => b.close), checks });
        const view = agent.id === "value"
          ? `On quality and price: ROE ${f1(s.roe)}%, operating margin ${f1(s.opm)}%, P/E ${f1(s.pe)} and P/B ${f1(s.pb)}. ${s.pe != null && s.pe < 20 ? "Valuation sits below the 20× threshold." : "Valuation is above a 20× earnings multiple, so the margin of safety is thinner."}`
          : agent.id === "risk"
          ? `Risk view: beta ${f1(s.beta, 2)}, RSI ${f1(s.rsi, 0)}. Size from the stop, not the conviction — 1% of equity at risk per trade.`
          : `Technically ${s.name} scores ${s.score}/100 (${s.signal}). It is ${s.above200 ? "above" : "below"} its 200-day average, 1-month return ${sgn(s.ret1m)}, RSI ${f1(s.rsi, 0)}${s.setup ? `, with a ${s.setup.toLowerCase()} pattern` : ""}.`;
        text = `**${s.name} (${s.ticker})** passes ${pass} of ${checks.length} checks. ${view}`;
        followups = [`Size a position in ${s.ticker}`, `Compare ${s.ticker} vs ${rows.find((r) => r.sector === s.sector && r.ticker !== s.ticker)?.ticker ?? rows[0].ticker}`, `Find more ${s.sector} stocks above the 200-day average`];
        if (s.signal === "BUY") cards.push({ kind: "plan", title: "Before entering", steps: [
          { text: "Confirm the market trend (Overview) is above its 200-day average", done: false },
          { text: `Set the stop below the recent swing low; size so the loss at stop is ≤ 1% of equity`, done: false },
          { text: "Check results/news dates in the next 10 sessions", done: false },
          { text: "Log the plan in the Journal before placing the order with your broker", done: false },
        ] });
        break;
      }
      case "screen":
      case "signals": {
        const q = last.toLowerCase();
        let pick = rows, title = "Top-ranked by score";
        yield* tool("Applying screen filters", () => {
          if (/oversold/.test(q)) { pick = rows.filter((r) => (r.rsi ?? 100) < 35); title = "RSI below 35"; }
          else if (/overbought/.test(q)) { pick = rows.filter((r) => (r.rsi ?? 0) > 70); title = "RSI above 70"; }
          else if (/breakout/.test(q)) { pick = rows.filter((r) => r.setup === "Breakout"); title = "Breakouts near 55-day highs"; }
          else if (/quality/.test(q)) { pick = rows.filter((r) => (r.roe ?? 0) >= 18 && (r.de ?? 0) <= 80); title = "Quality: ROE ≥ 18%, low debt"; }
          else if (/value|cheap/.test(q)) { pick = rows.filter((r) => r.pe != null && r.pe > 0 && r.pe <= 22 && (r.pb ?? 99) <= 4); title = "Value: P/E ≤ 22, P/B ≤ 4"; }
          else if (/sell/.test(q)) { pick = rows.filter((r) => r.signal === "SELL"); title = "SELL labels"; }
          else if (/momentum|leader|buy|pick|signal/.test(q)) { pick = rows.filter((r) => r.signal === "BUY"); title = "BUY labels, strongest first"; }
          const sector = rows.map((r) => r.sector).find((s) => q.includes(s.toLowerCase()));
          if (sector) { pick = pick.filter((r) => r.sector === sector); title += ` · ${sector}`; }
          if (/\bus\b|america|nasdaq/.test(q)) { pick = pick.filter((r) => r.market === "US"); title += " · US"; }
          if (/india|nse|nifty/.test(q)) { pick = pick.filter((r) => r.market === "IN"); title += " · India"; }
          pick = [...pick].sort((a, b) => b.score - a.score);
          return `${pick.length} match`;
        });
        cards.push({ kind: "stocks", title, rows: pick.slice(0, 10).map(trim) });
        text = pick.length ? `${pick.length} symbol${pick.length === 1 ? "" : "s"} match **${title}**. Top ${Math.min(10, pick.length)} by composite score below — tap a row to open its chart.` : `Nothing matches **${title}** right now.`;
        followups = pick.length ? [`Analyze ${pick[0].ticker}`, pick[1] ? `Compare ${pick[0].ticker} vs ${pick[1].ticker}` : "Show the market brief", "Show oversold quality stocks"] : ["Show top picks", "Show breakouts"];
        break;
      }
      case "compare": {
        const [a, b] = tickers;
        yield* tool(`Comparing ${a.ticker} and ${b.ticker}`, () => "12 metrics");
        const row = (label: string, x: number | null, y: number | null, fmt: (v: number | null) => string, higher = true) => ({
          label, a: fmt(x), b: fmt(y), better: x == null || y == null || x === y ? null : (x > y) === higher ? "a" as const : "b" as const });
        cards.push({ kind: "compare", a, b, rows: [
          row("Score", a.score, b.score, (v) => f1(v, 0)), row("1-month return", a.ret1m, b.ret1m, (v) => sgn(v)),
          row("3-month vs benchmark", a.rsVsBench, b.rsVsBench, (v) => sgn(v)), row("RSI (14)", a.rsi, b.rsi, (v) => f1(v, 0), false),
          row("From 52-week high", a.pctFrom52wHigh, b.pctFrom52wHigh, (v) => sgn(v)), row("P/E", a.pe, b.pe, (v) => f1(v), false),
          row("Price / book", a.pb, b.pb, (v) => f1(v), false), row("Return on equity", a.roe, b.roe, (v) => (v == null ? "—" : `${f1(v)}%`)),
          row("Operating margin", a.opm, b.opm, (v) => (v == null ? "—" : `${f1(v)}%`)), row("Revenue growth", a.revGrowth, b.revGrowth, (v) => sgn(v)),
          row("Debt / equity", a.de, b.de, (v) => (v == null ? "—" : `${(v / 100).toFixed(2)}×`), false), row("Beta", a.beta, b.beta, (v) => f1(v, 2), false),
        ] });
        const wa = (cards[0] as Extract<AgentCard, { kind: "compare" }>).rows.filter((r) => r.better === "a").length;
        const wb = (cards[0] as Extract<AgentCard, { kind: "compare" }>).rows.filter((r) => r.better === "b").length;
        text = `${a.ticker} leads on ${wa} metrics, ${b.ticker} on ${wb}. ${a.score > b.score ? a.ticker : b.ticker} has the stronger composite score (${Math.max(a.score, b.score)} vs ${Math.min(a.score, b.score)}).`;
        followups = [`Analyze ${a.ticker}`, `Analyze ${b.ticker}`, `Size a position in ${a.score > b.score ? a.ticker : b.ticker}`];
        break;
      }
      case "size": {
        const nums = numbersIn(last);
        const s = tickers[0] ?? ctxTicker;
        const capital = nums.find((x) => !x.pct && x.v >= 10000)?.v ?? 1_000_000;
        const riskPct = nums.find((x) => x.pct && x.v <= 5)?.v ?? 1;
        const plain = nums.filter((x) => !x.pct && x.v < 10000 && x.v > 0).map((x) => x.v);
        let bars: { high: number; low: number; close: number }[] = [];
        if (s) yield* tool(`Measuring volatility (ATR) for ${s.ticker}`, async () => { bars = (await repo.stockDetail(s.ticker)).bars; return `${bars.length} sessions`; });
        const entry = plain[0] ?? s?.price ?? 100;
        let stop = plain[1];
        if (stop == null) {
          const tr = bars.slice(-15).map((b, i, arr) => (i ? Math.max(b.high - b.low, Math.abs(b.high - arr[i - 1].close), Math.abs(b.low - arr[i - 1].close)) : b.high - b.low));
          const atr = tr.length ? tr.reduce((x, y) => x + y, 0) / tr.length : entry * 0.03;
          stop = entry - 2 * atr;
        }
        const per = Math.abs(entry - stop);
        const riskAmt = capital * riskPct / 100;
        const qty = Math.max(0, Math.floor(riskAmt / per));
        const target = entry + (entry - stop) * 2.5;
        yield* tool("Applying risk rules (1% risk, 20% max position)", () => `${qty} shares`);
        const capped = Math.min(qty, Math.floor((capital * 0.2) / entry));
        cards.push({ kind: "sizing", currency: s?.currency ?? "INR", capital, riskPct, entry, stop, target, qty: capped, riskAmt: capped * per, value: capped * entry, pctOfCapital: (capped * entry / capital) * 100, rr: 2.5 });
        text = `With ${riskPct}% risk on ${capital.toLocaleString("en-IN")} capital, the stop ${stop < entry ? "below" : "above"} entry allows **${capped} shares**${capped < qty ? " (capped by the 20% single-position limit)" : ""}. Stop defaults to 2× ATR when you don't give one.`;
        followups = ["Check my portfolio heat", s ? `Analyze ${s.ticker}` : "Show top picks", "Size with 0.5% risk instead"];
        break;
      }
      case "portfolio": {
        const pos = await repo.positions();
        yield* tool("Loading open positions", () => `${pos.length} positions`);
        if (!pos.length) { text = "No open positions in this mode."; break; }
        const total = pos.reduce((a, p) => a + p.valueInr, 0);
        const heat = pos.reduce((a, p) => a + Math.max(0, (p.ltp - p.stop) * p.qty * (p.currency === "USD" ? 88.4 : 1)), 0) / Math.max(total, 1) * 100;
        const sectors = new Map<string, number>();
        pos.forEach((p) => { const sec = rows.find((r) => r.ticker === p.ticker)?.sector ?? "Other"; sectors.set(sec, (sectors.get(sec) ?? 0) + p.valueInr); });
        yield* tool("Computing heat and concentration", () => `heat ${heat.toFixed(1)}%`);
        const flags = [
          ...pos.filter((p) => p.ltp <= p.stop * 1.03).map((p) => `${p.ticker} is within 3% of its stop`),
          ...pos.filter((p) => p.pnlPct > 15).map((p) => `${p.ticker} is up ${p.pnlPct.toFixed(0)}% — consider trailing the stop`),
          ...[...sectors].filter(([, v]) => v / total > 0.3).map(([k]) => `${k} is over 30% of the book`),
        ];
        cards.push({ kind: "portfolio", totalInr: total, dayPnlInr: pos.reduce((a, p) => a + p.dayPnl * (p.currency === "USD" ? 88.4 : 1), 0), heatPct: heat,
          bySector: [...sectors].map(([name, v]) => ({ name, pct: v / total * 100 })).sort((a, b) => b.pct - a.pct), flags: flags.length ? flags : ["No position is near its stop; concentration within limits."] });
        text = `Open risk to stops is **${heat.toFixed(1)}%** of the book across ${pos.length} positions${heat > 6 ? " — above the 6% heat limit; no new entries until it falls." : ", inside the 6% limit."}`;
        followups = ["Review my journal", "Which position is weakest?", "Show the market brief"];
        break;
      }
      case "journal": {
        const t = await repo.trades();
        yield* tool("Reading closed trades", () => `${t.length} trades`);
        if (!t.length) { text = "No closed trades in this mode yet."; break; }
        const wins = t.filter((x) => x.pnl > 0), losses = t.filter((x) => x.pnl <= 0);
        const pf = wins.reduce((a, x) => a + x.pnl, 0) / Math.max(1, Math.abs(losses.reduce((a, x) => a + x.pnl, 0)));
        const byStrat = new Map<string, number>(); t.forEach((x) => byStrat.set(x.strategy, (byStrat.get(x.strategy) ?? 0) + x.r));
        const byTag = new Map<string, number>(); t.forEach((x) => x.tags.forEach((g) => byTag.set(g, (byTag.get(g) ?? 0) + x.r)));
        yield* tool("Grouping by strategy and tag", () => `${byStrat.size} strategies`);
        const best = [...byStrat].sort((a, b) => b[1] - a[1])[0][0];
        const worst = [...byTag].sort((a, b) => a[1] - b[1])[0][0];
        cards.push({ kind: "journal", trades: t.length, winRate: wins.length / t.length * 100, profitFactor: pf, avgR: t.reduce((a, x) => a + x.r, 0) / t.length,
          bestStrategy: best, worstTag: worst, lessons: [
            `"${worst}" trades cost the most R — add a pre-entry check for it.`,
            `${best} produced the most R; it earns the larger share of risk budget.`,
            `Average loser ${(losses.reduce((a, x) => a + x.r, 0) / Math.max(1, losses.length)).toFixed(2)}R — stops are being respected.`,
          ] });
        text = `Across ${t.length} closed trades: win rate ${(wins.length / t.length * 100).toFixed(0)}%, profit factor ${pf.toFixed(2)}.`;
        followups = [`Show ${best} trades`, "Check my portfolio heat", "What should I avoid next week?"];
        break;
      }
      case "market": {
        const idx = await repo.indices();
        yield* tool("Reading indices and breadth", () => `${idx.length} indices`);
        const buy = rows.filter((r) => r.signal === "BUY").length, sell = rows.filter((r) => r.signal === "SELL").length;
        const above = rows.filter((r) => r.above200).length;
        cards.push({ kind: "market", items: idx.map((i) => ({ name: i.name, value: i.value.toLocaleString("en-IN", { maximumFractionDigits: 0 }), chg: i.chgPct })),
          breadth: { buy, hold: rows.length - buy - sell, sell, above200: above, total: rows.length },
          notes: [above / rows.length > 0.6 ? "Breadth is healthy: most names hold above their 200-day average." : "Breadth is narrow: fewer than 60% of names are above their 200-day average.",
            `${rows.filter((r) => r.setup === "Breakout").length} breakouts and ${rows.filter((r) => r.setup === "Pullback").length} pullbacks on the watchlist.`] });
        text = `${above} of ${rows.length} names are above their 200-day average. Labels: ${buy} BUY, ${sell} SELL.`;
        followups = ["Show breakouts", "Show top picks in India", "Check my portfolio heat"];
        break;
      }
      default: {
        text = `I'm the **${agent.name}** (${agent.short.toLowerCase()}). I can analyze a symbol, run screens, size positions, compare two stocks, check portfolio risk, review your journal, or summarize the market.`;
        followups = ["Show today's market brief", "Find quality stocks above the 200-day average", `Analyze ${rows[0]?.ticker ?? "RELIANCE"}`, "Size a position: entry 1450 stop 1390 capital 10 lakh"];
      }
    }

    // stream the text in chunks so the panel feels live
    for (const chunk of text.match(/.{1,48}(\s|$)/g) ?? [text]) { yield { type: "text", text: chunk }; await sleep(28); }
    for (const c of cards) { await sleep(120); yield { type: "card", card: c }; }
    if (followups.length) yield { type: "followups", items: followups };
    yield { type: "done" };
  },
};
