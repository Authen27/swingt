"use client";

import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, LabelList, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { EquityPoint } from "@/lib/model";
import { big, dateShort, dateTick, num } from "@/lib/format";

const TT = { background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 8, fontSize: 12 };
export const PALETTE = ["var(--accent)", "var(--chart-slow)", "var(--chart-trend)", "var(--up)", "var(--down)", "#14b8a6", "#ec4899", "#64748b", "#84cc16", "#f97316"];

export function EquityChart({ data, height = 260, bench = "Nifty 50" }: { data: EquityPoint[]; height?: number; bench?: string }) {
  const tick = (d: string) => dateTick(d);
  return (
    <div>
    <div className="mb-1 flex gap-4 text-caption text-[var(--muted)]">
      <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 bg-[var(--accent)]" />Portfolio</span>
      <span className="flex items-center gap-1.5"><span className="w-4 border-t border-dashed border-[var(--chart-bench)]" />{bench}</span>
    </div>
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 6, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id="eqfill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.25} /><stop offset="100%" stopColor="var(--accent)" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
          <XAxis dataKey="d" tickFormatter={tick} minTickGap={40} tick={{ fontSize: 12, fill: "var(--muted)" }} axisLine={false} tickLine={false} />
          <YAxis orientation="right" domain={["auto", "auto"]} width={70} tick={{ fontSize: 12, fill: "var(--muted)" }} tickFormatter={(v) => big(v)} axisLine={false} tickLine={false} />
          <Tooltip contentStyle={TT} labelFormatter={(d) => dateShort(String(d))}
            formatter={(v, n) => [`₹${num(Number(v), 0)}`, n === "equity" ? "Portfolio" : bench]} />
          <Area dataKey="equity" stroke="var(--accent)" strokeWidth={1.8} fill="url(#eqfill)" isAnimationActive={false} />
          <Line dataKey="bench" stroke="var(--chart-bench)" strokeDasharray="4 3" dot={false} strokeWidth={1.2} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
    </div>
  );
}

const COMPARE = [["worth", "var(--accent)", 1.8, undefined], ["held", "var(--chart-slow)", 1.3, "5 3"], ["nifty", "var(--chart-bench)", 1.3, "2 3"]] as const;

/** An algo's account beside the same money in all the shares equally and in the Nifty 50. */
export function CompareChart({ data, name, height = 260 }: { data: { d: string; worth: number; held: number; nifty: number }[]; name: string; height?: number }) {
  const label: Record<string, string> = { worth: name, held: "Same shares held", nifty: "Nifty 50" };
  return (
    <div>
      <div className="mb-1 flex flex-wrap gap-x-4 gap-y-1 text-caption text-[var(--muted)]">
        {COMPARE.map(([k, color, , dash]) => <span key={k} className="flex items-center gap-1.5"><span className={`w-4 border-t-2 ${dash ? "border-dashed" : ""}`} style={{ borderColor: color }} />{label[k]}</span>)}
      </div>
      <div style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 6, left: 0, bottom: 0 }}>
            <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
            <XAxis dataKey="d" tickFormatter={(d: string) => dateTick(d)} minTickGap={40} tick={{ fontSize: 12, fill: "var(--muted)" }} axisLine={false} tickLine={false} />
            <YAxis orientation="right" domain={["auto", "auto"]} width={70} tick={{ fontSize: 12, fill: "var(--muted)" }} tickFormatter={(v) => big(v)} axisLine={false} tickLine={false} />
            <Tooltip contentStyle={TT} labelFormatter={(d) => dateShort(String(d))} formatter={(v, n) => [`₹${num(Number(v), 0)}`, label[String(n)]]} />
            {COMPARE.map(([k, color, width, dash]) => <Line key={k} dataKey={k} stroke={color} strokeWidth={width} strokeDasharray={dash} dot={false} isAnimationActive={false} />)}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export function Donut({ data, height = 200, fmt = (v: number) => `${num(v, 1)}%` }: { data: { name: string; value: number }[]; height?: number; fmt?: (v: number) => string }) {
  const total = data.reduce((a, d) => a + d.value, 0) || 1;
  return (
    <div className="flex items-center gap-4">
      <div style={{ height, width: height }} className="shrink-0">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={data} dataKey="value" nameKey="name" innerRadius="62%" outerRadius="95%" paddingAngle={1.5} stroke="none" isAnimationActive={false}>
              {data.map((_, i) => <Cell key={i} fill={PALETTE[i % PALETTE.length]} />)}
            </Pie>
            <Tooltip contentStyle={TT} formatter={(v, n) => [fmt(Number(v) / total * 100), String(n)]} />
          </PieChart>
        </ResponsiveContainer>
      </div>
      <ul className="min-w-0 flex-1 space-y-1 text-xs">
        {data.map((d, i) => (
          <li key={d.name} className="flex items-center gap-2">
            <span className="h-2 w-2 shrink-0 rounded-sm" style={{ background: PALETTE[i % PALETTE.length] }} />
            <span className="truncate">{d.name}</span><span className="num ml-auto text-[var(--muted)]">{fmt(d.value / total * 100)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function BarsH({ data, height = 220, suffix = "%" }: { data: { name: string; value: number }[]; height?: number; suffix?: string }) {
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 0, right: 56, left: 0, bottom: 0 }}>
          <XAxis type="number" hide />
          <YAxis type="category" dataKey="name" width={110} tick={{ fontSize: 12, fill: "var(--muted)" }} axisLine={false} tickLine={false} />
          <Tooltip contentStyle={TT} formatter={(v) => [`${num(Number(v), 2)}${suffix}`, ""]} cursor={{ fill: "var(--chip)" }} />
          <Bar dataKey="value" isAnimationActive={false} radius={[0, 3, 3, 0]}>
            {data.map((d, i) => <Cell key={i} fill={d.value >= 0 ? "var(--up)" : "var(--down)"} />)}
            {/* The value and its sign on every bar, so colour is never the only signal (audit F10). */}
            <LabelList dataKey="value" content={(p) => {
              // Right of the bar's right end: the bar end for gains, the zero line for losses, clear of the sector names.
              const x = Number(p.x ?? 0), w = Number(p.width ?? 0), y = Number(p.y ?? 0), h = Number(p.height ?? 0), v = Number(p.value);
              return <text x={Math.max(x, x + w) + 4} y={y + h / 2} dy={4} fontSize={12} fill="var(--fg2)">{`${v > 0 ? "+" : ""}${num(v, 2)}${suffix}`}</text>;
            }} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
