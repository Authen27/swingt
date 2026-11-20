import type { SupabaseClient } from "@supabase/supabase-js";
import type { AgentId } from "./agents";

// Which precomputed tables each agent reads (pages read; jobs compute).
const SOURCES: Record<string, { table: string; limit: number; filter?: [string, string] }> = {
  latest_run: { table: "latest_run", limit: 1 },
  brief: { table: "v_brief", limit: 40 },
  regimes: { table: "v_regimes", limit: 10 },
  setups: { table: "v_setups", limit: 25 },
  open_positions: { table: "swing_positions", limit: 20, filter: ["status", "open"] },
  allocation: { table: "allocation", limit: 20 },
  funds: { table: "v_mf_metrics", limit: 15 },
  lrs_fy: { table: "v_lrs_fy", limit: 5 },
};

const BY_AGENT: Record<AgentId, string[]> = {
  desk: ["latest_run", "brief", "regimes"],
  swing: ["latest_run", "regimes", "setups", "open_positions"],
  value: ["latest_run", "allocation"],
  risk: ["latest_run", "brief", "open_positions", "allocation"],
  macro: ["latest_run", "regimes", "allocation"],
  funds: ["latest_run", "funds", "allocation"],
  compliance: ["latest_run", "brief", "lrs_fy"],
};

const MAX_CHARS = 14000;

/** Reads the latest precomputed desk data for an agent. Missing tables are reported, not fatal. */
export async function loadDeskContext(supabase: SupabaseClient, agent: AgentId) {
  const keys = BY_AGENT[agent];
  const results = await Promise.all(
    keys.map(async (key) => {
      const s = SOURCES[key];
      let q = supabase.from(s.table).select("*").limit(s.limit);
      if (s.filter) q = q.eq(s.filter[0], s.filter[1]);
      const { data, error } = await q;
      if (error) return [key, { unavailable: error.message }] as const;
      return [key, data && data.length ? data : "no rows yet"] as const;
    }),
  );
  const json = JSON.stringify(Object.fromEntries(results));
  return json.length > MAX_CHARS ? json.slice(0, MAX_CHARS) + "…(truncated)" : json;
}
