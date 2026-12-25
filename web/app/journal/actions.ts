"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getOwner } from "@/lib/supabase/server";
import { CloseInputSchema, TradeInputSchema, normalizeTicker, tradeProblem, tradeResult } from "@/lib/journal";
import { EXPIRED, parseContract } from "@/lib/fno";

/**
 * Journal writes (plan step 12.2b): writes to the owner's own trades. Every action validates its input
 * with zod, requires the signed-in owner (getOwner), and writes through the owner's own session, so the
 * swing_positions RLS policy (is_owner) applies as well. No service-role key is used here.
 */

export type ActionResult = { ok: true } | { ok: false; error: string };
const SIGN_IN = "Sign in to save trades to your account.";
const FAILED = "Couldn't save that. Try again in a moment.";

type Owner = NonNullable<Awaited<ReturnType<typeof getOwner>>>;

/** Latest USD/INR close, to store rupee P&L for US trades. */
async function usdInr(supabase: Owner["supabase"]): Promise<number | null> {
  const { data } = await supabase.from("prices_daily").select("close").eq("ticker", "USDINR=X").order("d", { ascending: false }).limit(1).maybeSingle();
  return typeof data?.close === "number" && data.close > 0 ? data.close : null;
}

function done(): ActionResult {
  revalidatePath("/journal");
  revalidatePath("/portfolio");
  return { ok: true };
}

export async function logTrade(raw: unknown): Promise<ActionResult> {
  const parsed = TradeInputSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Check the trade details." };
  const t = parsed.data;
  const problem = tradeProblem(t);
  if (problem) return { ok: false, error: problem };
  const owner = await getOwner();
  if (!owner) return { ok: false, error: SIGN_IN };

  const closed = t.exitPrice != null && t.exitDate != null;
  const fx = t.market === "US" ? await usdInr(owner.supabase) : 1;
  if (t.market === "US" && closed && fx == null) return { ok: false, error: "No USD/INR rate yet, so a closed US trade can't be valued. Log it as open and close it after the next data run." };
  const o = closed ? tradeResult(t, t.exitPrice!, t.settled) : null;

  const { error } = await owner.supabase.from("swing_positions").insert({
    ticker: (t.contract && parseContract(t.contract)?.underlying) || normalizeTicker(t.ticker, t.market), contract: t.contract ?? null, lot_size: t.lotSize ?? null, market: t.market, setup: t.strategy, side: t.side,
    entry_date: t.entryDate, entry: t.entry, qty: t.qty, stop: t.stop, initial_stop: t.stop, target: t.target,
    status: closed ? "closed" : "open", exit_date: closed ? t.exitDate : null, exit_price: closed ? t.exitPrice : null, exit_reason: closed && t.contract && t.settled ? EXPIRED : null,
    fx_to_inr: fx ?? 1, pnl_inr: o ? o.pnl * (fx ?? 1) : null, r_multiple: o ? o.r : null, costs_inr: o?.charges ?? 0,
    notes: t.notes, tags: t.tags,
  });
  if (error) { console.error("logTrade failed:", error.code); return { ok: false, error: FAILED }; }
  return done();
}

export async function closeTrade(raw: unknown): Promise<ActionResult> {
  const parsed = CloseInputSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Enter the exit price and date." };
  const c = parsed.data;
  const owner = await getOwner();
  if (!owner) return { ok: false, error: SIGN_IN };

  const { data: row } = await owner.supabase.from("swing_positions")
    .select("id, market, side, entry, entry_date, qty, initial_stop, status, contract").eq("id", c.id).maybeSingle();
  if (!row || row.status !== "open") return { ok: false, error: "That trade is no longer open." };
  if (c.exitDate < row.entry_date) return { ok: false, error: "The exit date can't be before the entry date." };
  if (c.exitPrice === 0 && !row.contract) return { ok: false, error: "Enter the exit price." };
  const fx = row.market === "US" ? await usdInr(owner.supabase) : 1;
  if (fx == null) return { ok: false, error: "No USD/INR rate yet, so this US trade can't be valued. Try after the next data run." };
  const o = tradeResult({ contract: row.contract, side: row.side, entry: row.entry, qty: row.qty, stop: row.initial_stop }, c.exitPrice, c.reason === EXPIRED);

  const { error } = await owner.supabase.from("swing_positions").update({
    status: "closed", exit_price: c.exitPrice, exit_date: c.exitDate, exit_reason: c.reason || null,
    fx_to_inr: fx, pnl_inr: o.pnl * fx, r_multiple: o.r, costs_inr: o.charges,
  }).eq("id", c.id).eq("status", "open");
  if (error) { console.error("closeTrade failed:", error.code); return { ok: false, error: FAILED }; }
  return done();
}

export async function deleteTrade(raw: unknown): Promise<ActionResult> {
  const parsed = z.number().int().positive().safeParse(raw);
  if (!parsed.success) return { ok: false, error: "That trade wasn't found." };
  const owner = await getOwner();
  if (!owner) return { ok: false, error: SIGN_IN };
  const { error } = await owner.supabase.from("swing_positions").delete().eq("id", parsed.data);
  if (error) { console.error("deleteTrade failed:", error.code); return { ok: false, error: FAILED }; }
  return done();
}
