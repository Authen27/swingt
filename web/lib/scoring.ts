import type { SignalSide } from "./model";

/** Composite 0–100 score from trend, momentum, relative strength, RSI zone and quality.
 *  Labels follow the owner's choice to mirror BUY/HOLD/SELL wording (decision support, not advice). */
export function score(x: {
  above200: boolean | null; above50: boolean | null; ret1m: number | null; ret3m: number | null;
  rsVsBench: number | null; rsi: number | null; roe: number | null; de: number | null;
}): number {
  let s = 50;
  if (x.above200 !== null) s += x.above200 ? 12 : -12;
  if (x.above50 !== null) s += x.above50 ? 8 : -8;
  if (x.ret1m !== null) s += Math.max(-8, Math.min(8, x.ret1m * 0.8));
  if (x.ret3m !== null) s += Math.max(-8, Math.min(8, x.ret3m * 0.4));
  if (x.rsVsBench !== null) s += Math.max(-8, Math.min(8, x.rsVsBench * 0.5));
  if (x.rsi !== null) s += x.rsi > 75 ? -6 : x.rsi < 30 ? -4 : x.rsi >= 50 && x.rsi <= 68 ? 4 : 0;
  if (x.roe !== null) s += x.roe >= 18 ? 4 : x.roe < 8 ? -4 : 0;
  if (x.de !== null) s += x.de <= 50 ? 2 : x.de > 150 ? -4 : 0;
  return Math.round(Math.max(0, Math.min(100, s)));
}

export function label(sc: number): SignalSide {
  return sc >= 66 ? "BUY" : sc <= 36 ? "SELL" : "HOLD";
}
