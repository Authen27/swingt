import { test, expect } from "./fixtures";

/**
 * Regression (PR #40): the Briefing smoke test failed about once in 900 production loads with React hydration
 * error #418.
 *
 * Cause: the page can't render until its code chunks have loaded. When the error-page chunk (app/error) reaches the
 * browser after hydration has started, the component that receives the page waits and React retries it. The React
 * build bundled with Next.js 15.5 (19.2) retries a host element from the wrong place in the server HTML and reports a
 * mismatch; React 19.3 fixes it. The shell now hands the page to a component (PageSlot), not straight to a <div>.
 *
 * Each test holds that chunk until hydration has started, and the Briefing page chunk a little longer, then lets them
 * through. Without the fix about half of these loads hit the error, so eight runs catch it almost every time.
 * The fixture fails the test on any page or console error.
 */
const RUNS = 8;

for (let run = 1; run <= RUNS; run++) {
  test(`page hydrates when its code chunks arrive late (run ${run})`, { tag: "@shell" }, async ({ page }) => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route(/\/_next\/static\/chunks\/app\/error[-.][^/]*\.js$/, async (route) => {
      const response = await route.fetch();
      await gate;
      await route.fulfill({ response });
    });
    await page.route(/\/_next\/static\/chunks\/app\/briefing\/page[-.][^/]*\.js$/, async (route) => {
      const response = await route.fetch();
      await gate;
      await new Promise((resolve) => setTimeout(resolve, 500));
      await route.fulfill({ response });
    });

    await page.goto("/briefing", { waitUntil: "commit" });
    // React marks the document as its root when hydration starts. Once the main thread is idle (the browser reports
    // idle late while a page is still loading, so at most 100 ms), hydration has run into the missing chunk and is
    // waiting for it; only then let the chunks through.
    await page.waitForFunction(() => Object.keys(document).some((k) => k.startsWith("__reactContainer")), null, { polling: 5 });
    await page.evaluate(() => new Promise<void>((resolve) => requestIdleCallback(() => resolve(), { timeout: 100 })));
    release();

    await expect(page.getByRole("heading", { level: 1, name: "Briefing" })).toBeVisible();
    // The header clock appears only after the shell has hydrated.
    await expect(page.getByText(/IST · \d{2}:\d{2} ET/)).toBeVisible();
    // Let the held chunks finish and run, so an error while the page itself hydrates is reported before teardown.
    await page.unrouteAll({ behavior: "wait" });
    await page.waitForLoadState("load");
  });
}
