import type { Page } from "@playwright/test";
import { test, expect, open, parseNum } from "./fixtures";

/** The stock chart follows the same price as the page header (plan 17.10). DEMO moves the price every 5 seconds. */
const readout = (page: Page) => page.getByText(/^O [\d,.]+ H [\d,.]+ L [\d,.]+ C [\d,.]+$/);
const headerPrice = (page: Page) => page.getByTitle(/^(Live price|Last close)$/).first();

async function ohlc(page: Page) {
  const m = (await readout(page).innerText()).replace(/,/g, "").match(/O ([\d.]+) H ([\d.]+) L ([\d.]+) C ([\d.]+)/)!;
  return { o: Number(m[1]), h: Number(m[2]), l: Number(m[3]), c: Number(m[4]) };
}

test.describe("live price on the stock chart", { tag: ["@stock", "@live"] }, () => {
  // Regression (PR #43): the header followed the live price while the chart readout stayed at the stored close.
  test("the chart readout moves with the live price and matches the header", async ({ page }) => {
    test.setTimeout(60_000);
    await open(page, "/stock/TCS", "Tata Consultancy Services");
    const first = await ohlc(page);
    await expect.poll(async () => (await ohlc(page)).c, { timeout: 15_000 }).not.toBe(first.c);
    await expect(page.getByText(/^Simulated live price\. The last candle follows it\.$/)).toBeVisible();

    // Both read from one snapshot of the page, so a tick between two reads can't fail the comparison.
    const both = await page.evaluate(() => {
      const header = document.querySelector('[title="Live price"]')?.textContent ?? "";
      const chart = [...document.querySelectorAll("span")].map((s) => s.textContent ?? "").find((t) => /^O .* C [\d,.]+$/.test(t)) ?? "";
      return { header, close: chart.split(" C ")[1] ?? "" };
    });
    expect(parseNum(both.close)).toBeCloseTo(parseNum(both.header), 2);

    const now = await ohlc(page);
    expect(now.o, "the open is a stored value").toBe(first.o);
    expect(now.h).toBeGreaterThanOrEqual(now.c);
    expect(now.l).toBeLessThanOrEqual(now.c);
  });

  test("before the first live price the chart says which close it shows", async ({ page }) => {
    // The server's own HTML: no clock and no live value in it, so hydration can't mismatch.
    const html = await (await page.request.get("/stock/TCS")).text();
    expect(html.replace(/<!-- -->/g, "")).toMatch(/Last close \d{1,2} \w+ \d{4}/);
    expect(html).not.toContain("Simulated live price");
    await open(page, "/stock/TCS", "Tata Consultancy Services");
    await expect(headerPrice(page)).toBeVisible();
  });
});
