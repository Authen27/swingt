"use client";

import Icon from "@/components/shell/Icon";
import { useShell } from "@/components/shell/ShellContext";

export default function AskButton({ prompt, agent, label, compact }: { prompt: string; agent?: string; label?: string; compact?: boolean }) {
  const { ask } = useShell();
  return (
    <button type="button" onClick={() => ask(prompt, agent)} title={prompt}
      className={compact ? "rounded p-1 text-[var(--muted)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]"
        : "btn flex items-center gap-1.5 text-[var(--accent)]"}>
      <Icon name="agent" className="h-3.5 w-3.5" />{!compact && (label ?? "Ask agent")}
    </button>
  );
}
