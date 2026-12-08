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
    for (const [link, heading] of [["Screener", "Screener"], ["Journal", "Trade Journal"], ["System", "System"]]) {
      await page.getByRole("complementary").getByRole("link", { name: link, exact: true }).click();
      await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
    }
  });

  // Regression (PR #10): on a phone 8 of 13 pages had no route; the bottom bar held 5 pages and there was no menu.
  test.describe("on a phone", () => {
    test.use({ viewport: { width: 375, height: 812 } });
    const PAGES: [string, string][] = [
      ["Overview", "Overview"], ["Briefing", "Morning briefing"], ["Screener", "Screener"], ["Watchlist", "Watchlist"],
      ["Research", "Research"], ["Signals", "Signals"], ["Picks", "Picks"], ["Swing Leaders", "Swing Leaders"],
      ["Paper Loop", "Paper Trade Loop"], ["Portfolio", "Portfolio"], ["Trade", "Trade"], ["Journal", "Trade Journal"], ["System", "System"],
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

    test("every page opens from More", async ({ page }) => {
      for (const [label, heading] of PAGES) {
        await open(page, "/more", "More");
        await page.getByRole("main").getByRole("link", { name: label, exact: true }).click();
        await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
      }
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
