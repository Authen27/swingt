/** News linked to stocks, sectors and themes, and the measured move after it (plan 18.1–18.3).
 *  Every number here is measured by the worker from stored prices; nothing is a forecast. */

export type ImpactLabel = "large_after" | "large_around" | "before" | "usual";
export type Horizon = "now" | "1d" | "5d";

export type Impact = {
  symbol: string; horizon: Horizon; label: ImpactLabel; direction: "up" | "down" | "flat";
  retPct: number; excessPct: number; typicalPct: number; z: number; final: boolean;
};

/** The news analyst's view (18.4): direction and confidence only, never a number (guardrail 10, 2026-12-11). */
export type AnalystView = {
  kind: "symbol" | "sector" | "theme"; target: string; direction: "up" | "down" | "flat"; horizon: 1 | 5;
  confidence: "low" | "medium" | "high"; reason: string;
  /** Set once the horizon has closed and the worker scored the view (18.5). */
  score?: ViewScore | null;
};
export type ViewScore = { outcome: "hit" | "miss" | "unclear"; realised: "up" | "down" | "flat"; excessPct: number };
export type TrackRow = { grp: string; value: string; views: number; hits: number; misses: number; unclear: number };

export type NewsItem = {
  id: number; source: string; kind: "filing" | "news"; url: string | null; headline: string; summary: string;
  publishedAt: string; symbols: string[]; sectors: string[]; themes: string[]; impacts: Impact[]; views: AnalystView[];
};

/** Required wording beside every view (CLAUDE.md guardrail 10, owner decision 2026-12-11). */
export const VIEW_LABEL = "Analyst view, a forecast, not advice";
export const DIRECTION_TEXT = { up: "▲ Up", down: "▼ Down", flat: "▬ Flat" } as const;
export const VIEW_HORIZON_TEXT = { 1: "next session", 5: "over 5 sessions" } as const;
/** Below this many judged views a hit rate is not shown (plan 18.5). */
export const MIN_CASES = 10;
export const OUTCOME_TEXT = { hit: "✓ Right", miss: "✕ Wrong", unclear: "– Too small to judge" } as const;

/** The measured track record for views at this confidence: "Track record: right 7 of 12 judged for medium-confidence
 *  views", or "not enough history yet" below MIN_CASES. Counts are the worker's; nothing is computed here but a label. */
export function trackLine(record: TrackRow[], confidence?: AnalystView["confidence"]): string {
  const row = (confidence && record.find((r) => r.grp === "confidence" && r.value === confidence)) || null;
  const all = record.find((r) => r.grp === "all") ?? null;
  const pick = row && row.hits + row.misses >= MIN_CASES ? row : all;
  if (!pick || pick.hits + pick.misses < MIN_CASES) return "Track record: not enough history yet.";
  const scope = pick === row ? `${confidence}-confidence views` : "all views";
  return `Track record: right ${pick.hits} of ${pick.hits + pick.misses} judged for ${scope}.`;
}

/** The view on one target, if the analyst gave one. */
export function viewFor(item: NewsItem, kind: AnalystView["kind"], target: string): AnalystView | null {
  return item.views.find((v) => v.kind === kind && v.target === target) ?? null;
}

/** Plain-language labels (guardrail 9): what the measurement found, never what will happen. */
export const IMPACT_TEXT: Record<ImpactLabel, string> = {
  large_after: "Large move after the news",
  large_around: "Large move around the news",
  before: "Moved before the news",
  usual: "Within its usual range",
};
export const HORIZON_TEXT: Record<Horizon, string> = { now: "so far", "1d": "next session", "5d": "after 5 sessions" };

const THEMES: Record<string, string> = {
  "crude-oil": "Crude oil", rupee: "Rupee", rates: "Interest rates", inflation: "Inflation", monsoon: "Monsoon",
  metals: "Metals", gold: "Gold", defence: "Defence", "ai-chips": "AI chips", "budget-tax": "Budget and tax",
  china: "China", "pharma-us": "US FDA",
};
/** "crude-oil" → "Crude oil"; unknown themes are spelled out from their slug. */
export function themeText(t: string): string {
  return THEMES[t] ?? t.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());
}

export function sourceText(s: string): string {
  if (s === "finnhub") return "Finnhub";
  if (s === "sec") return "SEC filing";
  if (s === "nse") return "NSE announcement";
  if (s === "bse") return "BSE announcement";
  if (s === "demo") return "Sample headline";
  return s.startsWith("rss:") ? s.slice(4) : s;
}

const ORDER: Horizon[] = ["5d", "1d", "now"];
/** The most complete measurement for a symbol: 5 sessions, then the next session, then so far. */
export function bestImpact(item: NewsItem, symbol: string): Impact | null {
  const mine = item.impacts.filter((i) => i.symbol === symbol);
  for (const h of ORDER) { const hit = mine.find((i) => i.horizon === h); if (hit) return hit; }
  return null;
}

/** True when the item names the symbol, its sector, or neither (market-wide items are not linked to one stock). */
export function linksTo(item: NewsItem, symbol: string): boolean {
  return item.symbols.includes(symbol);
}

export type MoverRow = { ticker: string; name: string; chgPct: number; vsIndex: number | null; why: "watchlist" | "open trade" | "mover"; news: NewsItem[] };

/** Movers & news: up to `each` of your open trades, then up to `each` watchlist names (each group ranked by the size
 *  of the day's move), then the largest moves of the day either way, `limit` rows in all; each row with its most
 *  recent linked headlines (at most `perRow`). */
export function moverRows(
  stocks: { ticker: string; name: string; chgPct: number; market: string }[], news: NewsItem[],
  watch: string[], open: string[], indexChg: Record<string, number>, limit = 10, each = 3, perRow = 2,
): MoverRow[] {
  const by = new Map(stocks.map((s) => [s.ticker, s]));
  const sorted = [...news].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  const size = (t: string) => Math.abs(by.get(t)?.chgPct ?? 0);
  const out: MoverRow[] = [];
  const seen = new Set<string>();
  const add = (tickers: string[], why: MoverRow["why"], max: number) => {
    let n = 0;
    for (const t of [...new Set(tickers)].filter((x) => by.has(x)).sort((a, b) => size(b) - size(a))) {
      if (n >= max || out.length >= limit) return;
      if (seen.has(t)) continue;
      const s = by.get(t)!, ix = indexChg[s.market];
      seen.add(t); n++;
      out.push({ ticker: s.ticker, name: s.name, chgPct: s.chgPct, vsIndex: ix == null ? null : s.chgPct - ix, why,
        news: sorted.filter((x) => linksTo(x, t)).slice(0, perRow) });
    }
  };
  add(open, "open trade", each);
  add(watch, "watchlist", each);
  add(stocks.map((s) => s.ticker), "mover", limit);
  return out;
}
