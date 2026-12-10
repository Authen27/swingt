import { test, expect, open, parseNum } from "./fixtures";
import type { Page } from "@playwright/test";

const kpi = (page: Page, label: string) =>
  page.locator(".card", { has: page.getByText(label, { exact: true }) }).locator("p.num").first();

// Regression (PR #11): the same measure showed different numbers on different pages, and one trade's date moved by a day.
test.describe("one meaning per number", { tag: ["@overview", "@signals", "@journal", "@paper"] }, () => {
  test("pending signals and trade dates agree across pages", async ({ page }) => {
    await open(page, "/overview", "Overview");
    const pending = await kpi(page, "Pending signals").innerText();
    const recent = page.locator("section", { has: page.getByRole("heading", { name: "Recent trades" }) }).locator("tbody tr").first();
    const [sym, date] = [await recent.locator("td").first().innerText(), await recent.locator("td").last().innerText()];

    await open(page, "/signals", "Signals");
    await expect(kpi(page, "Pending signals")).toHaveText(pending);

    await open(page, "/journal", "Journal");
    const first = page.locator("table tbody tr").first();
    await expect(first.locator("td").first()).toHaveText(date);
    await expect(first.locator("td").nth(1)).toHaveText(sym);
    // Regression (PR #19): tables showed raw ISO dates; one format is used everywhere now.
    expect(date).toMatch(/^\d{1,2} \w{3,4} \d{4}$/);
  });

  test("prices keep their currency and the LRS line shows both units", async ({ page }) => {
    await open(page, "/portfolio", "Portfolio");
    await expect(page.getByText("values in ₹")).toHaveCount(0);
    const table = page.getByRole("main").locator("table").first();
    const stopCol = (await table.locator("thead th").allInnerTexts()).findIndex((h) => /^stop$/i.test(h.trim()));
    expect(stopCol).toBeGreaterThan(0);
    await expect(table.locator("tbody tr").first().locator("td").nth(stopCol)).toHaveText(/^[₹$]/);
    await open(page, "/briefing", "Briefing");
    await expect(page.getByText(/₹6\.2 lakh of the USD 250,000 limit \(about ₹2\.2 crore\)/)).toBeVisible();
  });

  test("every win rate says what it counts", async ({ page }) => {
    await open(page, "/signals", "Signals");
    await expect(page.getByText(/^\d+ of your closed trades, last 30 days$/)).toBeVisible();
    await open(page, "/journal", "Journal");
    await expect(page.getByText(/^all \d+ closed trades$/)).toBeVisible();
    await open(page, "/paper-trades", "Paper Loop");
    await expect(page.getByText(/^\d+ closed paper trades$/)).toBeVisible();
  });
});

test.describe("overview", { tag: "@overview" }, () => {
  test("KPIs and index cards show values", async ({ page }) => {
    await open(page, "/overview", "Overview");
    for (const l of ["Today's P&L", "Portfolio value", "Open positions", "Pending signals"]) await expect(kpi(page, l)).not.toHaveText("—");
    await expect(page.getByText("NIFTY 50", { exact: true })).toBeVisible();
  });

  // Regression (PR #3): the axis showed "₹0 Cr" for a ₹10 lakh curve.
  test("equity curve axis uses lakh, never ₹0 Cr", async ({ page }) => {
    await open(page, "/overview", "Overview");
    const chart = page.locator("section", { has: page.getByRole("heading", { name: "Equity curve — last 30 days" }) });
    const ticks = chart.locator(".recharts-yAxis-tick-labels .recharts-cartesian-axis-tick-value");
    await expect(ticks.first()).toBeVisible();
    const labels = await ticks.allTextContents();
    expect(labels.length).toBeGreaterThan(2);
    for (const l of labels) expect(l).toMatch(/^₹[\d.,]+ (L|Cr)$|^₹[\d,]+$/);
    expect(labels).not.toContain("₹0 Cr");
  });

  // Regression (PR #3): US trades showed USD prices without a currency next to INR P&L.
  test("recent trades show US prices in dollars and P&L in rupees", async ({ page }) => {
    await open(page, "/overview", "Overview");
    const rows = page.locator("table").first().locator("tbody tr");
    await expect(rows.first()).toBeVisible();
    for (const r of await rows.all()) {
      const cells = await r.locator("td").allTextContents();
      expect(cells[2]).toMatch(/^[₹$]/);
      expect(cells[4]).toMatch(/^-?₹/);
    }
  });
});

