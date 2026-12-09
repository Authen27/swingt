import { readFileSync } from "node:fs";
import path from "node:path";
import { test, expect, open } from "./fixtures";

const pkg = JSON.parse(readFileSync(path.join(__dirname, "..", "package.json"), "utf8")) as { version: string };

/** CLAUDE.md guardrails 7, 9 and 10, checked on the rendered pages. */
const PAGES: [string, string][] = [
  ["/overview", "Overview"], ["/briefing", "Briefing"], ["/screener", "Screener"], ["/watchlist", "Watchlist"],
  ["/signals", "Signals"], ["/picks", "Picks"], ["/paper-trades", "Paper Loop"], ["/portfolio", "Portfolio"],
  ["/trade", "Trade"], ["/journal", "Journal"],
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

/** Every page, for the control-name check (WCAG 4.1.2; audit F8). */
const ALL: [string, string][] = [...PAGES, ["/research", "Research"], ["/swing-picks", "Swing Leaders"], ["/system", "System"], ["/more", "More"], ["/stock/TCS", "Tata Consultancy Services"]];

for (const [p, h] of ALL) {
  // Regression (PR #17): icon buttons, the screener search and several inputs had no name a screen reader could say.
  test(`${p}: every control has a name`, { tag: "@guardrail" }, async ({ page }) => {
    await open(page, p, h);
    await page.getByRole("button", { name: /Ask agent/ }).first().click(); // the agent panel's controls count too
    const unnamed = await page.locator("button, select, input:not([type=hidden]), textarea").evaluateAll((els) =>
      els.filter((el) => {
        const e = el as HTMLElement;
        if (!e.offsetParent && getComputedStyle(e).position !== "fixed") return false; // not rendered
        const by = e.getAttribute("aria-labelledby");
        const labelled = by ? by.split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join("") : "";
        const labels = "labels" in e ? Array.from((e as HTMLInputElement).labels ?? []).map((l) => l.textContent ?? "").join("") : "";
        const text = e.tagName === "BUTTON" ? e.textContent ?? "" : "";
        // A title or placeholder alone is not a name here: neither is reliably read out.
        return !`${e.getAttribute("aria-label") ?? ""}${labelled}${labels}${text}`.trim();
      }).map((e) => e.outerHTML.slice(0, 140)));
    expect(unnamed, "controls without a name").toEqual([]);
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
