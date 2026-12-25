/** Generated futures and options for DEMO: plausible strikes and prices around the generated share prices. Not a pricing model. */
import { contractSymbol, daysToExpiry, expired, INDEX_UNDERLYING, settlementPrice, type Contract, type ParsedContract } from "../fno";
import { istToday } from "../dates";
import { bars, indexBars, indices, stock } from "./index";

type Def = { name: string; ticker: string; index?: string; lot: number; step: number; vol: number; marginPct: number };
const DEFS: Def[] = [
  { name: "NIFTY", ticker: INDEX_UNDERLYING.NIFTY, index: "NIFTY 50", lot: 65, step: 100, vol: 0.13, marginPct: 11.5 },
  { name: "BANKNIFTY", ticker: INDEX_UNDERLYING.BANKNIFTY, index: "BANK NIFTY", lot: 30, step: 200, vol: 0.15, marginPct: 12 },
  { name: "HDFCBANK", ticker: "HDFCBANK", lot: 550, step: 20, vol: 0.22, marginPct: 18 },
  { name: "INFY", ticker: "INFY", lot: 400, step: 20, vol: 0.27, marginPct: 18 },
  { name: "RELIANCE", ticker: "RELIANCE", lot: 500, step: 20, vol: 0.24, marginPct: 18 },
  { name: "SBIN", ticker: "SBIN", lot: 750, step: 10, vol: 0.25, marginPct: 18 },
  { name: "TCS", ticker: "TCS", lot: 175, step: 40, vol: 0.24, marginPct: 18 },
];
const EACH_SIDE = 8;

export const underlyings = () => DEFS.map(({ ticker, name }) => ({ ticker, name }));

const spotOf = (d: Def) => (d.index ? indices().find((i) => i.name === d.index)!.value : stock(d.ticker)!.price);
const round = (v: number) => Math.max(0.05, Math.round(v * 20) / 20); // ₹0.05 ticks

/** The last Tuesday of the month n months ahead, when NSE's monthly contracts expire. */
function monthlyExpiry(today: string, n: number): string {
  const [y, m] = today.split("-").map(Number);
  const d = new Date(Date.UTC(y, m + n, 0));
  while (d.getUTCDay() !== 2) d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

function value(d: Def, c: Pick<ParsedContract, "kind" | "strike" | "expiry">, spot: number, today: string): number {
  const t = Math.max(0.5, daysToExpiry(c.expiry, today)) / 365;
  if (c.kind === "FUT") return round(spot * (1 + 0.065 * t));
  const move = spot * d.vol * Math.sqrt(t), away = Math.abs(spot - c.strike!) / move;
  return round(settlementPrice(c, spot) + 0.4 * move * Math.exp(-away * (0.9 + away / 3)));
}

export function contracts(ticker: string): Contract[] {
  const d = DEFS.find((x) => x.ticker === ticker);
  if (!d) return [];
  const today = istToday(), spot = spotOf(d), mid = Math.round(spot / d.step) * d.step, at = new Date().toISOString();
  const expiries = [0, 1, 2].map((n) => monthlyExpiry(today, n)).filter((e) => e > today).slice(0, 2);
  const strikes = Array.from({ length: EACH_SIDE * 2 + 1 }, (_, i) => mid + (i - EACH_SIDE) * d.step);
  const make = (kind: Contract["kind"], strike: number | null, expiry: string): Contract => {
    const ltp = value(d, { kind, strike, expiry }, spot, today);
    return { symbol: contractSymbol(d.name, kind, strike, expiry), underlying: ticker, kind, strike, expiry, lotSize: d.lot,
      marginPerLot: kind === "FUT" ? Math.round((ltp * d.lot * d.marginPct) / 100) : null, ltp, bid: Math.max(0.05, Math.round((ltp - 0.05) * 100) / 100), ask: Math.round((ltp + 0.05) * 100) / 100, at };
  };
  return expiries.flatMap((e) => [make("FUT", null, e), ...strikes.flatMap((k) => [make("CE", k, e), make("PE", k, e)])]);
}

export function price(c: ParsedContract, today: string): { price: number | null; at: string | null; settle: number | null } {
  const d = DEFS.find((x) => x.name === c.name);
  if (!d) return { price: null, at: null, settle: null };
  if (!expired(c.expiry, today)) return { price: value(d, c, spotOf(d), today), at: new Date().toISOString(), settle: null };
  const day = (d.index ? indexBars(d.index) : bars(d.ticker)).filter((b) => b.d <= c.expiry).at(-1);
  return { price: null, at: null, settle: day ? settlementPrice(c, day.close) : null };
}
