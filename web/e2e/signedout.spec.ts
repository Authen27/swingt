import { test, expect, ROUTES } from "./fixtures";

/** Plan step 19.1: a visitor without the owner's session gets only the sign-in page.
 *  This lane also runs against production: E2E_BASE_URL=<production URL> npm run e2e:signedout
 *  Locally, pages open without sign-in only on the name "localhost" (proxy.ts), so 127.0.0.1 shows what the public sees. */
test.use({ baseURL: async ({ baseURL }, use) => { await use(baseURL!.replace("//localhost", "//127.0.0.1")); } });

test.describe("signed out", { tag: ["@signin", "@signedout"] }, () => {
  test("every page sends you to sign-in", async ({ request }) => {
    const paths = ["/", ...ROUTES.map(([path]) => path), "/stock/TCS", "/stock/TCS.png", "/auth/x", "/no-such-page"];
    const got = await Promise.all(paths.map(async (path) => {
      const res = await request.get(path, { maxRedirects: 0 });
      return `${path} ${res.status()} ${new URL(res.headers().location ?? path, "http://x").pathname}`;
    }));
    expect(got).toEqual(paths.map((path) => `${path} 307 /login`));
  });

  test("claiming to be this computer doesn't help", async ({ request }) => {
    const res = await request.get("/overview", { maxRedirects: 0, headers: { "X-Forwarded-Host": "localhost" } });
    expect(res.status()).toBe(307);
  });

  test("the assistant and the chat refuse", async ({ request }) => {
    for (const path of ["/api/agent", "/api/chat"]) {
      expect((await request.post(path, { data: {} })).status(), path).toBe(401);
    }
  });

  test("you land on the sign-in page, with nothing else on it", async ({ page }) => {
    await page.goto("/overview");
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByLabel("Passcode", { exact: true })).toBeVisible();
    await expect(page.getByRole("navigation")).toHaveCount(0);
  });
});
