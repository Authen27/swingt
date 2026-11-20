"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { AGENTS, getAgent, type AgentId } from "@/lib/agents";
import { useChatContext } from "./ChatContext";

type Msg = { role: "user" | "assistant"; content: string };

const HIDDEN_ON = ["/login", "/auth"];
const MAX_HISTORY = 20;

export default function AgentChat() {
  const path = usePathname();
  const { pageContext } = useChatContext();
  const [open, setOpen] = useState(false);
  const [agentId, setAgentId] = useState<AgentId>("desk");
  const [threads, setThreads] = useState<Record<string, Msg[]>>({});
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  const agent = getAgent(agentId);
  const messages = useMemo(() => threads[agentId] ?? [], [threads, agentId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  if (HIDDEN_ON.some((p) => path.startsWith(p))) return null;

  async function send(text: string) {
    const q = text.trim();
    if (!q || busy) return;
    const userMsg: Msg = { role: "user", content: q };
    const history: Msg[] = [...messages, userMsg].slice(-MAX_HISTORY);
    // History must start with a user turn.
    while (history.length && history[0].role !== "user") history.shift();
    setThreads((t) => ({ ...t, [agentId]: [...history, { role: "assistant", content: "" }] }));
    setInput("");
    setBusy(true);

    const update = (content: string) =>
      setThreads((t) => {
        const list = [...(t[agentId] ?? [])];
        list[list.length - 1] = { role: "assistant", content };
        return { ...t, [agentId]: list };
      });

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agent: agentId, page: path, pageContext, messages: history }),
      });
      if (!res.ok || !res.body) {
        update(res.status === 401 ? "_Session expired — sign in again._" : `_Error ${res.status}._`);
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let acc = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        acc += decoder.decode(value, { stream: true });
        update(acc);
      }
    } catch {
      update("_Network error._");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        onClick={() => setOpen((o) => !o)}
        aria-label={open ? "Close assistant" : "Open assistant"}
        className="fixed bottom-20 right-4 z-50 rounded-full bg-neutral-900 px-4 py-3 text-sm font-medium text-white shadow-lg md:bottom-6 dark:bg-white dark:text-neutral-900"
      >
        {open ? "Close" : "Ask the desk"}
      </button>

      {open && (
        <section
          aria-label="Assistant"
          className="fixed inset-x-2 bottom-36 top-4 z-50 flex flex-col overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-2xl md:inset-x-auto md:bottom-20 md:right-4 md:top-auto md:h-[640px] md:w-[420px] dark:border-neutral-800 dark:bg-neutral-950"
        >
          <header className="border-b border-neutral-200 p-3 dark:border-neutral-800">
            <div className="flex gap-1 overflow-x-auto pb-1">
              {AGENTS.map((a) => (
                <button
                  key={a.id}
                  onClick={() => setAgentId(a.id)}
                  className={`whitespace-nowrap rounded-full px-3 py-1 text-xs ${
                    a.id === agentId
                      ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900"
                      : "bg-neutral-100 text-neutral-700 dark:bg-neutral-900 dark:text-neutral-300"
                  }`}
                >
                  {a.name}
                </button>
              ))}
            </div>
            <p className="mt-2 text-xs text-neutral-500">
              {agent.short}
              {agent.influences.length > 0 && <> · Principles: {agent.influences.join(", ")}</>}
            </p>
          </header>

          <div className="flex-1 space-y-3 overflow-y-auto p-3 text-sm">
            {messages.length === 0 && (
              <div className="space-y-2">
                <p className="text-neutral-500">Ask about this page ({path}). Try:</p>
                {agent.suggestions.map((s) => (
                  <button
                    key={s}
                    onClick={() => send(s)}
                    className="block w-full rounded-md border border-neutral-200 px-3 py-2 text-left hover:bg-neutral-50 dark:border-neutral-800 dark:hover:bg-neutral-900"
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
            {messages.map((m, i) => (
              <div
                key={i}
                className={`whitespace-pre-wrap rounded-lg px-3 py-2 ${
                  m.role === "user"
                    ? "ml-8 bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900"
                    : "mr-4 bg-neutral-100 dark:bg-neutral-900"
                }`}
              >
                {m.content || (busy && i === messages.length - 1 ? "Thinking…" : "")}
              </div>
            ))}
            <div ref={endRef} />
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              send(input);
            }}
            className="flex gap-2 border-t border-neutral-200 p-3 dark:border-neutral-800"
          >
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={`Ask ${agent.name}…`}
              maxLength={4000}
              className="flex-1 rounded-md border border-neutral-300 bg-transparent px-3 py-2 text-sm dark:border-neutral-700"
            />
            <button
              disabled={busy || !input.trim()}
              className="rounded-md bg-neutral-900 px-3 py-2 text-sm text-white disabled:opacity-50 dark:bg-white dark:text-neutral-900"
            >
              Send
            </button>
          </form>
          <p className="px-3 pb-2 text-[11px] text-neutral-500">
            Decision support for your own rules — not licensed advice. You place all orders.
          </p>
        </section>
      )}
    </>
  );
}
