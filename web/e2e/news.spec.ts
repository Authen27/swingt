import { test, expect, open } from "./fixtures";

const LABEL = /Large move after the news|Large move around the news|Moved before the news|Within its usual range/;

test.describe("movers and news", { tag: "@news" }, () => {
  test("News lists sample headlines with linked stocks, themes and a measured move", async ({ page }) => {
    await open(page, "/news", "News");
    const list = page.getByRole("list", { name: "News" });
    await expect(list.getByRole("heading", { name: "RBI keeps the repo rate unchanged" })).toBeVisible();
    await expect(list.getByText("Interest rates").first()).toBeVisible();
    await expect(list.getByText(LABEL).first()).toBeVisible();
    await expect(list.getByText(/vs index/).first()).toBeVisible();
    await expect(page.getByText(/not that the headline caused it/)).toBeVisible();
  });

  test("a linked stock opens its page, which shows its news and returns to News", async ({ page }) => {
    await open(page, "/news", "News");
    await page.getByRole("list", { name: "News" }).getByRole("link", { name: "TRENT", exact: true }).first().click();
    await expect(page).toHaveURL(/\/stock\/TRENT\?from=news/);
    const panel = page.locator("#news");
    await expect(panel.getByRole("heading", { name: "Trent: board meeting to consider raising funds" })).toBeVisible();
    await expect(page.getByRole("link", { name: "← News" })).toBeVisible();
  });

  test("Overview puts the watchlist first and shows each mover's linked headlines", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("swingt.watchlist", JSON.stringify(["SUNPHARMA"])));
    await open(page, "/overview", "Overview");
    const movers = page.getByRole("list", { name: "Movers and news" });
    // DEMO positions are open trades, so they come first; the watchlist follows them.
    const first = movers.getByRole("listitem").filter({ hasText: "Watchlist" }).first();
    await expect(first).toContainText("SUNPHARMA");
    await expect(first).toContainText("Sun Pharma receives US FDA approval for a generic drug");
    await expect(first.getByText(LABEL)).toBeVisible();
    await expect(movers.getByText(/vs index/).first()).toBeVisible();
    await page.getByRole("link", { name: "All news →" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "News" })).toBeVisible();
  });
});
