"use client";

import { useEffect, useMemo, useState } from "react";
import { Bar as RBar, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Bar } from "@/lib/model";
import { dateShort, dateTick, num } from "@/lib/format";
import { drawingsKey, KIND_NAME, MAX_DRAWINGS, parseDrawings, type Drawing } from "@/lib/drawings";
import { useStored, type Codec } from "@/lib/browser-store";
import { useLiveBars } from "@/components/live/LiveQuotes";
import { saveChartLines } from "@/app/stock/[ticker]/actions";
import { toast } from "@/lib/toast";
import { DrawingLayer, DrawingList, DrawTools, TOOL_HINT, type Tool } from "./Drawings";

function ema(v: number[], n: number) { const k = 2 / (n + 1); let p: number | null = null; return v.map((x, i) => { if (i < n - 1) return null; p = p === null ? v.slice(0, n).reduce((a, b) => a + b, 0) / n : x * k + p * (1 - k); return p; }); }
function sma(v: number[], n: number) { return v.map((_, i) => (i < n - 1 ? null : v.slice(i - n + 1, i + 1).reduce((a, b) => a + b, 0) / n)); }
function rsi(v: number[], n = 14) {
  const out: (number | null)[] = [null]; let g = 0, l = 0;
  for (let i = 1; i < v.length; i++) { const d = v[i] - v[i - 1], up = Math.max(d, 0), dn = Math.max(-d, 0);
    if (i <= n) { g += up / n; l += dn / n; out.push(i === n ? (l === 0 ? 100 : 100 - 100 / (1 + g / l)) : null); continue; }
    g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n; out.push(l === 0 ? 100 : 100 - 100 / (1 + g / l)); }
  return out;
}

type Pt = { d: string; open: number; high: number; low: number; close: number; volume: number; range: [number, number]; e20: number | null; e50: number | null; s200: number | null; rsi: number | null; up: boolean;
  /** Built from live prices only: not a stored bar. */ provisional: boolean };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function Candle(props: any) {
  const { x, y, width, height, payload } = props as { x: number; y: number; width: number; height: number; payload: Pt };
  const { open, close, high, low, up, provisional } = payload;
  const span = high - low || 1;
  const sc = height / span;
  const top = y + (high - Math.max(open, close)) * sc;
  // After one price a provisional candle has no height yet: draw it as a short solid mark that can be seen.
  const bh = Math.max(provisional ? 3 : 1, Math.abs(open - close) * sc);
  const dash = provisional && bh > 6 ? "2 2" : undefined;
  const c = up ? "var(--up)" : "var(--down)";
  const cx = x + width / 2, bw = Math.max(provisional ? 5 : 1, width * 0.7);
  return (
    <g>
      <line x1={cx} x2={cx} y1={y} y2={y + height} stroke={c} strokeWidth={1} strokeDasharray={dash} />
      <rect x={cx - bw / 2} y={top} width={bw} height={bh} fill={up || dash ? "var(--panel)" : c} stroke={c} strokeWidth={1} strokeDasharray={dash} />
    </g>
  );
}

/** Lines kept in this browser, one list per symbol; an empty list removes the key. */
const BROWSER_LINES: Codec<Drawing[]> = {
  parse: (raw) => parseDrawings(raw),
  stringify: (list) => (list.length ? JSON.stringify(list.slice(0, MAX_DRAWINGS)) : null),
};
const NO_LINES: Drawing[] = [];

const RANGES = { "1M": 22, "3M": 63, "6M": 126, "1Y": 252, Max: 10000 } as const;

/** One line saying how fresh the last candle is. */
function freshText(state: "live" | "delayed" | null, simulated: boolean, change: "none" | "updated" | "added", storedDay: string): string {
  if (!state) return `Last close ${dateShort(storedDay)}`;
  const what = simulated ? "Simulated live price" : state === "live" ? "Live price" : "Delayed price, last update over 2 minutes ago";
  return change === "updated" ? `${what}. The last candle follows it.`
    : `${what}. The last candle is provisional: it shows only prices seen since you opened the app, and the day's open is not known yet. Last close ${dateShort(storedDay)}.`;
}

