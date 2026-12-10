import type { Page } from "@playwright/test";
import { test, expect, open } from "./fixtures";

/** UX audit F10 (plan step 11.5): colour is never the only signal, and a colour-blind-safe palette is one click away. */
const upColour = (page: Page) => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--up").trim().toLowerCase());

test.describe("colour", () => {
  // Regression (PR #25): up/down relied on red and green only.
  test("the colour-blind palette switches up/down colours and is remembered", { tag: "@shell" }, async ({ page }) => {
    await open(page, "/overview", "Overview");
    const standard = await upColour(page);
    const toggle = page.getByRole("button", { name: "Colour-blind colours" });
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("html")).toHaveAttribute("data-palette", "cb");
    await expect.poll(() => upColour(page)).not.toBe(standard);

    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-palette", "cb");
    await page.getByRole("button", { name: "Colour-blind colours" }).click();
    await expect(page.locator("html")).not.toHaveAttribute("data-palette", "cb");
  });

  test("phones reach the palette setting from More", { tag: "@shell" }, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await open(page, "/more", "More");
    await expect(page.getByRole("main").getByRole("button", { name: "Colour-blind colours" })).toBeVisible();
  });

  test("sector bars print their values", { tag: "@research" }, async ({ page }) => {
    await open(page, "/research", "Research");
    const panel = page.locator("section", { has: page.getByRole("heading", { name: /Sector performance/ }) });
    await expect(panel.locator("svg text").filter({ hasText: /^[+-]?\d+\.\d+%$/ }).first()).toBeVisible();
    const labels = (await panel.locator("svg text").filter({ hasText: /%$/ }).allTextContents()).map((x) => x.trim());
    for (const l of labels.filter((x) => !x.startsWith("-") && x !== "0.00%")) expect(l, "positive values carry a sign").toMatch(/^\+/);
  });
});
