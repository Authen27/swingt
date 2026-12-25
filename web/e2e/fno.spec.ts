import type { Page } from "@playwright/test";
import { test, expect, open } from "./fixtures";

/** Plan step 19.3: size an NSE contract on Trade, keep it as a paper trade or in the Journal, exit it. DEMO contracts are
 *  generated; saving to the account needs a signed-in session, which this lane doesn't have. */
const section = (page: Page, name: RegExp) => page.locator("section", { has: page.getByRole("heading", { name }) });
const OPTION = /^RELIANCE \d+ CE \d{2} [A-Z]{3} \d{2}$/;

async function ticket(page: Page, type: "Future" | "Call" | "Put") {
  await open(page, "/trade", "Trade");
  await page.getByRole("button", { name: "Futures & options" }).click();
  await page.getByRole("group", { name: "Contract type" }).getByRole("button", { name: type }).click();
  await page.getByLabel("Share or index").selectOption({ label: "RELIANCE" });
  await expect(page.getByLabel(/^Entry/)).not.toHaveValue("");
}
const contractName = (page: Page, re: RegExp) => page.locator("span", { hasText: re }).first().innerText();

test.describe("futures and options", { tag: ["@fno", "@trade"] }, () => {
  test("a call shows its cost as the most it can lose, and fits or says why not", async ({ page }) => {
    await ticket(page, "Call");
    await expect(page.getByText("Most you can lose")).toBeVisible();
    await expect(page.getByRole("group", { name: "Trade direction" })).toHaveCount(0); // an option is only bought
    await page.getByLabel(/^Lots/).fill("500");
    await expect(page.getByText(/No lot fits your limits|500 lots is over your limits/)).toBeVisible();
    await expect(page.getByText("swingT does not place orders", { exact: false }).first()).toBeVisible();
  });

  test("a future needs a stop on the right side for its direction", async ({ page }) => {
    await ticket(page, "Future");
    await expect(page.getByText(/Enter a stop-loss below the entry/)).toBeVisible();
    const entry = Number(await page.getByLabel("Entry").inputValue());
    await page.getByLabel("Stop-loss").fill((entry * 0.98).toFixed(2));
    await expect(page.getByText("Loss if stopped")).toBeVisible();
    await page.getByRole("button", { name: "Short", exact: true }).click();
    await expect(page.getByText("The stop must be above the entry price.")).toBeVisible();
  });

  test("the shares sizer is unchanged behind its own switch", async ({ page }) => {
    await open(page, "/trade", "Trade");
    await expect(page.getByRole("button", { name: "Shares", exact: true })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Futures & options" }).click();
    await page.getByRole("button", { name: "Shares", exact: true }).click();
    await page.getByLabel("Entry", { exact: true }).fill("100");
    await page.getByLabel("Stop-loss").fill("95");
    await expect(page.getByText("Max quantity at your limits")).toBeVisible();
  });
});

test.describe("futures and options are kept", { tag: ["@fno", "@paper", "@journal"] }, () => {
  test("a paper option is saved, priced, and can be exited at zero", async ({ page }) => {
    await ticket(page, "Call");
    const name = await contractName(page, OPTION);
    await page.getByRole("button", { name: "Paper trade it" }).click();
    await expect(page.getByRole("status").filter({ hasText: name })).toBeVisible();
    await page.getByRole("button", { name: "Paper trade it" }).click();
    await expect(page.getByText(`You already hold a paper position in ${name}. Exit it first.`)).toBeVisible();

    await open(page, "/paper-trades", "Paper Loop");
    const positions = section(page, /^Open paper positions/);
    const row = positions.getByRole("row", { name: new RegExp(`Exit ${name}`) });
    await expect(row).toContainText("Hold");
    await expect(row).toContainText(/Bought · \d+ lots? · (\d+ days? left|expires today)/);
    await positions.getByRole("button", { name: `Exit ${name}`, exact: true }).click();
    await positions.getByLabel("Exit price").fill("0");
    await positions.getByRole("button", { name: "Save exit" }).click();
    const done = section(page, /^Closed paper trades/).getByRole("row").filter({ hasText: name });
    await expect(done).toContainText("-1.00R");
  });

  test("an expired paper contract offers its settlement price", async ({ page }) => {
    await open(page, "/paper-trades", "Paper Loop");
    const name = "RELIANCE 99990 CE 24 NOV 26";
    await page.evaluate((contract) => localStorage.setItem("swingt.paper.demo", JSON.stringify([{ id: "P1", ticker: "RELIANCE", name: "RELIANCE", currency: "INR", source: "Manual",
      entryAt: "2026-11-02T05:00:00.000Z", entry: 30, qty: 500, stop: null, target: null, side: "LONG", contract, lotSize: 500, exitAt: null, exit: null, exitReason: "", exitFx: null }])), name);
    await page.reload();
    const positions = section(page, /^Open paper positions/);
    const row = positions.getByRole("row").filter({ hasText: name });
    await expect(row).toContainText("Expired");
    await expect(async () => {
      await row.getByRole("button", { name: `Exit ${name}`, exact: true }).click();
      await expect(positions.getByLabel("Exit price")).toHaveValue("0.00", { timeout: 500 });
    }).toPass();
    await positions.getByRole("button", { name: "Save exit" }).click();
    await expect(section(page, /^Closed paper trades/).getByRole("row").filter({ hasText: name })).toContainText("-1.00R");
  });

  test("Log this trade carries the contract into the Journal", async ({ page }) => {
    await ticket(page, "Call");
    const name = await contractName(page, OPTION);
    await page.getByRole("link", { name: "Log this trade" }).click();
    await expect(page.getByRole("heading", { name: "Journal", exact: true })).toBeVisible();
    await expect(page.getByText(name, { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Save trade" }).click();
    const openTrades = section(page, /^Open trades/);
    await expect(openTrades.getByText(name, { exact: true })).toBeVisible();
    await openTrades.getByRole("button", { name: `Close ${name}`, exact: true }).click();
    await openTrades.getByLabel("Exit price").fill("0");
    await openTrades.getByRole("button", { name: "Save close" }).click();
    await expect(section(page, /^Trade log/).getByRole("row").filter({ hasText: name })).toContainText("-1.00R");
  });
});
