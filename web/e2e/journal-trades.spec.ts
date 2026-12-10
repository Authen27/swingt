import type { Page } from "@playwright/test";
import { test, expect, open } from "./fixtures";

/** Plan step 12.2b: log a trade you placed, open or closed, and close it later. DEMO keeps trades in the browser;
 *  LIVE saves them to the database (checked by hand, the e2e lane has no Supabase). */
const openSection = (page: Page) => page.locator("section", { has: page.getByRole("heading", { name: /^Open trades/ }) });
const logSection = (page: Page) => page.locator("section", { has: page.getByRole("heading", { name: "Trade log" }) });

test.describe("journal trades", { tag: "@journal" }, () => {
  // Regression (PR #23): Add silently did nothing without an exit price, so an open trade couldn't be logged.
  test("an open trade is logged without an exit, kept, and closed later", async ({ page }) => {
    await open(page, "/journal?log=1&ticker=RELIANCE&entry=1450&stop=1390&qty=10", "Journal");
    await page.getByRole("button", { name: "Save trade" }).click();
    const row = openSection(page).getByRole("row", { name: /RELIANCE/ });
    await expect(row).toBeVisible();
    await expect(row).toContainText("Long");

    await page.reload();
    await expect(openSection(page).getByRole("row", { name: /RELIANCE/ })).toBeVisible();

    await openSection(page).getByRole("button", { name: "Close RELIANCE" }).click();
    await openSection(page).getByLabel("Exit price").fill("1520");
    await openSection(page).getByRole("button", { name: "Save close" }).click();
    await expect(openSection(page).getByRole("row", { name: /RELIANCE/ })).toHaveCount(0);
    const closed = logSection(page).locator("tbody tr").filter({ hasText: "RELIANCE" }).first();
    await expect(closed).toContainText("1.17R");
  });

  test("a problem with the trade is said, never silently ignored", async ({ page }) => {
    await open(page, "/journal?log=1&ticker=RELIANCE&entry=1450&stop=1390", "Journal");
    await page.getByRole("button", { name: "Save trade" }).click();
    await expect(page.getByRole("main").getByRole("alert")).toHaveText("Enter the quantity.");
    await page.getByLabel("Qty").fill("10");
    await page.getByLabel("Side").selectOption("SHORT");
    await page.getByRole("button", { name: "Save trade" }).click();
    await expect(page.getByRole("main").getByRole("alert")).toHaveText("For a short trade, the stop must be above the entry.");
    await expect(openSection(page).getByRole("row", { name: /RELIANCE/ })).toHaveCount(0);
  });

  // Regression (PR #30): delete asked with a blocking browser dialog; it now happens at once with Undo (audit I8).
  test("an open trade is deleted at once and can be undone", async ({ page }) => {
    page.on("dialog", () => { throw new Error("no confirmation dialog expected"); });
    await open(page, "/journal?log=1&ticker=INFY&entry=1600&stop=1550&qty=5", "Journal");
    await page.getByRole("button", { name: "Save trade" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved INFY" })).toBeVisible();
    await openSection(page).getByRole("button", { name: "Delete INFY" }).click();
    await expect(openSection(page).getByRole("row", { name: /INFY/ })).toHaveCount(0);
    const toast = page.getByRole("status").filter({ hasText: "Deleted INFY" });
    await toast.getByRole("button", { name: "Undo" }).click();
    await expect(openSection(page).getByRole("row", { name: /INFY/ })).toBeVisible();
    await page.reload();
    await expect(openSection(page).getByRole("row", { name: /INFY/ })).toBeVisible();
  });

  // Regression (PR #30): closing a trade ended with the form vanishing; it now states the result (audit I9).
  test("closing a trade says how it went", async ({ page }) => {
    await open(page, "/journal?log=1&ticker=RELIANCE&entry=1450&stop=1390&qty=10", "Journal");
    await page.getByRole("button", { name: "Save trade" }).click();
    await openSection(page).getByRole("button", { name: "Close RELIANCE" }).click();
    await openSection(page).getByLabel("Exit price").fill("1520");
    await openSection(page).getByRole("button", { name: "Save close" }).click();
    await expect(page.getByRole("status").filter({ hasText: /Closed RELIANCE · \+1\.17R/ })).toBeVisible();
  });
});
