"use client";

import { useEffect, useState } from "react";
import { loadContractPrices } from "@/app/trade/actions";
import type { ContractPrice } from "@/lib/repo";

const NONE: Record<string, ContractPrice> = {};

/** Stored prices for the contracts a page lists. Trades kept in the browser are unknown to the server, so the page asks. */
export function useContractPrices(symbols: string[]): Record<string, ContractPrice> {
  const key = [...new Set(symbols)].sort().join("|");
  const [got, setGot] = useState(NONE);
  useEffect(() => {
    if (!key) return;
    let current = true;
    loadContractPrices(key.split("|")).then((r) => { if (current) setGot(r); }, () => {});
    return () => { current = false; };
  }, [key]);
  return key ? got : NONE;
}
