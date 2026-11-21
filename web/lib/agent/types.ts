import type { StockRow } from "../model";

/** Wire format between /api/agent and the panel: one JSON object per line (NDJSON). */
export type AgentCard =
  | { kind: "stocks"; title: string; rows: Pick<StockRow, "ticker" | "name" | "market" | "currency" | "price" | "chgPct" | "rsi" | "ret1m" | "score" | "signal" | "pe" | "roe" | "setup">[] }
  | { kind: "stock"; row: StockRow; spark: number[]; checks: { label: string; ok: boolean | null; value: string }[] }
  | { kind: "sizing"; currency: string; capital: number; riskPct: number; entry: number; stop: number; target: number; qty: number; riskAmt: number; value: number; pctOfCapital: number; rr: number }
  | { kind: "portfolio"; totalInr: number; dayPnlInr: number; heatPct: number; bySector: { name: string; pct: number }[]; flags: string[] }
  | { kind: "compare"; a: StockRow; b: StockRow; rows: { label: string; a: string; b: string; better: "a" | "b" | null }[] }
  | { kind: "journal"; trades: number; winRate: number; profitFactor: number; avgR: number; bestStrategy: string; worstTag: string; lessons: string[] }
  | { kind: "market"; items: { name: string; value: string; chg: number }[]; breadth: { buy: number; hold: number; sell: number; above200: number; total: number }; notes: string[] }
  | { kind: "plan"; title: string; steps: { text: string; done: boolean }[] };

export type AgentEvent =
  | { type: "step"; id: string; text: string }
  | { type: "step_done"; id: string; detail?: string }
  | { type: "text"; text: string }
  | { type: "card"; card: AgentCard }
  | { type: "followups"; items: string[] }
  | { type: "intent"; intent: string }
  | { type: "error"; message: string }
  | { type: "done" };

export type AgentMessage = { role: "user" | "assistant"; content: string };

export type AgentRequest = {
  agent: string;
  page: string;
  pageContext: Record<string, unknown>;
  messages: AgentMessage[];
};

/** Implemented by the mock engine today; an AWS (Bedrock) provider plugs in behind the same interface. */
export interface AgentProvider {
  id: string;
  label: string;
  stream(req: AgentRequest): AsyncGenerator<AgentEvent>;
}
