import { test, expect, open } from "./fixtures";

test.describe("app shell", { tag: "@shell" }, () => {
  test("DEMO is selected and the feed is simulated", { tag: "@live" }, async ({ page }) => {
    await open(page, "/overview", "Overview");
    await expect(page.getByRole("button", { name: "DEMO" })).toHaveAttribute("aria-pressed", "true");
    // Regression (PR #14): header chips read as codes ("FEED: SIMULATED", "PAPER", "AUTO: OFF").
    await expect(page.getByText("Prices: simulated")).toBeVisible();
    await expect(page.getByRole("button", { name: "Paper loop: off" })).toBeVisible();
    await expect(page.getByText(/^(FEED|AUTO):/)).toHaveCount(0);
  });

  test("sidebar navigates between pages", async ({ page }) => {
    await open(page, "/overview", "Overview");
    for (const [link, heading] of [["Screener", "Screener"], ["Journal", "Journal"], ["System", "System"]]) {
      await page.getByRole("complementary").getByRole("link", { name: link, exact: true }).click();
      await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
    }
  });

  // Regression (PR #10): on a phone 8 of 13 pages had no route; the bottom bar held 5 pages and there was no menu.
  test.describe("on a phone", () => {
    test.use({ viewport: { width: 375, height: 812 } });
    const PAGES: [string, string][] = [
      ["Overview", "Overview"], ["Briefing", "Briefing"], ["Screener", "Screener"], ["Watchlist", "Watchlist"],
      ["Research", "Research"], ["Signals", "Signals"], ["Picks", "Picks"], ["Swing Leaders", "Swing Leaders"],
      ["Paper Loop", "Paper Loop"], ["Portfolio", "Portfolio"], ["Trade", "Trade"], ["Journal", "Journal"], ["System", "System"],
    ];

    test("the bottom bar has a More tab that lists every page", async ({ page }) => {
      await open(page, "/overview", "Overview");
      const bar = page.getByRole("navigation", { name: "Pages" });
      await expect(bar.getByRole("link")).toHaveCount(5);
      await bar.getByRole("link", { name: "More" }).click();
      await expect(page.getByRole("heading", { level: 1, name: "More" })).toBeVisible();
      await expect(bar.getByRole("link", { name: "More" })).toHaveAttribute("aria-current", "page");
      for (const [label] of PAGES) await expect(page.getByRole("main").getByRole("link", { name: label, exact: true })).toBeVisible();
    });

    // Regression (PR #26): the portfolio value read "₹5…" at 375 px (UX audit F15).
    test("KPI values are not cut off", async ({ page }) => {
      await open(page, "/portfolio", "Portfolio");
      const values = page.getByRole("main").locator("section p.num");
      await expect(values.first()).toBeVisible();
      const clipped = await values.evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent));
      expect(clipped).toEqual([]);
    });

    // One test per page: together they ran out of time when the laptop was busy.
    for (const [label, heading] of PAGES) {
      test(`${label} opens from More`, async ({ page }) => {
        await open(page, "/more", "More");
        await page.getByRole("main").getByRole("link", { name: label, exact: true }).click();
        await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
      });
    }
  });

  // Regression (PR #28): every revisit re-rendered on the server (0.3–0.5 s); visited pages now stay for 30 s.
  test("a page revisited within 30 seconds comes from the cache", async ({ page }) => {
    await open(page, "/screener", "Screener");
    const sidebar = page.locator("aside");
    await sidebar.getByRole("link", { name: "Signals", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Signals" })).toBeVisible();
    const fetched: string[] = [];
    // Only a navigation fetch counts. Next.js 16 may prefetch a visible link again even when the page is cached.
    page.on("request", (r) => {
      if (new URL(r.url()).pathname === "/screener" && !r.headers()["next-router-prefetch"]) fetched.push(r.url());
    });
    await sidebar.getByRole("link", { name: "Screener", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Screener" })).toBeVisible();
    expect(fetched, "Screener was fetched again").toEqual([]);
  });

  // Regression (PR #29): a clicked page gave no sign of life until it arrived (interaction audit I2).
  test("a page change answers the click at once, even when the server is slow", async ({ page }) => {
    await open(page, "/overview", "Overview");
    // Simulate a slow server for Signals only (network latency, not a test wait).
    await page.route((url) => url.pathname === "/signals", async (route) => { await new Promise((r) => setTimeout(r, 1500)); await route.continue(); });
    const link = page.locator("aside").getByRole("link", { name: "Signals", exact: true });
    await link.click();
    await expect(link).toHaveAttribute("aria-current", "page", { timeout: 300 });
    // Either the page's skeleton (when Next has it ready) or the top progress bar must show while the server works.
    const feedback = page.getByRole("status", { name: "Loading the page" }).or(page.getByRole("progressbar", { name: "Loading page" }));
    await expect(feedback.first()).toBeVisible({ timeout: 1000 });
    await expect(page.getByRole("heading", { level: 1, name: "Signals" })).toBeVisible();
    await expect(feedback).toHaveCount(0);
  });

  // Regression (PR #30): DEMO→LIVE waited 1.5 s with the switch unchanged (audit I3).
  test.describe("data switch", () => {
    // LIVE opens the live-price connection; the e2e lane has no Supabase, so that one connection error is expected here.
    // One pattern: Playwright reads a two-item array option as [value, options].
    test.use({ allowConsole: [/WebSocket connection to 'wss:\/\/example\.supabase\.co|Failed to load resource: net::ERR_NAME_NOT_RESOLVED/] });
  test("the data switch flips at once and says it is switching", async ({ page }) => {
    await open(page, "/overview", "Overview");
    await page.route((url) => url.pathname === "/overview", async (route) => {
      if (route.request().headers()["rsc"]) await new Promise((r) => setTimeout(r, 1500)); // a slow server, not a test wait
      await route.continue();
    });
    const live = page.getByRole("button", { name: "LIVE", exact: true });
    await live.click();
    await expect(live).toHaveAttribute("aria-pressed", "true", { timeout: 300 });
    await expect(page.getByRole("status").filter({ hasText: "Switching to LIVE…" })).toBeVisible({ timeout: 300 });
    // The lane runs DEMO only: it has no database to render LIVE with, so it stops at the immediate response.
  });
  });

  test("Ctrl+J toggles the agent panel", { tag: "@agent" }, async ({ page }) => {
    await open(page, "/overview", "Overview");
    await page.keyboard.press("Control+j");
    await expect(page.getByPlaceholder(/^Ask .+…$/)).toBeVisible();
    await page.keyboard.press("Control+j");
    await expect(page.getByPlaceholder(/^Ask .+…$/)).toBeHidden();
  });
});
