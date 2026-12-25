import { readFileSync } from "node:fs";
import path from "node:path";
import { test, expect, open } from "./fixtures";

const pkg = JSON.parse(readFileSync(path.join(__dirname, "..", "package.json"), "utf8")) as { version: string };

/** CLAUDE.md guardrails 7, 9 and 10, checked on the rendered pages. */
const PAGES: [string, string][] = [
  ["/overview", "Overview"], ["/briefing", "Briefing"], ["/screener", "Screener"], ["/watchlist", "Watchlist"], ["/news", "News"],
  ["/signals", "Signals"], ["/picks", "Picks"], ["/paper-trades", "Paper Loop"], ["/portfolio", "Portfolio"],
  ["/trade", "Trade"], ["/journal", "Journal"], ["/system", "System"],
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
const ALL: [string, string][] = [...PAGES, ["/research", "Research"], ["/swing-picks", "Swing Leaders"], ["/more", "More"], ["/stock/TCS", "Tata Consultancy Services"]];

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

// Regression (PR #26): 69 of 188 text elements on Overview were 10–11 px (UX audit F9). DESIGN.md sets a 12 px floor.
for (const [p, h] of [["/overview", "Overview"], ["/journal", "Journal"], ["/stock/TCS", "Tata Consultancy Services"]] as const) {
  test(`${p}: no text under 12 px`, { tag: "@guardrail" }, async ({ page }) => {
    await open(page, p, h);
    const small = await page.evaluate(() => {
      const out: string[] = [];
      for (const el of Array.from(document.querySelectorAll("body *"))) {
        const own = Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent!.trim());
        if (!own) continue;
        const r = (el as HTMLElement).getBoundingClientRect();
        if (!r.width || !r.height) continue;
        const size = parseFloat(getComputedStyle(el).fontSize);
        if (size < 12) out.push(`${size}px: ${el.textContent!.trim().slice(0, 40)}`);
      }
      return out;
    });
    expect(small, "text under 12 px").toEqual([]);
  });
}

test("trade page says the app never places orders", { tag: ["@guardrail", "@trade"] }, async ({ page }) => {
  await open(page, "/trade", "Trade");
  await expect(page.getByText(/swingT does not place orders/)).toBeVisible();
});

// Regression (PR #18): small copy slips from the UX audit (F16).
test.describe("plain copy", () => {
  test("system names jobs and the agent provider in plain words", { tag: "@system" }, async ({ page }) => {
    await open(page, "/system", "System");
    const main = page.getByRole("main");
    await expect(main.getByText("Built-in rules", { exact: true })).toBeVisible();
    await expect(main.getByText("Bedrock not connected")).toBeVisible();
    await expect(main.getByRole("cell", { name: "Refresh prices", exact: true })).toBeVisible();
    await expect(main.getByRole("cell", { name: "OK", exact: true }).first()).toBeVisible();
    await expect(main.getByText(/AWS AI|Mock/)).toHaveCount(0);
  });

  test("briefing titles are parallel", { tag: "@briefing" }, async ({ page }) => {
    await open(page, "/briefing", "Briefing");
    await expect(page.getByText("Strongest BUY labels", { exact: true })).toBeVisible();
    await expect(page.getByText("Weakest SELL labels", { exact: true })).toBeVisible();
  });

  test("buttons say what they do", { tag: ["@signals", "@research"] }, async ({ page }) => {
    await open(page, "/picks", "Picks");
    await expect(page.getByRole("link", { name: "Size position" }).first()).toBeVisible();
    await open(page, "/research", "Research");
    await expect(page.getByRole("button", { name: "Run deep dive" }).first()).toBeVisible();
  });

  test("acronyms keep their capitals in the business summary", { tag: "@stock" }, async ({ page }) => {
    await open(page, "/stock/TCS", "Tata Consultancy Services");
    await expect(page.getByText(/operates in IT services within the IT sector/)).toBeVisible();
  });
});

test("system page shows the released app version", { tag: "@system" }, async ({ page }) => {
  await open(page, "/system", "System");
  await expect(page.getByText(`Version ${pkg.version}`)).toBeVisible();
});

// Regression (PR #45): System said "All healthy" while GitHub had stopped starting the jobs.
test("system flags a job that hasn't started since it was due", { tag: "@system" }, async ({ page }) => {
  await open(page, "/system", "System");
  const main = page.getByRole("main");
  await expect(main.getByText("1 late", { exact: true })).toBeVisible();
  await expect(main.getByText("Late: Refresh fundamentals.", { exact: true })).toBeVisible(); // named, as phones cut the Status column off
  await expect(main.getByText(/check GitHub billing/)).toBeVisible();
  const late = main.getByRole("row", { name: /Refresh fundamentals/ });
  await expect(late.getByRole("cell", { name: "Late", exact: true })).toBeVisible();
  await expect(late.getByText(/^Due .+ IST, not started since/)).toBeVisible();
  await expect(main.getByRole("row", { name: /Refresh prices/ }).getByRole("cell", { name: "OK", exact: true })).toBeVisible();
});
