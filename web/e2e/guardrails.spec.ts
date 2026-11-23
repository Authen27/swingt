import { readFileSync } from "node:fs";
import path from "node:path";
import { test, expect, open } from "./fixtures";

const pkg = JSON.parse(readFileSync(path.join(__dirname, "..", "package.json"), "utf8")) as { version: string };

/** CLAUDE.md guardrails 7, 9 and 10, checked on the rendered pages. */
const PAGES: [string, string][] = [
  ["/overview", "Overview"], ["/briefing", "Morning briefing"], ["/screener", "Screener"], ["/watchlist", "Watchlist"],
  ["/signals", "Signals"], ["/picks", "Picks"], ["/paper-trades", "Paper Trade Loop"], ["/portfolio", "Portfolio"],
  ["/trade", "Trade"], ["/journal", "Trade Journal"],
];
const SNAKE = /\b[a-z]+(?:_[a-z0-9]+)+\b/;           // internal field names such as chg_1d_pct (guardrail 9)
const BANNED = /\b(guaranteed|sure shot|can't lose|will (?:rise|fall|reach)|unlock(?:s)? live trading|we place|order placed)\b/i; // guardrails 7, 10

for (const [p, h] of PAGES) {
  test(`${p}: no internal field names or banned copy`, { tag: "@guardrail" }, async ({ page }) => {
    await open(page, p, h);
    const text = await page.locator("main").innerText();
    expect(text.match(SNAKE)?.[0] ?? null, "internal field name on screen").toBeNull();
    expect(text.match(BANNED)?.[0] ?? null, "banned copy on screen").toBeNull();
  });
}

test("trade page says the app never places orders", { tag: ["@guardrail", "@trade"] }, async ({ page }) => {
  await open(page, "/trade", "Trade");
  await expect(page.getByText(/swingT does not place orders/)).toBeVisible();
});

test("system page shows the released app version", { tag: "@system" }, async ({ page }) => {
  await open(page, "/system", "System");
  await expect(page.getByText(`Version ${pkg.version}`)).toBeVisible();
});
