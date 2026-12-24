import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { config, proxy } from "./proxy";

const auth = vi.hoisted(() => ({ email: null as string | null, signOut: vi.fn() }));
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: { getUser: async () => ({ data: { user: auth.email ? { email: auth.email } : null } }), signOut: auth.signOut },
  }),
}));

/** What a visitor gets: "open", "refused" (API) or the page they are sent to. */
async function visit(path: string, host = "swingt.example") {
  const res = await proxy(new NextRequest(`https://${host}${path}`, { headers: { host } }));
  if (res.headers.get("x-middleware-next")) return "open";
  return res.status === 401 ? "refused" : new URL(res.headers.get("location")!).pathname;
}

beforeEach(() => { auth.email = null; auth.signOut.mockClear(); vi.stubEnv("OWNER_EMAIL", "Owner@Example.com"); vi.stubEnv("AUTH_DISABLED", ""); });
afterEach(() => vi.unstubAllEnvs());

describe("AUTH_DISABLED=1 (plan step 19.1)", () => {
  beforeEach(() => vi.stubEnv("AUTH_DISABLED", "1"));

  test("the live site ignores it", async () => {
    expect(await visit("/overview")).toBe("/login");
    expect(await visit("/api/agent")).toBe("refused");
    expect(await visit("/overview", "localhost.example.com")).toBe("/login");
  });

  test("it opens pages on this computer", async () => {
    expect(await visit("/overview", "localhost:3000")).toBe("open");
    expect(await visit("/overview", "localhost")).toBe("open");
  });
});

describe("the owner gate", () => {
  test("signed out: only the sign-in page opens", async () => {
    expect(await visit("/login")).toBe("open");
    expect(await visit("/journal")).toBe("/login");
    expect(await visit("/auth/anything")).toBe("/login");
    expect(await visit("/login-help")).toBe("/login");
    expect(await visit("/api/chat")).toBe("refused");
  });

  test("every address goes through it, except build files", () => {
    const gated = (url: string) => unstable_doesMiddlewareMatch({ config, nextConfig: {}, url });
    expect(["/", "/overview", "/stock/TCS.png", "/favicon.icon", "/api/agent"].filter((url) => !gated(url))).toEqual([]);
    expect(["/_next/static/chunks/a.js", "/favicon.ico"].filter(gated)).toEqual([]);
  });

  test("the owner gets in", async () => {
    auth.email = "owner@example.com";
    expect(await visit("/journal")).toBe("open");
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  test("any other account is signed out", async () => {
    auth.email = "someone@example.com";
    expect(await visit("/journal")).toBe("/login");
    expect(auth.signOut).toHaveBeenCalledOnce();
  });

  test("with no owner set, nobody gets in", async () => {
    vi.stubEnv("OWNER_EMAIL", "");
    auth.email = "owner@example.com";
    expect(await visit("/journal")).toBe("/login");
  });
});
