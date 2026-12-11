import { test, expect, open } from "./fixtures";

test.describe("agent desk", { tag: "@agent" }, () => {
  test("analyze request runs the pipeline and returns a verified, governed answer", async ({ page }) => {
    await open(page, "/stock/TCS", "Tata Consultancy Services");
    await page.getByRole("button", { name: /Ask agent/ }).click();
    const box = page.getByPlaceholder(/^Ask .+…$/);
    await box.fill("Should I buy TCS? I'm a moderate-risk swing trader with 10 lakh capital.");
    await box.press("Enter");

    const panel = page.locator("aside", { hasText: "Agent desk" });
    for (const stage of ["Orchestrator", "Quant", "Governance", "Explainability"]) {
      await expect(panel.getByText(stage, { exact: true }).first()).toBeVisible({ timeout: 20_000 });
    }
    await expect(panel.getByText("Verified explanation")).toBeVisible({ timeout: 20_000 });
    await expect(panel.getByText(/^(compliant|warning|blocked)$/i).first()).toBeVisible();
    await expect(panel.getByText(/Evidence ledger · \d+ entries/i)).toBeVisible();
    await expect(panel.getByText(/Decision support, not licensed advice/)).toBeVisible();
  });

  // Regression (PR #35): asked for options, the order book and support/resistance, the desk re-ran a generic analysis without saying so.
  test("says what swingT does not cover before answering", async ({ page }) => {
    await open(page, "/stock/TCS", "Tata Consultancy Services");
    await page.getByRole("button", { name: /Ask agent/ }).click();
    const box = page.getByPlaceholder(/^Ask .+…$/);
    await box.fill("Show support and resistance for TCS, the order book, and an options setup for a long or short trade.");
    await box.press("Enter");
    const panel = page.locator("aside", { hasText: "Agent desk" });
    await expect(panel.getByText(/Not covered by swingT: Options, futures and other derivatives are out of scope by design/)).toBeVisible({ timeout: 20_000 });
    await expect(panel.getByText(/no order book or market depth/)).toBeVisible();
    await expect(panel.getByText(/Support and resistance are not computed yet/)).toBeVisible();
  });
});

test.describe("watchlist check", { tag: ["@agent", "@watchcheck"] }, () => {
  test("answers what changed on the saved watchlist, verified and without a view", async ({ page }) => {
    await page.addInitScript(() => {
      if (!localStorage.getItem("swingt.watchlist")) localStorage.setItem("swingt.watchlist", JSON.stringify(["TCS.NS", "RELIANCE", "AAPL"]));
    });
    await open(page, "/watchlist", "Watchlist");
    await page.getByRole("button", { name: /Ask agent/ }).click();
    const panel = page.locator("aside", { hasText: "Agent desk" });
    await panel.getByRole("button", { name: "What changed on my watchlist?" }).click();

    await expect(panel.getByText("Watchlist · today", { exact: true })).toBeVisible({ timeout: 30_000 });
    const card = panel.getByRole("table").filter({ has: page.getByRole("columnheader", { name: "Relative" }) });
    // one row per saved symbol, matched with or without the exchange suffix
    for (const t of ["TCS", "RELIANCE", "AAPL"]) await expect(card.getByRole("link", { name: t, exact: true })).toBeVisible();
    await expect(card.locator("tbody tr")).toHaveCount(3);
    await expect(card).not.toContainText(/\b(BUY|SELL|HOLD)\b/);

    await expect(panel.getByText("Verified explanation")).toBeVisible();
    await expect(panel.getByText(/\d+ of 3 names stand out today/)).toBeVisible();
    await expect(panel.getByText(/not a view on any name/).first()).toBeVisible();
    await expect(panel.getByText(/Evidence ledger · \d+ entries/i)).toBeVisible();
  });
});
