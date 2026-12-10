"use client";

import { useId, useRef, useState } from "react";
import { usePlotArea, useXAxisScale, useYAxisInverseScale, useYAxisScale, ZIndexLayer } from "recharts";
import { num } from "@/lib/format";
import { DRAW_COLORS, KIND_NAME, nearestIndex, newDrawingId, type DrawColor, type Drawing, type DrawPoint } from "@/lib/drawings";

export type Tool = "none" | Drawing["kind"];

const round2 = (v: number) => Math.round(v * 100) / 100;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const who = (d: Drawing) => `${KIND_NAME[d.kind].toLowerCase()}${d.note ? ` ${d.note}` : ""}`;

type Drag = { id: string; part: "line" | "a" | "b"; x: number; y: number; orig: Drawing };

/**
 * Drawn inside the price chart (Recharts 3 hooks give the axis scales). Shows the owner's lines,
 * places new ones with the active tool, and lets them be dragged. Dates snap to trading days.
 */
export function DrawingLayer({ drawings, onChange, tool, onToolDone, days, start, count }: {
  drawings: Drawing[]; onChange: (next: Drawing[]) => void; tool: Tool; onToolDone: () => void;
  /** Every bar's date, ascending; the visible window is days[start .. start + count - 1]. */
  days: string[]; start: number; count: number;
}) {
  const area = usePlotArea();
  const xs = useXAxisScale();
  const ys = useYAxisScale("p");
  const yi = useYAxisInverseScale("p");
  const clipId = `draw-clip-${useId().replace(/:/g, "")}`;
  const [anchor, setAnchor] = useState<DrawPoint | null>(null);
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const drag = useRef<Drag | null>(null);
  if (!area || !xs || !ys || !yi || count < 1) return null;

  const x0 = xs(days[start], { position: "middle" }) ?? area.x;
  const x1 = count > 1 ? xs(days[start + 1], { position: "middle" }) ?? x0 : x0;
  const step = count > 1 ? x1 - x0 || 1 : area.width;
  const xOfIdx = (i: number) => x0 + (i - start) * step;
  const xOf = (d: string) => xOfIdx(nearestIndex(days, d));
  const yOf = (p: number) => ys(p) ?? area.y;
  const idxAt = (px: number) => clamp(start + Math.round((px - x0) / step), start, start + count - 1);
  const priceAt = (py: number) => round2(Number(yi(py)));
  const local = (e: React.PointerEvent | React.MouseEvent) => {
    const svg = (e.currentTarget as SVGElement).ownerSVGElement ?? (e.currentTarget as SVGSVGElement);
    const r = svg.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const replace = (d: Drawing) => onChange(drawings.map((x) => (x.id === d.id ? d : x)));
  const shiftDay = (d: string, n: number) => days[clamp(nearestIndex(days, d) + n, 0, days.length - 1)];

  const place = (e: React.MouseEvent) => {
    const { x, y } = local(e);
    const d = days[idxAt(x)], p = priceAt(y);
    if (!(p > 0)) return;
    const base = { id: newDrawingId(), note: "", color: "accent" as DrawColor };
    if (tool === "h") { onChange([...drawings, { ...base, kind: "h", p }]); onToolDone(); }
    else if (tool === "v") { onChange([...drawings, { ...base, kind: "v", d }]); onToolDone(); }
    else if (tool === "t") {
      if (!anchor) { setAnchor({ d, p }); return; }
      onChange([...drawings, { ...base, kind: "t", a: anchor, b: { d, p } }]);
      setAnchor(null); setHover(null); onToolDone();
    }
  };

  const startDrag = (e: React.PointerEvent, d: Drawing, part: Drag["part"]) => {
    if (tool !== "none") return;
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const { x, y } = local(e);
    drag.current = { id: d.id, part, x, y, orig: d };
  };
  const moveDrag = (e: React.PointerEvent) => {
    const g = drag.current;
    if (!g) return;
    const { x, y } = local(e);
    const dp = priceAt(y) - priceAt(g.y), dn = Math.round((x - g.x) / step);
    const mv = (pt: DrawPoint): DrawPoint => ({ d: shiftDay(pt.d, dn), p: Math.max(0.01, round2(pt.p + dp)) });
    const o = g.orig;
    if (o.kind === "h") replace({ ...o, p: Math.max(0.01, round2(o.p + dp)) });
    else if (o.kind === "v") replace({ ...o, d: shiftDay(o.d, dn) });
    else replace({ ...o, a: g.part === "b" ? o.a : mv(o.a), b: g.part === "a" ? o.b : mv(o.b) });
  };
  const endDrag = (e: React.PointerEvent) => {
    if (!drag.current) return;
    (e.currentTarget as Element).releasePointerCapture?.(e.pointerId);
    drag.current = null;
  };
  /** Keyboard: arrows nudge a focused line (prices by 0.25%, dates by one session). */
  const nudge = (e: React.KeyboardEvent, d: Drawing) => {
    const up = e.key === "ArrowUp" ? 1 : e.key === "ArrowDown" ? -1 : 0, right = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!up && !right) return;
    e.preventDefault();
    const f = 1 + up * 0.0025;
    if (d.kind === "h") replace({ ...d, p: round2(d.p * f) });
    else if (d.kind === "v") replace({ ...d, d: shiftDay(d.d, right) });
    else replace({ ...d, a: { d: shiftDay(d.a.d, right), p: round2(d.a.p * f) }, b: { d: shiftDay(d.b.d, right), p: round2(d.b.p * f) } });
  };

  const hit = (d: Drawing, part: Drag["part"], label: string) => ({
    role: "button", tabIndex: 0, "aria-label": label, className: "draw-hit",
    style: { cursor: tool === "none" ? (d.kind === "h" ? "ns-resize" : d.kind === "v" ? "ew-resize" : "move") : undefined, pointerEvents: tool === "none" ? "all" : "none" } as React.CSSProperties,
    onPointerDown: (e: React.PointerEvent) => startDrag(e, d, part), onPointerMove: moveDrag, onPointerUp: endDrag, onPointerCancel: endDrag,
    onKeyDown: (e: React.KeyboardEvent) => nudge(e, d),
  });
  const right = area.x + area.width, bottom = area.y + area.height;

  return (
    // Above every Recharts layer (labels are 2000), so reference lines can't swallow the clicks.
    <ZIndexLayer zIndex={2100}>
    <g>
      <defs><clipPath id={clipId}><rect x={area.x} y={area.y} width={area.width} height={area.height} /></clipPath></defs>
      <g clipPath={`url(#${clipId})`}>
        {drawings.map((d) => {
          const c = DRAW_COLORS[d.color].css;
          if (d.kind === "h") {
            const y = yOf(d.p);
            return (
              <g key={d.id}>
                <line x1={area.x} x2={right} y1={y} y2={y} stroke={c} strokeWidth={1.5} />
                <text x={area.x + 4} y={y - 4} fontSize={12} fill={c}>{d.note ? `${d.note} · ` : ""}{num(d.p)}</text>
                <rect x={area.x} y={y - 6} width={area.width} height={12} fill="transparent" {...hit(d, "line", `Move ${who(d)}`)} />
              </g>
            );
          }
          if (d.kind === "v") {
            const x = xOf(d.d);
            return (
              <g key={d.id}>
                <line x1={x} x2={x} y1={area.y} y2={bottom} stroke={c} strokeWidth={1.5} strokeDasharray="5 3" />
                {d.note && <text x={x + 4} y={area.y + 12} fontSize={12} fill={c}>{d.note}</text>}
                <rect x={x - 6} y={area.y} width={12} height={area.height} fill="transparent" {...hit(d, "line", `Move ${who(d)}`)} />
              </g>
            );
          }
          const ax = xOf(d.a.d), ay = yOf(d.a.p), bx = xOf(d.b.d), by = yOf(d.b.p);
          return (
            <g key={d.id}>
              <line x1={ax} x2={bx} y1={ay} y2={by} stroke={c} strokeWidth={1.5} />
              {d.note && <text x={bx + 4} y={by - 4} fontSize={12} fill={c}>{d.note}</text>}
              <line x1={ax} x2={bx} y1={ay} y2={by} stroke="transparent" strokeWidth={12} {...hit(d, "line", `Move ${who(d)}`)} />
              <circle cx={ax} cy={ay} r={4} fill="var(--panel)" stroke={c} {...hit(d, "a", `Adjust start of ${who(d)}`)} />
              <circle cx={bx} cy={by} r={4} fill="var(--panel)" stroke={c} {...hit(d, "b", `Adjust end of ${who(d)}`)} />
            </g>
          );
        })}
        {tool === "t" && anchor && hover && (
          <line x1={xOf(anchor.d)} y1={yOf(anchor.p)} x2={hover.x} y2={hover.y} stroke="var(--accent)" strokeDasharray="4 3" />
        )}
      </g>
      <rect x={area.x} y={area.y} width={area.width} height={area.height} fill="transparent" role="application" aria-label="Price chart drawing area"
        style={{ pointerEvents: tool === "none" ? "none" : "all", cursor: tool === "none" ? undefined : "crosshair" }}
        onClick={place} onMouseMove={(e) => tool === "t" && anchor && setHover(local(e))} />
    </g>
    </ZIndexLayer>
  );
}

