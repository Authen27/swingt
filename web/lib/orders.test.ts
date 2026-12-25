import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { limitsFrom, orderChecks, orderLoss, orderName, OrderInputSchema, orderProblem, rowToOrder, serviceState, shareCharges, type CheckContext, type OrderInput } from "./orders";
import { act, ask, cancel, DEMO_LIMITS, NEW_DESK, settle, stop } from "./mock/orders";

const share: OrderInput = { ticker: "NIFTYBEES.NS", contract: null, side: "LONG", qty: 100, lotSize: null, price: 290, stop: 280, target: 310 };
const call: OrderInput = { ticker: "RELIANCE.NS", contract: "RELIANCE 1300 CE 25 JAN 27", side: "LONG", qty: 500, lotSize: 500, price: 15, stop: null, target: null };
const NOW = new Date("2026-12-28T04:30:00Z"); // Monday 10:00 IST
const ctx: CheckContext = { limits: DEMO_LIMITS, orders: [], stopped: false, now: NOW, margin: null, bid: null, ask: null };
const failed = (o: OrderInput, c: Partial<CheckContext> = {}) =>
  orderChecks(o, { ...ctx, ...c }).filter((x) => !x.ok).map((x) => x.name);

describe("charges and loss", () => {
  // The same four numbers are pinned in worker/tests/test_order_rules.py.
  it.each([["BUY", 290, 100, 87.0006], ["SELL", 280, 100, 96.5443], ["BUY", 1234.5, 8, 45.1912], ["SELL", 50, 1, 39.6318]] as const)("a share %s at %d × %d costs ₹%d, as the worker works it out", (action, price, qty, cost) => {
    expect(shareCharges(action, price, qty)).toBeCloseTo(cost, 3);
  });
  it("counts shares to their stop and an option at its full cost", () => {
    expect(orderLoss(share)).toBeCloseTo(1000 + 87.0006 + 96.5443, 3);
    expect(orderLoss(call)).toBeGreaterThan(7500);
  });
});

