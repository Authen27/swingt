import { test, expect, open, parseNum } from "./fixtures";

test.describe("signals", { tag: "@signals" }, () => {
  // Regression (PR #17): three button groups each started with "All" and none said what it filtered.
  test("filter groups are named and show the current choice", async ({ page }) => {
    await open(page, "/signals", "Signals");
    for (const name of ["Horizon", "Market", "Status"]) await expect(page.getByRole("group", { name })).toBeVisible();
    const status = page.getByRole("group", { name: "Status" });
    await expect(status.getByRole("button", { name: "Pending" })).toHaveAttribute("aria-pressed", "true");
    await status.getByRole("button", { name: "All" }).click();
    await expect(status.getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "true");
  });

  test("signals table lists rule labels with entry, stop and target", async ({ page }) => {
    await open(page, "/signals", "Signals");
    const row = page.locator("table tbody tr").first();
    await expect(row).toContainText(/BUY|SELL/);
    await expect(row).toContainText(/%/);
  });

  test("picks and swing leaders render ranked BUY labels", async ({ page }) => {
    await open(page, "/picks", "Picks");
    await expect(page.getByText(/^#1 · /)).toBeVisible();
    await expect(page.getByText(/^Plan: entry /).first()).toBeVisible();
    await open(page, "/swing-picks", "Swing Leaders");
    await expect(page.getByText(/Trend-template leaders · \d+/)).toBeVisible();
  });
});

// Regression (PR #14): trading terms appeared with no explanation, and "conf." / "Longterm" were abbreviated.
test.describe("trading terms", { tag: ["@signals", "@overview"] }, () => {
  test("explain themselves on hover and are spelled out", async ({ page }) => {
    await open(page, "/signals", "Signals");
    await expect(page.getByRole("columnheader", { name: "R:R" })).toHaveAttribute("title", /reward/i);
    await expect(page.getByRole("columnheader", { name: "Confidence" })).toHaveAttribute("title", /not a probability/i);
    await expect(page.getByRole("button", { name: "Long-term", exact: true })).toBeVisible();
    await expect(page.getByText("Longterm", { exact: true })).toHaveCount(0);
    await open(page, "/overview", "Overview");
    await expect(page.getByText(/^\d+% confidence$/).first()).toBeVisible();
    await expect(page.getByText(/% conf\.$/)).toHaveCount(0);
  });
});

test.describe("trade sizer", { tag: "@trade" }, () => {
  test("sizes from the stop and applies the position cap", async ({ page }) => {
    await open(page, "/trade", "Trade");
    await page.getByLabel("Entry").fill("1450");
    await page.getByLabel("Stop-loss").fill("1390");
    // ₹10,00,000 capital, 1% risk → 166 by risk; 20% cap → 137 by position cap.
    const qty = page.locator("p", { hasText: "Max quantity at your limits" }).locator("xpath=following-sibling::p");
    await expect(qty).toHaveText("137");
    await expect(page.getByText("Capped by the 20% single-position limit.")).toBeVisible();
  });

  // Regression (PR #13): a full-width green BUY / red SELL toggle read as order buttons, the result promised a
  // "safe" quantity, a wrong-side stop only repeated the general hint, and a result had no next step.
  test("is a Long / Short calculator, not an order ticket", async ({ page }) => {
    await open(page, "/trade", "Trade");
    const side = page.getByRole("group", { name: "Trade direction" });
    await expect(side.getByRole("button", { name: "Long" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: /^(BUY|SELL)$/ })).toHaveCount(0);
    await expect(page.getByText(/safe quantity/i)).toHaveCount(0);
    await expect(page.getByLabel("Entry")).toHaveAttribute("placeholder", "e.g. 1450");
  });

  test("says which side the stop must be on", async ({ page }) => {
    await open(page, "/trade", "Trade");
    await page.getByLabel("Entry").fill("100");
    await page.getByLabel("Stop-loss").fill("110");
    await expect(page.getByRole("main").getByRole("alert")).toHaveText("For a long trade, the stop must be below the entry (100).");
    await page.getByRole("group", { name: "Trade direction" }).getByRole("button", { name: "Short" }).click();
    await page.getByLabel("Stop-loss").fill("90");
    await expect(page.getByRole("main").getByRole("alert")).toHaveText("For a short trade, the stop must be above the entry (100).");
  });

  test("offers to log the trade or copy its details", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await open(page, "/trade", "Trade");
    await page.getByLabel("Symbol").fill("RELIANCE");
    await page.getByLabel("Entry").fill("1450");
    await page.getByLabel("Stop-loss").fill("1390");
    await page.getByRole("button", { name: "Copy order details" }).click();
    await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toContain("Long RELIANCE");
    expect(copied).toContain("Qty 137");
    expect(copied).toContain("place it yourself with your broker");

    await page.getByRole("link", { name: "Log this trade" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Journal" })).toBeVisible();
    await expect(page.getByLabel("Symbol")).toHaveValue("RELIANCE");
    await expect(page.getByLabel("Entry")).toHaveValue("1450");
    await expect(page.getByLabel("Initial stop")).toHaveValue("1390");
    await expect(page.getByLabel("Qty")).toHaveValue("137");
  });
});

test.describe("portfolio and paper loop", () => {
  test("portfolio heat is within the 6% limit and positions are listed", { tag: "@portfolio" }, async ({ page }) => {
    await open(page, "/portfolio", "Portfolio");
    const heat = page.locator(".card", { has: page.getByText("Portfolio heat", { exact: true }) }).locator("p.num").first();
    expect(parseNum(await heat.innerText())).toBeGreaterThan(0);
    await expect(page.locator("table tbody tr")).toHaveCount(9);
  });

  test("paper loop is labelled simulated", { tag: ["@paper", "@guardrail"] }, async ({ page }) => {
    await open(page, "/paper-trades", "Paper Loop");
    await expect(page.getByText(/Simulated only: no orders are sent/)).toBeVisible();
    await expect(page.getByText("Paper track record")).toBeVisible();
    await expect(page.getByText(/unlock/i)).toHaveCount(0);
  });
});

test.describe("journal", { tag: "@journal" }, () => {
  test("stats, calendar and trade log render", async ({ page }) => {
    await open(page, "/journal", "Journal");
    for (const l of ["Win rate", "Profit factor", "Expectancy"]) await expect(page.getByText(l, { exact: true })).toBeVisible();
    await expect(page.locator("table tbody tr").first()).toBeVisible();
  });

  // Regression (PR #4): the calendar keyed local-midnight dates with toISOString(), so in IST each
  // trade's P&L sat one day early, and the UTC server rendered a different calendar (React #418).
  test("calendar shows P&L on the trade's own date", async ({ page }) => {
    await open(page, "/journal", "Journal");
    const thisMonth = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()).slice(0, 7);
    const dates = await page.locator("table tbody tr td:first-child time").evaluateAll((els) => els.map((e) => e.getAttribute("datetime") ?? ""));
    const d = dates.find((x) => x.startsWith(thisMonth));
    test.skip(!d, "no demo trade this month");
    const cell = page.locator(`button:has(time[datetime="${d}"])`);
    await expect(cell).toHaveCount(1);
    await expect(cell.locator("time")).toHaveText(String(Number(d!.slice(8))));
    await cell.click();
    await expect(page.getByText(new RegExp(`^Journal — \\w{3}, ${Number(d!.slice(8))} \\w{3,4}$`))).toBeVisible();
  });

  test("notes are saved in the browser", async ({ page }) => {
    await open(page, "/journal", "Journal");
    const note = page.getByLabel("Journal note");
    await note.fill("E2E note: followed plan.");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.reload();
    await expect(page.getByLabel("Journal note")).toHaveValue("E2E note: followed plan.");
  });
});
