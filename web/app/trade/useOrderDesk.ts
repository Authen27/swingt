"use client";

import { useCallback, useEffect, useState } from "react";
import { useNow, useStored } from "@/lib/browser-store";
import type { Mode } from "@/lib/model";
import * as demo from "@/lib/mock/orders";
import { UNDER_WAY, type OrderDesk, type OrderInput } from "@/lib/orders";
import { askToCancel, loadOrderDesk, sendForApproval, stopOrders, type OrderResult } from "./orders";

/** The order service as Trade sees it: LIVE asks the server every few seconds; DEMO plays the service and the phone itself. */
export type Desk = OrderDesk & {
  demo: boolean; loaded: boolean; canSend: boolean;
  send: (o: OrderInput) => Promise<OrderResult>; cancel: (id: number) => Promise<OrderResult>; stop: () => Promise<OrderResult>;
  /** The phone, in DEMO only. In LIVE nothing on the site can approve. */
  phone: { act: (id: number, what: "approve" | "reject") => void; resume: () => void } | null;
};
const OK: OrderResult = { ok: true };
const EMPTY: OrderDesk = { service: null, orders: [] };

export function useOrderDesk(mode: Mode, canSave: boolean): Desk {
  const isDemo = mode === "demo";
  const [stored, setStored] = useStored(demo.DEMO_DESK_KEY, demo.NEW_DESK, demo.DEMO_DESK);
  const now = useNow(1000);
  const [live, setLive] = useState<OrderDesk | null>(null);
  const [asked, setAsked] = useState(0);
  const again = useCallback(() => setAsked((n) => n + 1), []);
  const busy = !!live?.orders.some((o) => UNDER_WAY.includes(o.status));

  useEffect(() => {
    if (isDemo || !canSave) return;
    let current = true;
    const load = () => { if (!document.hidden) loadOrderDesk().then((d) => { if (current) setLive(d); }, () => {}); };
    load();
    const t = setInterval(load, busy ? 2_000 : 15_000);
    return () => { current = false; clearInterval(t); };
  }, [isDemo, canSave, busy, asked]);

  if (isDemo) {
    const d = now ? demo.settle(stored, now) : stored;
    return {
      demo: true, loaded: true, canSend: true, orders: d.orders, service: { online: true, lastSeen: null, stopped: d.stopped, limits: demo.DEMO_LIMITS },
      send: async (o) => { setStored((cur) => demo.ask(cur, o, Date.now())); return OK; },
      cancel: async (id) => { setStored((cur) => demo.cancel(cur, id, Date.now())); return OK; },
      stop: async () => { setStored((cur) => demo.stop(cur, Date.now())); return OK; },
      phone: { act: (id, what) => setStored((cur) => demo.act(cur, id, what, Date.now())), resume: () => setStored((cur) => ({ ...cur, stopped: false })) },
    };
  }
  const then = (r: OrderResult) => { again(); return r; };
  return { ...(live ?? EMPTY), demo: false, loaded: !canSave || live != null, canSend: canSave, phone: null,
    send: (o) => sendForApproval(o).then(then), cancel: (id) => askToCancel(id).then(then), stop: () => stopOrders().then(then) };
}
