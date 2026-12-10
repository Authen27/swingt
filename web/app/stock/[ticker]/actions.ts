"use server";

import { z } from "zod";
import { getOwner } from "@/lib/supabase/server";
import { DrawingsSchema, drawingsSymbol } from "@/lib/drawings";

/**
 * Save the owner's chart lines for one symbol (plan step 12.3). Validates with zod, requires the signed-in owner,
 * and writes with the owner's own session, so the chart_drawings RLS policy (is_owner) applies too.
 */
export type SaveResult = { ok: true } | { ok: false; error: string };

const SymbolSchema = z.string().trim().min(1).max(20).regex(/^[A-Za-z0-9.&^-]+$/);

export async function saveChartLines(symbolRaw: unknown, drawingsRaw: unknown): Promise<SaveResult> {
  const sym = SymbolSchema.safeParse(symbolRaw);
  const lines = DrawingsSchema.safeParse(drawingsRaw);
  if (!sym.success || !lines.success) return { ok: false, error: "Those lines couldn't be read. Reload the page and try again." };
  const owner = await getOwner();
  if (!owner) return { ok: false, error: "Sign in to save lines to your account." };
  const symbol = drawingsSymbol(sym.data);
  const table = owner.supabase.from("chart_drawings");
  const { error } = lines.data.length
    ? await table.upsert({ symbol, drawings: lines.data, updated_at: new Date().toISOString() }, { onConflict: "symbol" })
    : await table.delete().eq("symbol", symbol);
  if (error) { console.error("saveChartLines failed:", error.code); return { ok: false, error: "Couldn't save your lines. They're still on screen; try again in a moment." }; }
  return { ok: true };
}
