const P: Record<string, string> = {
  overview: "M3 13h8V3H3v10zm0 8h8v-6H3v6zm10 0h8V11h-8v10zm0-18v6h8V3h-8z",
  briefing: "M4 4h16v2H4V4zm0 5h16v2H4V9zm0 5h10v2H4v-2zm0 5h10v2H4v-2z",
  screener: "M3 5h18l-7 8v6l-4 2v-8L3 5z",
  watchlist: "M12 17.3l6.2 3.7-1.6-7 5.4-4.7-7.2-.6L12 2 9.2 8.7 2 9.3l5.4 4.7-1.6 7z",
  signals: "M2 12h4l3-8 4 16 3-8h6",
  picks: "M5 3h14v18l-7-4-7 4V3z",
  swing: "M3 17l6-6 4 4 8-8M15 7h6v6",
  paper: "M12 4V1L8 5l4 4V6a6 6 0 11-6 6H4a8 8 0 108-8z",
  algos: "M4 6h6v5H4zM14 13h6v5h-6zM10 8.5h7V13M7 11v4.5h7",
  portfolio: "M4 7h16v13H4V7zm4-4h8v4H8V3z",
  trade: "M7 7h10M7 12h10M7 17h6M4 3h16v18H4z",
  research: "M10 2a8 8 0 105.3 14l5.4 5.4 1.4-1.4-5.4-5.4A8 8 0 0010 2zm0 2a6 6 0 110 12 6 6 0 010-12z",
  news: "M4 4h13v16H6a2 2 0 01-2-2V4zm13 4h3v10a2 2 0 01-2 2M7 8h7M7 12h7M7 16h4",
  journal: "M6 2h12a2 2 0 012 2v16a2 2 0 01-2 2H6V2zm3 4h8M9 10h8M9 14h5",
  system: "M12 8a4 4 0 100 8 4 4 0 000-8zm9 4l-2.1-.7.4-2.2-1.9-1.1-1.6 1.5-2-.9L13.3 3h-2.6l-.5 2.6-2 .9-1.6-1.5-1.9 1.1.4 2.2L3 12l2.1.7-.4 2.2 1.9 1.1 1.6-1.5 2 .9.5 2.6h2.6l.5-2.6 2-.9 1.6 1.5 1.9-1.1-.4-2.2L21 12z",
  agent: "M12 2l2.4 5.6L20 10l-5.6 2.4L12 18l-2.4-5.6L4 10l5.6-2.4L12 2zm7 13l1.2 2.8L23 19l-2.8 1.2L19 23l-1.2-2.8L15 19l2.8-1.2L19 15z",
  close: "M6 6l12 12M18 6L6 18",
  collapse: "M15 6l-6 6 6 6",
  send: "M3 20l18-8L3 4v6l12 2-12 2v6z",
  more: "M5 10a2 2 0 100 4 2 2 0 000-4zm7 0a2 2 0 100 4 2 2 0 000-4zm7 0a2 2 0 100 4 2 2 0 000-4z",
};

export default function Icon({ name, className = "h-4 w-4" }: { name: string; className?: string }) {
  const stroke = ["signals", "swing", "trade", "journal", "news", "algos", "close", "collapse"].includes(name);
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden fill={stroke ? "none" : "currentColor"}
      stroke={stroke ? "currentColor" : "none"} strokeWidth={stroke ? 2 : 0} strokeLinecap="round" strokeLinejoin="round">
      <path d={P[name] ?? ""} />
    </svg>
  );
}
