import { NAV, type NavItem } from "@/components/shell/nav";

/** Pages a stock link can come from: the nav pages, named by their path without the slash. */
const PAGES: NavItem[] = NAV.flatMap((g) => g.items);
const SCREENER = PAGES.find((p) => p.href === "/screener")!;

/** Link to a stock page that remembers which page it came from, so its back link can return there. */
export function stockHref(ticker: string, from?: string): string {
  const base = `/stock/${encodeURIComponent(ticker)}`;
  return from ? `${base}?from=${encodeURIComponent(from)}` : base;
}

/** The page the stock page's back link returns to. Only nav pages are accepted; anything else means Screener. */
export function backTo(from: string | string[] | undefined): NavItem {
  const key = Array.isArray(from) ? from[0] : from;
  return PAGES.find((p) => p.href === `/${key}`) ?? SCREENER;
}