// Regression (PR #3): Briefing hard-coded 4.1% heat while Portfolio computed 5.7%.
test("briefing heat matches the portfolio page", { tag: ["@briefing", "@portfolio"] }, async ({ page }) => {
  await open(page, "/portfolio", "Portfolio");
  const heat = parseNum(await kpi(page, "Portfolio heat").innerText());
  await open(page, "/briefing", "Briefing");
  const line = await page.getByText(/^Portfolio heat [\d.]+% of equity/).innerText();
  expect(parseNum(line)).toBeCloseTo(heat, 1);
});

test.describe("screener", { tag: "@screener" }, () => {
  // Regression (PR #17): the four filters read "All, All, Any, Any" with no visible label.
  test("filters carry visible labels", async ({ page }) => {
    await open(page, "/screener", "Screener");
    for (const name of ["Market", "Sector", "Signal", "RSI"]) await expect(page.getByLabel(name, { exact: true })).toBeVisible();
    await expect(page.getByText("Market", { exact: true })).toBeVisible();
    await page.getByLabel("Market", { exact: true }).selectOption("US");
    await expect(page.getByRole("group", { name: "Preset" }).getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "true");
  });

  test("market and signal filters narrow the table", async ({ page }) => {
    await open(page, "/screener", "Screener");
    const rows = page.locator("table tbody tr");
    const all = await rows.count();
    expect(all).toBeGreaterThan(20);

    await page.getByLabel("Market").selectOption("US");
    await expect.poll(() => rows.count()).toBeLessThan(all);
    for (const t of await rows.locator("td:nth-child(2)").allTextContents()) expect(t).toMatch(/^\$/);

    await page.getByLabel("Signal").selectOption("BUY");
    const sig = await rows.locator("td").filter({ hasText: /^(BUY|HOLD|SELL)$/ }).allTextContents();
    expect(sig.length).toBeGreaterThan(0);
    expect(new Set(sig)).toEqual(new Set(["BUY"]));
  });

  test("search finds a symbol and links to its page", { tag: "@stock" }, async ({ page }) => {
    await open(page, "/screener", "Screener");
    await page.getByPlaceholder("Search symbol, name, industry").fill("Tata Consultancy");
    await page.getByRole("link", { name: /^TCS/ }).first().click();
    await expect(page.getByRole("heading", { level: 1, name: "Tata Consultancy Services" })).toBeVisible();
  });
});

