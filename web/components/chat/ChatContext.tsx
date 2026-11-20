"use client";

import { createContext, useContext, useEffect, useState } from "react";

type Ctx = { pageContext: string; setPageContext: (s: string) => void };
const ChatCtx = createContext<Ctx>({ pageContext: "", setPageContext: () => {} });

export function ChatContextProvider({ children }: { children: React.ReactNode }) {
  const [pageContext, setPageContext] = useState("");
  return <ChatCtx.Provider value={{ pageContext, setPageContext }}>{children}</ChatCtx.Provider>;
}

export const useChatContext = () => useContext(ChatCtx);

/**
 * Pages call this with a short summary of what is on screen
 * (e.g. the selected ticker, filters, visible rows) so the assistant
 * can answer about "this page".
 */
export function usePageContext(summary: unknown) {
  const { setPageContext } = useChatContext();
  const text = typeof summary === "string" ? summary : JSON.stringify(summary);
  useEffect(() => {
    setPageContext(text.slice(0, 8000));
    return () => setPageContext("");
  }, [text, setPageContext]);
}

/** Drop-in for Server Component pages: <PageContext data={...} /> */
export function PageContext({ data }: { data: unknown }) {
  usePageContext(data);
  return null;
}
