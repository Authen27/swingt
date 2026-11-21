import { cookies } from "next/headers";
import type { Mode } from "./model";

export const MODE_COOKIE = "swingt_mode";

/** Demo is the default until live data is flowing; the header toggle switches per browser. */
export async function getMode(): Promise<Mode> {
  const v = (await cookies()).get(MODE_COOKIE)?.value;
  return v === "live" ? "live" : "demo";
}
