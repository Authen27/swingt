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
  | { kind: "plan"; title: string; steps: { text: string; done: boolean }[] }
  | { kind: "verdict"; subject: string; status: "compliant" | "warning" | "blocked"; checks: { code: string; label: string; status: "pass" | "warn" | "block" | "info"; measured?: string; limit?: string; evidence?: string }[]; alternative?: string; policyNote: string }
  | { kind: "explanation"; statements: { text: string; label: "fact" | "assumption" | "synthesis" | "conclusion"; evidence: string[] }[]; removed: { text: string; reason: string }[]; limits: string[] }
  | { kind: "evidence"; runHash: string; parser: string; entries: { id: string; tool: string; agent: string; subject: string; window: string; values: Record<string, string | number | boolean | null>; source: string; notes: string[] }[] }
  | { kind: "stress"; ticker: string; rows: { window: string; returnPct: number | null; volPct: number | null; ddPct: number | null }[] }
  | { kind: "scenario"; weights: { ticker: string; pct: number }[]; returnPct: number | null; volPct: number | null; ddPct: number | null; correlations: { pair: string; value: number | null }[] }
  | { kind: "strategy"; name: string; rules: string[]; assumptions: string[]; prompt: string }
  | { kind: "backtest"; name: string; universe: number; trades: number; winRatePct: number | null; profitFactor: number | null; expectancyR: number | null; totalR: number | null; equityReturnPct: number | null; maxDrawdownPct: number | null; curve: { d: string; r: number }[]; sample: { ticker: string; entryDate: string; exitDate: string; r: number; reason: string }[] }
  | { kind: "watchlist"; title: string; asOf: string | null; rows: { ticker: string; name: string; currency: string; close: number | null; movePct: number | null; index: string | null; indexMovePct: number | null; excessPct: number | null; typicalPct: number | null; flags: string[] }[]; notes: string[] }
  | { kind: "ticket"; ticker: string; side: "BUY" | "SELL"; qty: number; entry: number; stop: number; target: number; currency: string; broker: string };

export type AgentEvent =
  | { type: "step"; id: string; text: string; agent?: "Orchestrator" | "Quant" | "Strategy" | "Governance" | "Explainability" }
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
