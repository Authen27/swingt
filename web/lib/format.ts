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

/** Large amounts: crore / lakh for INR (so a ₹5.8 lakh axis isn't "₹0 Cr"), B/T otherwise. */
export function big(v: number | null | undefined, currency = "INR"): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "—";
  if (currency === "INR") {
    const a = Math.abs(v), s = v < 0 ? "-" : "";
    if (a >= 1e12) return `${s}₹${num(a / 1e12, 2)} lakh Cr`;
    if (a >= 1e7) return `${s}₹${num(a / 1e7, 0)} Cr`;
    if (a >= 1e5) return `${s}₹${num(a / 1e5, 2)} L`;
    return `${s}₹${num(a, 0)}`;
  }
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

/** One date format per use, always in IST. Accepts a calendar date ("2026-12-08") or a timestamp. */
const dateFmt = (o: Intl.DateTimeFormatOptions) => {
  const f = new Intl.DateTimeFormat(IN, { timeZone: "Asia/Kolkata", ...o });
  return (d: string | null | undefined): string => {
    if (!d) return "—";
    const t = new Date(d);
    return Number.isNaN(t.getTime()) ? "—" : f.format(t);
  };
};
/** "8 Dec 2026": tables, logs and chart tooltips. */
export const dateShort = dateFmt({ day: "numeric", month: "short", year: "numeric" });
/** "Tue, 8 Dec": headings and page subtitles. */
export const dateHeading = dateFmt({ weekday: "short", day: "numeric", month: "short" });
/** "08 Dec": chart axes, where width is tight. */
export const dateTick = dateFmt({ day: "2-digit", month: "short" });

/** "−₹2.4k" / "+₹1.3k": compact rupee amounts that keep their sign and currency (journal calendar). */
export function signedInrK(v: number): string {
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}₹${num(Math.abs(v) / 1000, 1)}k`;
}

export function tone(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v) || v === 0) return "";
  return v > 0 ? "up" : "down";
}

export const CURRENCY_BY_MARKET: Record<string, string> = {
  IN: "INR", US: "USD", UK: "GBP", JP: "JPY", CRYPTO: "USD", METALS: "USD",
};
