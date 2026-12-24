import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { expect, test, vi } from "vitest";
import { watchQuotes } from "./live-feed";

type Join = { access_token?: string; config: { postgres_changes: object[] } };

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const expires_at = Math.floor(Date.now() / 1000) + 3600;
const user = { id: "u1", email: "owner@example.com" };
const token = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: user.id, email: user.email, role: "authenticated", exp: expires_at })}.sig`;
const session = JSON.stringify({ access_token: token, refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at, user });

/** The real Supabase client, signed in as the owner, on a socket that answers like the server. */
function signedIn() {
  const joins: Join[] = [];
  let push: (row: object) => void = () => {};
  class Socket {
    readyState = 0;
    onopen?: (e: object) => void;
    onmessage?: (e: { data: string }) => void;
    constructor() { setTimeout(() => { this.readyState = 1; this.onopen?.({}); }, 20); }
    send(raw: string) {
      const [joinRef, ref, topic, event, payload] = JSON.parse(raw);
      const answer = (name: string, body: object, r: string | null = null) => this.onmessage?.({ data: JSON.stringify([joinRef, r, topic, name, body]) });
      if (event === "phx_join") {
        joins.push(payload);
        const postgres_changes = (payload as Join).config.postgres_changes.map((c, i) => ({ id: i + 1, ...c }));
        setTimeout(() => answer("phx_reply", { status: "ok", response: { postgres_changes } }, ref), 5);
        push = (record) => answer("postgres_changes", { ids: [1], data: { type: "UPDATE", schema: "public", table: "quotes_live", commit_timestamp: "", columns: [], record, old_record: {}, errors: null } });
      } else if (event === "phx_leave") setTimeout(() => answer("phx_reply", { status: "ok", response: {} }, ref), 5);
    }
    close() { this.readyState = 3; }
  }
  const client = createClient("https://example.supabase.co", "public-key", {
    realtime: { transport: Socket as never },
    auth: { storageKey: "s", autoRefreshToken: false, detectSessionInUrl: false, storage: { getItem: (k) => (k === "s" ? session : null), setItem() {}, removeItem() {} } },
  }) as SupabaseClient;
  return { client, joins, push: (row: object) => push(row) };
}

// The library joins as a signed-out visitor if it hasn't read the session yet, and still reports "connected".
// Signed-out visitors can't read prices (migration 0012), so live prices would stop without a word.
test("the price feed joins as the signed-in owner", async () => {
  const { client, joins, push } = signedIn();
  const rows: object[] = []; const connected = vi.fn();
  const stop = watchQuotes(client, (row) => rows.push(row), connected);
  await vi.waitFor(() => expect(connected).toHaveBeenLastCalledWith(true));
  expect(joins.map((j) => j.access_token)).toEqual([token]);
  push({ ticker: "TCS.NS", ltp: 4000 });
  expect(rows).toEqual([{ ticker: "TCS.NS", ltp: 4000 }]);
  stop();
});

test.each(["before", "after"])("leaving LIVE %s it has connected and coming straight back reconnects", async (when) => {
  const { client, joins, push } = signedIn();
  const rows: object[] = []; const first = vi.fn(); const connected = vi.fn();
  const leave = watchQuotes(client, () => {}, first);
  if (when === "after") await vi.waitFor(() => expect(first).toHaveBeenLastCalledWith(true));
  leave();
  const stop = watchQuotes(client, (row) => rows.push(row), connected);
  await vi.waitFor(() => expect(connected).toHaveBeenLastCalledWith(true));
  expect(joins.at(-1)?.access_token).toBe(token);
  push({ ticker: "TCS.NS", ltp: 4000 });
  expect(rows).toHaveLength(1);
  stop();
});
