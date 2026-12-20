import { readFileSync } from "node:fs";
import path from "node:path";
import { test, expect } from "./fixtures";

/**
 * Regression (PR #40): the Briefing smoke test failed about once in 900 production loads with React hydration
 * error #418.
 *
 * Cause: the page can't render until its code chunks have loaded. When the error page's chunk (app/error) reaches the
 * browser after hydration has started, the component that receives the page waits and React retries it. React 19.2
 * (bundled with Next.js 15.5) retried a host element from the wrong place in the server HTML and reported a mismatch.
 * PR #40 worked around it in the shell; React 19.3 (Next.js 16) fixes it, and the workaround is gone.
 *
 * Each test holds the error page's own chunks until hydration has started, and the Briefing page's own chunks a little
 * longer, then lets them through. With React 19.2 about half of these loads hit the error, so eight runs catch it
 * almost every time. The fixture fails the test on any page or console error.
 *
 * Chunk file names carry no route names (Turbopack hashes them), so the chunks are looked up in the build's client
 * reference manifest: a segment's own chunks are its chunks minus the root layout's.
 */
const RUNS = 8;

function ownChunks(): { error: Set<string>; page: Set<string> } {
  const file = path.join(__dirname, "..", ".next", "server", "app", "briefing", "page_client-reference-manifest.js");
  const sandbox: { self: Record<string, unknown> } = { self: {} };
  new Function("self", "globalThis", readFileSync(file, "utf8"))(sandbox.self, sandbox.self);
  const manifest = (sandbox.self.__RSC_MANIFEST as Record<string, { entryJSFiles: Record<string, string[]> }>)["/briefing/page"];
  const entries = Object.entries(manifest.entryJSFiles).map(([key, files]) => [key.replace(/\\/g, "/"), files] as const);
  const of = (segment: string) => entries.find(([key]) => key.endsWith(segment))?.[1] ?? [];
  const layout = new Set(of("app/layout"));
  const own = (segment: string) => new Set(of(segment).filter((f) => !layout.has(f)).map((f) => `/_next/${f}`));
  return { error: own("app/error"), page: own("app/briefing/page") };
}

// The manifest describes the local build; against another server the chunk names would not match.
test.skip(!!process.env.E2E_BASE_URL, "Needs the local build's client reference manifest");

for (let run = 1; run <= RUNS; run++) {
  test(`page hydrates when its code chunks arrive late (run ${run})`, { tag: "@shell" }, async ({ page }) => {
    const chunks = ownChunks();
    expect(chunks.error.size, "the error page has chunks of its own").toBeGreaterThan(0);
    expect(chunks.page.size, "the Briefing page has chunks of its own").toBeGreaterThan(0);

    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const held = { error: 0, page: 0 };
    await page.route(/\/_next\/static\/chunks\/[^/]+\.js$/, async (route) => {
      const file = new URL(route.request().url()).pathname;
      const kind = chunks.error.has(file) ? "error" : chunks.page.has(file) ? "page" : null;
      if (!kind) return route.continue();
      held[kind]++;
      const response = await route.fetch();
      await gate;
      if (kind === "page") await new Promise((resolve) => setTimeout(resolve, 500));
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
    // The test only means something if it held chunks back.
    expect(held.error, "error page chunks held").toBeGreaterThan(0);
    expect(held.page, "Briefing page chunks held").toBeGreaterThan(0);
  });
}
