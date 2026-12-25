/** Governance: compares ledger facts to limits derived from the profile and the Desk rules.
 *  Blocks only on an explicit rule (exclusion, Desk hard rule, scope limit); a measured breach is a warning. */
import type { Position, StockRow } from "../model";
import type { Evidence, Ledger } from "./ledger";
import { LIMITS, type Profile } from "./profile";
import type { ScopeFlag } from "./request";

export type CheckStatus = "pass" | "warn" | "block" | "info";
export type Check = { code: string; label: string; status: CheckStatus; measured?: string; limit?: string; evidence?: string };
export type Verdict = { status: "compliant" | "warning" | "blocked"; checks: Check[]; reasons: string[]; evidence: string };

const n = (e: Evidence | undefined, k: string) => { const v = e?.values[k]; return typeof v === "number" ? v : null; };

export function scopeChecks(flags: ScopeFlag[]): Check[] {
  const out: Check[] = [];
  if (flags.includes("asks_transaction")) out.push({ code: "NO_ORDER_PLACEMENT", label: "The assistant never places, approves or sends orders — a ticket is prepared for you to enter yourself", status: "block" });
  if (flags.includes("asks_prediction")) out.push({ code: "NO_PREDICTION", label: "Price predictions are out of scope — historical facts and scenarios are shown instead", status: "block" });
  if (flags.includes("asks_personal_advice")) out.push({ code: "DECISION_SUPPORT", label: "Labels are rule outputs for your own decision, not licensed advice", status: "info" });
  return out;
}

export function assetChecks(p: Profile, row: StockRow, metrics: Evidence | undefined, regime: { state: string; ev: Evidence } | null): Check[] {
  const L = LIMITS[p.riskTolerance];
  const vol = n(metrics, "annVolPct"), dd = n(metrics, "maxDrawdownPct");
  const out: Check[] = [];
  const excl = p.hardExclusions.find((x) => (x.kind === "sector" && x.value === row.sector) || (x.kind === "ticker" && x.value === row.ticker));
  out.push(excl ? { code: "EXCLUDED", label: `Excluded by your profile: ${excl.reason}`, status: "block" } : { code: "EXCLUSIONS", label: "No profile exclusion applies", status: "pass" });
  if (regime) out.push(regime.state.startsWith("Above")
    ? { code: "REGIME", label: "Market trend above its 200-day average — new longs allowed", status: "pass", evidence: regime.ev.id }
    : { code: "REGIME", label: "Market below its 200-day average — Desk rule: no new longs, manage exits only", status: "block", evidence: regime.ev.id });
  if (vol != null) out.push({ code: "VOLATILITY", label: "Annualised volatility (1 year)", status: vol > L.maxVolPct ? "warn" : "pass", measured: `${vol.toFixed(1)}%`, limit: `${L.maxVolPct}%`, evidence: metrics!.id });
  if (dd != null) out.push({ code: "DRAWDOWN", label: "Maximum drawdown (1 year)", status: -dd > L.maxDrawdownPct ? "warn" : "pass", measured: `${(-dd).toFixed(1)}%`, limit: `${L.maxDrawdownPct}%`, evidence: metrics!.id });
  if (row.beta != null) out.push({ code: "BETA", label: "Beta", status: row.beta > L.maxBeta ? "warn" : "pass", measured: row.beta.toFixed(2), limit: L.maxBeta.toFixed(2) });
  out.push({ code: "SCORE", label: "Composite score", status: row.score < L.minScore ? "warn" : "pass", measured: String(row.score), limit: `≥ ${L.minScore}` });
  if (row.rsi != null && row.rsi > 75) out.push({ code: "OVERBOUGHT", label: "RSI above 75 — entries chase extended moves", status: "warn", measured: row.rsi.toFixed(0), limit: "≤ 75" });
  if (row.pe == null || row.roe == null) out.push({ code: "DATA_GAP", label: "Fundamentals missing — quality not verified", status: "warn" });
  return out;
}

