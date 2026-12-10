import { z } from "zod";
import { baseSymbol } from "./symbols";

/** Lines the owner draws on a stock's price chart: their own reference for support, resistance and events.
 *  Saved per symbol in this browser (plan step 12.1), or in the owner's account when signed in (12.3, chart_drawings). */

export const DRAW_COLORS = {
  accent: { label: "Blue", css: "var(--accent)" },
  up: { label: "Green", css: "var(--up)" },
  down: { label: "Red", css: "var(--down)" },
  warn: { label: "Amber", css: "var(--warn)" },
  muted: { label: "Grey", css: "var(--muted)" },
} as const;
export type DrawColor = keyof typeof DRAW_COLORS;

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const price = z.number().finite().positive();
const base = { id: z.string().min(1).max(40), note: z.string().max(60), color: z.enum(Object.keys(DRAW_COLORS) as [DrawColor, ...DrawColor[]]) };
const point = z.object({ d: day, p: price });

const DrawingSchema = z.discriminatedUnion("kind", [
  z.object({ ...base, kind: z.literal("h"), p: price }),
  z.object({ ...base, kind: z.literal("v"), d: day }),
  z.object({ ...base, kind: z.literal("t"), a: point, b: point }),
]);
export type Drawing = z.infer<typeof DrawingSchema>;
export type DrawPoint = z.infer<typeof point>;

export const KIND_NAME: Record<Drawing["kind"], string> = { h: "Horizontal line", v: "Vertical line", t: "Trend line" };
export const MAX_DRAWINGS = 50;
/** A symbol's whole list, as the Server Action accepts it. */
export const DrawingsSchema = z.array(DrawingSchema).max(MAX_DRAWINGS);

/** Lines read back from the database: anything malformed is dropped, as with browser storage. */
export function cleanDrawings(data: unknown): Drawing[] {
  return Array.isArray(data) ? data.flatMap((d) => { const r = DrawingSchema.safeParse(d); return r.success ? [r.data] : []; }).slice(0, MAX_DRAWINGS) : [];
}

/** The database key for a symbol: the same row for TCS and TCS.NS. */
export const drawingsSymbol = (ticker: string) => baseSymbol(ticker);

/** One list per symbol, the same in DEMO (TCS) and LIVE (TCS.NS). */
export const drawingsKey = (ticker: string) => `swingt.drawings.${baseSymbol(ticker)}`;

/** Saved text → drawings. Anything malformed is dropped rather than breaking the chart. */
export function parseDrawings(raw: string | null): Drawing[] {
  if (!raw) return [];
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(data)) return [];
  return data.flatMap((d) => { const r = DrawingSchema.safeParse(d); return r.success ? [r.data] : []; }).slice(0, MAX_DRAWINGS);
}

export function loadDrawings(ticker: string): Drawing[] {
  try { return parseDrawings(localStorage.getItem(drawingsKey(ticker))); } catch { return []; }
}

export function saveDrawings(ticker: string, list: Drawing[]): void {
  try {
    if (list.length) localStorage.setItem(drawingsKey(ticker), JSON.stringify(list.slice(0, MAX_DRAWINGS)));
    else localStorage.removeItem(drawingsKey(ticker));
  } catch { /* storage full or blocked: the lines stay on screen for this visit */ }
}

/** Index of the trading day nearest to `d` in an ascending list of "YYYY-MM-DD" dates (ties go to the later day). */
export function nearestIndex(days: string[], d: string): number {
  if (!days.length) return -1;
  let lo = 0, hi = days.length - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (days[mid] < d) lo = mid + 1; else hi = mid; }
  if (lo > 0 && days[lo] > d) {
    const t = Date.parse(d), before = t - Date.parse(days[lo - 1]), after = Date.parse(days[lo]) - t;
    if (before < after) return lo - 1;
  }
  return lo;
}

export const newDrawingId = () => `D${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
