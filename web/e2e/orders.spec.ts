import type { Page } from "@playwright/test";
import { test, expect, open } from "./fixtures";

/** Plan step 19.4: ask for an order on Trade, approve it on the phone, stop. DEMO simulates the service and the phone in the
 *  browser, so nothing here can reach Upstox. The real service is tested in worker/tests/test_orders*.py. */
const requests = (page: Page) => page.getByRole("list", { name: "Order requests" }).getByRole("listitem");
const phone = (page: Page) => page.getByRole("region", { name: "Simulated phone" });
const review = (page: Page) => page.getByRole("region", { name: "Review order" });

async function shares(page: Page, symbol = "NIFTYBEES") {
  await open(page, "/trade", "Trade");
  await expect(page.getByText(/simulated in this browser/)).toBeVisible();
  await page.getByLabel("Symbol").fill(symbol);
  await page.getByLabel("Entry", { exact: true }).fill("290");
  await page.getByLabel("Stop-loss").fill("280");
  await page.getByRole("button", { name: "Review order" }).click();
  await page.getByLabel("Shares to buy (NSE)").fill("100");
}
async function ask(page: Page, symbol?: string) {
  await shares(page, symbol);
  await review(page).getByRole("button", { name: "Send for approval" }).click();
}

test.describe("orders in test mode", { tag: ["@orders", "@trade"] }, () => {
  test("an order goes from review to the phone to sent, and only once", async ({ page }) => {
    await shares(page);
    await expect(review(page).getByRole("heading", { name: "Buy 100 NIFTYBEES at ₹290.00" })).toBeVisible();
    await expect(review(page).getByRole("list", { name: "Limits" })).toContainText("Most it can lose: ₹1,184, limit ₹10,000");
    await expect(review(page)).toContainText("Charges and slippage"); // the share figure holds the 0.1% slippage estimate too
    await review(page).getByRole("button", { name: "Send for approval" }).click();
    await expect(review(page)).toHaveCount(0);
    await expect(requests(page).first()).toContainText("Waiting for your phone");
    await phone(page).getByRole("button", { name: "Approve request 1" }).click();
    await expect(requests(page).first()).toContainText("Sent, test only");
    await expect(phone(page)).toHaveCount(0);
    await page.reload();
    await expect(requests(page)).toHaveCount(1);
    await expect(requests(page).first()).toContainText("Sent, test only");
  });

  test("an order over a limit can't be sent", async ({ page }) => {
    await shares(page);
    const qty = page.getByLabel("Shares to buy (NSE)");
    await qty.fill("");
    await expect(qty).toHaveValue("");
    await expect(review(page)).toContainText("Enter a whole number of shares.");
    await qty.fill("5000");
    await expect(review(page)).toContainText("It's over a limit, so it can't be sent.");
    await expect(review(page).getByRole("list", { name: "Limits" }).getByText("Over", { exact: true })).toHaveCount(2);
    await expect(review(page).getByRole("button", { name: "Send for approval" })).toBeDisabled();
    await page.getByLabel("Symbol").fill("TCS"); // a quantity typed for one symbol never carries over to another
    await expect(qty).not.toHaveValue("5000");
  });

  test("rejecting on the phone sends nothing", async ({ page }) => {
    await ask(page);
    await phone(page).getByRole("button", { name: "Reject request 1" }).click();
    await expect(requests(page).first()).toContainText("Rejected");
  });

  test("a request nobody answers lapses after two minutes", async ({ page }) => {
    await page.clock.install({ time: new Date() });
    await ask(page);
    await expect(phone(page)).toBeVisible();
    await page.clock.runFor(125_000);
    await expect(requests(page).first()).toContainText("Lapsed");
    await expect(phone(page)).toHaveCount(0);
  });

  test("cancelling one order needs the phone too", async ({ page }) => {
    await ask(page);
    await phone(page).getByRole("button", { name: "Approve request 1" }).click();
    await page.getByRole("button", { name: "Cancel order 1" }).click();
    await expect(requests(page).nth(1)).toContainText("Sent, test only");
    await phone(page).getByRole("button", { name: "Approve request 2" }).click();
    await expect(requests(page).first()).toContainText("Done");
    await expect(requests(page).nth(1)).toContainText("Cancelled");
  });

  test("Stop new orders cancels, blocks, and only the phone allows orders again", async ({ page }) => {
    await ask(page);
    await phone(page).getByRole("button", { name: "Approve request 1" }).click();
    await page.getByRole("button", { name: "Stop new orders" }).click();
    await expect(requests(page).first()).toContainText("Cancelled");
    await expect(page.getByText("New orders are stopped", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Stop new orders" })).toHaveCount(0);
    await page.getByLabel("Symbol").fill("TCS");
    await page.getByRole("button", { name: "Review order" }).click();
    await expect(review(page).getByRole("button", { name: "Send for approval" })).toBeDisabled();
    await phone(page).getByRole("button", { name: "Allow new orders" }).click();
    await page.getByLabel("Shares to buy (NSE)").fill("10");
    await expect(review(page).getByRole("button", { name: "Send for approval" })).toBeEnabled();
  });

  test("a contract is reviewed in lots, with its margin and expiry", { tag: "@fno" }, async ({ page }) => {
    await open(page, "/trade?type=fno", "Trade");
    await page.getByLabel("Share or index").selectOption({ label: "RELIANCE" });
    const entry = page.getByLabel("Entry");
    await expect(entry).not.toHaveValue("");
    await page.getByLabel("Stop-loss").fill((Number(await entry.inputValue()) - 1).toFixed(2));
    await page.getByRole("button", { name: "Review order" }).click();
    await expect(review(page).getByRole("heading", { name: /^Buy 500 RELIANCE FUT/ })).toBeVisible();
    const limits = review(page).getByRole("list", { name: "Limits" });
    await expect(limits).toContainText("Lots: 1, limit 1");
    await expect(limits).toContainText(/Expiry: about \d+ trading days left/);
    await page.getByLabel(/^Lots/).fill("2");
    await expect(limits).toContainText("Lots: 2, limit 1");
    await expect(review(page).getByRole("button", { name: "Send for approval" })).toBeDisabled();
  });

  test("System shows the order service", { tag: "@system" }, async ({ page }) => {
    await open(page, "/system", "System");
    await expect(page.getByRole("main")).toContainText("Order serviceSimulatedTry it on Trade");
  });
});
