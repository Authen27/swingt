/** The owner's trading profile is data, not code: governance derives every limit from it. */
export type RiskTolerance = "low" | "moderate" | "high";

export type Profile = {
  id: string;
  displayName: string;
  baseCurrency: "INR";
  capitalInr: number;
  riskTolerance: RiskTolerance;
  horizon: "swing" | "position" | "long";
  riskPerTradePct: number;
  maxPositionPct: number;
  maxHeatPct: number;
  maxPerSector: number;
  hardExclusions: { kind: "sector" | "ticker" | "asset_class"; value: string; reason: string }[];
  softPreferences: { kind: "sector" | "market" | "style"; value: string; weight: number; reason: string }[];
};

export const DEFAULT_PROFILE: Profile = {
  id: "owner",
  displayName: "Owner",
  baseCurrency: "INR",
  capitalInr: 1_000_000,
  riskTolerance: "moderate",
  horizon: "swing",
  riskPerTradePct: 1,
  maxPositionPct: 20,
  maxHeatPct: 6,
  maxPerSector: 2,
  hardExclusions: [{ kind: "asset_class", value: "derivatives", reason: "No derivatives or leverage (Desk guardrail)." }],
  softPreferences: [{ kind: "market", value: "IN", weight: 0.7, reason: "Most capital is in India." }],
};

/** Policy limits by risk tolerance. Named policy choices, not market facts — the explanation says so. */
export const LIMITS: Record<RiskTolerance, { maxVolPct: number; maxDrawdownPct: number; maxBeta: number; minScore: number }> = {
  low: { maxVolPct: 22, maxDrawdownPct: 25, maxBeta: 0.9, minScore: 60 },
  moderate: { maxVolPct: 35, maxDrawdownPct: 40, maxBeta: 1.3, minScore: 50 },
  high: { maxVolPct: 60, maxDrawdownPct: 60, maxBeta: 2, minScore: 40 },
};

export function validateProfile(p: Profile): string[] {
  const issues: string[] = [];
  if (p.riskPerTradePct > 2) issues.push("Risk per trade above 2% is outside the Desk rules.");
  if (p.maxHeatPct < p.riskPerTradePct) issues.push("Portfolio heat limit is lower than the risk of a single trade.");
  if (p.riskTolerance === "low" && p.horizon === "swing") issues.push("Low risk tolerance with a swing horizon: stops will be hit often; consider a longer horizon.");
  return issues;
}
