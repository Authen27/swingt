"use client";

import { useSyncExternalStore } from "react";
import { dismiss, getServerToasts, getToasts, runAction, subscribeToasts } from "@/lib/toast";

/** Renders lib/toast notices bottom-right, above the phone tab bar. Each is a polite status message. */
export default function Toaster() {
  const items = useSyncExternalStore(subscribeToasts, getToasts, getServerToasts);
  if (!items.length) return null;
  return (
    <div className="pointer-events-none fixed inset-x-3 bottom-20 z-[70] flex flex-col items-end gap-2 md:bottom-4 md:left-auto md:right-4">
      {items.map((t) => (
        <div key={t.id} role="status" aria-live="polite"
          className={`toast-in pointer-events-auto flex max-w-sm items-center gap-3 rounded-lg border bg-[var(--panel)] px-3 py-2 text-body-sm shadow-lg ${t.tone === "error" ? "border-[var(--down)]" : "border-[var(--line)]"}`}>
          <span className={t.tone === "error" ? "down" : ""}>{t.text}</span>
          {t.action && <button type="button" className="btn min-h-8" onClick={() => runAction(t.id)}>{t.action.label}</button>}
          <button type="button" aria-label="Dismiss" className="min-h-8 min-w-8 rounded text-[var(--muted)] hover:bg-[var(--chip)]" onClick={() => dismiss(t.id)}>✕</button>
        </div>
      ))}
    </div>
  );
}
