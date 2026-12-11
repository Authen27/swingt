/** Desk provider: Orchestrator → Quant (+ Strategy) → Governance → Explainability, over one evidence ledger.
 *  The language model (Bedrock, when configured) only interprets the request; every number comes from a tool. */
import { getAgent } from "../agents";
import * as repo from "../repo";
import { getMode } from "../mode";
import type { Bar, StockRow } from "../model";
import { verify, fmt, type Statement } from "./explain";
import { assetChecks, backtestChecks, issueVerdict, portfolioChecks, scopeChecks, sizeChecks, type Check, type Verdict } from "./governance";
import { Ledger, type Evidence } from "./ledger";
import { DEFAULT_PROFILE, LIMITS, validateProfile } from "./profile";
import * as quant from "./quant";
import { activeParser, unsupportedAsks, type ParsedRequest } from "./request";
import { backtest, buildStrategy } from "./strategy";
import type { AgentCard, AgentEvent, AgentProvider, AgentRequest } from "./types";
import * as watch from "./watchlist";
import { homeIndex, windowLabel, windowSessions } from "./watchlist";
import { findBySymbol } from "../symbols";

const WATCH_MAX = 25;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Who = NonNullable<Extract<AgentEvent, { type: "step" }>["agent"]>;
const POLICY = "Limits are named policy choices derived from your profile and the Desk rules, not market facts. Past data does not predict the future; the decision is yours.";

function regimeOf(ledger: Ledger, name: string, bars: Bar[]) {
  if (bars.length < 200) return null;
  const c = bars.map((b) => b.close); const sma = c.slice(-200).reduce((a, b) => a + b, 0) / 200;
  const ev = ledger.write({ tool: "regime@1", agent: "quant", subject: name, params: { sma: 200 }, window: { from: bars.at(-200)!.d, to: bars.at(-1)!.d, observations: 200 },
    inputs: `${bars.length}:${c.at(-1)}`, values: { close: Math.round(c.at(-1)! * 100) / 100, sma200: Math.round(sma * 100) / 100, distPct: Math.round((c.at(-1)! / sma - 1) * 10000) / 100 } });
  return { state: c.at(-1)! > sma ? "Above 200-day avg" : "Below 200-day avg", ev };
}

function evidenceCard(ledger: Ledger, parser: string): AgentCard {
  return { kind: "evidence", runHash: ledger.hash(), parser, entries: ledger.entries.map((e: Evidence) => ({
    id: e.id, tool: e.tool, agent: e.agent, subject: e.subject, source: e.source, notes: e.notes,
    window: e.window ? `${e.window.from ?? "—"} → ${e.window.to ?? "—"} · ${e.window.observations} obs` : "—",
    values: Object.fromEntries(Object.entries(e.values).map(([k, v]) => [k, v])) })) };
}

function verdictCard(subject: string, v: Verdict, alternative?: string): AgentCard {
  return { kind: "verdict", subject, status: v.status, checks: v.checks, alternative, policyNote: POLICY };
}

const trim = (r: StockRow) => ({ ticker: r.ticker, name: r.name, market: r.market, currency: r.currency, price: r.price, chgPct: r.chgPct, rsi: r.rsi, ret1m: r.ret1m, score: r.score, signal: r.signal, pe: r.pe, roe: r.roe, setup: r.setup });

