import type { Page } from "@playwright/test";
import { test, expect, open } from "./fixtures";

/** UX audit F12 and F13 (plan step 11.4): tables use the page's scroll, charts say what they show. */

/** The nearest ancestor of the first table that scrolls vertically, other than the page's <main>. */
const innerScroller = (page: Page) => page.getByRole("main").locator("table").first().evaluate((t) => {
  for (let e = t.parentElement; e && e.tagName !== "MAIN"; e = e.parentElement) {
    const o = getComputedStyle(e).overflowY;
    if (o === "auto" || o === "scroll") return e.className || e.tagName;
  }
  return null;
});

test.describe("tables and charts", () => {
  // Regression (PR #21): Screener and Journal tables scrolled inside a fixed-height card (two scrollbars).
  test("screener table scrolls with the page and keeps its header in view", { tag: "@screener" }, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 800 });
    await open(page, "/screener", "Screener");
    expect(await innerScroller(page)).toBeNull();
    await page.getByRole("main").evaluate((m) => m.scrollBy(0, 900));
    const th = page.getByRole("main").locator("table thead th").first();
    const mainTop = (await page.getByRole("main").boundingBox())!.y;
    await expect.poll(async () => (await th.boundingBox())!.y).toBeGreaterThanOrEqual(mainTop - 1);
  });

  test("journal log scrolls with the page", { tag: "@journal" }, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 800 });
    await open(page, "/journal", "Journal");
    const log = page.locator("section", { has: page.getByRole("heading", { name: "Trade log" }) });
    const scroller = await log.locator("table").evaluate((t) => {
      for (let e = t.parentElement; e && e.tagName !== "MAIN"; e = e.parentElement) {
        const o = getComputedStyle(e).overflowY;
        if (o === "auto" || o === "scroll") return e.className || e.tagName;
      }
      return null;
    });
    expect(scroller).toBeNull();
  });

  // Regression (PR #21): the dashed line had no label, and the paper verdict showed "HOLD Hold".
  test("the equity chart names its lines", { tag: "@overview" }, async ({ page }) => {
    await open(page, "/overview", "Overview");
    const panel = page.locator("section", { has: page.getByRole("heading", { name: /Equity curve/ }) });
    await expect(panel.getByText("Portfolio", { exact: true })).toBeVisible();
    await expect(panel.getByText("Nifty 50", { exact: true })).toBeVisible();
  });

  test("the cumulative R chart titles its axis", { tag: "@journal" }, async ({ page }) => {
    await open(page, "/journal", "Journal");
    const panel = page.locator("section", { has: page.getByRole("heading", { name: "Cumulative R" }) });
    await expect(panel.getByText("R, cumulative")).toBeVisible();
  });

  test("paper positions show the verdict once and every column", { tag: "@paper" }, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "/paper-trades", "Paper Loop");
    const table = page.locator("section", { has: page.getByRole("heading", { name: /Open paper positions/ }) }).locator("table");
    const lastCol = table.locator("thead th").last();
    await expect(lastCol).toHaveText(/last check/i);
    // the whole table fits: its last header is inside the panel without scrolling sideways
    const [tb, panel] = [await table.boundingBox(), await table.locator("xpath=ancestor::section[1]").boundingBox()];
    expect(tb!.x + tb!.width).toBeLessThanOrEqual(panel!.x + panel!.width + 1);
    for (const text of await table.locator("tbody tr td:nth-last-child(2)").allInnerTexts()) {
      const words = text.toLowerCase().split(/\s+/).filter(Boolean);
      expect(new Set(words).size, `verdict "${text}"`).toBe(words.length);
    }
  });
});
