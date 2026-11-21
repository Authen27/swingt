"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { Mode } from "@/lib/model";

type Ctx = {
  mode: Mode;
  agentOpen: boolean;
  setAgentOpen: (v: boolean) => void;
  ask: (prompt: string, agent?: string) => void;
  pending: { prompt: string; agent?: string; nonce: number } | null;
  pageContext: Record<string, unknown>;
  setPageContext: (c: Record<string, unknown>) => void;
};

const ShellCtx = createContext<Ctx | null>(null);

export function ShellProvider({ mode, children }: { mode: Mode; children: React.ReactNode }) {
  const [agentOpen, setAgentOpenState] = useState(false);
  const [pending, setPending] = useState<Ctx["pending"]>(null);
  const [pageContext, setPageContext] = useState<Record<string, unknown>>({});

  useEffect(() => {
    try { if (localStorage.getItem("swingt.agentOpen") === "1" && window.innerWidth >= 1024) setAgentOpenState(true); } catch {}
  }, []);
  const setAgentOpen = useCallback((v: boolean) => {
    setAgentOpenState(v);
    try { localStorage.setItem("swingt.agentOpen", v ? "1" : "0"); } catch {}
  }, []);
  const ask = useCallback((prompt: string, agent?: string) => {
    setAgentOpen(true);
    setPending({ prompt, agent, nonce: Date.now() });
  }, [setAgentOpen]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "j") { e.preventDefault(); setAgentOpen(!agentOpen); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [agentOpen, setAgentOpen]);

  const value = useMemo(() => ({ mode, agentOpen, setAgentOpen, ask, pending, pageContext, setPageContext }),
    [mode, agentOpen, setAgentOpen, ask, pending, pageContext]);
  return <ShellCtx.Provider value={value}>{children}</ShellCtx.Provider>;
}

export function useShell() {
  const c = useContext(ShellCtx);
  if (!c) throw new Error("useShell outside ShellProvider");
  return c;
}

/** Pages publish a compact summary of what is on screen so the agent can answer about it. */
export function PageContext({ data }: { data: Record<string, unknown> }) {
  const { setPageContext } = useShell();
  const key = JSON.stringify(data);
  useEffect(() => { setPageContext(JSON.parse(key)); return () => setPageContext({}); }, [key, setPageContext]);
  return null;
}