export const deskProvider: AgentProvider = {
  id: "desk",
  label: "Desk agents (orchestrator · quant · governance · explainability)",
  async *stream(req: AgentRequest): AsyncGenerator<AgentEvent> {
    const persona = getAgent(req.agent);
    const text = req.messages.at(-1)?.content ?? "";
    const mode = await getMode();
    const ledger = new Ledger(new Date().toISOString(), mode === "demo" ? "demo generator" : "supabase");
    const profile = DEFAULT_PROFILE;
    let k = 0;
    async function* step(agent: Who, label: string, run: () => Promise<string | undefined> | string | undefined): AsyncGenerator<AgentEvent> {
      const id = `s${++k}`; yield { type: "step", id, text: label, agent };
      await sleep(120 + Math.random() * 200);
      yield { type: "step_done", id, detail: await run() };
    }

    // ---------------------------------------------------------------- 1. Orchestrator
    let rows: StockRow[] = [];
    let pr!: ParsedRequest;
    yield* step("Orchestrator", "Loading profile and validating it", () => { const issues = validateProfile(profile); return issues.length ? `${issues.length} issue(s)` : `${profile.riskTolerance} risk · ${profile.horizon}`; });
    yield* step("Orchestrator", "Reading the universe", async () => { rows = await repo.stocks(); return `${rows.length} symbols`; });
    const ctxTicker = typeof req.pageContext.ticker === "string" ? req.pageContext.ticker : undefined;
    yield* step("Orchestrator", `Interpreting the request (${activeParser().name})`, async () => {
      pr = await activeParser().parse(text, rows, ctxTicker);
      return `${pr.intent}${pr.tickers.length ? ` · ${pr.tickers.join(", ")}` : ""}${pr.scopeFlags.length ? ` · ${pr.scopeFlags.join(", ")}` : ""}`;
    });
    yield { type: "intent", intent: pr.intent };
    const gaps = unsupportedAsks(text);
    if (gaps.length) yield { type: "text", text: `Not covered by swingT: ${gaps.map((g) => g.text).join(" ")} What follows uses what it does have.\n\n` };
    const parserLabel = pr.fallbackReason ? `${pr.parser} (${pr.fallbackReason})` : pr.parser;

    if (!rows.length && !["help", "size", "build_strategy"].includes(pr.intent)) {
      yield { type: "text", text: "No data for this mode yet. Switch the header to DEMO, or run the worker jobs to load live data." };
      yield { type: "done" }; return;
    }
    const byT = (t: string) => rows.find((r) => r.ticker === t)!;
    const bench = rows.length ? (rows.filter((r) => r.market === "IN").length >= rows.filter((r) => r.market === "US").length ? "NIFTY 50" : "S&P 500") : "NIFTY 50";
    let regime = null as unknown as ReturnType<typeof regimeOf>;
    const loadBars = async (t: string) => (await repo.stockDetail(t)).bars;

    const cards: AgentCard[] = [];
    const draft: Statement[] = [];
    const limits: string[] = ["Historical measures describe the past and do not predict returns.", `Data source: ${ledger.source}.`];
    let followups: string[] = [];
    const scope = scopeChecks(pr.scopeFlags);

    // ---------------------------------------------------------------- 2–4. route by intent
    switch (pr.intent) {
      case "analyze":
      case "explain_risk": {
        const row = byT(pr.tickers[0]);
        let bars: Bar[] = [], m1: Evidence | undefined, stress: Evidence[] = [];
        yield* step("Quant", `asset_lookup · compute_metrics for ${row.ticker}`, async () => {
          bars = await loadBars(row.ticker); quant.assetLookup(ledger, row); m1 = quant.computeMetrics(ledger, row.ticker, bars, 252); return `${bars.length} sessions`;
        });
        yield* step("Quant", "stress_window: 3, 6 and 12 months", () => { stress = quant.stressWindow(ledger, row.ticker, bars); return "3 windows"; });
        const rb = row.market === "US" ? "S&P 500" : "NIFTY 50";
        yield* step("Quant", `Market regime (${rb})`, async () => { regime = regimeOf(ledger, rb, await repo.indexBars(rb)); return regime?.state ?? "not available"; });
        let verdict!: Verdict; let alt: StockRow | undefined; let altM: Evidence | undefined;
        yield* step("Governance", "Deriving limits from profile and checking", () => {
          verdict = issueVerdict(ledger, row.ticker, [...scope, ...assetChecks(profile, row, m1, regime)]); return verdict.status;
        });
        if (verdict.reasons.some((r) => ["VOLATILITY", "DRAWDOWN", "BETA"].includes(r))) {
          yield* step("Governance", "Requesting an alternative from the same sector", async () => {
            alt = rows.filter((r) => r.sector === row.sector && r.ticker !== row.ticker && (r.beta ?? 9) < (row.beta ?? 9)).sort((a, b) => b.score - a.score)[0];
            if (alt) altM = quant.computeMetrics(ledger, alt.ticker, await loadBars(alt.ticker), 252);
            return alt ? alt.ticker : "none found";
          });
        }
        const v = (e: Evidence | undefined, key: string) => (typeof e?.values[key] === "number" ? (e!.values[key] as number) : null);
        const L = LIMITS[profile.riskTolerance];
        draft.push(
          { label: "fact", evidence: [m1!.id], text: `Over the last ${m1!.window?.observations} sessions ${row.ticker} returned ${fmt.pct(v(m1, "returnPct"))}, with annualised volatility of ${fmt.pct(v(m1, "annVolPct"))} and a maximum drawdown of ${fmt.pct(v(m1, "maxDrawdownPct"))}.` },
          { label: "fact", evidence: [stress[0].id, stress[1].id], text: `Volatility was ${fmt.pct(v(stress[0], "annVolPct"))} over 3 months and ${fmt.pct(v(stress[1], "annVolPct"))} over 6 months, so the result depends on the period chosen.` },
        );
        const look = ledger.entries.find((e) => e.tool === "asset_lookup@1" && e.subject === row.ticker)!;
        if (persona.id === "value") draft.push({ label: "fact", evidence: [look.id], text: `On fundamentals: P/E ${fmt.num(row.pe, 2)}, return on equity ${fmt.pct(row.roe, 2)}${row.de != null ? `, debt to equity ${fmt.num(row.de, 2)}` : ""}.` });
        else draft.push({ label: "fact", evidence: [look.id], text: `Its composite score is ${row.score} (${row.signal}), RSI ${fmt.num(row.rsi, 2)}, and it is ${row.above200 ? "above" : "below"} its 200-day average.` });
        if (regime) draft.push({ label: "fact", evidence: [regime.ev.id], text: `${regime.ev.subject} is ${fmt.pct(v(regime.ev, "distPct"), 2)} from its 200-day average.` });
        const warn = verdict.checks.filter((c) => c.status === "warn" && c.measured);
        if (warn.length) draft.push({ label: "synthesis", evidence: [verdict.evidence, look.id, ...warn.map((c) => c.evidence ?? "").filter(Boolean)], text: `Against your ${profile.riskTolerance}-risk limits: ${warn.map((c) => `${c.label.toLowerCase()} ${c.measured} vs ${c.limit}`).join("; ")}.` });
        if (alt && altM) draft.push({ label: "fact", evidence: [altM.id], text: `Alternative in ${row.sector}: ${alt.ticker} had annualised volatility of ${fmt.pct(v(altM, "annVolPct"))} over the same window.` });
        draft.push({ label: "assumption", evidence: [], text: `Risk limits for a ${profile.riskTolerance} profile: volatility up to ${L.maxVolPct}%, drawdown up to ${L.maxDrawdownPct}%.` });
        draft.push({ label: "conclusion", evidence: [verdict.evidence], text: verdict.status === "compliant" ? "The idea fits your profile and the Desk rules on these measures. The decision is yours." : verdict.status === "warning" ? "The idea breaches at least one measured limit; size down or wait, and the decision is yours." : "A hard rule blocks a new entry here; manage existing positions only." });
        cards.push({ kind: "stock", row, spark: bars.slice(-90).map((b) => b.close), checks: [] }, verdictCard(row.ticker, verdict, alt ? `${alt.ticker} (${alt.name}) — lower beta, score ${alt.score}` : undefined),
          { kind: "stress", ticker: row.ticker, rows: stress.map((e) => ({ window: `${e.params.days} sessions`, returnPct: v(e, "returnPct"), volPct: v(e, "annVolPct"), ddPct: v(e, "maxDrawdownPct") })) });
        followups = [`Size a position in ${row.ticker}`, alt ? `Compare ${row.ticker} vs ${alt.ticker}` : `Backtest a breakout strategy on ${row.ticker}`, "Check my portfolio heat"];
        break;
      }

      case "compare":
      case "scenario": {
        const tick = pr.weights ? Object.keys(pr.weights) : pr.tickers.slice(0, 5);
        const series: Record<string, Bar[]> = {}; const ms: Record<string, Evidence> = {};
        yield* step("Quant", `compute_metrics for ${tick.join(", ")}`, async () => {
          for (const t of tick) { series[t] = await loadBars(t); quant.assetLookup(ledger, byT(t)); ms[t] = quant.computeMetrics(ledger, t, series[t], 252); }
          return `${tick.length} assets`;
        });
        let corr!: Evidence;
        yield* step("Quant", "correlation_matrix (6 months)", () => { corr = quant.correlation(ledger, series, 126); return `${Object.keys(corr.values).length} pairs`; });
        const v = (e: Evidence, key: string) => (typeof e.values[key] === "number" ? (e.values[key] as number) : null);
        if (pr.intent === "scenario" && pr.weights) {
          let pm!: Evidence, verdict!: Verdict;
          yield* step("Quant", "portfolio_metrics (no rebalancing)", () => { pm = quant.portfolioMetrics(ledger, pr.weights!, series, 252); return `vol ${v(pm, "annVolPct")}%`; });
          yield* step("Governance", "Checking scenario against profile limits", () => { verdict = issueVerdict(ledger, "scenario", [...scope, ...portfolioChecks(profile, pm)]); return verdict.status; });
          draft.push({ label: "fact", evidence: [pm.id], text: `The scenario returned ${fmt.pct(v(pm, "returnPct"))} over one year with annualised volatility of ${fmt.pct(v(pm, "annVolPct"))} and a maximum drawdown of ${fmt.pct(v(pm, "maxDrawdownPct"))}.` });
          draft.push({ label: "conclusion", evidence: [verdict.evidence], text: verdict.status === "compliant" ? "The simulated mix stays inside your limits on these measures." : "The simulated mix breaches at least one limit; see the checks." });
          cards.push({ kind: "scenario", weights: tick.map((t) => ({ ticker: t, pct: pr.weights![t] })), returnPct: v(pm, "returnPct"), volPct: v(pm, "annVolPct"), ddPct: v(pm, "maxDrawdownPct"),
            correlations: Object.entries(corr.values).map(([pair, value]) => ({ pair, value: typeof value === "number" ? value : null })) }, verdictCard("scenario", verdict));
          followups = ["Make it 70/30 instead", "Check my portfolio heat"];
        } else {
          const [a, b] = tick.map(byT);
          const checks: Check[] = [];
          yield* step("Governance", "Checking each asset against profile limits", () => { for (const t of tick) checks.push(...assetChecks(profile, byT(t), ms[t], null).filter((c) => c.status !== "pass").map((c) => ({ ...c, label: `${t}: ${c.label}` }))); return `${checks.length} flags`; });
          const verdict = issueVerdict(ledger, tick.join(" vs "), [...scope, ...checks]);
          for (const t of tick) draft.push({ label: "fact", evidence: [ms[t].id], text: `${t}: ${fmt.pct(v(ms[t], "returnPct"))} over one year, volatility ${fmt.pct(v(ms[t], "annVolPct"))}, maximum drawdown ${fmt.pct(v(ms[t], "maxDrawdownPct"))}.` });
          const pair = Object.entries(corr.values)[0];
          if (pair && typeof pair[1] === "number") draft.push({ label: "fact", evidence: [corr.id], text: `Six-month correlation between ${pair[0].replace("~", " and ")} is ${fmt.num(pair[1], 2)}${pair[1] > 0.7 ? ", so holding both adds little diversification" : ""}.` });
          draft.push({ label: "conclusion", evidence: [verdict.evidence], text: "This is a factual comparison against your limits, not a ranking." });
          const row = (label: string, x: number | null, y: number | null, f: (n: number | null) => string, higher = true) => ({ label, a: f(x), b: f(y), better: x == null || y == null || x === y ? null : (x > y) === higher ? "a" as const : "b" as const });
          cards.push({ kind: "compare", a, b, rows: [
            row("Score", a.score, b.score, (n) => fmt.int(n)), row("1-year return", v(ms[a.ticker], "returnPct"), v(ms[b.ticker], "returnPct"), (n) => fmt.pct(n)),
            row("Volatility", v(ms[a.ticker], "annVolPct"), v(ms[b.ticker], "annVolPct"), (n) => fmt.pct(n), false),
            row("Max drawdown", v(ms[a.ticker], "maxDrawdownPct"), v(ms[b.ticker], "maxDrawdownPct"), (n) => fmt.pct(n)),
            row("P/E", a.pe, b.pe, (n) => fmt.num(n, 1), false), row("Return on equity", a.roe, b.roe, (n) => fmt.pct(n)), row("Beta", a.beta, b.beta, (n) => fmt.num(n), false),
          ] }, verdictCard(tick.join(" vs "), verdict));
          followups = [`Analyze ${a.ticker}`, `Analyze ${b.ticker}`, `Scenario: 50% ${a.ticker} 50% ${b.ticker}`];
        }
        break;
      }

      case "size": {
        const t = pr.tickers[0] ?? ctxTicker;
        const row = t ? byT(t) : null;
        const plain = pr.numbers.filter((x) => !x.pct && x.v < 100000 && x.v > 0).map((x) => x.v);
        const capital = pr.numbers.find((x) => !x.pct && x.v >= 100000)?.v ?? profile.capitalInr;
        const riskPct = pr.numbers.find((x) => x.pct && x.v <= 3)?.v ?? profile.riskPerTradePct;
        let size!: Evidence, verdict!: Verdict; const positions = await repo.positions();
        yield* step("Quant", "position_size from stop distance", async () => {
          const entry = plain[0] ?? row?.price ?? 100;
          let stop = plain[1];
          if (stop == null && row) { const bars = await loadBars(row.ticker); stop = entry - 2 * quant.atr(bars.slice(-60)); }
          size = quant.positionSize(ledger, { ticker: row?.ticker ?? "custom", currency: row?.currency ?? "INR", capital, riskPct, maxPosPct: profile.maxPositionPct, entry, stop: stop ?? entry * 0.95, rr: 2.5 });
          return `${size.values.qty} shares`;
        });
        yield* step("Governance", "Risk per trade, position cap, heat, sector cap", () => { verdict = issueVerdict(ledger, row?.ticker ?? "custom", [...scope, ...sizeChecks({ ...profile, riskPerTradePct: riskPct }, size, positions, row, rows)]); return verdict.status; });
        const sv = (key: string) => size.values[key] as number;
        draft.push({ label: "fact", evidence: [size.id], text: `Risking ${riskPct}% of ${capital} with a stop ${fmt.pct(sv("stopDistancePct"), 2)} away allows ${sv("qty")} shares, a position of ${fmt.num(sv("positionValue"), 2)} (${fmt.pct(sv("pctOfCapital"))} of capital).` });
        if (size.values.capped) draft.push({ label: "fact", evidence: [size.id], text: `The risk budget allowed ${sv("qtyByRisk")} shares; the ${profile.maxPositionPct}% position cap reduces it to ${sv("qtyByCap")}.` });
        draft.push({ label: "assumption", evidence: [], text: "When no stop is given, it defaults to twice the 14-day average true range below entry." });
        draft.push({ label: "conclusion", evidence: [verdict.evidence], text: verdict.status === "blocked" ? "A Desk rule blocks this size; see the checks." : "The size respects your risk rules; you place the order with your broker." });
        cards.push({ kind: "sizing", currency: row?.currency ?? "INR", capital, riskPct, entry: size.params.entry as number, stop: size.params.stop as number, target: sv("target"),
          qty: sv("qty"), riskAmt: sv("riskAmount"), value: sv("positionValue"), pctOfCapital: sv("pctOfCapital"), rr: 2.5 }, verdictCard(row?.ticker ?? "position", verdict));
        if (pr.scopeFlags.includes("asks_transaction") || /ticket|order/i.test(text))
          cards.push({ kind: "ticket", ticker: row?.ticker ?? "—", side: "BUY", qty: sv("qty"), entry: size.params.entry as number, stop: size.params.stop as number, target: sv("target"), currency: row?.currency ?? "INR", broker: row?.market === "US" ? "your US broker" : "Upstox" });
        followups = ["Check my portfolio heat", row ? `Analyze ${row.ticker}` : "Show top picks", "Size with 0.5% risk instead"];
        break;
      }

      case "build_strategy":
      case "backtest": {
        const prior = [...req.messages].reverse().find((m) => m.role === "user" && /strategy|rsi|breakout|cross|52-week|pullback/i.test(m.content) && m.content !== text)?.content;
        const spec = buildStrategy(/strategy|rsi|breakout|cross|52-week|pullback|high/i.test(text) ? text : prior ?? text);
        yield* step("Strategy", "Translating the description into rules", () => spec.name);
        cards.push({ kind: "strategy", name: spec.name, rules: spec.rules, assumptions: spec.assumptions, prompt: text });
        if (pr.intent === "build_strategy") {
          draft.push({ label: "assumption", evidence: [], text: `Interpreted as a ${spec.name.toLowerCase()} strategy with a ${spec.stopAtr}× ATR stop and a ${spec.targetR}R target. Edit the wording to change a rule.` });
          followups = ["Backtest it on India large caps", "Backtest it on US large caps", "Make the stop 1.5 ATR and trail on the 20-day"];
          break;
        }
        const universe = pr.tickers.length ? pr.tickers : rows.filter((r) => r.market === (/\bus\b|nasdaq|s&p/i.test(text) ? "US" : "IN")).sort((a, b) => (b.mcap ?? 0) - (a.mcap ?? 0)).slice(0, 20).map((r) => r.ticker);
        const series: Record<string, Bar[]> = {};
        let res!: ReturnType<typeof backtest>, verdict!: Verdict;
        yield* step("Quant", `Loading history for ${universe.length} symbols`, async () => { for (const t of universe) series[t] = await loadBars(t); return `${Object.values(series).reduce((a, b) => a + b.length, 0)} bars`; });
        yield* step("Strategy", "Running the backtest (next-day open entries)", () => { res = backtest(ledger, spec, series); return `${res.trades.length} trades`; });
        yield* step("Governance", "Sample size and expectancy checks", () => { verdict = issueVerdict(ledger, spec.name, [...scope, ...backtestChecks(res.ev)]); return verdict.status; });
        const bv = (key: string) => (typeof res.ev.values[key] === "number" ? (res.ev.values[key] as number) : null);
        draft.push({ label: "fact", evidence: [res.ev.id], text: `Across ${universe.length} symbols the rules produced ${bv("trades")} trades: win rate ${fmt.pct(bv("winRatePct"))}, profit factor ${fmt.num(bv("profitFactor"))}, average ${fmt.num(bv("expectancyR"))}R per trade.` });
        draft.push({ label: "fact", evidence: [res.ev.id], text: `Risking ${spec.riskPct}% per trade, equity would have changed ${fmt.pct(bv("equityReturnPct"))} with a maximum drawdown of ${fmt.pct(bv("maxDrawdownPct"))}.` });
        draft.push({ label: "conclusion", evidence: [verdict.evidence], text: verdict.status === "compliant" ? "The rules show a positive historical record on this sample; paper-trade them before using real money." : "The record is too thin or negative to rely on; refine the rules or widen the sample." });
        limits.push(...spec.assumptions);
        cards.push({ kind: "backtest", name: spec.name, universe: universe.length, trades: bv("trades") ?? 0, winRatePct: bv("winRatePct"), profitFactor: bv("profitFactor"), expectancyR: bv("expectancyR"),
          totalR: bv("totalR"), equityReturnPct: bv("equityReturnPct"), maxDrawdownPct: bv("maxDrawdownPct"), curve: res.curve, sample: res.trades.slice(-8).reverse().map((t) => ({ ticker: t.ticker, entryDate: t.entryDate, exitDate: t.exitDate, r: Math.round(t.r * 100) / 100, reason: t.reason })) },
          verdictCard(spec.name, verdict));
        followups = ["Make the stop 1.5 ATR and trail on the 20-day", "Backtest it on US large caps", "Show today's breakouts"];
        break;
      }

      case "screen": {
        const q = text.toLowerCase();
        let name = "Top-ranked by score", test: (r: StockRow) => boolean = () => true;
        if (/oversold/.test(q)) { name = "RSI below 35"; test = (r) => (r.rsi ?? 100) < 35; }
        else if (/overbought/.test(q)) { name = "RSI above 70"; test = (r) => (r.rsi ?? 0) > 70; }
        else if (/breakout/.test(q)) { name = "Breakouts"; test = (r) => r.setup === "Breakout"; }
        else if (/pullback/.test(q)) { name = "Pullbacks in uptrend"; test = (r) => r.setup === "Pullback"; }
        else if (/quality/.test(q)) { name = "Quality: ROE ≥ 18%, low debt"; test = (r) => (r.roe ?? 0) >= 18 && (r.de ?? 0) <= 80; }
        else if (/value|cheap/.test(q)) { name = "Value: P/E ≤ 22, P/B ≤ 4"; test = (r) => r.pe != null && r.pe > 0 && r.pe <= 22 && (r.pb ?? 99) <= 4; }
        else if (/sell/.test(q)) { name = "SELL labels"; test = (r) => r.signal === "SELL"; }
        else if (/momentum|leader|buy|pick/.test(q)) { name = "BUY labels"; test = (r) => r.signal === "BUY"; }
        const sector = rows.map((r) => r.sector).find((s) => q.includes(s.toLowerCase()));
        const mk = /\bus\b|nasdaq/.test(q) ? "US" : /india|nse|nifty/.test(q) ? "IN" : null;
        if (/above (the )?200/.test(q)) { const t0 = test; test = (r) => t0(r) && !!r.above200; name += " · above 200-day"; }
        const t1 = test; test = (r) => t1(r) && (!sector || r.sector === sector) && (!mk || r.market === mk);
        if (sector) name += ` · ${sector}`; if (mk) name += ` · ${mk === "US" ? "US" : "India"}`;
        let s!: ReturnType<typeof quant.screen>;
        yield* step("Quant", `screen: ${name}`, () => { s = quant.screen(ledger, rows, name, test); return `${s.rows.length} matches`; });
        yield* step("Quant", `Market regime (${bench})`, async () => { regime = regimeOf(ledger, bench, await repo.indexBars(bench)); return regime?.state ?? "not available"; });
        const verdict = issueVerdict(ledger, name, [...scope, ...(regime ? assetChecks(profile, s.rows[0] ?? rows[0], undefined, regime).filter((c) => c.code === "REGIME") : [])]);
        draft.push({ label: "fact", evidence: [s.ev.id], text: `${s.rows.length} of ${rows.length} symbols match ${name}.` });
        if (regime) draft.push({ label: "fact", evidence: [regime.ev.id], text: `${bench} is ${fmt.pct(regime.ev.values.distPct as number, 2)} from its 200-day average.` });
        cards.push({ kind: "stocks", title: name, rows: s.rows.slice(0, 10).map(trim) }, verdictCard(name, verdict));
        followups = s.rows.length ? [`Analyze ${s.rows[0].ticker}`, s.rows[1] ? `Compare ${s.rows[0].ticker} vs ${s.rows[1].ticker}` : "Show the market brief", "Backtest a breakout strategy on India large caps"] : ["Show top picks", "Show breakouts"];
        break;
      }

      case "portfolio": {
        const pos = await repo.positions();
        if (!pos.length) { draft.push({ label: "assumption", evidence: [], text: "No open positions in this mode." }); break; }
        const fx = (c: string) => (c === "USD" ? 88.4 : 1);
        let ev!: Evidence;
        yield* step("Quant", "portfolio heat and concentration", () => {
          const total = pos.reduce((a, p) => a + p.valueInr, 0);
          const heat = pos.reduce((a, p) => a + Math.max(0, (p.ltp - p.stop) * p.qty * fx(p.currency)), 0) / total * 100;
          const sec = new Map<string, number>(); pos.forEach((p) => { const s = rows.find((r) => r.ticker === p.ticker)?.sector ?? "Other"; sec.set(s, (sec.get(s) ?? 0) + p.valueInr / total * 100); });
          ev = ledger.write({ tool: "portfolio_heat@1", agent: "quant", subject: "open positions", params: { positions: pos.length }, window: null, inputs: pos.map((p) => `${p.ticker}:${p.qty}:${p.ltp}`).join("|"),
            values: { totalInr: Math.round(total), heatPct: Math.round(heat * 100) / 100, dayPnlInr: Math.round(pos.reduce((a, p) => a + p.dayPnl * fx(p.currency), 0)), largestSectorPct: Math.round(Math.max(...sec.values()) * 100) / 100, ...Object.fromEntries([...sec].map(([k2, v]) => [`sector:${k2}`, Math.round(v * 10) / 10])) } });
          return `heat ${ev.values.heatPct}%`;
        });
        const heat = ev.values.heatPct as number;
        const checks: Check[] = [{ code: "HEAT", label: "Open risk to stops", status: heat > profile.maxHeatPct ? "block" : heat > profile.maxHeatPct * 0.8 ? "warn" : "pass", measured: `${heat}%`, limit: `${profile.maxHeatPct}%`, evidence: ev.id },
          ...pos.filter((p) => p.ltp <= p.stop * 1.03).map((p) => ({ code: "NEAR_STOP", label: `${p.ticker} within 3% of its stop`, status: "warn" as const })),
          ...pos.filter((p) => p.pnlPct > 15).map((p) => ({ code: "TRAIL", label: `${p.ticker} up ${p.pnlPct.toFixed(0)}% — consider trailing the stop`, status: "info" as const }))];
        const verdict = issueVerdict(ledger, "portfolio", checks);
        draft.push({ label: "fact", evidence: [ev.id], text: `Open risk to stops is ${fmt.pct(heat, 2)} of the book across ${pos.length} positions; the largest sector is ${fmt.pct(ev.values.largestSectorPct as number, 2)} of value.` });
        draft.push({ label: "conclusion", evidence: [verdict.evidence], text: heat > profile.maxHeatPct ? "Heat is above the limit: no new entries until it falls." : "Heat is inside the limit." });
        cards.push({ kind: "portfolio", totalInr: ev.values.totalInr as number, dayPnlInr: ev.values.dayPnlInr as number, heatPct: heat,
          bySector: Object.entries(ev.values).filter(([key]) => key.startsWith("sector:")).map(([key, v]) => ({ name: key.slice(7), pct: v as number })).sort((a, b) => b.pct - a.pct),
          flags: checks.filter((c) => c.status !== "pass").map((c) => c.label) }, verdictCard("portfolio", verdict));
        followups = ["Review my journal", "Show today's breakouts", "Summarize today's market"];
        break;
      }

      case "journal": {
        const t = await repo.trades();
        if (!t.length) { draft.push({ label: "assumption", evidence: [], text: "No closed trades in this mode yet." }); break; }
        let ev!: Evidence;
        yield* step("Quant", "journal statistics by strategy and tag", () => {
          const wins = t.filter((x) => x.pnl > 0), losses = t.filter((x) => x.pnl <= 0);
          const byS = new Map<string, number>(); t.forEach((x) => byS.set(x.strategy, (byS.get(x.strategy) ?? 0) + x.r));
          const byG = new Map<string, number>(); t.forEach((x) => x.tags.forEach((g) => byG.set(g, (byG.get(g) ?? 0) + x.r)));
          const r2 = (x: number) => Math.round(x * 100) / 100;
          ev = ledger.write({ tool: "journal_stats@1", agent: "quant", subject: "closed trades", params: { trades: t.length }, window: { from: t.at(-1)!.date, to: t[0].date, observations: t.length }, inputs: t.map((x) => x.id).join(","),
            values: { trades: t.length, winRatePct: r2(wins.length / t.length * 100), profitFactor: r2(wins.reduce((a, x) => a + x.pnl, 0) / Math.max(1, Math.abs(losses.reduce((a, x) => a + x.pnl, 0)))),
              avgR: r2(t.reduce((a, x) => a + x.r, 0) / t.length), avgLossR: r2(losses.reduce((a, x) => a + x.r, 0) / Math.max(1, losses.length)),
              bestStrategy: [...byS].sort((a, b) => b[1] - a[1])[0][0], worstTag: [...byG].sort((a, b) => a[1] - b[1])[0][0] } });
          return `${t.length} trades`;
        });
        const jv = ev.values as Record<string, number | string>;
        draft.push({ label: "fact", evidence: [ev.id], text: `Across ${jv.trades} closed trades: win rate ${fmt.pct(jv.winRatePct as number)}, profit factor ${fmt.num(jv.profitFactor as number)}, average ${fmt.num(jv.avgR as number)}R.` });
        draft.push({ label: "synthesis", evidence: [ev.id], text: `Trades tagged "${jv.worstTag}" cost the most; ${jv.bestStrategy} produced the most.` });
        cards.push({ kind: "journal", trades: jv.trades as number, winRate: jv.winRatePct as number, profitFactor: jv.profitFactor as number, avgR: jv.avgR as number, bestStrategy: String(jv.bestStrategy), worstTag: String(jv.worstTag),
          lessons: [`Add a pre-entry check for "${jv.worstTag}".`, `Give ${jv.bestStrategy} the larger share of the risk budget.`, `Average loser ${jv.avgLossR}R — stops are being respected.`] });
        followups = [`Backtest ${String(jv.bestStrategy).toLowerCase()}`, "Check my portfolio heat", "What should I avoid next week?"];
        break;
      }

      case "market": {
        const idx = await repo.indices();
        yield* step("Quant", `Market regime (${bench}) and breadth`, async () => { regime = regimeOf(ledger, bench, await repo.indexBars(bench)); return regime?.state ?? "n/a"; });
        const buy = rows.filter((r) => r.signal === "BUY").length, sell = rows.filter((r) => r.signal === "SELL").length, above = rows.filter((r) => r.above200).length;
        const b = ledger.write({ tool: "breadth@1", agent: "quant", subject: "universe", params: {}, window: null, inputs: rows.map((r) => `${r.ticker}:${r.signal}`).join("|"),
          values: { total: rows.length, above200: above, buy, sell, breakouts: rows.filter((r) => r.setup === "Breakout").length } });
        draft.push({ label: "fact", evidence: [b.id], text: `${above} of ${rows.length} names are above their 200-day average; labels show ${buy} BUY and ${sell} SELL.` });
        if (regime) draft.push({ label: "fact", evidence: [regime.ev.id], text: `${bench} is ${fmt.pct(regime.ev.values.distPct as number, 2)} from its 200-day average.` });
        cards.push({ kind: "market", items: idx.map((i) => ({ name: i.name, value: i.value.toLocaleString("en-IN", { maximumFractionDigits: 0 }), chg: i.chgPct })),
          breadth: { buy, hold: rows.length - buy - sell, sell, above200: above, total: rows.length }, notes: [regime?.state.startsWith("Above") ? "New longs allowed under the Desk rules." : "No new longs; manage exits only."] });
        followups = ["Show today's breakouts", "Show top picks in India", "Check my portfolio heat"];
        break;
      }

      case "watchlist_check": {
        // Symbols: named in the question, else the browser watchlist the panel sends with every request.
        const saved = Array.isArray(req.pageContext.watchlist)
          ? (req.pageContext.watchlist as unknown[]).filter((x): x is string => typeof x === "string" && x.length > 0 && x.length <= 24).slice(0, WATCH_MAX) : [];
        const wanted = /watch ?list/i.test(text) && saved.length ? saved : pr.tickers.length ? pr.tickers : saved;
        const found: StockRow[] = [];
        for (const t of wanted) { const r = findBySymbol(rows, t); if (r && !found.includes(r)) found.push(r); }
        const missing = wanted.filter((t) => !findBySymbol(rows, t));
        if (!found.length) {
          draft.push({ label: "assumption", evidence: [], text: "Your watchlist has no symbols with data in this mode. Add symbols on the Watchlist page, or name them, for example: what changed for TCS and INFY?" });
          followups = ["Summarize today's market", "Show top picks"];
          break;
        }
        const sessions = windowSessions(text), when = windowLabel(sessions);
        const evs: Evidence[] = [];
        yield* step("Quant", `move_vs_index for ${found.length} names (${when})`, async () => {
          const names = [...new Set(found.map((r) => homeIndex(r)).filter((x): x is string => !!x))];
          const idx = Object.fromEntries(await Promise.all(names.map(async (n) => [n, await repo.indexBars(n)] as const)));
          const hist = await Promise.all(found.map((r) => repo.bars(r.ticker)));
          found.forEach((r, i) => { const n = homeIndex(r); evs.push(watch.moveVsIndex(ledger, r.ticker, hist[i], n && idx[n]?.length ? n : null, n ? idx[n] ?? [] : [], sessions)); });
          return `${evs.filter((e) => e.values.returnPct != null).length} of ${evs.length} with history`;
        });
        const ranked = watch.rankWatchlist(evs);
        const flagged = ranked.filter((r) => r.flags.length);
        const largest = ranked.find((r) => r.flags.includes("Largest move in the list"))?.ticker ?? null;
        const sum = ledger.write({ tool: "watchlist_summary@1", agent: "quant", subject: "watchlist", params: { sessions }, window: null,
          inputs: evs.map((e) => e.id).join(","), values: { names: ranked.length, flagged: flagged.length, largest } });
        draft.push({ label: "fact", evidence: [sum.id], text: `${flagged.length} of ${ranked.length} names stand out ${when}${largest ? `; the largest move is ${largest}` : ""}.` });
        for (const r of flagged.slice(0, 6)) draft.push({ label: "fact", evidence: [r.evidence], text: r.statement });
        draft.push({ label: "assumption", evidence: [], text: `A name stands out when its move relative to its home index is more than twice its usual move over the same span (capped at ${watch.CAP_PCT}%), when it crossed its 200-day average, or when RSI (14) crossed ${watch.RSI_UPPER} or ${watch.RSI_LOWER}. The usual move comes from the ${watch.TYPICAL_SESSIONS} sessions before the window.` });
        draft.push({ label: "conclusion", evidence: [sum.id], text: "These are price facts against each name's own usual range, not a view on any name." });
        if (missing.length) limits.push(`Not in the data for this mode: ${missing.join(", ")}.`);
        limits.push("Daily closes only: no news, results dates or analyst targets are included.");
        if (scope.length) cards.push(verdictCard("watchlist", issueVerdict(ledger, "watchlist", scope)));
        const byTicker = (t: string) => found.find((r) => r.ticker === t)!;
        cards.push({ kind: "watchlist", title: `Watchlist · ${when}`, asOf: evs.map((e) => e.window?.to).filter(Boolean).sort().at(-1) ?? null,
          rows: ranked.map((r) => ({ ticker: r.ticker, name: byTicker(r.ticker).name, currency: byTicker(r.ticker).currency, close: r.close, movePct: r.movePct,
            index: r.index, indexMovePct: r.indexMovePct, excessPct: r.excessPct, typicalPct: r.typicalPct, flags: r.flags })),
          notes: [...new Set(evs.flatMap((e) => e.notes.filter((n) => !n.startsWith("Usual move from"))))] });
        followups = [flagged[0] ? `Analyze ${flagged[0].ticker}` : "Summarize today's market",
          sessions === 1 ? "What changed on my watchlist this week?" : "What changed on my watchlist today?", "Show today's breakouts"];
        break;
      }

      default:
        draft.push({ label: "assumption", evidence: [], text: `I'm the ${persona.name}. Ask me to analyze or compare symbols, test a portfolio mix, size a position, run a screen, review your portfolio or journal, describe a strategy in plain English, or backtest it.` });
        followups = ["Summarize today's market", `Analyze ${rows[0]?.ticker ?? "RELIANCE"}`, "Strategy: buy near the 52-week high with a trailing stop", "Scenario: 60% NIFTYBEES 40% GOLDBEES"];
    }

    // ---------------------------------------------------------------- 5. Explainability
    let exp!: ReturnType<typeof verify>;
    yield* step("Explainability", "Composing from the ledger and verifying every number", () => { exp = verify(ledger, draft, limits); return `${exp.statements.length} kept · ${exp.removed.length} removed`; });
    const summary = exp.statements.find((s) => s.label === "conclusion")?.text ?? exp.statements[0]?.text ?? "";
    for (const chunk of summary.match(/.{1,48}(\s|$)/g) ?? [summary]) { yield { type: "text", text: chunk }; await sleep(20); }
    for (const c of cards) { await sleep(80); yield { type: "card", card: c }; }
    if (exp.statements.length > 1 || exp.removed.length) yield { type: "card", card: { kind: "explanation", statements: exp.statements, removed: exp.removed, limits: exp.limits } };
    if (ledger.entries.length) yield { type: "card", card: evidenceCard(ledger, parserLabel) };
    if (followups.length) yield { type: "followups", items: followups };
    yield { type: "done" };
  },
};
