import { test, expect, open } from "./fixtures";

/** Every page renders its heading without errors. Runs on every change (the @smoke lane). */
const ROUTES: [string, string][] = [
  ["/overview", "Overview"], ["/briefing", "Morning briefing"], ["/screener", "Screener"], ["/watchlist", "Watchlist"],
  ["/research", "Research"], ["/signals", "Signals"], ["/picks", "Picks"], ["/swing-picks", "Swing Leaders"],
  ["/paper-trades", "Paper Trade Loop"], ["/portfolio", "Portfolio"], ["/trade", "Trade"], ["/journal", "Trade Journal"],
  ["/system", "System"], ["/more", "More"],
];

for (const [path, heading] of ROUTES) {
  test(`${path} renders`, { tag: "@smoke" }, async ({ page }) => {
    await open(page, path, heading);
    await expect(page.getByText(/Demo data — generated values/)).toBeVisible();
  });
}

test("stock page renders for a known symbol", { tag: ["@smoke", "@stock"] }, async ({ page }) => {
  await open(page, "/stock/TCS", "Tata Consultancy Services");
});

test.describe("not found", () => {
  test.use({ allowConsole: [/status of 404/] });
  test("unknown symbol returns 404", { tag: ["@smoke", "@stock"] }, async ({ page }) => {
    const res = await page.goto("/stock/NOPE-NOT-REAL");
    expect(res?.status()).toBe(404);
    await expect(page.getByText("This page could not be found.")).toBeVisible();
  });
});