test.describe("watchlist", { tag: "@watchlist" }, () => {
  // Regression (PR #30): removing a symbol had no way back (audit I8).
  test("a removed symbol can be put back", async ({ page }) => {
    await page.addInitScript(() => { if (!sessionStorage.getItem("seeded")) { localStorage.setItem("swingt.watchlist", JSON.stringify(["TCS", "INFY"])); sessionStorage.setItem("seeded", "1"); } });
    await open(page, "/watchlist", "Watchlist");
    await page.getByRole("button", { name: "Remove INFY" }).click();
    await expect(page.getByRole("main").getByRole("link", { name: "INFY" })).toHaveCount(0);
    await page.getByRole("status").filter({ hasText: "Removed INFY" }).getByRole("button", { name: "Undo" }).click();
    await expect(page.getByRole("main").getByRole("link", { name: "INFY" })).toBeVisible();
  });

  // Regression (PR #3): Enter did not submit, duplicates concatenated, and "empty" flashed before load.
  test("adds with Enter, rejects duplicates, removes", async ({ page }) => {
    await open(page, "/watchlist", "Watchlist");
    await expect(page.getByText(/· 8 symbols/)).toBeVisible();
    const box = page.getByPlaceholder("Add symbol (e.g. INFY)");

    await box.fill("TCS");
    await box.press("Enter");
    await expect(page.getByText("TCS is already on the list.")).toBeVisible();
    await expect(box).toHaveValue("TCS");

    await box.fill("INFY");
    await box.press("Enter");
    await expect(box).toHaveValue("");
    await expect(page.getByText(/· 9 symbols/)).toBeVisible();
    await expect(page.getByRole("link", { name: "INFY", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Remove INFY" }).click();
    await expect(page.getByText(/· 8 symbols/)).toBeVisible();
  });

  // Regression (PR #7): symbols saved in LIVE (RELIANCE.NS) vanished in DEMO (RELIANCE), and the reverse.
  test("matches saved symbols with or without the exchange suffix", async ({ page }) => {
    await page.addInitScript(() => {
      if (!localStorage.getItem("swingt.watchlist")) localStorage.setItem("swingt.watchlist", JSON.stringify(["RELIANCE.NS", "TCS.NS", "AAPL"]));
    });
    await open(page, "/watchlist", "Watchlist");
    await expect(page.getByText(/· 3 symbols/)).toBeVisible();
    await expect(page.getByRole("link", { name: "RELIANCE", exact: true })).toBeVisible();

    const box = page.getByPlaceholder("Add symbol (e.g. INFY)");
    await box.fill("TCS");
    await box.press("Enter");
    await expect(page.getByText("TCS is already on the list.")).toBeVisible();

    await page.getByRole("button", { name: "Remove RELIANCE" }).click();
    await expect(page.getByText(/· 2 symbols/)).toBeVisible();
    await page.reload();
    await expect(page.getByText(/· 2 symbols/)).toBeVisible();
  });

  test("list survives a reload", async ({ page }) => {
    await open(page, "/watchlist", "Watchlist");
    await page.getByRole("button", { name: "Remove AAPL" }).click();
    await page.reload();
    await expect(page.getByText(/· 7 symbols/)).toBeVisible();
    await expect(page.getByText("Your watchlist is empty")).toBeHidden();
  });

  test("prices tick in DEMO", { tag: "@live" }, async ({ page }) => {
    await open(page, "/watchlist", "Watchlist");
    const cell = page.locator("tbody tr").first().locator("td").nth(2);
    const first = await cell.innerText();
    await expect.poll(() => cell.innerText(), { timeout: 15_000, intervals: [1000] }).not.toBe(first);
  });
});

test.describe("stock page", { tag: "@stock" }, () => {
  // Regression (PR #3): the header price was static while the watchlist ticked.
  test("header price ticks in DEMO", { tag: "@live" }, async ({ page }) => {
    await open(page, "/stock/TCS", "Tata Consultancy Services");
    const price = page.locator("main p.text-2xl");
    await expect(price).toContainText("₹");
    const first = await price.innerText();
    await expect.poll(() => price.innerText(), { timeout: 15_000, intervals: [1000] }).not.toBe(first);
  });

  // Regression (PR #16): the back link always said "Screener", even when arriving from another page.
  test("back link returns to the page you came from", { tag: "@watchlist" }, async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("swingt.watchlist", JSON.stringify(["TCS.NS"])));
    await open(page, "/watchlist", "Watchlist");
    await page.getByRole("main").getByRole("link", { name: /^TCS/ }).first().click();
    await expect(page.getByRole("heading", { name: "Tata Consultancy Services" })).toBeVisible();
    await page.getByRole("link", { name: "← Watchlist" }).click();
    await expect(page.getByRole("heading", { name: "Watchlist", level: 1 })).toBeVisible();
  });

  test("back link defaults to Screener and ignores unknown sources", async ({ page }) => {
    await open(page, "/stock/TCS?from=evil.example", "Tata Consultancy Services");
    await expect(page.getByRole("link", { name: "← Screener" })).toHaveAttribute("href", "/screener");
  });

  test("chart and checklist render", async ({ page }) => {
    await open(page, "/stock/TCS", "Tata Consultancy Services");
    await expect(page.getByText("Checklist", { exact: true })).toBeVisible();
    await expect(page.getByText(/of 6 pass/)).toBeVisible();
    await expect(page.locator("canvas, svg").first()).toBeVisible();
  });
});

test("research shows the heatmap and sector table", { tag: "@research" }, async ({ page }) => {
  await open(page, "/research", "Research");
  await expect(page.getByText("Heatmap — today's change")).toBeVisible();
  await expect(page.locator("table tbody tr").first()).toBeVisible();
});
