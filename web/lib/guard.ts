import { json, type Codec } from "./browser-store";

/** The owner's planning capital and risk limits, set on Trade and kept in this browser. Defaults follow the Desk rules. */
export type Guard = { capital: number; riskPct: number; maxPosPct: number; maxHeatPct: number; currency: string };
export const GUARD_KEY = "swingt.guard";
export const GUARD_DEFAULT: Guard = { capital: 1_000_000, riskPct: 1, maxPosPct: 20, maxHeatPct: 6, currency: "INR" };
/** Saved guardrails, filled in with the defaults for any field an older save lacks. */
export const GUARD: Codec<Guard> = {
  parse: (raw) => { const v = json<Partial<Guard>>().parse(raw); return v && typeof v === "object" ? { ...GUARD_DEFAULT, ...v } : undefined; },
  stringify: (g) => JSON.stringify(g),
};
