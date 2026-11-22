/** Evidence ledger: every number an agent states must come from an entry here.
 *  Quant and governance write; only the explainability step reads to compose text. */

export type EvidenceValue = number | string | boolean | null;

export type Evidence = {
  id: string;            // deterministic: tool + params + inputs fingerprint
  tool: string;          // e.g. "compute_metrics@1"
  agent: "orchestrator" | "quant" | "governance" | "strategy";
  subject: string;       // ticker, portfolio, profile …
  params: Record<string, EvidenceValue>;
  window: { from: string | null; to: string | null; observations: number } | null;
  values: Record<string, EvidenceValue>;
  inputs: string;        // fingerprint of the rows read
  source: string;        // "demo generator" | "supabase:prices_daily" …
  asOf: string;
  notes: string[];
};

/** FNV-1a 32-bit, hex. Enough to make ids reproducible for the same call on the same data. */
export function fingerprint(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(16).padStart(8, "0");
}

export class Ledger {
  readonly entries: Evidence[] = [];
  constructor(readonly asOf: string, readonly source: string) {}

  write(e: Omit<Evidence, "id" | "asOf" | "source" | "notes"> & { notes?: string[]; source?: string }): Evidence {
    const id = `ev-${fingerprint(`${e.tool}|${e.subject}|${JSON.stringify(e.params)}|${e.inputs}`)}`;
    const existing = this.entries.find((x) => x.id === id);
    if (existing) return existing;
    const entry: Evidence = { ...e, id, asOf: this.asOf, source: e.source ?? this.source, notes: e.notes ?? [] };
    this.entries.push(entry);
    return entry;
  }

  get(id: string) { return this.entries.find((e) => e.id === id); }

  /** Run fingerprint: same request on the same data → same hash. */
  hash() { return fingerprint(this.entries.map((e) => e.id).join(",")); }
}
