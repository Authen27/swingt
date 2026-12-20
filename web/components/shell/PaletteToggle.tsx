"use client";

import { useState } from "react";
import { useBrowserValue } from "@/lib/browser-store";
import { useRouter } from "next/navigation";

/** Cookie the server reads to set <html data-palette="cb"> (see app/layout.tsx and globals.css). */
export const PALETTE_COOKIE = "swingt_palette";

/**
 * Colour-blind-safe up/down colours (blue and orange instead of green and red), owner decision Q2 for audit F10.
 * Kept in a cookie like the DEMO/LIVE switch, so the first render is already in the chosen colours.
 */
export default function PaletteToggle({ className = "" }: { className?: string }) {
  const router = useRouter();
  // The server already set <html data-palette>; read it from there, then follow the owner's clicks.
  const initial = useBrowserValue(() => document.documentElement.dataset.palette === "cb", false);
  const [chosen, setChosen] = useState<boolean | null>(null);
  const cb = chosen ?? initial;
  const flip = () => {
    const next = !cb;
    setChosen(next);
    if (next) document.documentElement.dataset.palette = "cb";
    else delete document.documentElement.dataset.palette;
    document.cookie = `${PALETTE_COOKIE}=${next ? "cb" : "standard"}; path=/; max-age=31536000; samesite=lax`;
    router.refresh();
  };
  return (
    <button type="button" onClick={flip} aria-pressed={cb}
      title="Show gains and losses in blue and orange instead of green and red"
      className={`items-center rounded border px-1.5 py-0.5 text-caption font-semibold ${cb ? "border-[var(--accent)] text-[var(--accent)]" : "border-[var(--line)] text-[var(--muted)]"} ${className}`}>
      Colour-blind colours
    </button>
  );
}
