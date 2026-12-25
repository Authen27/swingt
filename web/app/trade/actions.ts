"use server";

import { z } from "zod";
import * as repo from "@/lib/repo";
import type { Contract } from "@/lib/fno";

/**
 * Reads for the F&O picker and for contracts a trade holds (plan step 19.3). Read-only, and only stored data (guardrail 4).
 * In LIVE the database gives rows to the signed-in owner alone, so anyone else gets an empty answer.
 */
export async function loadContracts(raw: unknown): Promise<Contract[]> {
  const t = z.string().min(1).max(24).safeParse(raw);
  return t.success ? repo.contracts(t.data) : [];
}

export async function loadContractPrices(raw: unknown): Promise<Record<string, repo.ContractPrice>> {
  const s = z.array(z.string().max(40)).max(200).safeParse(raw);
  return s.success ? repo.contractPrices(s.data) : {};
}