describe("limits", () => {
  it("DEMO uses the limits file the service ships with", () => {
    const text = readFileSync(path.join(__dirname, "../../worker/order_limits.example.toml"), "utf8");
    const file = Object.fromEntries([...text.matchAll(/^(\w+) = ("?)([^"\s#]+)\2/gm)].map((m) => [m[1], m[2] ? m[3] : Number(m[3])]));
    expect(limitsFrom(file)).toEqual(DEMO_LIMITS);
  });
  it("refuses limits it can't read", () => {
    for (const bad of [null, {}, "x", { capital: "lots" }]) expect(limitsFrom(bad)).toBeNull();
  });
  it("passes a small order and names what is over", () => {
    expect(failed(share)).toEqual([]);
    expect(failed(call, { bid: 14.95, ask: 15.05 })).toEqual([]);
    expect(failed({ ...share, qty: 1500 })).toEqual(["Most it can lose", "Size"]);
    expect(failed({ ...call, qty: 1000, price: 5 })).toEqual(["Lots"]);
    expect(failed(call, { bid: 10, ask: 10.1 })).toEqual(["Price"]);
    expect(failed(call, { bid: 14, ask: 16 })).toEqual(["Bid and ask"]);
    expect(failed(share, { stopped: true })).toEqual(["New orders"]);
  });
  it("keeps to trading hours, which DEMO skips", () => {
    expect(failed(share, { now: new Date("2026-12-27T04:30:00Z") })).toEqual(["Hours"]); // Sunday
    expect(failed(share, { now: new Date("2026-12-28T03:49:00Z") })).toEqual(["Hours"]); // 09:19
    expect(orderChecks(share, { ...ctx, now: new Date("2026-12-27T04:30:00Z"), anyHours: true }).every((c) => c.ok)).toBe(true);
  });
  it("needs a future's margin, and stops stock contracts near expiry", () => {
    const fut: OrderInput = { ...call, contract: "RELIANCE FUT 25 JAN 27", price: 1234, stop: 1220 };
    expect(failed(fut)).toEqual(["Size"]);
    expect(failed(fut, { margin: 110_000 })).toEqual([]);
    expect(failed(call, { now: new Date("2027-01-19T04:30:00Z") })).toEqual(["Expiry"]);
    expect(failed({ ...call, contract: "NIFTY 26000 CE 25 JAN 27", ticker: "^NSEI" }, { now: new Date("2027-01-22T04:30:00Z") })).toEqual([]);
  });
});

describe("requests", () => {
  it("says what is wrong before sending", () => {
    expect(orderProblem(share, "2026-12-28")).toBeNull();
    expect(orderProblem({ ...share, side: "SHORT", stop: 300, target: null }, "2026-12-28")).toMatch(/bought/);
    expect(orderProblem({ ...share, stop: null }, "2026-12-28")).toMatch(/stop/);
    expect(orderProblem({ ...share, qty: 1.5 }, "2026-12-28")).toMatch(/whole/);
    expect(orderProblem({ ...call, side: "SHORT" }, "2026-12-28")).toMatch(/isn't supported/);
  });
  it("only accepts the order's own fields", () => {
    expect(OrderInputSchema.safeParse(share).success).toBe(true);
    for (const bad of [{ ...share, status: "sending" }, { ...share, ticker: "AAPL" }, { ...share, contract: "x" }, { ...share, price: Infinity }, { ...share, qty: 0 }]) expect(OrderInputSchema.safeParse(bad).success).toBe(false);
  });
  it("reads a stored row and the service's state", () => {
    const o = rowToOrder({ id: 7, created_at: "2026-12-28T04:30:00Z", status_at: "2026-12-28T04:31:00Z", action: "open", cancels: null, ticker: "NIFTYBEES.NS", contract: null, side: "LONG", qty: 5, lot_size: null, price: 290, stop: 280, target: null, status: "sent", reason: "ok", loss: 1, tied: 2 });
    expect(orderName(o)).toBe("NIFTYBEES");
    const row = { last_seen: "2026-12-28T04:29:30Z", stopped: false, limits: null };
    expect(serviceState(row, NOW)).toMatchObject({ online: true, limits: null });
    expect(serviceState({ ...row, last_seen: "2026-12-28T04:28:00Z" }, NOW).online).toBe(false);
    expect(serviceState({ ...row, last_seen: null }, NOW).online).toBe(false);
  });
});

describe("the DEMO phone", () => {
  const t0 = NOW.getTime();
  it("runs an order from request to sent, once", () => {
    let d = ask(NEW_DESK, share, t0);
    expect(d.orders[0]).toMatchObject({ id: 1, status: "asked" });
    d = act(d, 1, "approve", t0 + 1000);
    expect(d.orders[0].status).toBe("sent");
    expect(act(d, 1, "reject", t0 + 2000)).toEqual(d);
  });
  it("lapses after two minutes", () => {
    const d = ask(NEW_DESK, share, t0);
    expect(settle(d, t0 + 119_000).orders[0].status).toBe("asked");
    expect(settle(d, t0 + 121_000).orders[0].status).toBe("lapsed");
    expect(act(d, 1, "approve", t0 + 121_000).orders[0].status).toBe("lapsed");
  });
  it("asks before cancelling one order, and a stop cancels the rest", () => {
    let d = act(ask(NEW_DESK, share, t0), 1, "approve", t0);
    d = cancel(d, 1, t0);
    expect(d.orders.map((o) => o.status)).toEqual(["asked", "sent"]);
    expect(act(d, 2, "approve", t0).orders.map((o) => o.status)).toEqual(["sent", "cancelled"]);
    const s = stop(ask(act(ask(NEW_DESK, share, t0), 1, "approve", t0), call, t0), t0);
    expect(s.stopped).toBe(true);
    expect(s.orders.map((o) => o.status)).toEqual(["refused", "cancelled"]);
  });
});
