"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { AGENTS, getAgent, type AgentId } from "@/lib/agents";
import type { AgentCard, AgentEvent } from "@/lib/agent/types";
import Icon from "@/components/shell/Icon";
import { useShell } from "@/components/shell/ShellContext";
import Card from "./Cards";
import { readWatch } from "@/app/watchlist/WatchButton";

type Step = { id: string; text: string; done: boolean; detail?: string; agent?: string };
type Turn = { id: number; role: "user" | "assistant"; text: string; agent: AgentId; steps: Step[]; cards: AgentCard[]; followups: string[]; intent?: string; done: boolean; error?: string };

const STARTERS: Record<string, string[]> = {
  "/overview": ["Summarize today's market", "What changed on my watchlist?"],
  "/watchlist": ["What changed on my watchlist?", "What changed on my watchlist this week?"],
  "/screener": ["Find quality stocks above the 200-day average", "Show oversold stocks in India"],
  "/portfolio": ["Check my portfolio heat", "Which position is weakest?"],
  "/journal": ["Review my journal", "What should I avoid next week?"],
  "/trade": ["Size a position: entry 1450 stop 1390 capital 10 lakh"],
  "/signals": ["Show top picks", "Show breakouts"],
};

function Markdownish({ text }: { text: string }) {
  return <>{text.split(/(\*\*[^*]+\*\*)/g).map((p, i) => (p.startsWith("**") ? <strong key={i}>{p.slice(2, -2)}</strong> : <span key={i}>{p}</span>))}</>;
}

