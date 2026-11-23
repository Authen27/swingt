import { test, expect, open } from "./fixtures";

test.describe("app shell", { tag: "@shell" }, () => {
  test("DEMO is selected and the feed is simulated", { tag: "@live" }, async ({ page }) => {
    await open(page, "/overview", "Overview");
    await expect(page.getByRole("button", { name: "DEMO" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("FEED: SIMULATED")).toBeVisible();
    await expect(page.getByText("PAPER", { exact: true })).toBeVisible();
  });

  test("sidebar navigates between pages", async ({ page }) => {
    await open(page, "/overview", "Overview");
    for (const [link, heading] of [["Screener", "Screener"], ["Journal", "Trade Journal"], ["System", "System"]]) {
      await page.getByRole("complementary").getByRole("link", { name: link, exact: true }).click();
      await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
    }
  });

  test("Ctrl+J toggles the agent panel", { tag: "@agent" }, async ({ page }) => {
    await open(page, "/overview", "Overview");
    await page.keyboard.press("Control+j");
    await expect(page.getByPlaceholder(/^Ask .+…$/)).toBeVisible();
    await page.keyboard.press("Control+j");
    await expect(page.getByPlaceholder(/^Ask .+…$/)).toBeHidden();
  });
});