export default function PriceChart({ bars: stored, price, chgPct, levels = [], ticker, account = null }: {
  bars: Bar[]; /** The header's stored price and change, so chart and header follow the same live quote. */ price: number; chgPct: number | null;
  levels?: { y: number; label: string; color: string }[];
  /** Symbol the owner's lines are saved under. */ ticker: string;
  /** LIVE and signed in: the lines saved in the owner's account. null: lines are kept in this browser. */
  account?: { lines: Drawing[] } | null;
}) {
  const [range, setRange] = useState<keyof typeof RANGES>("6M");
  const [kind, setKind] = useState<"candles" | "line">("candles");
  const [show, setShow] = useState({ e20: true, e50: true, s200: true, vol: true });
  const { bars, change: liveChange, state: liveState, simulated } = useLiveBars(ticker, stored, price, chgPct);
  const all = useMemo<Pt[]>(() => {
    const c = bars.map((b) => b.close);
    const added = liveChange === "added" ? bars.length - 1 : -1;
    const a = ema(c, 20), b5 = ema(c, 50), s = sma(c, 200), r = rsi(c);
    return bars.map((b, i) => ({ ...b, range: [b.low, b.high] as [number, number], e20: a[i], e50: b5[i], s200: s[i], rsi: r[i], provisional: i === added,
      // A provisional candle's open isn't known, so its colour compares with the last close, like the header.
      up: b.close >= (i === added ? bars[i - 1].close : b.open) }));
  }, [bars, liveChange]);
  const data = all.slice(-RANGES[range]);
  const days = useMemo(() => all.map((p) => p.d), [all]);
  const [tool, setTool] = useState<Tool>("none");
  const [save, setSave] = useState<{ state: "idle" | "saving" | "saved" | "error"; text?: string }>({ state: "idle" });
  const inAccount = account != null;
  // Browser: the list in localStorage is the truth, and every change is saved at once.
  const [browserLines, setBrowserLines] = useStored(drawingsKey(ticker), NO_LINES, BROWSER_LINES);
  // Account: the lines from the server until the owner edits them on this chart.
  const [edited, setEdited] = useState<{ ticker: string; lines: Drawing[] } | null>(null);
  const accountLines = edited?.ticker === ticker ? edited.lines : account?.lines ?? NO_LINES;
  const drawings = inAccount ? accountLines : browserLines;
  /** Signed in, lines for this symbol still kept in the browser, offered for moving to the account. */
  const localOnly = inAccount ? browserLines : NO_LINES;
  const update = (next: (cur: Drawing[]) => Drawing[]) => {
    if (!inAccount) { setBrowserLines(next); return; }
    setSave({ state: "saving" });
    setEdited((cur) => ({ ticker, lines: next(cur?.ticker === ticker ? cur.lines : account?.lines ?? NO_LINES) }));
  };
  // Account: save shortly after the last change (a drag sends many). A new edit or another symbol cancels the wait.
  useEffect(() => {
    if (!edited || !inAccount) return;
    const t = setTimeout(async () => {
      const r = await saveChartLines(edited.ticker, edited.lines);
      setSave(r.ok ? { state: "saved" } : { state: "error", text: r.error });
    }, 700);
    return () => clearTimeout(t);
  }, [edited, inAccount]);
  const change = (next: Drawing[]) => update(() => next);
  /** Delete a line at once; Undo puts it back (audit I8). */
  const removeLine = (d: Drawing) => {
    update((cur) => cur.filter((x) => x.id !== d.id));
    toast({ text: `Deleted ${KIND_NAME[d.kind].toLowerCase()}${d.note ? ` ${d.note}` : ""}`, action: { label: "Undo", run: () => {
      update((cur) => (cur.some((x) => x.id === d.id) ? cur : [...cur, d]));
    } } });
  };
  /** Signed in: bring lines kept in this browser into the account, then forget the browser copy. */
  const moveLocal = () => { change([...drawings, ...localOnly].slice(0, MAX_DRAWINGS)); setBrowserLines([]); };
  useEffect(() => {
    if (tool === "none") return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setTool("none"); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [tool]);
  const tick = (d: string) => dateTick(d);
  const chip = (on: boolean) => `rounded px-2 py-0.5 text-caption ${on ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]" : "text-[var(--muted)] hover:bg-[var(--chip)]"}`;
  const last = data.at(-1);
  const tt = { background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 8, fontSize: 12 };
  if (!data.length) return <div className="grid h-80 place-items-center text-sm text-[var(--muted)]">No price history.</div>;

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-1">
        {(Object.keys(RANGES) as (keyof typeof RANGES)[]).map((k) => <button key={k} className={chip(range === k)} onClick={() => setRange(k)}>{k}</button>)}
        <span className="mx-1.5 h-4 w-px bg-[var(--line)]" />
        <button className={chip(kind === "candles")} onClick={() => setKind("candles")}>Candles</button>
        <button className={chip(kind === "line")} onClick={() => setKind("line")}>Line</button>
        <span className="mx-1.5 h-4 w-px bg-[var(--line)]" />
        {([["e20", "20-day", "var(--chart-fast)"], ["e50", "50-day", "var(--chart-slow)"], ["s200", "200-day", "var(--chart-trend)"], ["vol", "Volume", "var(--muted)"]] as const).map(([k, l, c]) => (
          <button key={k} className={chip(show[k])} onClick={() => setShow((s) => ({ ...s, [k]: !s[k] }))}><span style={{ color: c }}>●</span> {l}</button>
        ))}
        <span className="mx-1.5 h-4 w-px bg-[var(--line)]" />
        <DrawTools tool={tool} onTool={setTool} />
        {last && <span className="num ml-auto text-caption text-[var(--muted)]">O {last.provisional ? "—" : num(last.open)} H {num(last.high)} L {num(last.low)} C {num(last.close)}</span>}
      </div>
      {tool !== "none" && <p role="status" className="mb-1 text-caption text-[var(--accent)]">{TOOL_HINT[tool]}</p>}
      <div className="h-[340px]">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 6, right: 6, left: 0, bottom: 0 }} barCategoryGap={1}>
            <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
            <XAxis dataKey="d" tickFormatter={tick} minTickGap={48} tick={{ fontSize: 12, fill: "var(--muted)" }} axisLine={false} tickLine={false} />
            <YAxis yAxisId="p" orientation="right" domain={["auto", "auto"]} tick={{ fontSize: 12, fill: "var(--muted)" }} width={64} tickFormatter={(v) => num(v, v > 1000 ? 0 : 2)} axisLine={false} tickLine={false} />
            <YAxis yAxisId="v" hide domain={[0, (m: number) => m * 5]} />
            <Tooltip contentStyle={tt} labelFormatter={(d) => dateShort(String(d))}
              formatter={(v, n, item) => {
                const names: Record<string, string> = { close: "Close", e20: "20-day avg", e50: "50-day avg", s200: "200-day avg", volume: "Volume", range: "Low – High" };
                const noVolume = String(n) === "volume" && (item.payload as Pt | undefined)?.provisional;
                const val = noVolume ? "—" : Array.isArray(v) ? `${num(Number(v[0]))} – ${num(Number(v[1]))}` : num(Number(v), String(n) === "volume" ? 0 : 2);
                return [val, names[String(n)] ?? String(n)];
              }} />
            {show.vol && <RBar yAxisId="v" dataKey="volume" fill="var(--chip)" isAnimationActive={false} />}
            {kind === "candles"
              ? <RBar yAxisId="p" dataKey="range" shape={<Candle />} isAnimationActive={false} />
              : <Line yAxisId="p" dataKey="close" stroke="var(--chart-price)" dot={false} strokeWidth={1.6} isAnimationActive={false} />}
            {show.e20 && <Line yAxisId="p" dataKey="e20" stroke="var(--chart-fast)" dot={false} strokeWidth={1.2} isAnimationActive={false} />}
            {show.e50 && <Line yAxisId="p" dataKey="e50" stroke="var(--chart-slow)" dot={false} strokeWidth={1.2} isAnimationActive={false} />}
            {show.s200 && <Line yAxisId="p" dataKey="s200" stroke="var(--chart-trend)" dot={false} strokeWidth={1.2} strokeDasharray="5 3" isAnimationActive={false} />}
            {levels.map((l) => <ReferenceLine key={l.label} yAxisId="p" y={l.y} stroke={l.color} strokeDasharray="4 4" label={{ value: l.label, position: "insideTopLeft", fontSize: 12, fill: l.color }} />)}
            <DrawingLayer drawings={drawings} onChange={change} tool={tool} onToolDone={() => setTool("none")} days={days} start={all.length - data.length} count={data.length} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-1 flex items-center gap-1.5 text-caption text-[var(--muted)]">
        <span aria-hidden className={`h-1.5 w-1.5 shrink-0 rounded-full ${liveState === "live" ? "bg-[var(--up)]" : liveState === "delayed" ? "bg-[var(--warn)]" : "bg-[var(--muted)]"}`} />
        {freshText(liveState, simulated, liveChange, stored[stored.length - 1].d)}
      </p>
      <div className="mt-1 flex items-center justify-between text-caption text-[var(--muted)]"><span>RSI (14)</span><span className="num">{num(last?.rsi ?? null, 1)}</span></div>
      <div className="h-20">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 2, right: 6, left: 0, bottom: 0 }}>
            <XAxis dataKey="d" hide />
            <YAxis orientation="right" domain={[0, 100]} ticks={[30, 70]} width={64} tick={{ fontSize: 12, fill: "var(--muted)" }} axisLine={false} tickLine={false} />
            <ReferenceLine y={70} stroke="var(--down)" strokeOpacity={0.4} strokeDasharray="3 3" />
            <ReferenceLine y={30} stroke="var(--up)" strokeOpacity={0.4} strokeDasharray="3 3" />
            <Tooltip contentStyle={tt} labelFormatter={(d) => dateShort(String(d))} formatter={(v) => [num(Number(v), 1), "RSI"]} />
            <Line dataKey="rsi" stroke="var(--accent)" dot={false} strokeWidth={1.2} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      {inAccount && localOnly.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--line)] p-2 text-caption">
          <span>{localOnly.length} line{localOnly.length > 1 ? "s" : ""} for this symbol {localOnly.length > 1 ? "are" : "is"} saved only in this browser.</span>
          <button className="btn" onClick={moveLocal}>Move to my account</button>
        </div>
      )}
      <DrawingList drawings={drawings} onChange={change} onDelete={removeLine} where={inAccount ? "account" : "browser"} save={save} />
    </div>
  );
}
