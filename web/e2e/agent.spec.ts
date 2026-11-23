import { test, expect, open } from "./fixtures";

test.describe("agent desk", { tag: "@agent" }, () => {
  test("analyze request runs the pipeline and returns a verified, governed answer", async ({ page }) => {
    await open(page, "/stock/TCS", "Tata Consultancy Services");
    await page.getByRole("button", { name: /Ask agent/ }).click();
    const box = page.getByPlaceholder(/^Ask .+…$/);
    await box.fill("Should I buy TCS? I'm a moderate-risk swing trader with 10 lakh capital.");
    await box.press("Enter");

    const panel = page.locator("aside", { hasText: "Agent desk" });
    for (const stage of ["Orchestrator", "Quant", "Governance", "Explainability"]) {
      await expect(panel.getByText(stage, { exact: true }).first()).toBeVisible({ timeout: 20_000 });
    }
    await expect(panel.getByText("Verified explanation")).toBeVisible({ timeout: 20_000 });
    await expect(panel.getByText(/^(compliant|warning|blocked)$/i).first()).toBeVisible();
    await expect(panel.getByText(/Evidence ledger · \d+ entries/i)).toBeVisible();
    await expect(panel.getByText(/Decision support, not licensed advice/)).toBeVisible();
  });
});
