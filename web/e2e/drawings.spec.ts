import type { Page } from "@playwright/test";
import { test, expect, open } from "./fixtures";

/** Owner request (2026-12-09): draw horizontal, vertical and trend lines on a stock's chart and keep them. */
const plot = (page: Page) => page.getByRole("application", { name: "Price chart drawing area" });

async function clickPlot(page: Page, fx: number, fy: number) {
  const box = (await plot(page).boundingBox())!;
  await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
}

test.describe("chart drawings", { tag: ["@drawings", "@stock"] }, () => {
  test("a horizontal line is placed, noted, kept after reload and deleted", async ({ page }) => {
    await open(page, "/stock/TCS", "Tata Consultancy Services");
    const list = page.getByRole("list", { name: "Your lines" });
    await expect(list.getByRole("listitem")).toHaveCount(0);

    await page.getByRole("button", { name: "Horizontal line" }).click();
    await clickPlot(page, 0.5, 0.5);
    await expect(list.getByRole("listitem")).toHaveCount(1);
    const price = list.getByLabel("Price", { exact: true });
    expect(Number(await price.inputValue())).toBeGreaterThan(0);
    await list.getByLabel("Note").fill("Support");

    await page.reload();
    await expect(list.getByRole("listitem")).toHaveCount(1);
    await expect(list.getByLabel("Note")).toHaveValue("Support");
    await expect(page.getByRole("button", { name: /Move horizontal line Support/ })).toBeVisible();

    await list.getByRole("button", { name: "Delete horizontal line Support" }).click();
    await expect(list.getByRole("listitem")).toHaveCount(0);
    await page.reload();
    await expect(list.getByRole("listitem")).toHaveCount(0);
  });

  test("dragging a horizontal line changes its price", async ({ page }) => {
    await open(page, "/stock/TCS", "Tata Consultancy Services");
    await page.getByRole("button", { name: "Horizontal line" }).click();
    await clickPlot(page, 0.5, 0.6);
    const price = page.getByRole("list", { name: "Your lines" }).getByLabel("Price", { exact: true });
    const before = Number(await price.inputValue());
    const line = (await page.getByRole("button", { name: /Move horizontal line/ }).boundingBox())!;
    await page.mouse.move(line.x + line.width * 0.3, line.y + line.height / 2);
    await page.mouse.down();
    await page.mouse.move(line.x + line.width * 0.3, line.y + line.height / 2 - 60, { steps: 5 });
    await page.mouse.up();
    await expect.poll(async () => Number(await price.inputValue())).toBeGreaterThan(before);
  });

  test("vertical and trend lines are drawn by clicking", async ({ page }) => {
    await open(page, "/stock/TCS", "Tata Consultancy Services");
    const list = page.getByRole("list", { name: "Your lines" });
    await page.getByRole("button", { name: "Vertical line" }).click();
    await clickPlot(page, 0.4, 0.5);
    await expect(list.getByLabel("Date", { exact: true })).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);

    await page.getByRole("button", { name: "Trend line" }).click();
    await clickPlot(page, 0.2, 0.7);
    await clickPlot(page, 0.8, 0.3);
    await expect(list.getByRole("listitem")).toHaveCount(2);
    await expect(list.getByText("Trend line", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: /Move trend line/ })).toBeVisible();
  });

  test("lines belong to their own symbol", async ({ page }) => {
    await open(page, "/stock/TCS", "Tata Consultancy Services");
    await page.getByRole("button", { name: "Horizontal line" }).click();
    await clickPlot(page, 0.5, 0.5);
    await open(page, "/stock/INFY", /Infosys/);
    await expect(page.getByRole("list", { name: "Your lines" }).getByRole("listitem")).toHaveCount(0);
  });
});
