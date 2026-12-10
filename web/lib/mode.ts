import { cookies } from "next/headers";
import type { Mode } from "./model";

export const MODE_COOKIE = "swingt_mode";

/** Demo is the default until live data is flowing; the header toggle switches per browser. */
/** "cb" when the owner chose colour-blind-safe up/down colours (header toggle, audit F10). */
export async function getPalette(): Promise<"cb" | "standard"> {
  return (await cookies()).get("swingt_palette")?.value === "cb" ? "cb" : "standard";
}

export async function getMode(): Promise<Mode> {
  const v = (await cookies()).get(MODE_COOKIE)?.value;
  return v === "live" ? "live" : "demo";
}