export default function AgentPanel({ onClose }: { onClose: () => void }) {
  const path = usePathname();
  const { pageContext, pending, mode } = useShell();
  const [agent, setAgent] = useState<AgentId>("desk");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const lastNonce = useRef(0);
  const a = getAgent(agent);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [turns]);

  const patch = (id: number, f: (t: Turn) => Turn) => setTurns((ts) => ts.map((t) => (t.id === id ? f(t) : t)));

  const send = useCallback(async (q: string, asAgent?: AgentId) => {
    const text = q.trim();
    if (!text || busy) return;
    const who = asAgent ?? agent;
    const uid = Date.now(), rid = uid + 1;
    const history = [...turns.filter((t) => t.done && !t.error).map((t) => ({ role: t.role, content: t.text })), { role: "user" as const, content: text }].slice(-20);
    setTurns((ts) => [...ts,
      { id: uid, role: "user", text, agent: who, steps: [], cards: [], followups: [], done: true },
      { id: rid, role: "assistant", text: "", agent: who, steps: [], cards: [], followups: [], done: false }]);
    setInput(""); setBusy(true);
    try {
      const res = await fetch("/api/agent", { method: "POST", headers: { "Content-Type": "application/json" },
        // The watchlist lives in this browser; send it so any page can ask about it.
        body: JSON.stringify({ agent: who, page: path, pageContext: { ...pageContext, watchlist: readWatch().slice(0, 25) }, messages: history }) });
      if (!res.ok || !res.body) throw new Error(String(res.status));
      const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split("\n"); buf = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          const ev = JSON.parse(line) as AgentEvent;
          patch(rid, (t) => {
            switch (ev.type) {
              case "step": return { ...t, steps: [...t.steps, { id: ev.id, text: ev.text, done: false, agent: ev.agent }] };
              case "step_done": return { ...t, steps: t.steps.map((s) => (s.id === ev.id ? { ...s, done: true, detail: ev.detail } : s)) };
              case "text": return { ...t, text: t.text + ev.text };
              case "card": return { ...t, cards: [...t.cards, ev.card] };
              case "followups": return { ...t, followups: ev.items };
              case "intent": return { ...t, intent: ev.intent };
              case "error": return { ...t, error: ev.message, done: true };
              case "done": return { ...t, done: true };
            }
          });
        }
      }
      patch(rid, (t) => ({ ...t, done: true }));
    } catch (e) {
      patch(rid, (t) => ({ ...t, done: true, error: `The agent is unavailable (${(e as Error).message}).` }));
    } finally { setBusy(false); }
  }, [agent, busy, pageContext, path, turns]);

  useEffect(() => {
    if (pending && pending.nonce !== lastNonce.current) {
      lastNonce.current = pending.nonce;
      if (pending.agent) setAgent(pending.agent as AgentId);
      void send(pending.prompt, pending.agent as AgentId | undefined);
    }
  }, [pending, send]);

  const starters = [...(STARTERS[Object.keys(STARTERS).find((k) => path.startsWith(k)) ?? ""] ?? []),
    ...(typeof pageContext.ticker === "string" ? [`Analyze ${pageContext.ticker}`, `Size a position in ${pageContext.ticker}`] : []),
    ...a.suggestions].slice(0, 5);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b border-[var(--line)] px-3 py-2">
        <Icon name="agent" className="h-4 w-4 text-[var(--accent)]" />
        <div className="min-w-0 flex-1">
          <p className="text-body-sm font-semibold leading-tight">Agent desk</p>
          <p className="truncate text-caption text-[var(--muted)]">Desk agents · {mode === "demo" ? "demo data" : "live data"} · context: {path}</p>
        </div>
        {turns.length > 0 && <button className="btn" onClick={() => setTurns([])}>New</button>}
        <button onClick={onClose} className="rounded p-1 text-[var(--muted)] hover:bg-[var(--chip)]" aria-label="Close agent"><Icon name="close" /></button>
      </div>

      <div className="flex gap-1 overflow-x-auto border-b border-[var(--line)] px-3 py-2">
        {AGENTS.map((x) => (
          <button key={x.id} onClick={() => setAgent(x.id)} title={x.short}
            className={`whitespace-nowrap rounded-full px-2.5 py-1 text-caption ${x.id === agent ? "bg-[var(--accent)] text-white" : "bg-[var(--chip)] text-[var(--fg2)] hover:brightness-95"}`}>
            {x.name}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3 py-3">
        {turns.length === 0 && (
          <div className="space-y-3">
            <div className="rounded-lg border border-[var(--line)] bg-[var(--panel2)] p-3">
              <p className="text-body-sm font-medium">{a.name}</p>
              <p className="text-xs text-[var(--muted)]">{a.short}{a.influences.length ? ` · draws on ${a.influences.join(", ")}` : ""}</p>
            </div>
            <p className="text-caption font-semibold uppercase tracking-wide text-[var(--muted)]">Try</p>
            {starters.map((s) => (
              <button key={s} onClick={() => send(s)} className="block w-full rounded-md border border-[var(--line)] px-3 py-2 text-left text-xs hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]">{s}</button>
            ))}
          </div>
        )}

        {turns.map((t) => t.role === "user" ? (
          <div key={t.id} className="ml-8 rounded-lg bg-[var(--accent)] px-3 py-2 text-body-sm text-white">{t.text}</div>
        ) : (
          <div key={t.id} className="space-y-2">
            <p className="text-caption font-semibold uppercase tracking-wide text-[var(--muted)]">{getAgent(t.agent).name}{t.intent ? ` · ${t.intent}` : ""}</p>
            {t.steps.length > 0 && (
              <div className="space-y-0.5 rounded-md border border-[var(--line)] bg-[var(--panel2)] px-2.5 py-1.5">
                {t.steps.map((s) => (
                  <p key={s.id} className="flex items-center gap-2 text-caption text-[var(--muted)]">
                    <span className={s.done ? "up" : "dot text-[var(--accent)]"}>{s.done ? "✓" : "●"}</span>
                    {s.agent && <span className="w-[74px] shrink-0 text-caption font-semibold uppercase tracking-wide text-[var(--accent)]">{s.agent}</span>}<span className="flex-1">{s.text}</span>{s.detail && <span className="num text-caption">{s.detail}</span>}
                  </p>
                ))}
              </div>
            )}
            {t.text && <p className="text-body-sm leading-relaxed"><Markdownish text={t.text} /></p>}
            {t.cards.map((c, i) => <Card key={i} card={c} />)}
            {t.error && <p className="text-xs down">{t.error}</p>}
            {!t.done && !t.steps.length && <p className="text-xs text-[var(--muted)]"><span className="dot">●</span> Thinking…</p>}
            {t.done && t.followups.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {t.followups.map((f) => (
                  <button key={f} onClick={() => send(f)} disabled={busy}
                    className="rounded-full border border-[var(--line)] px-2.5 py-1 text-caption hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50">{f}</button>
                ))}
              </div>
            )}
          </div>
        ))}
        <div ref={endRef} />
      </div>

      <form onSubmit={(e) => { e.preventDefault(); void send(input); }} className="border-t border-[var(--line)] p-3">
        <div className="flex items-end gap-2 rounded-lg border border-[var(--line)] bg-[var(--panel2)] p-1.5 focus-within:border-[var(--accent)]">
          <textarea aria-label="Message to the agent" value={input} onChange={(e) => setInput(e.target.value)} rows={2} maxLength={4000} placeholder={`Ask ${a.name}…`}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(input); } }}
            className="min-h-[2.5rem] flex-1 resize-none bg-transparent px-1.5 py-1 text-body-sm outline-none" />
          <button disabled={busy || !input.trim()} className="btn-primary btn flex items-center gap-1 disabled:opacity-40" aria-label="Send">
            <Icon name="send" className="h-3.5 w-3.5" />
          </button>
        </div>
        <p className="mt-1.5 text-caption text-[var(--muted)]">Decision support, not licensed advice. You place all orders. Every number comes from a tool and is verified; Amazon Bedrock interprets requests when configured.</p>
      </form>
    </div>
  );
}
