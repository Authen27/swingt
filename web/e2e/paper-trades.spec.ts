import type { Page } from "@playwright/test";
import { test, expect, open } from "./fixtures";

/** Plan step 12.4: a paper buy is saved, survives a reload and can be exited. DEMO keeps it in the browser; saving to
 *  the account needs a signed-in session, which this lane doesn't have. */
const section = (page: Page, name: RegExp) => page.locator("section", { has: page.getByRole("heading", { name }) });
const openPositions = (page: Page) => section(page, /^Open paper positions/);
const closedTrades = (page: Page) => section(page, /^Closed paper trades/);
// The samples hold different symbols each day, so tests take the first one the form offers that isn't held.
async function freeSymbol(page: Page): Promise<string> {
  const held = await openPositions(page).locator("tbody tr td:first-child a").allInnerTexts();
  const offered = await page.locator("#paper-symbols option").evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
  return offered.find((s) => !held.includes(s))!;
}
async function buy(page: Page): Promise<string> {
  const sym = await freeSymbol(page);
  const form = section(page, /^New paper buy/);
  await form.getByLabel("Symbol").fill(sym);
  await expect(form.getByLabel("Qty")).not.toHaveValue("");
  await form.getByLabel("Qty").fill("10");
  await form.getByRole("button", { name: "Save paper buy" }).click();
  await expect(openPositions(page).getByRole("button", { name: `Exit ${sym}`, exact: true })).toBeVisible();
  return sym;
}

test.describe("paper trades", { tag: "@paper" }, () => {
  // Regression (PR #44): Paper buy only changed the button's label; nothing was saved and there was no way to exit.
  test("a paper buy is kept after a reload, exited, and its result is kept too", async ({ page }) => {
    await open(page, "/paper-trades", "Paper Loop");
    const before = await openPositions(page).locator("tbody tr").count();
    const closedBefore = await closedTrades(page).locator("tbody tr").count();
    const sym = await buy(page);
    await page.reload();
    await expect(openPositions(page).locator("tbody tr")).toHaveCount(before + 1);

    await openPositions(page).getByRole("button", { name: `Exit ${sym}`, exact: true }).click();
    await openPositions(page).getByLabel("Reason (optional)").fill("Test exit");
    await openPositions(page).getByRole("button", { name: "Save exit" }).click();
    await expect(page.getByRole("status").filter({ hasText: `Exited ${sym}` })).toBeVisible();
    await page.reload();
    await expect(openPositions(page).locator("tbody tr")).toHaveCount(before);
    await expect(closedTrades(page).locator("tbody tr")).toHaveCount(closedBefore + 1);
    await expect(closedTrades(page).getByRole("row", { name: /Test exit/ })).toContainText(sym);
  });

  test("a scan pick fills the form and can't be bought twice", async ({ page }) => {
    await open(page, "/paper-trades", "Paper Loop");
    await page.getByRole("button", { name: "Intraday scan" }).click();
    const picks = section(page, /^Morning picks/);
    await expect(picks.getByRole("listitem").first()).toBeVisible();
    // Free one pick if the samples hold them all.
    const free = picks.getByRole("button", { name: /^Paper buy / });
    if (!(await free.count())) {
      const t = await picks.getByRole("listitem").first().getByRole("link").innerText();
      await openPositions(page).getByRole("button", { name: `Exit ${t}`, exact: true }).click();
      await openPositions(page).getByRole("button", { name: "Save exit" }).click();
    }
    const sym = (await free.first().getAttribute("aria-label"))!.replace("Paper buy ", "");
    await free.first().click();
    const form = section(page, /^New paper buy/);
    await expect(form.getByLabel("Symbol")).toHaveValue(sym);
    await form.getByRole("button", { name: "Save paper buy" }).click();
    await expect(picks.getByRole("button", { name: `${sym} is held` })).toBeDisabled();
    await form.getByLabel("Symbol").fill(sym);
    await form.getByRole("button", { name: "Save paper buy" }).click();
    await expect(form.getByRole("alert")).toHaveText(`You already hold a paper position in ${sym}. Exit it first.`);
  });

  test("a stop above the price is refused, and a delete can be undone", async ({ page }) => {
    await open(page, "/paper-trades", "Paper Loop");
    const sym = await freeSymbol(page);
    const form = section(page, /^New paper buy/);
    await form.getByLabel("Symbol").fill(sym);
    await form.getByLabel("Qty").fill("1");
    await form.getByLabel("Stop").fill("999999");
    await form.getByRole("button", { name: "Save paper buy" }).click();
    await expect(form.getByRole("alert")).toHaveText("The stop must be below the entry price.");
    await form.getByRole("button", { name: "Cancel" }).click();
    await buy(page);
    await openPositions(page).getByRole("button", { name: `Delete ${sym}` }).click();
    await expect(openPositions(page).getByRole("button", { name: `Exit ${sym}`, exact: true })).toHaveCount(0);
    await page.getByRole("status").filter({ hasText: `Deleted ${sym}` }).getByRole("button", { name: "Undo" }).click();
    await expect(openPositions(page).getByRole("button", { name: `Exit ${sym}`, exact: true })).toBeVisible();
  });
});