/** Tool buttons for the chart toolbar. */
export function DrawTools({ tool, onTool }: { tool: Tool; onTool: (t: Tool) => void }) {
  const chip = (on: boolean) => `rounded px-2 py-0.5 text-caption ${on ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]" : "text-[var(--muted)] hover:bg-[var(--chip)]"}`;
  return (
    <div role="group" aria-label="Draw" className="flex items-center gap-1">
      {(["h", "v", "t"] as const).map((k) => (
        <button key={k} className={chip(tool === k)} aria-pressed={tool === k} onClick={() => onTool(tool === k ? "none" : k)}>{KIND_NAME[k]}</button>
      ))}
    </div>
  );
}

export const TOOL_HINT: Record<Tool, string> = {
  none: "", h: "Click the chart to place a horizontal line. Esc cancels.", v: "Click the chart to place a vertical line. Esc cancels.",
  t: "Click the start of the trend line, then its end. Esc cancels.",
};

/** The owner's lines as an editable list: exact values, a note, a colour, delete. */
export function DrawingList({ drawings, onChange, onDelete, where = "browser", save }: {
  drawings: Drawing[]; onChange: (next: Drawing[]) => void;
  /** Delete one line (the chart offers Undo). Falls back to removing it from the list. */
  onDelete?: (d: Drawing) => void;
  /** Where the lines are kept, shown so the owner knows whether they follow to other devices. */
  where?: "browser" | "account"; save?: { state: "idle" | "saving" | "saved" | "error"; text?: string };
}) {
  const set = (d: Drawing) => onChange(drawings.map((x) => (x.id === d.id ? d : x)));
  const numIn = (id: string, label: string, v: number, on: (n: number) => void) => (
    <span className="flex items-center gap-1">
      <label htmlFor={id} className="text-[var(--muted)]">{label}</label>
      <input id={id} type="number" step="any" min="0" value={v} onChange={(e) => { const n = Number(e.target.value); if (n > 0) on(round2(n)); }} className="input num w-24 py-0.5" />
    </span>
  );
  const dateIn = (id: string, label: string, v: string, on: (d: string) => void) => (
    <span className="flex items-center gap-1">
      <label htmlFor={id} className="text-[var(--muted)]">{label}</label>
      <input id={id} type="date" value={v} onChange={(e) => e.target.value && on(e.target.value)} className="input py-0.5" />
    </span>
  );
  return (
    <div className="mt-3 border-t border-[var(--line)] pt-2 text-caption">
      <div className="mb-1 flex items-center justify-between">
        <span className="font-medium">Your lines</span>
        {save?.state === "error" ? <span role="alert" className="down">{save.text}</span>
          : <span className="text-[var(--muted)]" aria-live="polite">{where === "account"
            ? (save?.state === "saving" ? "Saving to your account…" : "Saved to your account, for this symbol")
            : "Saved in this browser, for this symbol"}</span>}
      </div>
      <ul aria-label="Your lines" className="space-y-1.5">
        {drawings.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="w-24 font-medium" style={{ color: DRAW_COLORS[d.color].css }}>{KIND_NAME[d.kind]}</span>
            {d.kind === "h" && numIn(`${d.id}-p`, "Price", d.p, (p) => set({ ...d, p }))}
            {d.kind === "v" && dateIn(`${d.id}-d`, "Date", d.d, (v) => set({ ...d, d: v }))}
            {d.kind === "t" && (<>
              {dateIn(`${d.id}-ad`, "Start date", d.a.d, (v) => set({ ...d, a: { ...d.a, d: v } }))}
              {numIn(`${d.id}-ap`, "Start price", d.a.p, (p) => set({ ...d, a: { ...d.a, p } }))}
              {dateIn(`${d.id}-bd`, "End date", d.b.d, (v) => set({ ...d, b: { ...d.b, d: v } }))}
              {numIn(`${d.id}-bp`, "End price", d.b.p, (p) => set({ ...d, b: { ...d.b, p } }))}
            </>)}
            <span className="flex items-center gap-1">
              <label htmlFor={`${d.id}-n`} className="text-[var(--muted)]">Note</label>
              <input id={`${d.id}-n`} value={d.note} maxLength={60} placeholder="e.g. Support" onChange={(e) => set({ ...d, note: e.target.value })} className="input w-36 py-0.5" />
            </span>
            <span className="flex items-center gap-1">
              <label htmlFor={`${d.id}-c`} className="text-[var(--muted)]">Colour</label>
              <select id={`${d.id}-c`} value={d.color} onChange={(e) => set({ ...d, color: e.target.value as DrawColor })} className="input py-0.5">
                {(Object.keys(DRAW_COLORS) as DrawColor[]).map((k) => <option key={k} value={k}>{DRAW_COLORS[k].label}</option>)}
              </select>
            </span>
            <button className="ml-auto rounded px-1.5 text-[var(--muted)] hover:bg-[var(--down-soft)] hover:text-[var(--down)]" aria-label={`Delete ${who(d)}`}
              onClick={() => (onDelete ? onDelete(d) : onChange(drawings.filter((x) => x.id !== d.id)))}>Delete</button>
          </li>
        ))}
      </ul>
      {!drawings.length && <p className="text-[var(--muted)]">No lines yet. Choose Horizontal, Vertical or Trend line above the chart, then click the chart.</p>}
    </div>
  );
}
