import { expect, open, parseNum, test } from "./fixtures";

test.describe("Algos", { tag: "@algos" }, () => {
  test("lists the algos on paper, best first, and the dropped ones apart", async ({ page }) => {
    await open(page, "/algos", "Algos");
    await expect(page.getByText("None of these passed the one-year test.")).toBeVisible();
    await expect(page.getByText(/No orders are sent/)).toBeVisible();
    const paper = page.getByRole("table").first().locator("tbody tr");
    await expect(paper).toHaveCount(4);
    const results = (await paper.locator("td:nth-child(3)").allTextContents()).map(parseNum);
    expect(results).toEqual([...results].sort((a, b) => b - a));
    await expect(page.getByRole("heading", { name: /Dropped after the one-year test/ })).toBeVisible();
  });

  test("an algo's page shows its rules in words, its test and its trades", async ({ page }) => {
    await open(page, "/algos", "Algos");
    await page.getByRole("link", { name: "Relative-strength leaders" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Relative-strength leaders" })).toBeVisible();
    await expect(page.getByText("The close is above the 50-day average.")).toBeVisible();
    await expect(page.getByText("Not passed")).toBeVisible();
    await expect(page.getByRole("heading", { name: /^Holding now · [1-5]$/ })).toBeVisible();
    const all = page.getByText(/^Show all \d+ trades$/);
    const n = parseNum((await all.textContent())!);
    await all.click();
    await expect(page.locator("details[open] tbody tr")).toHaveCount(n);
  });

  test("a dropped algo keeps its test but has no paper account", async ({ page }) => {
    await open(page, "/algos/crossover", "Average crossover");
    await expect(page.getByText(/dropped after the one-year test, not trading/)).toBeVisible();
    await expect(page.getByRole("heading", { name: "On paper" })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "One-year test" })).toBeVisible();
  });

  test.describe("unknown", () => {
    test.use({ allowConsole: [/404/] });
    test("an unknown algo says so and offers a way back", async ({ page }) => {
      await page.goto("/algos/nope");
      await expect(page.getByRole("heading", { level: 1, name: "Algo not found" })).toBeVisible();
      await expect(page.getByRole("link", { name: "Open algos" })).toBeVisible();
    });
  });
});
