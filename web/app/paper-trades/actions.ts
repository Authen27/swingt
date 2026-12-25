"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getOwner } from "@/lib/supabase/server";
import { istToday } from "@/lib/dates";
import { parseContract } from "@/lib/fno";
import { PaperBuySchema, PaperExitSchema, PaperTradeSchema, paperKey, paperProblem, type PaperBuy } from "@/lib/paper";

/**
 * Paper trade writes (plan step 12.4). Simulated only: these rows never reach a broker (guardrail 7). Like the Journal's
 * actions, each validates its input with zod, requires the signed-in owner, and writes through the owner's own session,
 * so the paper_trades RLS policy applies as well. The server sets the times and the exchange rate.
 */
export type PaperResult = { ok: true } | { ok: false; error: string };
const SIGN_IN = "Sign in to save paper trades to your account.";
const FAILED = "Couldn't save that. Try again in a moment.";
const DUPLICATE = "23505";

type Owner = NonNullable<Awaited<ReturnType<typeof getOwner>>>;

function result(what: string, error: { code: string } | null, held: string): PaperResult {
  if (error?.code === DUPLICATE) return { ok: false, error: held };
  if (error) { console.error(`${what} failed:`, error.code); return { ok: false, error: FAILED }; }
  revalidatePath("/paper-trades");
  return { ok: true };
}

/** Rupees per unit of the currency, at the latest stored close. */
async function rate(supabase: Owner["supabase"], currency: string): Promise<number | null> {
  if (currency === "INR") return 1;
  const { data } = await supabase.from("prices_daily").select("close").eq("ticker", "USDINR=X").order("d", { ascending: false }).limit(1).maybeSingle();
  return typeof data?.close === "number" && data.close > 0 ? data.close : null;
}

/** The columns of a new trade. A contract's underlying comes from its name, so the two can't disagree. */
const columns = (t: PaperBuy) => ({
  ticker: (t.contract && parseContract(t.contract)?.underlying) || t.ticker, name: t.name, currency: t.currency, source: t.source,
  entry: t.entry, qty: t.qty, stop: t.stop, target: t.target, side: t.side ?? "LONG", contract: t.contract ?? null, lot_size: t.lotSize ?? null,
});

export async function openPaper(raw: unknown): Promise<PaperResult> {
  const parsed = PaperBuySchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Check the trade details." };
  const problem = paperProblem(parsed.data, istToday());
  if (problem) return { ok: false, error: problem };
  const owner = await getOwner();
  if (!owner) return { ok: false, error: SIGN_IN };
  if (parsed.data.contract) {
    const { data: c } = await owner.supabase.from("fno_contracts").select("lot_size").eq("symbol", parsed.data.contract).maybeSingle();
    if (c?.lot_size !== parsed.data.lotSize) return { ok: false, error: "That contract isn't in today's list. Pick it again." };
  }
  const { error } = await owner.supabase.from("paper_trades").insert(columns(parsed.data));
  return result("openPaper", error, `You already hold a paper position in ${paperKey(parsed.data)}. Exit it first.`);
}

export async function exitPaper(raw: unknown): Promise<PaperResult> {
  const parsed = PaperExitSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Enter the exit price." };
  const x = parsed.data;
  const owner = await getOwner();
  if (!owner) return { ok: false, error: SIGN_IN };
  const { data: row } = await owner.supabase.from("paper_trades").select("currency, contract").eq("id", x.id).is("exit_at", null).maybeSingle();
  if (!row) return { ok: false, error: "That paper trade is no longer open." };
  if (x.exit === 0 && !row.contract) return { ok: false, error: "Enter the exit price." };
  const fx = await rate(owner.supabase, row.currency);
  if (fx == null) return { ok: false, error: "No USD/INR rate yet, so this trade can't be valued. Try after the next data run." };
  const { data, error } = await owner.supabase.from("paper_trades")
    .update({ exit_at: new Date().toISOString(), exit_price: x.exit, exit_reason: x.reason, exit_fx: fx })
    .eq("id", x.id).is("exit_at", null).select("id");
  if (!error && !data?.length) return { ok: false, error: "That paper trade is no longer open." };
  return result("exitPaper", error, FAILED);
}

export async function deletePaper(raw: unknown): Promise<PaperResult> {
  const parsed = z.number().int().positive().safeParse(raw);
  if (!parsed.success) return { ok: false, error: "That paper trade wasn't found." };
  const owner = await getOwner();
  if (!owner) return { ok: false, error: SIGN_IN };
  const { error } = await owner.supabase.from("paper_trades").delete().eq("id", parsed.data);
  return result("deletePaper", error, FAILED);
}

/** Copy paper trades kept in the browser into the account. One insert, so either all of them move or none do. */
export async function movePaper(raw: unknown): Promise<PaperResult> {
  const parsed = z.array(PaperTradeSchema).min(1).max(500).safeParse(raw);
  if (!parsed.success || parsed.data.some((t) => paperProblem(t))) return { ok: false, error: "Some of these paper trades can't be read, so none were moved." };
  const owner = await getOwner();
  if (!owner) return { ok: false, error: SIGN_IN };
  const { error } = await owner.supabase.from("paper_trades").insert(parsed.data.map((t) => ({
    ...columns(t), entry_at: t.entryAt,
    exit_at: t.exitAt, exit_price: t.exit, exit_reason: t.exitReason, exit_fx: t.exitFx,
  })));
  return result("movePaper", error, "Your account already has an open paper position in one of these symbols. Exit it first, then move them.");
}
