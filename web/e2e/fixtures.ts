import { test as base, expect, type Page } from "@playwright/test";

/** Console noise that is not an app defect. Keep this list short and specific. */
const IGNORED = [/Download the React DevTools/i, /favicon\.ico/i];

/** Wait until the hidden copy a page streams in has been swapped into place, so a locator can't find everything twice
 *  (see "hidden streamed copy" in hydration.spec.ts). React names these holders S:0, S:1 and so on. */
const settled = (page: Page) => expect(page.locator('div[hidden][id^="S:"]')).toHaveCount(0);

type Fixtures = { errors: string[]; allowConsole: RegExp[] };

/**
 * Every test starts in DEMO mode and fails if the page throws or logs a console error,
 * so a regression anywhere on a visited page is caught, not only in the asserted element.
 */
export const test = base.extend<Fixtures>({
  context: async ({ context, baseURL }, use) => {
    await context.addCookies([{ name: "swingt_mode", value: "demo", url: baseURL! }]);
    await use(context);
  },
  page: async ({ page }, use) => {
    const reload = page.reload.bind(page);
    page.reload = async (options) => {
      const res = await reload(options);
      await settled(page);
      return res;
    };
    await use(page);
  },
  /** Extra console messages a single test expects, e.g. the browser's own 404 log: test.use({ allowConsole: [/404/] }). */
  allowConsole: [[], { option: true }],
  errors: [async ({ page, allowConsole }, use) => {
    const errors: string[] = [];
    const ignored = [...IGNORED, ...allowConsole];
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
    page.on("console", (m) => {
      if (m.type() === "error" && !ignored.some((r) => r.test(m.text()))) errors.push(`console: ${m.text()}`);
    });
    await use(errors);
    expect(errors, "page errors or console errors").toEqual([]);
  }, { auto: true }],
});

export { expect };

/** Open a page and wait for the main heading. */
export async function open(page: Page, path: string, heading: string | RegExp) {
  const res = await page.goto(path);
  expect(res?.status(), `${path} status`).toBeLessThan(400);
  await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
  await settled(page);
}

/** Parse a displayed number such as "₹5,82,591", "+1.21%" or "5.7%". */
export function parseNum(text: string): number {
  const m = text.replace(/,/g, "").match(/-?\d+(\.\d+)?/);
  if (!m) throw new Error(`no number in "${text}"`);
  return Number(m[0]);
}
