import type { SupabaseClient } from "@supabase/supabase-js";

/** Row changes in quotes_live. Returns a function that stops the feed.
 *  The session is read before joining. Otherwise the library joins as a signed-out visitor, who can't read
 *  prices (migration 0012), and still reports that it's connected. */
export function watchQuotes(sb: SupabaseClient, onRow: (row: Record<string, unknown>) => void, onConnected: (connected: boolean) => void) {
  let stopped = false;
  const ch = sb.channel("quotes_live")
    .on("postgres_changes", { event: "*", schema: "public", table: "quotes_live" }, (p) => onRow((p.new ?? {}) as Record<string, unknown>));
  void sb.realtime.setAuth().then(() => {
    if (!stopped) ch.subscribe((status) => onConnected(status === "SUBSCRIBED"));
  });
  return () => { stopped = true; void sb.removeChannel(ch); };
}
