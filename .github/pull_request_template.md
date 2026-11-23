## What and why
<!-- Plan step (docs/IMPLEMENTATION_PLAN.md) and the problem this solves. -->

## Features touched
<!-- Tags from web/e2e/features.json, e.g. @watchlist @live. `node web/scripts/affected-tests.mjs --list` prints them. New feature? Add it to the registry with "since" set to the next version. -->

## Tests
- [ ] Unit tests added or updated (`worker`: pytest, `web`: vitest)
- [ ] E2E spec added or updated for the feature tags above, including a regression test for any bug fixed
- [ ] `npm run e2e:affected` passed locally (paste the summary line)
- [ ] Checked in the browser (Playwright MCP or the app's browser pane) during the change

## Versioning
- [ ] `CHANGELOG.md` → `[Unreleased]` entry under Added / Changed / Fixed / Security, with this PR number
- [ ] Guardrails 1–8 untouched, or the owner approved the plan

## Risk and rollback
<!-- What could break, and how to roll back (Vercel Instant Rollback; forward-only migration). -->
