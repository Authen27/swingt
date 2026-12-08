"use client";

import { useEffect, useMemo, useState } from "react";
import { money, num } from "@/lib/format";
import { Panel } from "@/components/kit";
import AskButton from "@/components/AskButton";
import { PageContext } from "@/components/shell/ShellContext";

type G = { capital: number; riskPct: number; maxPosPct: number; maxHeatPct: number; currency: string };
const DEF: G = { capital: 1_000_000, riskPct: 1, maxPosPct: 20, maxHeatPct: 6, currency: "INR" };

export default function TradeClient({ init }: { init: { ticker?: string; entry?: string; stop?: string } }) {
  const [g, setG] = useState<G>(DEF);
  const [edit, setEdit] = useState(false);
  const [side, setSide] = useState<"BUY" | "SELL">("BUY");
  const [ticker, setTicker] = useState(init.ticker ?? "");
  const [entry, setEntry] = useState(init.entry ?? "");
  const [stop, setStop] = useState(init.stop ?? "");
  const [rr, setRr] = useState("2.5");
  useEffect(() => { try { const v = localStorage.getItem("swingt.guard"); if (v) setG({ ...DEF, ...JSON.parse(v) }); } catch {} }, []);
  const save = (n: G) => { setG(n); try { localStorage.setItem("swingt.guard", JSON.stringify(n)); } catch {} };

  const r = useMemo(() => {
    const e = Number(entry), s = Number(stop), k = Number(rr) || 2.5;
    if (!(e > 0 && s > 0) || e === s || (side === "BUY" ? s > e : s < e)) return null;
    const per = Math.abs(e - s), riskAmt = g.capital * g.riskPct / 100;
    const byRisk = Math.floor(riskAmt / per), byCap = Math.floor(g.capital * g.maxPosPct / 100 / e);
    const qty = Math.max(0, Math.min(byRisk, byCap));
    return { qty, byRisk, byCap, per, risk: qty * per, value: qty * e, pct: qty * e / g.capital * 100, target: side === "BUY" ? e + per * k : e - per * k, stopPct: per / e * 100, k };
  }, [entry, stop, rr, side, g]);

  const field = (label: string, v: string, set: (s: string) => void, ph = "") => (
    <label className="block text-xs"><span className="text-[var(--muted)]">{label}</span>
      <input inputMode="decimal" value={v} onChange={(e) => set(e.target.value.replace(/[^\d.]/g, ""))} placeholder={ph} className="input num mt-1 w-full" /></label>
  );

  return (
    <>
      <PageContext data={{ page: "trade", ticker: ticker || undefined, entry, stop }} />
      <div className="grid gap-3 lg:grid-cols-5">
        <Panel title="Position sizer" className="lg:col-span-3">
          <div className="mb-3 flex overflow-hidden rounded-md border border-[var(--line)] text-xs font-semibold" role="group" aria-label="Side">
            {(["BUY", "SELL"] as const).map((s) => (
              <button key={s} onClick={() => setSide(s)} className={`flex-1 py-2 ${side === s ? (s === "BUY" ? "bg-[var(--up)] text-white" : "bg-[var(--down)] text-white") : "text-[var(--muted)]"}`}>{s}</button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <label className="block text-xs"><span className="text-[var(--muted)]">Symbol</span>
              <input value={ticker} onChange={(e) => setTicker(e.target.value.toUpperCase())} className="input mt-1 w-full" placeholder="RELIANCE" /></label>
            {field("Entry", entry, setEntry, "1450.00")}
            {field("Stop-loss", stop, setStop, "1390.00")}
            {field("Reward : risk", rr, setRr, "2.5")}
          </div>
          {r ? (
            <div className="mt-4">
              <div className="grid grid-cols-3 gap-3 rounded-lg bg-[var(--panel2)] p-4 text-center">
                <div><p className="text-[11px] text-[var(--muted)]">Max safe quantity</p><p className="num text-2xl font-semibold">{num(r.qty, 0)}</p></div>
                <div><p className="text-[11px] text-[var(--muted)]">Loss if stopped</p><p className="num text-2xl font-semibold down">{money(r.risk, g.currency, 0)}</p></div>
                <div><p className="text-[11px] text-[var(--muted)]">Position value</p><p className="num text-2xl font-semibold">{money(r.value, g.currency, 0)}</p></div>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1.5 text-[13px] sm:grid-cols-3">
                {[["Target", money(r.target, g.currency)], ["Stop distance", `${num(r.stopPct, 2)}%`], ["Risk per share", money(r.per, g.currency)],
                  ["Share of capital", `${num(r.pct, 1)}%`], ["Qty by risk", num(r.byRisk, 0)], ["Qty by position cap", num(r.byCap, 0)]].map(([k, v]) => (
                  <div key={k} className="flex justify-between border-b border-[var(--line)] py-1"><dt className="text-[var(--muted)]">{k}</dt><dd className="num">{v}</dd></div>
                ))}
              </dl>
              {r.byCap < r.byRisk && <p className="mt-2 text-xs text-[var(--warn)]">Capped by the {g.maxPosPct}% single-position limit.</p>}
              <div className="mt-3 flex gap-2">
                {ticker && <AskButton prompt={`Analyze ${ticker}`} agent="risk" label="Sanity-check with Risk Manager" />}
              </div>
            </div>
          ) : <p className="mt-4 text-[13px] text-[var(--muted)]">Enter a positive entry and a stop-loss {side === "BUY" ? "below" : "above"} it to see your maximum safe quantity.</p>}
          <p className="mt-4 rounded-md border border-[var(--line)] p-2.5 text-[11px] text-[var(--muted)]">swingT does not place orders. Place them yourself with your broker (Upstox for NSE/BSE; your US broker for US stocks), then log the trade in the Journal.</p>
        </Panel>

        <Panel title="Capital & guardrails" className="lg:col-span-2" right={<button className="btn" onClick={() => setEdit(!edit)}>{edit ? "Done" : "Edit"}</button>}>
          {([["Planning capital", "capital", money(g.capital, g.currency, 0)], ["Risk per trade (%)", "riskPct", `${g.riskPct}%`], ["Max single position (%)", "maxPosPct", `${g.maxPosPct}%`], ["Max portfolio heat (%)", "maxHeatPct", `${g.maxHeatPct}%`]] as const).map(([l, k, v]) => (
            <div key={k} className="flex items-center justify-between border-b border-[var(--line)] py-2 text-[13px] last:border-0">
              <span className="text-[var(--muted)]">{l}</span>
              {edit ? <input className="input num w-32 text-right" value={g[k]} inputMode="decimal" onChange={(e) => save({ ...g, [k]: Number(e.target.value.replace(/[^\d.]/g, "")) || 0 })} />
                : <span className="num font-medium">{v}</span>}
            </div>
          ))}
          <p className="mt-3 text-[11px] text-[var(--muted)]">Saved in this browser. Planning capital is the amount you size trades against; it is separate from your current portfolio value. Defaults follow the Desk rules: 1% risk per trade, 20% max position, 6% max heat.</p>
        </Panel>
      </div>
    </>
  );
}
