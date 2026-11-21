"use client";

import { useMemo, useState } from "react";
import { Bar as VBar, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Bar } from "@/lib/data";
import { num } from "@/lib/format";

function ema(v: number[], n: number) {
  const k = 2 / (n + 1);
  const out: (number | null)[] = [];
  let prev: number | null = null;
  v.forEach((x, i) => {
    if (i < n - 1) { out.push(null); return; }
    if (prev === null) prev = v.slice(0, n).reduce((a, b) => a + b, 0) / n;
    else prev = x * k + prev * (1 - k);
    out.push(prev);
  });
  return out;
}
function sma(v: number[], n: number) {
  return v.map((_, i) => (i < n - 1 ? null : v.slice(i - n + 1, i + 1).reduce((a, b) => a + b, 0) / n));
}
function rsi(v: number[], n = 14) {
  const out: (number | null)[] = [null];
  let g = 0, l = 0;
  for (let i = 1; i < v.length; i++) {
    const d = v[i] - v[i - 1];
    const up = Math.max(d, 0), dn = Math.max(-d, 0);
    if (i <= n) { g += up / n; l += dn / n; out.push(i === n ? (l === 0 ? 100 : 100 - 100 / (1 + g / l)) : null); continue; }
    g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n;
    out.push(l === 0 ? 100 : 100 - 100 / (1 + g / l));
  }
  return out;
}

const RANGES = { "3M": 63, "6M": 126, "1Y": 252, All: 10000 } as const;

export default function PriceChart({ bars }: { bars: Bar[] }) {
  const [range, setRange] = useState<keyof typeof RANGES>("6M");
  const [show, setShow] = useState({ e20: true, e50: true, s200: true });
  const all = useMemo(() => {
    const c = bars.map((b) => b.close);
    const e20 = ema(c, 20), e50 = ema(c, 50), s200 = sma(c, 200), r = rsi(c);
    return bars.map((b, i) => ({ d: b.d, close: b.close, volume: b.volume, e20: e20[i], e50: e50[i], s200: s200[i], rsi: r[i] }));
  }, [bars]);
  const data = all.slice(-RANGES[range]);
  const tick = (d: string) => new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
  const btn = (on: boolean) => `rounded px-2 py-1 text-xs ${on ? "bg-[var(--accent-soft)] font-medium" : "text-[var(--muted)]"}`;

  return (
    <div className="card p-3">
      <div className="mb-2 flex flex-wrap items-center gap-1">
        {(Object.keys(RANGES) as (keyof typeof RANGES)[]).map((k) => (
          <button key={k} className={btn(range === k)} onClick={() => setRange(k)}>{k}</button>
        ))}
        <span className="mx-2 h-4 w-px bg-[var(--line)]" />
        <button className={btn(show.e20)} onClick={() => setShow((s) => ({ ...s, e20: !s.e20 }))}><span style={{ color: "var(--chart-fast)" }}>●</span> 20-day avg</button>
        <button className={btn(show.e50)} onClick={() => setShow((s) => ({ ...s, e50: !s.e50 }))}><span style={{ color: "var(--chart-slow)" }}>●</span> 50-day avg</button>
        <button className={btn(show.s200)} onClick={() => setShow((s) => ({ ...s, s200: !s.s200 }))}><span style={{ color: "var(--chart-trend)" }}>●</span> 200-day avg</button>
      </div>
      <div className="h-72">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
            <XAxis dataKey="d" tickFormatter={tick} minTickGap={40} tick={{ fontSize: 11, fill: "var(--muted)" }} />
            <YAxis yAxisId="p" domain={["auto", "auto"]} tick={{ fontSize: 11, fill: "var(--muted)" }} width={60} tickFormatter={(v) => num(v, 0)} />
            <YAxis yAxisId="v" hide domain={[0, (m: number) => m * 4]} />
            <Tooltip contentStyle={{ background: "var(--panel)", border: "1px solid var(--line)", fontSize: 12 }}
              labelFormatter={(d) => new Date(String(d)).toLocaleDateString("en-IN")}
              formatter={(v, n) => [n === "volume" ? num(Number(v), 0) : num(Number(v), 2), ({ close: "Close", e20: "20-day avg", e50: "50-day avg", s200: "200-day avg", volume: "Volume" } as Record<string, string>)[String(n)] ?? n]} />
            <VBar yAxisId="v" dataKey="volume" fill="var(--line)" isAnimationActive={false} />
            <Line yAxisId="p" dataKey="close" stroke="var(--chart-price)" dot={false} strokeWidth={1.6} isAnimationActive={false} />
            {show.e20 && <Line yAxisId="p" dataKey="e20" stroke="var(--chart-fast)" dot={false} strokeWidth={1} isAnimationActive={false} />}
            {show.e50 && <Line yAxisId="p" dataKey="e50" stroke="var(--chart-slow)" dot={false} strokeWidth={1} isAnimationActive={false} />}
            {show.s200 && <Line yAxisId="p" dataKey="s200" stroke="var(--chart-trend)" dot={false} strokeWidth={1} strokeDasharray="4 3" isAnimationActive={false} />}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-2 text-xs text-[var(--muted)]">RSI (14)</p>
      <div className="h-24">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
            <XAxis dataKey="d" hide />
            <YAxis domain={[0, 100]} ticks={[30, 70]} width={60} tick={{ fontSize: 11, fill: "var(--muted)" }} />
            <ReferenceLine y={70} stroke="var(--line)" />
            <ReferenceLine y={30} stroke="var(--line)" />
            <Tooltip contentStyle={{ background: "var(--panel)", border: "1px solid var(--line)", fontSize: 12 }}
              labelFormatter={(d) => new Date(String(d)).toLocaleDateString("en-IN")} formatter={(v) => [num(Number(v), 1), "RSI"]} />
            <Line dataKey="rsi" stroke="var(--accent)" dot={false} strokeWidth={1.2} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
