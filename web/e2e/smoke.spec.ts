import { test, expect, open } from "./fixtures";

/** Every page renders its heading without errors. Runs on every change (the @smoke lane). */
const ROUTES: [string, string][] = [
  ["/overview", "Overview"], ["/briefing", "Briefing"], ["/screener", "Screener"], ["/watchlist", "Watchlist"],
  ["/research", "Research"], ["/news", "News"], ["/signals", "Signals"], ["/picks", "Picks"], ["/swing-picks", "Swing Leaders"],
  ["/paper-trades", "Paper Loop"], ["/algos", "Algos"], ["/portfolio", "Portfolio"], ["/trade", "Trade"], ["/journal", "Journal"],
  ["/system", "System"], ["/more", "More"],
];

for (const [path, heading] of ROUTES) {
  test(`${path} renders`, { tag: "@smoke" }, async ({ page }) => {
    await open(page, path, heading);
    await expect(page.getByText(/Demo data — generated values/)).toBeVisible();
    // Regression (PR #16): every tab was titled "swingT", and two page titles differed from the nav.
    await expect(page).toHaveTitle(`${heading} · swingT`);
  });
}

test("stock page renders for a known symbol", { tag: ["@smoke", "@stock"] }, async ({ page }) => {
  await open(page, "/stock/TCS", "Tata Consultancy Services");
  await expect(page).toHaveTitle("TCS · swingT");
});

test.describe("not found", () => {
  test.use({ allowConsole: [/status of 404/] });
  test("unknown symbol returns 404", { tag: ["@smoke", "@stock"] }, async ({ page }) => {
    const res = await page.goto("/stock/NOPE-NOT-REAL");
    expect(res?.status()).toBe(404);
    // Regression (PR #16): the framework's default 404 offered no way back.
    const main = page.getByRole("main");
    await expect(main.getByRole("heading", { name: "Symbol not found" })).toBeVisible();
    await expect(main.getByText("We couldn't find that symbol. Check it or search the screener.")).toBeVisible();
    await main.getByRole("link", { name: "Open screener" }).click();
    await expect(page.getByRole("heading", { name: "Screener", level: 1 })).toBeVisible();
  });

  test("unknown page offers a way back", { tag: "@smoke" }, async ({ page }) => {
    const res = await page.goto("/no-such-page");
    expect(res?.status()).toBe(404);
    const main = page.getByRole("main");
    await expect(main.getByRole("heading", { name: "Page not found" })).toBeVisible();
    await expect(main.getByRole("link", { name: "Open overview" })).toBeVisible();
  });
});
