/** Explainability: compose statements only from ledger entries, then verify every number.
 *  A fact whose numbers aren't in its cited evidence is removed; a synthesis may add no new number. */
import type { Ledger } from "./ledger";

export type Label = "fact" | "assumption" | "synthesis" | "conclusion";
export type Statement = { text: string; label: Label; evidence: string[] };
export type Explanation = { statements: Statement[]; removed: { text: string; reason: string }[]; limits: string[] };

const BANNED = /\b(guarantee[ds]?|sure (win|thing)|can'?t lose|will (rise|fall|go up|go down|double)|risk[- ]free|moon)\b/i;

/** Numbers that name things rather than measure them ("200-day average", "NIFTY 50", "RSI (14)", "3 months"). */
const TERMS = [/\b\d+[- ](day|week|session|month|year)s?\b(?! (return|change))/gi, /\b(NIFTY|BANK NIFTY|S&P|NASDAQ|NIKKEI|FTSE)\s*\d+/gi,
  /\b(RSI|ATR|EMA|SMA)\s*\(\d+\)/gi, /\b\d+\s*(months?|sessions?)\b(?= and| so|,|\.)/gi, /[≥≤<>]\s*\d+(\.\d+)?%?/g];

function numbersOf(text: string): number[] {
  let t = text.replace(/,/g, "");
  for (const rx of TERMS) t = t.replace(rx, " ");
  return [...t.matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => Number(m[0]))
    .filter((v) => !(Number.isInteger(v) && v >= 1900 && v <= 2100)); // ignore years
}

function evidenceNumbers(ledger: Ledger, ids: string[]): number[] {
  const out: number[] = [];
  for (const id of ids) {
    const e = ledger.get(id); if (!e) continue;
    for (const v of [...Object.values(e.values), ...Object.values(e.params)]) if (typeof v === "number") out.push(v, -v, Math.abs(v));
    if (e.window) out.push(e.window.observations);
  }
  return out;
}

const close = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.051, Math.abs(b) * 0.005);

export function verify(ledger: Ledger, draft: Statement[], limits: string[]): Explanation {
  const kept: Statement[] = [], removed: Explanation["removed"] = [];
  const verifiedNums: number[] = [];
  for (const s of draft) {
    if (BANNED.test(s.text)) { removed.push({ text: s.text, reason: "tone: certainty or prediction language" }); continue; }
    const nums = numbersOf(s.text);
    if (s.label === "fact") {
      const pool = evidenceNumbers(ledger, s.evidence);
      const missing = nums.filter((x) => !pool.some((p) => close(x, p)));
      if (!s.evidence.length || missing.length) { removed.push({ text: s.text, reason: missing.length ? `number(s) without evidence: ${missing.join(", ")}` : "no evidence cited" }); continue; }
      verifiedNums.push(...nums);
    } else if (s.label === "synthesis" || s.label === "conclusion") {
      const fresh = nums.filter((x) => !verifiedNums.some((p) => close(x, p)) && !evidenceNumbers(ledger, s.evidence).some((p) => close(x, p)));
      if (fresh.length) { removed.push({ text: s.text, reason: `new number(s) in ${s.label}: ${fresh.join(", ")}` }); continue; }
    }
    kept.push(s);
  }
  return { statements: kept, removed, limits };
}

/** Helpers for composing statements with consistent number formats. */
export const fmt = {
  pct: (v: number | null | undefined, d = 1) => (v == null ? "n/a" : `${v.toFixed(d)}%`),
  num: (v: number | null | undefined, d = 2) => (v == null ? "n/a" : v.toFixed(d)),
  int: (v: number | null | undefined) => (v == null ? "n/a" : String(Math.round(v))),
};
