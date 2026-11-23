import { defineConfig, devices } from "@playwright/test";

/**
 * Test lane (CLAUDE.md "Test lane"). End-to-end tests run in DEMO mode only: deterministic generated
 * data, no Supabase reads, no market calls, no secrets.
 *
 * - Default: builds and starts a production server on :3100 (CI reuses the build from the web job).
 * - E2E_BASE_URL=http://localhost:3000 runs against a server that is already up (dev server while
 *   implementing, or a Vercel preview URL) and skips the build.
 * - The default build writes web/.next, which a running `next dev` also uses: stop the dev server
 *   first, or use E2E_BASE_URL against it.
 */
const PORT = 3100;
const external = process.env.E2E_BASE_URL;
const ci = !!process.env.CI;

const placeholders: Record<string, string> = {
  NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "e2e-placeholder",
  OWNER_EMAIL: "e2e@example.com",
};

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: ci,
  retries: ci ? 1 : 0,
  // A dev server compiles each page on first hit, so go easier on it than on a production build.
  // Locally, cap at 4 so a busy laptop doesn't turn page loads into 30 s timeouts.
  workers: ci || external ? 2 : 4,
  timeout: external ? 60_000 : 30_000,
  expect: { timeout: 8_000 },
  reporter: ci ? [["github"], ["html", { open: "never" }]] : [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: external ?? `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    viewport: { width: 1440, height: 900 },
    timezoneId: "Asia/Kolkata",
    locale: "en-IN",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } }],
  webServer: external ? undefined : {
    command: ci ? `npm run start -- -p ${PORT}` : `npm run build && npm run start -- -p ${PORT}`,
    url: `http://localhost:${PORT}/login`,
    reuseExistingServer: !ci,
    timeout: 300_000, // includes `next build` locally; a cold build can take a few minutes
    // Pages open without sign-in only in this test server (guardrail 3 still holds in production).
    env: {
      ...Object.fromEntries(Object.entries(placeholders).filter(([k]) => !process.env[k])),
      AUTH_DISABLED: "1",
      // Server in UTC (as on Vercel and CI), browser in IST (timezoneId above): catches hydration
      // mismatches from local-time rendering on any developer machine.
      TZ: "UTC",
    },
  },
});
