/** The one list of pages: the sidebar, the phone bottom bar and the More page all read it, so they can't drift. */
export type NavItem = { href: string; label: string; icon: string };

export const NAV: { group: string; items: NavItem[] }[] = [
  { group: "Markets", items: [
    { href: "/overview", label: "Overview", icon: "overview" },
    { href: "/briefing", label: "Briefing", icon: "briefing" },
    { href: "/screener", label: "Screener", icon: "screener" },
    { href: "/watchlist", label: "Watchlist", icon: "watchlist" },
    { href: "/research", label: "Research", icon: "research" },
    { href: "/news", label: "News", icon: "news" },
  ] },
  { group: "Signals", items: [
    { href: "/signals", label: "Signals", icon: "signals" },
    { href: "/picks", label: "Picks", icon: "picks" },
    { href: "/swing-picks", label: "Swing Leaders", icon: "swing" },
  ] },
  { group: "Trading", items: [
    { href: "/paper-trades", label: "Paper Loop", icon: "paper" },
    { href: "/algos", label: "Algos", icon: "algos" },
    { href: "/portfolio", label: "Portfolio", icon: "portfolio" },
    { href: "/trade", label: "Trade", icon: "trade" },
    { href: "/journal", label: "Journal", icon: "journal" },
  ] },
  { group: "", items: [{ href: "/system", label: "System", icon: "system" }] },
];

/** Phone bottom bar: four pages plus More, which lists every page. */
export const MOBILE_TABS = ["/overview", "/watchlist", "/signals", "/portfolio"];
export const MORE: NavItem = { href: "/more", label: "More", icon: "more" };
