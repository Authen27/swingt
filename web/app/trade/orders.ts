"use server";

import { z } from "zod";
import * as repo from "@/lib/repo";
import { istToday } from "@/lib/dates";
import { getMode } from "@/lib/mode";
import { OrderInputSchema, orderProblem, type OrderDesk } from "@/lib/orders";
import { getOwner } from "@/lib/supabase/server";

/**
 * What the site may do about orders (plan step 19.4): ask, watch, ask to cancel, and stop. It can't approve or send one, and
 * the database refuses it too (migration 0015). Every write is checked with zod, needs the signed-in owner, and goes
 * through the owner's own session. DEMO never calls these: its orders stay in the browser.
 */
export type OrderResult = { ok: true } | { ok: false; error: string };
const SIGN_IN = "Sign in to send orders for approval.";
const FAILED = "Couldn't save that. Try again in a moment.";
const OFFLINE = "The order service isn't running, so nothing was sent.";

async function owner() {
  return (await getMode()) === "live" ? getOwner() : null;
}

export async function loadOrderDesk(): Promise<OrderDesk> {
  return repo.orderDesk();
}

export async function sendForApproval(raw: unknown): Promise<OrderResult> {
  const p = OrderInputSchema.safeParse(raw);
  if (!p.success) return { ok: false, error: "Check the order details." };
  const o = p.data, problem = orderProblem(o, istToday());
  if (problem) return { ok: false, error: problem };
  const me = await owner();
  if (!me) return { ok: false, error: SIGN_IN };
  const { service } = await repo.orderDesk();
  if (!service?.online) return { ok: false, error: OFFLINE };
  if (service.stopped) return { ok: false, error: "New orders are stopped. Allow them again from your phone." };
  const { error } = await me.supabase.from("order_requests").insert({
    ticker: o.ticker, contract: o.contract, side: o.side, qty: o.qty, lot_size: o.lotSize, price: o.price, stop: o.stop, target: o.target });
  if (error?.code === "23505") return { ok: false, error: "A request for this is already under way." };
  if (error) { console.error("sendForApproval failed:", error.code); return { ok: false, error: FAILED }; }
  return { ok: true };
}

export async function askToCancel(raw: unknown): Promise<OrderResult> {
  const id = z.number().int().positive().safeParse(raw);
  if (!id.success) return { ok: false, error: "Choose an order to cancel." };
  const me = await owner();
  if (!me) return { ok: false, error: SIGN_IN };
  if (!(await repo.orderDesk()).service?.online) return { ok: false, error: "The order service isn't running. Cancel it in Upstox." };
  const { error } = await me.supabase.from("order_requests").insert({ action: "cancel", cancels: id.data });
  if (error?.code === "23505") return { ok: false, error: "A request to cancel it is already under way." };
  if (error?.code === "23514") return { ok: false, error: "That order is no longer open." };
  if (error) { console.error("askToCancel failed:", error.code); return { ok: false, error: FAILED }; }
  return { ok: true };
}

/** Takes effect in the database at once, even if the service is off. Only the phone can allow orders again. */
export async function stopOrders(): Promise<OrderResult> {
  const me = await owner();
  if (!me) return { ok: false, error: SIGN_IN };
  const { data, error } = await me.supabase.from("order_service").update({ stopped: true }).eq("id", true).select("stopped");
  if (error || !data?.length) { console.error("stopOrders failed:", error?.code ?? "no row"); return { ok: false, error: FAILED }; }
  return { ok: true };
}