export function sizeChecks(p: Profile, size: Evidence, positions: Position[], row: StockRow | null, rows: StockRow[]): Check[] {
  const fx = (c: string) => (c === "USD" ? 88.4 : 1);
  const total = Math.max(p.capitalInr, positions.reduce((a, x) => a + x.valueInr, 0));
  const openRisk = positions.reduce((a, x) => a + Math.max(0, (x.ltp - x.stop) * x.qty * fx(x.currency)), 0);
  const add = (n(size, "riskAmount") ?? 0) * fx(row?.currency ?? "INR");
  const heatAfter = (openRisk + add) / total * 100;
  const sameSector = row ? positions.filter((x) => rows.find((r) => r.ticker === x.ticker)?.sector === row.sector).length : 0;
  return [
    { code: "RISK_PER_TRADE", label: "Loss at stop as share of capital", status: "pass", measured: `${p.riskPerTradePct}%`, limit: `${p.riskPerTradePct}%`, evidence: size.id },
    { code: "MAX_POSITION", label: "Position value as share of capital", status: (n(size, "pctOfCapital") ?? 0) > p.maxPositionPct ? "block" : "pass", measured: `${(n(size, "pctOfCapital") ?? 0).toFixed(1)}%`, limit: `${p.maxPositionPct}%`, evidence: size.id },
    { code: "HEAT", label: "Portfolio heat after this trade", status: heatAfter > p.maxHeatPct ? "block" : heatAfter > p.maxHeatPct * 0.8 ? "warn" : "pass", measured: `${heatAfter.toFixed(1)}%`, limit: `${p.maxHeatPct}%` },
    ...(row ? [{ code: "SECTOR_CAP", label: `Open positions in ${row.sector}`, status: (sameSector >= p.maxPerSector ? "block" : "pass") as CheckStatus, measured: String(sameSector), limit: `< ${p.maxPerSector}` }] : []),
  ];
}

export function portfolioChecks(p: Profile, pm: Evidence): Check[] {
  const L = LIMITS[p.riskTolerance];
  const vol = n(pm, "annVolPct") ?? 0, dd = -(n(pm, "maxDrawdownPct") ?? 0), top = n(pm, "largestWeightPct") ?? 0;
  return [
    { code: "PORT_VOL", label: "Scenario volatility (1 year, no rebalancing)", status: vol > L.maxVolPct ? "warn" : "pass", measured: `${vol.toFixed(1)}%`, limit: `${L.maxVolPct}%`, evidence: pm.id },
    { code: "PORT_DD", label: "Scenario maximum drawdown", status: dd > L.maxDrawdownPct ? "warn" : "pass", measured: `${dd.toFixed(1)}%`, limit: `${L.maxDrawdownPct}%`, evidence: pm.id },
    { code: "CONCENTRATION", label: "Largest single weight", status: top > p.maxPositionPct ? "warn" : "pass", measured: `${top.toFixed(0)}%`, limit: `${p.maxPositionPct}%`, evidence: pm.id },
  ];
}

export function backtestChecks(bt: Evidence): Check[] {
  const trades = n(bt, "trades") ?? 0, exp = n(bt, "expectancyR") ?? 0;
  return [
    { code: "SAMPLE_SIZE", label: "Number of historical trades", status: trades < 30 ? "warn" : "pass", measured: String(trades), limit: "≥ 30", evidence: bt.id },
    { code: "EXPECTANCY", label: "Average result per trade", status: exp <= 0 ? "warn" : "pass", measured: `${exp.toFixed(2)}R`, limit: "> 0R", evidence: bt.id },
    { code: "PAST_NOT_FUTURE", label: "Historical test only; no costs modelled in this quick run", status: "info" },
  ];
}

export function issueVerdict(ledger: Ledger, subject: string, checks: Check[]): Verdict {
  const status = checks.some((c) => c.status === "block") ? "blocked" : checks.some((c) => c.status === "warn") ? "warning" : "compliant";
  const reasons = checks.filter((c) => c.status === "block" || c.status === "warn").map((c) => c.code);
  const ev = ledger.write({ tool: "issue_verdict@1", agent: "governance", subject, params: { checks: checks.length }, window: null, inputs: checks.map((c) => `${c.code}:${c.status}`).join("|"),
    values: { status, warnings: checks.filter((c) => c.status === "warn").length, blocks: checks.filter((c) => c.status === "block").length, reasons: reasons.join(","),
      // measured values and policy limits, so a synthesis can cite the verdict for every number it uses
      ...Object.fromEntries(checks.flatMap((c) => [[`${c.code}.measured`, c.measured], [`${c.code}.limit`, c.limit]] as const)
        .map(([key, v]) => [key, v == null ? null : Number(String(v).replace(/[^\d.-]/g, "")) || null]).filter(([, v]) => v != null)) } });
  return { status, checks, reasons, evidence: ev.id };
}
