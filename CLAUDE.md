# CLAUDE.md — SwingT Cloud

Personal, single-user investing dashboard and rules engine. Free tier only: Vercel Hobby (web), Supabase Free (Postgres + Auth), GitHub Actions on a private repo (Python worker).

**Read first:** `docs/PRD.md` (what and why), `docs/IMPLEMENTATION_PLAN.md` (phases, done-when checks). Work phase by phase; don't skip a phase's done-when checks.

## Layout
- `worker/` — Python package `swingt`: data sources, analytics, the Desk rules engine, jobs. Run with `python -m swingt.jobs <job>`.
- `web/` — Next.js App Router + TypeScript + Tailwind + shadcn/ui + Recharts. Reads from Supabase.
- `supabase/` — migrations, seed, RLS tests.
- `local/` — the offline Streamlit app and YAML config (keep it working).

## Commands
- Worker tests: `cd worker && python -m pytest -q`
- Web: `cd web && npm run lint && npm run typecheck && npm run build`
- DB: `supabase db push` · `supabase test db` · `supabase gen types typescript --linked > web/lib/types.ts`
- Run a job locally: `cd worker && SUPABASE_DB_URL=... python -m swingt.jobs compute --dry-run`

## Guardrails — never break these
1. **No secrets in the browser.**
   - The service-role key and `SUPABASE_DB_URL` exist only in GitHub Actions secrets and local `.env` files that are never committed.
   - Nothing secret is ever prefixed `NEXT_PUBLIC_`.
   - CI greps the build output for the service key.
2. **RLS on every table.**
   - A new table ships in a migration with RLS enabled and an owner policy.
   - `supabase/tests/rls.test.sql` is updated in the same change.
3. **Single user.** Middleware signs out any session whose email ≠ `OWNER_EMAIL`. Don't add sign-up, invites or sharing.
4. **Pages read; jobs compute.**
   - No market-data API calls from Vercel.
   - New analytics go in the worker and are persisted.
5. **Free-tier budget is a requirement.**
   - Keep the database under 350 MB (retention in `public.prune`).
   - Keep Actions under ~600 min/month.
   - Vercel functions do short reads/writes only.
6. **Trading logic is frozen during platform work.** Changes to `strategy.py`, `risk.py`, `costs.py`, `desk.py` rules or default parameters need an explicit request and must keep all existing tests passing.
7. **No order placement, no derivatives, no leverage.** The app records trades the user placed manually; it never places them.
8. **Never store** PAN, Aadhaar, bank/demat/broker account numbers or broker credentials.
9. **Plain-language UI labels.** No internal field names (`chg_1d_pct`) on screen; use `web/lib/labels.ts`.
10. **Copy is factual and unemotional** ("No new longs. Manage exits only."). No hype, no predictions.

## Conventions
- Times: store UTC (`timestamptz`); display IST. Cron in UTC (IST = UTC + 5:30).
- Money: INR display with `Intl.NumberFormat('en-IN')`; foreign prices in native currency.
- Server Components fetch; Client Components only for charts and forms. Server Actions validate with zod.
- Every worker job runs inside `db.job_run(...)` and sends a Telegram alert on failure.
- Small PR-sized commits per plan step; update `docs/IMPLEMENTATION_PLAN.md` checkboxes as you go.
