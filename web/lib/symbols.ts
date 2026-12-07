/** Symbol matching across data modes. DEMO names Indian stocks by their NSE symbol (RELIANCE);
 *  live data uses the exchange suffix (RELIANCE.NS, or .BO for BSE). Other markets are identical. */

export function baseSymbol(ticker: string): string {
  return ticker.trim().toUpperCase().replace(/\.(NS|BO)$/, "");
}

export function sameSymbol(a: string, b: string): boolean {
  return baseSymbol(a) === baseSymbol(b);
}

/** The row for a saved symbol: an exact ticker match first, else the same symbol in the other form. */
export function findBySymbol<T extends { ticker: string }>(rows: T[], symbol: string): T | undefined {
  return rows.find((r) => r.ticker === symbol) ?? rows.find((r) => sameSymbol(r.ticker, symbol));
}
