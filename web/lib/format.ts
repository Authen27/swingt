const IN = "en-IN";

export function num(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "—";
  return new Intl.NumberFormat(IN, { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(v);
}

export function pct(v: number | null | undefined, digits = 1, signed = true): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "—";
  const s = num(v, digits);
  return `${signed && v > 0 ? "+" : ""}${s}%`;
}

export function money(v: number | null | undefined, currency = "INR", digits = 2): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "—";
  try {
    return new Intl.NumberFormat(IN, { style: "currency", currency, maximumFractionDigits: digits }).format(v);
  } catch {
    return num(v, digits);
  }
}

/** Market cap / revenue: crore for INR, B/T otherwise. */
export function big(v: number | null | undefined, currency = "INR"): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "—";
  if (currency === "INR") return `₹${num(v / 1e7, 0)} Cr`;
  const a = Math.abs(v);
  const sym = currency === "USD" ? "$" : `${currency} `;
  if (a >= 1e12) return `${sym}${num(v / 1e12, 2)}T`;
  if (a >= 1e9) return `${sym}${num(v / 1e9, 1)}B`;
  if (a >= 1e6) return `${sym}${num(v / 1e6, 1)}M`;
  return `${sym}${num(v, 0)}`;
}

export function istDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat(IN, {
    timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit",
  }).format(new Date(iso)) + " IST";
}

export function tone(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v) || v === 0) return "";
  return v > 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400";
}

export const CURRENCY_BY_MARKET: Record<string, string> = {
  IN: "INR", US: "USD", UK: "GBP", JP: "JPY", CRYPTO: "USD", METALS: "USD",
};
