# Implementation Plan — SwingT Cloud

Read with `docs/PRD.md` (requirement IDs R1–R39) and `CLAUDE.md` (guardrails).
Each phase ends in a working, deployable state. Don't start a phase until the previous phase's **Done when** checks pass.

---

## Target repository layout

```
swingt/                      (private GitHub repo)
├── CLAUDE.md
├── docs/  PRD.md · IMPLEMENTATION_PLAN.md · RUNBOOK.md (Phase 7)
├── supabase/
│   ├── config.toml             (supabase init)
│   ├── migrations/0001_init.sql   ← provided; verified on Postgres 16
│   ├── seed.sql                (generated in Phase 2)
│   └── tests/rls.test.sql      (Phase 2)
├── worker/                     (Python ≥3.11; the existing package moves here)
│   ├── pyproject.toml
│   ├── swingt/              existing modules + new: db.py, jobs.py, compute.py, telegram.py
│   └── tests/
├── web/                        (Next.js App Router, TypeScript, Tailwind, shadcn/ui, Recharts)
│   ├── app/(auth)/login/  app/(app)/{brief,markets,movers,setups,portfolio,funds,settings,system}/
│   ├── lib/supabase/{server.ts,client.ts,middleware.ts}  lib/format.ts  lib/types.ts (generated)
│   └── proxy.ts
├── local/                      Streamlit app.py + config.yaml for offline use (R39)
└── .github/workflows/          ci.yml · jobs.yml · backup.yml   ← drafts provided
```

---

## Phase 0 — Accounts and secrets (Uday, ~30 min, manual)

1. Create a **private** GitHub repo `swingt` and push the current code.
2. Create a Supabase project:
   - Free plan, region **Mumbai (ap-south-1)**.
   - Auth → Providers → Email: enable, **disable sign-ups** after creating your user.
   - Auth → URL config: add the Vercel production URL and `http://localhost:3000`.
3. Create your Supabase user: Auth → Users → "Add user" with your email.
4. Create a Telegram bot via @BotFather and get your chat id.
5. Create a Vercel project from the repo, root directory `web/`, Hobby plan.
6. Add the secrets:

| Where | Name | Value |
|---|---|---|
| GitHub Actions secrets | `SUPABASE_DB_URL` | Session-pooler connection string (port 5432, `sslmode=require`) |
| | `SUPABASE_URL` | Project URL |
| | `SUPABASE_SERVICE_ROLE_KEY` | service role / secret key — **worker only** |
| | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | from BotFather |
| | `APP_URL` | Vercel production URL (for links in Telegram) |
| Vercel env (Production + Preview) | `NEXT_PUBLIC_SUPABASE_URL` | Project URL |
| | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | anon / publishable key |
| | `OWNER_EMAIL` | your email |
| | `GITHUB_DISPATCH_TOKEN` (P1, R12) | fine-grained PAT: this repo only, Actions read/write |
| | `ANTHROPIC_API_KEY` | Claude API key for the assistant chat (`/api/chat`) — **server only**, never `NEXT_PUBLIC_` |

### Assistant chat (added)
A floating "Ask the desk" window on every signed-in page (`web/components/chat/AgentChat.tsx`) talks to `web/app/api/chat/route.ts`, which is owner-only (middleware + `getOwner()`), reads the latest precomputed tables for the chosen agent (`web/lib/desk-context.ts`) and streams a Claude reply. Agents and their system prompts live in `web/lib/agents.ts`: Desk Coach, Swing Trader, Value & Quality, Risk Manager, Macro & Allocation, Funds & Index, Tax & Compliance. Pages pass "what is on screen" with `<PageContext data={...} />`.
Note: this is the one paid dependency (Claude API usage per message); everything else stays on free tiers.

**Done when:** all secrets exist; `supabase link` works locally.

---

## Phase 1 — Restructure the repo (Claude Code, ~1 session)

1. Move the Python package to `worker/` with a `pyproject.toml`. Dependencies: pandas, numpy, pyyaml, yfinance, psycopg[binary]>=3.2, httpx, kiteconnect (optional extra), pytest.
2. Move `app.py`, `config.yaml` and `data/` to `local/`. Keep them working against SQLite (R39).
3. Run `npx create-next-app@latest web --ts --tailwind --app --eslint --src-dir=false` and add shadcn/ui, Recharts, `@supabase/ssr`, `@supabase/supabase-js`, zod and react-hook-form.
4. Add `.github/workflows/ci.yml` (provided): Python tests, web lint, typecheck and build, and the secret-leak grep.

**Done when:** CI passes on `main`; `local/` Streamlit still runs with `--demo`.

---

## Phase 2 — Database (Claude Code, ~1 session)

1. `supabase init` (if absent), then `supabase db push` to apply `0001_init.sql`.
2. Write `worker/swingt/seed.py`. It reads `local/config.yaml` and `local/data/watchlist.csv` and outputs `supabase/seed.sql`:
   - one `settings` row per top-level config key (`capital`, `setups`, `exits`, `regime`, `costs`, `tax`, `dashboard`, `interests`, `policy`, `fx`);
   - `markets` from `markets:`;
   - `instruments` from the watchlist;
   - `app_owner` from the `OWNER_EMAIL` env var.

   Then run it against the remote database. Move `policy.compliance.lrs_remitted_this_fy_inr` into an `lrs_remittances` row if it's non-zero.
3. Write `supabase/tests/rls.test.sql`. It must reproduce four checks (see the verification block at the end of this file):
   - the owner reads `holdings`;
   - an intruder email reads 0 rows;
   - `anon` is denied;
   - the owner can't write `job_runs`.
4. Generate the TS types: `supabase gen types typescript --linked > web/lib/types.ts`.

**Done when:** the remote database has the schema and seed; the RLS test passes locally (`supabase test db`) and against a scratch project.

---

## Phase 3 — Worker on Postgres (Claude Code, ~2 sessions)

Goal: the same analytics, persisted to Supabase. **Don't change any trading logic in this phase.**

1. **`db.py`**, the Postgres adapter replacing the SQLite `Store` behind the same method names:
   - `upsert_ohlcv`: batch `INSERT … ON CONFLICT DO UPDATE` with `executemany`, or `COPY` into a temp table, then merge;
   - `ohlcv`, `all_ohlcv(tickers, since)`, `last_date`;
   - the MF methods and the NFO methods;
   - `job_run()`: a context manager that writes a `job_runs` row with start, end, status and detail.

   Connect with `SUPABASE_DB_URL` (session pooler).
2. **`config_db.py`**: `load_cfg()` builds the same dict shape the code expects today from the `settings`, `markets` and `instruments` tables, so the analytics modules stay untouched.
3. **`compute.py`**: one function, `compute_all(db, cfg, scope)`, that creates a `compute_runs` row (`as_of = now()`) and writes:
   - `regimes` (with a `stale` flag);
   - `snapshots`;
   - `setups` (triggered and near);
   - `setup_edge` (horizons 5, 10 and 20);
   - `holdings_valued` and `allocation` (from the `holdings` table);
   - `brief_lines` (from `desk.brief`);
   - `swing_proposals` (triggered setups that pass regime and circuit-breaker rules; `decision='proposed'`);
   - `mf_metrics` (funds scope).

   All in one transaction per scope.
4. Rewire `desk.py` to read three things from the database:
   - holdings from `holdings`;
   - LRS from `v_lrs_fy` (current FY);
   - trades from `swing_positions where status='closed'`.
5. **`jobs.py`**: a CLI, `python -m swingt.jobs <job> [--markets IN,US] [--dry-run]`, with these jobs:
   - `refresh_prices`
   - `refresh_mf`
   - `compute`
   - `compute_funds`
   - `brief`
   - `prune`
   - `keepalive` (REST: `GET {SUPABASE_URL}/rest/v1/markets?select=code&limit=1` with the service key)
   - `backfill --days N`
6. **Data-quality gate (R10).** After `refresh_prices`, for each market count active instruments whose last date is older than the market's expected last session. If that's more than 20%, set `stale=true` for that market in the compute run and alert.
7. **`telegram.py`**: `send_brief(as_of)` (R15) and `send_alert(text)`. No-op when secrets are absent.
8. **Tests:** run all existing tests unchanged. Add new tests against a throwaway Postgres (pytest fixture that applies the migration, or `supabase start`) for:
   - db adapter round-trips;
   - `compute_all` on demo data, producing a non-empty `brief_lines`;
   - the stale gate;
   - `prune`.

**Done when:** `python -m swingt.jobs backfill --days 420` then `compute` run against the real project from a laptop; tables are populated; the tests pass.

---

## Phase 4 — Scheduled jobs (Claude Code, ~½ session)

1. Finalise `.github/workflows/jobs.yml` (draft provided): schedules per PRD §7.3, a `workflow_dispatch` with a `job` input, a pip cache, `timeout-minutes: 20`, a `concurrency` group so two refreshes never overlap, and a Telegram alert on failure.
2. Finalise `backup.yml`: `pg_dump` of the user-owned tables, compressed, uploaded as an artifact with `retention-days: 90`.
3. Trigger every job once with `workflow_dispatch`.

**Done when:** each job runs green from Actions; `job_runs` shows them; the Telegram brief arrives.

---

## Phase 5 — Web app: read-only views (Claude Code, ~3 sessions)

Build order (each shippable): auth → layout → Brief → Markets → Movers → Setups → Funds → System.

1. **Auth (R1–R4).**
   - `@supabase/ssr` server/browser clients, with `middleware.ts` that refreshes the session.
   - Redirect to `/login` when signed out. Sign out unless `user.email === process.env.OWNER_EMAIL`.
   - Login page: email → OTP code entry (and magic link).
2. **Layout (§6).**
   - Bottom nav on mobile, sidebar on desktop.
   - A `<DataAsOf>` header component (reads `latest_run`, shows a stale badge if any `v_regimes.stale` is true or `as_of` is older than 36h).
   - INR formatter with Indian grouping (`Intl.NumberFormat('en-IN')`).
3. **Pages.** Server Components querying views and tables:
   - **Brief:** `v_brief` grouped by section, severity counts, standing orders (constant in `lib/desk.ts`), and a date picker over `compute_runs` (P1).
   - **Markets:** `v_regimes`, breadth computed from `v_snapshots`, and a benchmark chart from `prices_daily` (last 260 rows) with the 200-day SMA computed client-side.
   - **Movers:** `v_snapshots` with market and horizon filters held in URL search params (shareable state); tables, plus a Recharts horizontal bar chart.
   - **Setups:** `v_setups` split by status; `setup_edge` for the latest `as_of`; a ticker chart (close / EMA20 / EMA50 / SMA200 + RSI) computed client-side from `prices_daily`.
   - **Funds:** `v_mf_metrics` (sortable table, category filter), NAV movers, a rebased comparison chart (`mf_nav`, up to 5 codes), and `nfos` where `last_seen = max(last_seen)`.
   - **System:** latest `job_runs` per job, data freshness per market, `db_size_bytes()` vs 500 MB with warnings at 70% / 85%, and a link to the GitHub Actions page.
4. **Labels.** A single `lib/labels.ts` map turns column keys into plain labels (R20).

**Done when:** every page renders real data on a phone in under 2s; Lighthouse mobile performance ≥ 85; no service key is reachable from the browser (`next build` output grep).

---

## Phase 6 — Web app: edits (Claude Code, ~2 sessions)

All writes go through Server Actions with zod validation, using the user-session client (RLS enforced).

1. **Portfolio (R21–R23):**
   - holdings table with inline add/edit/delete;
   - an allocation view from the latest `allocation` (bars: weight vs target with band edges);
   - LRS ledger CRUD with FY totals from `v_lrs_fy`.
2. **Settings (R33–R35):**
   - typed forms per settings key (zod schemas mirroring the YAML structure) and a "show JSON" toggle;
   - watchlist manager (`instruments` CRUD + `markets` source selector);
   - a backtest-invalidated banner when `setups`, `exits` or `regime` change.
3. **Swing book (R25–R28):**
   - proposals list with Approve / Skip (+ reason);
   - "Record fill" creates a `swing_positions` row (entry, qty, stop and target prefilled from the proposal);
   - open positions with Close (exit price/date/reason) — on close, compute `pnl_inr` and `r_multiple` in the Server Action, using `costs.py` rules ported to `lib/costs.ts`;
   - a closed-trades table.
4. **Run now (R12, P1):** a Server Action that calls `POST /repos/{owner}/{repo}/actions/workflows/jobs.yml/dispatches` with `GITHUB_DISPATCH_TOKEN`.

**Done when:** everything in PRD acceptance #5 works on a phone, and the next scheduled compute reflects the edits.

---

## Phase 7 — Hardening and handover (Claude Code, ~1 session)

1. `docs/RUNBOOK.md` covering:
   - how to re-run a job;
   - how to restore from a backup artifact;
   - how to rotate keys;
   - what to do if Yahoo or NSE blocks the runners (run `jobs refresh_prices` from the laptop).
2. Fallback trigger: a Vercel cron (`vercel.json`, daily 02:30 UTC) hitting `/api/cron/check`. If the latest `job_runs` for `refresh_prices` is older than 26h, it dispatches the workflow. Protect it with the `CRON_SECRET` header.
3. Prune scheduled nightly after `refresh_mf`.
4. Verify the PRD §11 acceptance criteria. Run 7 days unattended and record the results in the RUNBOOK.

---

## Phase 8 — Agents and live data (approved plan, 2026-11-22; one PR per step)

- [x] **8.1 Agent tests and intent bench.** vitest for `web/lib/agent/*`, and a 40-case bench (`npm run bench:intents`) scoring rules vs Bedrock.
- [ ] **8.2 Quant tools in the worker, plus `agent_runs`.** Port `stress_window`, `correlation_matrix`, `portfolio_metrics` and `data_quality_check`. Persist ledgers (migration 0005, 30-day retention) and add a replay-hash check.
- [ ] **8.3 Funds tools, intents and governance.** Tools: `rolling_returns`, `tri_compare`, `overlap`, `ter_drag`, `tax_on_redeem`. Intents: `evaluate_fund`, `compare_funds`, `sip_plan`, `rebalance_funds`, `tax_harvest`. Add a funds sub-profile.
- [ ] **8.4 Live price bridge.**
  - [x] `worker/swingt/live.py`:
    - Upstox v3 LTP polling for India during NSE hours;
    - Finnhub WebSocket for the US;
    - Binance WebSocket for crypto;
    - a throttle (changed price at most every 30 s, heartbeat every 120 s).
  - [x] Migration `0004_quotes_live.sql`, with RLS, the Realtime publication and `supabase/tests/rls.test.sql`.
  - [x] Web: `components/live/LiveQuotes.tsx` (Realtime subscription, live price cells, header feed pill).
  - [x] Apply 0004 to the live DB and run advisors (applied 2026-11-23 with owner approval; no new advisor findings).
  - [x] Upstox read-only Analytics Token (`UPSTOX_ANALYTICS_TOKEN`, 1 year) instead of the daily OAuth token; the bridge loads `worker/.env` (names only in logs).
  - [x] Owner set the token and service key in `worker/.env` (2026-11-26). Dry run: 51/52 India symbols mapped and priced. One write round: 51 rows in `quotes_live`, read by production in LIVE mode (header pill shows 51 symbols).
  - [x] Run the bridge during NSE hours and confirm prices update within 30 s without a reload (2026-12-07 14:12 IST: 250 rows, production showed 51 live symbols and BEL.NS changed on screen without a reload).
  - Follow-ups:
    - `TATAMOTORS.NS` has no Upstox match (the company split into two listings); update the universe.
    - [x] Daily data loaded (2026-12-07): `SUPABASE_SERVICE_ROLE_KEY` added as an Actions secret, `SUPABASE_URL` re-set without a BOM, Supabase restored from a free-tier pause. First run of seed, backfill and compute: 79 instruments, 23,846 daily prices, 74 snapshots. LIVE pages show real data.
    - [x] Watchlist matches `RELIANCE` and `RELIANCE.NS` as one symbol (PR #7).
    - Add `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` Actions secrets so job failures alert (they failed silently while the secrets were broken, and Supabase paused).
    - Binance (crypto) is blocked on the corporate network; run crypto from a home network or a VM.
    - Set Vercel variables from Bash `printf` (or by hand), never PowerShell `Set-Content`, which adds a BOM.
  - Done when: `quotes_live` row count equals the subscribed symbols, and the watchlist updates without a reload.
- [ ] **8.5 Enrichment agent.** SEC EDGAR, NSE announcements and AMC factsheets, with source cards and A/B/C confidence.
- [x] **8.6 Watchlist check in the assistant ("what changed").** Owner asked 2026-12-07. The idea comes from the Bigdata.com `bigdata-watchlist` skill; that plugin is proprietary, so no text or code is copied, only the method, rebuilt here. It uses persisted swingT data only: no news, targets or sentiment, and no market calls.
  - Ask: "What changed on my watchlist?", "check my watchlist this week". New intent `watchlist_check` in the rules parser and the Bedrock prompt.
  - Which symbols:
    - the browser watchlist, which the agent panel now sends with every request (`pageContext.watchlist`, zod-validated, at most 25);
    - else tickers named in the message;
    - else a prompt to add symbols.

    Symbols resolve through `lib/symbols.ts`, so `RELIANCE` and `RELIANCE.NS` both work.
  - Window: today, meaning the last two sessions (default); "this week" = 5 sessions; "this month" = 21. The same dates are used for the stock and its home index.
  - Home index: IN `^NSEI`, US `^GSPC`, UK `^FTSE`, JP `^N225`. Crypto and metals have no index; their raw move is shown and the card says so.
  - New quant tool `move_vs_index@1` (in `quant.ts`), one evidence entry per name. It computes:
    - the name's return and the index return over the window, on common dates;
    - excess return, meaning the name's return minus the index return;
    - typical move: the standard deviation of daily excess returns over the last 60 common sessions, scaled by the square root of the window length;
    - threshold: twice the typical move or 10%, whichever is smaller.
  - Flags, each with its evidence:
    - excess move beyond its own threshold;
    - the largest move in the list (either direction);
    - crossed its 200-day average in the window;
    - RSI(14) crossed 70 or 30 in the window.

    Quiet names share one line.
  - Output:
    - a `watchlist` card, flagged names first, with these columns: symbol, move, index move, excess, typical move, flags;
    - one fact per flagged name, built from the ledger;
    - one synthesis line ("3 of 8 flagged; largest move TCS.NS");
    - follow-ups such as "Analyze <flagged name>".

    No BUY/SELL labels, no stance words and no predictions in this intent (guardrails 7 and 10). Governance runs only the scope checks; there is no profile verdict.
  - Data:
    - new `repo.history(tickers, days)`: one batched `prices_daily` read with an `in` filter, so a short Vercel read (guardrail 5);
    - `repo.indexBars` reads `prices_daily` in LIVE (today it returns nothing, so the assistant's market-regime step is empty in LIVE; this fixes that too);
    - DEMO uses the mock bars.
  - Guardrail 4: computed on request from persisted prices, like the existing `compute_metrics`. Moving it to the worker belongs to 8.2.
  - Tests:
    - vitest for `move_vs_index` (date alignment, threshold, flags, no-index markets) and for intent parsing;
    - an e2e spec tagged `@watchcheck` (DEMO) that asks the question and expects the card, flagged rows first and no stance words;
    - a `features.json` entry.
  - Out of scope: news, earnings dates and analyst targets (no licensed source); intraday live quotes (later: use `quotes_live` when fresher than the last close); saving the watchlist on the server.
  - Built as planned with one change: history is read per symbol in parallel (up to 25 short reads), because Supabase returns at most 1,000 rows per request.
  - Done when the assistant answers "What changed on my watchlist?" in DEMO and LIVE with one row per saved symbol, every figure is in the evidence card, and the gates and e2e pass.
- Follow-ups:
  - TradingView Lightweight Charts on the stock page, fed from `prices_daily` + `quotes_live`;
  - move the profile to `settings`;
  - `as_of` on repo reads;
  - an always-on host for the bridge (free VM) once it proves useful.

## Phase 9 — Engineering practice (one PR per step)

- [x] **9.1 Demo walkthrough fixes** (PR #3): axis units, demo data consistency, live price on the stock page, broker and paper-loop copy, watchlist input.
- [x] **9.2 Test lane and versioning** (PR #4):
  - Playwright e2e suite in DEMO mode with a feature registry and tags, and an affected-tests selector with a smoke lane.
  - A guardrail lane, and a Playwright MCP config for checks during a change.
  - `CHANGELOG.md`, one product version, the release check, and a PR template.
  - CI runs the full suite on PRs.
  - Done when: CI shows `e2e` green on the PR, and `npm run check:release` passes.
- [x] **9.3 First tagged release `v0.5.0`** (2026-11-23, owner approved): versions bumped, changelog dated, released through a release PR, smoke lane run against production, and `v0.5.0` tagged on the merge commit.
- Follow-ups:
  - `npm audit` reports existing advisories in `sharp` (via Next) and `tinypool` (via vitest): patch them in their own PR.
  - Add LIVE-mode e2e once a Supabase branch or seed DB exists for tests.
  - Overview equity curve starts at ₹10 lakh while the demo portfolio is ₹5.8 lakh; align the demo data.
  - KPI values truncate at narrow widths ("₹5,8…").
  - System page shows worker job names (`refresh_prices`), which is borderline for guardrail 9; map them to plain labels.

---

## Phase 10 — UX audit fixes (planned 2026-12-08; one PR per step)

Source: the UX audit of production v0.6.0 on 2026-12-08 (private artifact "swingT UX Audit"). It used Nielsen heuristics, a layout pass and a UX-writing pass, and has 16 findings. This phase covers the top five; findings 6, 8–16 are follow-ups at the end. Steps 10.4 and 10.5 change wording near guardrails 7 and 10, so the owner approved this plan before work started (2026-12-08).

Patterns found in `web/` (these decide how each step is built):
- Explanations use the native `title` attribute: 66 uses in 20 files. There is no tooltip component and no `<abbr>`.
- No dialog or sheet exists. The only overlay is the agent panel, full screen below `lg`.
- Empty states use the shared `Empty` (14 files) and the generic `LIVE_EMPTY` text (9 files).
- Metric cards use the shared `Kpi` (7 pages).
- Colours come only from the CSS variables in `globals.css`. Text sizes in use are 10, 11, 12 and 13 px, with no type scale. There is no DESIGN.md, so any new value is provisional.

- [x] **10.1 Phones reach every page** (PR #10) (audit F1, severity 4).
  - Seen: at 375 px the bottom bar shows 5 pages (`MOBILE` in `AppShell.tsx`) and there is no menu. Briefing, Watchlist, Research, Picks, Swing Leaders, Paper Loop, Trade and System cannot be reached.
  - Build:
    - the bottom bar keeps Overview, Watchlist, Signals and Portfolio, plus a fifth item, **More**;
    - More opens a `/more` page that lists every `NAV` item in its three groups, written with the existing `Panel` and nav-link styles;
    - `NAV` moves to one exported list, so the sidebar, bottom bar and `/more` can't drift.

    A slide-up sheet would need a new dialog component, so it is not the default (question Q2).
  - Tests: a new e2e spec tagged `@shell` at 375 × 812 opens `/more` and follows every `NAV` link (`// Regression (PR #n)`). The smoke lane still opens every page.
  - Done when every page is two taps or fewer from any page on a phone.

- [x] **10.2 One meaning per number** (PR #11) (audit F2 and F3, severity 3).
  - Seen:
    - The pending-signal counts differ by page. Overview shows 26 pending. Signals shows "Signals today 3 · 38 active" and a list of 26. Briefing shows "22 BUY and 16 SELL labels".
    - Win rate appears three times, over three different sets of trades: all closed trades in the Journal, closed trades over 30 days on Signals, and closed paper trades in Paper Loop.
    - In DEMO, the equity curves start at ₹10 lakh (`mock.equityCurve(start = 1_000_000)`) while the portfolio is worth ₹5.83 lakh.
    - One trade date differs by a day between Overview and Journal. Mock trade dates are built with `toISOString().slice(0, 10)`, which is UTC.
  - Build:
    - Signals cards become **Pending** (the same count and filter as Overview), **New today** and **All signals**.
    - Briefing says "score labels" and links to Picks, so labels are not confused with signals.
    - Every win rate names what it counts, for example "31% · your closed trades, last 30 days".
    - The demo equity curve ends at the portfolio's value.
    - Trade's default capital shows as "Planning capital".
    - Mock dates use the IST helpers in `lib/dates.ts`.
  - Tests:
    - vitest: mock trade dates are IST dates, and the demo equity curve ends at the portfolio total;
    - e2e regression: the date of the first trade on Overview's Recent trades matches the Journal log, and Overview's pending count matches the Signals Pending card.
    - This touches `lib/mock/`, so the full suite runs.

- [x] **10.3 Empty states instead of zeros in LIVE** (PR #12; Portfolio's copy changed from the plan because logged trades don't create positions in LIVE: it says tracking isn't connected and links to the Journal; Paper Loop's hard-coded "Day 18 / 30" also removed) (audit F4, severity 3).
  - Seen: with no trades, LIVE Overview shows "₹0 · 0 holdings" and Journal shows "Win rate 0.0% · Profit factor 0.00". Portfolio shows the generic `LIVE_EMPTY` text, which tells the owner to "run the worker jobs".
  - Build:
    - `Kpi` shows "—" with a short reason when its value is unknown, never 0.
    - `Empty` gains an optional action link.
    - Each page gets its own sentence and one action in place of `LIVE_EMPTY`:
      - Portfolio: "No open positions yet. Log a trade you placed to track it here." with **Log trade**;
      - Journal: "No closed trades yet. Statistics start with your first logged trade.";
      - Signals: "No signals yet. They appear after the evening data run.";
      - Paper Loop and Picks: the same pattern.
    - `LIVE_EMPTY` stays only where no page-specific text fits.
  - Tests: vitest for the "no data versus zero" helper. e2e can't cover LIVE yet (the LIVE-mode e2e follow-up in 8.4 still stands), so the copy is checked by reading the page.

- [x] **10.4 The position sizer reads as a calculator** (PR #13) (audit F5, severity 3; guardrails 7 and 10).
  - Seen:
    - a full-width green BUY and red SELL toggle that looks like order buttons;
    - the result is labelled "Max safe quantity";
    - a stop on the wrong side only repeats the general hint;
    - the placeholders 1450.00 and 1390.00 look like entered values;
    - there is no next step after a result.
  - Build:
    - a neutral **Long / Short** segmented control, written like the DEMO/LIVE toggle, with `aria-pressed`;
    - **"Max quantity at your limits"** in place of the old label;
    - an inline error under Stop-loss: "For a long trade, the stop must be below the entry (1,450)." and its Short mirror;
    - placeholders become "e.g. 1450";
    - after a result, **Log this trade** (Journal) and **Copy order details** (clipboard: symbol, side, qty, entry, stop, target), with the existing note that swingT places no orders.
  - Tests: e2e regression under `@trade` for the wrong-side error and the renamed result. The guardrail lane still passes, with no order wording.

- [x] **10.5 Trading terms explained where they appear** (PR #14) (audit F7, severity 2).
  - Seen: R, R:R, R-multiple, LTP, BTST, RSI (14), 52W, Vol × avg, RS vs index, trend template, heat, "conf.", "Longterm", and the header chips "PAPER" and "AUTO: OFF" appear without explanation.
  - Build:
    - add `lib/glossary.ts` with one plain definition per term, next to `labels.ts`;
    - show each definition at the term with the project's existing `title` pattern, marked with a dotted underline, through one small helper so every page reads the same text;
    - spell out "confidence", "Long-term" and "Last price";
    - the header chips become **Paper loop: off** and **Prices: simulated**.

    Native `title` does not open on touch or keyboard focus (question Q3).
  - Tests: vitest that every glossary key has a definition and is used. The guardrail lane checks that no internal field names are on screen.

Owner decisions (2026-12-08):
- Q1: plan approved as written, including the 10.4 wording near guardrails 7 and 10.
- Q2: phones get a `/more` page; no slide-up sheet and no new dialog component.
- Q3: glossary terms use the existing native `title` pattern, hover only. A Term component that opens on tap is a possible later follow-up.

Follow-ups from the audit, not in this phase (planned as Phase 11):
- F6: say how Screener, Signals, Picks and Swing Leaders differ; match page titles to nav labels; a back link that returns to the previous page.
- F8: visible labels on Screener filters; name the Signals filter groups; aria-labels for icon buttons (12 on Research).
- F9: raise the text floor from 10–11 px to 12 px (needs a type scale or DESIGN.md first).
- F10: values on sector bars; a colour-blind-safe option for the heatmap.
- F11: one date format and one money format.
- F12: tables on the page scroll; paper positions at full width.
- F13: chart legends and axis titles.
- F14: a helpful 404 and per-page tab titles.
- F15: phone KPI truncation (already listed in 9.x follow-ups).
- F16: small copy slips (acronym casing, parallel titles, System job names).

## Phase 11 — Remaining UX audit findings (planned 2026-12-09; one PR per step)

Source: the same UX audit (findings F6 and F8–F16; F1–F5 and F7 shipped in Phase 10 and v0.7.0). None of these steps touches guardrails 1–8. Step 11.7 changes System wording near guardrail 9 (internal names on screen).

Patterns found in `web/` on 2026-12-09 (these decide how each step is built):
- **Page titles** come from the shared `PageHeader` (`kit.tsx`, an `h1` plus an optional `sub` line) on all 16 pages. Two titles differ from their nav labels: "Paper Trade Loop" and "Trade Journal". Briefing has two titles ("Briefing" when empty, "Morning briefing" otherwise).
- **Browser tab titles:** only `app/layout.tsx` sets one ("swingT"). No page exports `metadata` or `generateMetadata`.
- **404:** `stock/[ticker]` calls `notFound()`, and there is no `not-found.tsx`, so Next's default page shows.
- **Back link:** one, hard-coded on the stock page, "← Screener".
- **Form controls:** 3 `<select>` (Screener 1, Journal 2) and 3 `<label>` (Journal 1, Trade 2). Of 37 `<button>` elements, 6 carry an `aria-label`.
- **Text sizes:** 4 × 9 px, 50 × 10 px, 70 × 11 px and 25 × 13 px written as literals. `globals.css` sets the base at 14 px, `.tbl` at 13 px, table headers at 11 px uppercase and `.btn` at 12 px. There is no type scale and no DESIGN.md.
- **Formatting:**
  - `lib/format.ts` has `num`, `pct`, `money`, `big` and `istDateTime`, but no date-only helper.
  - 4 chart files format dates with their own `toLocaleDateString`, and Briefing builds its own long date.
  - `format.ts` is shared code, so a change to it runs the full e2e suite.
- **Inner scroll:** `StockTable` (`max-h-[70vh]`) and the Journal log (`max-h-[520px]`) scroll inside their cards. `main` is the scroll container, so a sticky header works inside it.
- **Charts:** Recharts, in `components/charts/Charts.tsx`, `PriceChart.tsx` and the Journal client.

- [x] **11.1 Wayfinding** (PR #16) (audit F6 and F14, severity 2 and 1).
  - Build:
    - Every list page gets a `sub` line saying what makes it different, for example:
      - Screener: "Every stock in the universe, filtered and ranked by score."
      - Signals: "Entries the rules found, with stop and target, pending until filled or expired."
      - Picks: "The ten highest-scored BUY labels today."
      - Swing Leaders: "Stocks leading their index over 1–3 months."
      - Watchlist: "Stocks you saved."
    - Page titles match the nav labels: "Paper Loop", "Journal", and one Briefing title. The `/swing-picks` route stays, so links don't break.
    - Each page exports `metadata` with a title such as "Signals · swingT". The stock page uses `generateMetadata` to give "RELIANCE · swingT".
    - The stock page's back link returns to the page you came from. Links into the stock page add `?from=watchlist` (or screener, picks and so on), and the link reads "← Watchlist". With no `from`, it stays "← Screener". This keeps the page a Server Component, with no `router.back()` (question Q1).
    - Add `app/not-found.tsx` and a stock-specific `stock/[ticker]/not-found.tsx`: "We couldn't find that symbol. Check it or search the screener." with an **Open screener** action, built from the existing `Empty` and its action link.
  - Tests:
    - `@smoke`: the unknown-symbol test checks the new text and the link.
    - `@shell`: every nav page's `<title>` contains its nav label.
    - `@stock`: arriving from Watchlist shows "← Watchlist".

- [x] **11.2 Every control has a name** (PR #17) (audit F8, severity 2).
  - Build:
    - Screener's filters get visible labels (Market, Sector, Signal, Setup), using the Journal and Trade `<label>` pattern.
    - Each Signals button group gets a visible name ("Horizon", "Side", "Status"), and the group gets `role="group"` with an `aria-label`, as the Trade direction switch has.
    - Every icon-only button gets an `aria-label` that says what it does: "Ask about RELIANCE", "Remove RELIANCE from watchlist", and Research's 12 buttons.
    - Paper Loop's schedule chips become a plain list (time · step), so they no longer look clickable.
  - Tests: a `@guardrail` e2e that opens every page and fails if any `button` or `select` has no accessible name, using Playwright's role queries and no new dependency.

- [x] **11.3 One date format, one money format** (PR #20) (audit F11, severity 2).
  - Build:
    - Add to `lib/format.ts`:
      - `dateShort` (8 Dec 2026), for tables and chart tooltips;
      - `dateHeading` (Tue, 8 Dec), for headings and the Briefing subtitle;
      - `dateTick` (08 Dec), for chart axes.

      All three are in IST. The 6 local `toLocaleDateString` calls are replaced.
    - `big` writes market cap as "₹13.26 lakh Cr".
    - Stops, targets and every price keep their currency symbol.
    - Portfolio's "values in ₹" note is removed: rows show their own currency.
    - Briefing's LRS line shows both units ("₹6.2 lakh of ₹2.2 crore · USD 250,000").
    - The Journal calendar's "-2.4k" becomes "−₹2.4k".
  - Tests: vitest for the three date helpers (IST boundary at 18:30 UTC) and `big` in lakh crore. This touches `lib/format.ts`, so the full suite runs.

- [x] **11.4 Tables and charts** (PR #21) (audit F12 and F13, severity 2).
  - Build:
    - `StockTable` and the Journal log drop their inner `max-h`, so the page scrolls, and their header row becomes `sticky top-0`.
    - Paper Loop's open positions take the full width, with Last check visible. The verdict shows once ("Hold").
    - The Overview equity chart labels its lines in place ("Portfolio", "Nifty 50") and sizes to its card, so there is no empty band.
    - The Journal's Cumulative R chart gets the axis title "R, cumulative".
  - Tests:
    - `@screener`: the page, not the card, scrolls (the card has no `overflow` scroll).
    - `@overview`: the chart shows the "Portfolio" and "Nifty 50" labels.
    - `@paper`: the verdict text shows once per row.

- [x] **11.5 Colour is never the only signal** (PR #25) (audit F10, severity 2).
  - Build:
    - Sector bars print their value.
    - Every change keeps its sign (`pct` already signs; check the callers that pass `signed = false`).
    - Stop and target cells carry a word or icon label where only colour marks them now.
    - A colour-blind-safe pair (blue/orange) replaces red/green for up and down, as a header setting kept in a cookie like `swingt_mode` (question Q2).
  - Tests: `@research`: the sector bars show values. Vitest for the palette switch.

- [x] **11.6 Type floor and phone figures** (PR #26) (audit F9 and F15, severity 2 and 1). This needs a type scale first, so a short `DESIGN.md` comes before any size change (question Q3).
  - Build:
    - `DESIGN.md` names 4 text sizes and puts them in `@theme` (proposed: 12 caption, 13 body-small, 14 body, 20 title). The 9, 10 and 11 px literals move to the 12 px caption size. Table headers become 12 px sentence case, no longer 11 px uppercase.
    - Icon buttons reach at least 32 px.
    - KPI values shrink with `clamp()` and use the compact lakh form below `sm`, so "₹5…" never truncates at 375 px.
  - Tests:
    - `@shell` at 375 × 812: the Portfolio KPI value isn't clipped (scrollWidth ≤ clientWidth).
    - A `@guardrail` check that no rendered text is under 12 px on Overview.
    - The change touches `kit.tsx` and `globals.css`, so the full suite runs.

- [x] **11.7 Copy slips** (PR #18) (audit F16 and the audit's copy table, severity 1).
  - Build:
    - Demo business summaries keep acronyms in capitals ("IT services").
    - Briefing: "Weakest SELL labels" is parallel with "Strongest BUY labels".
    - Picks: "Size" becomes "Size position". Research: "Run" becomes "Run deep dive".
    - System: job names map through `labels.ts` ("Refresh prices", not `refresh_prices`), and the agent status reads "Built-in rules · Bedrock not connected".
  - Tests: the `@guardrail` lane gains `refresh_prices` and the other job names in its internal-name list. `@system` checks the new status text.

Suggested order: 11.1, 11.2, 11.7 (small, no shared code), then 11.3 and 11.4, then 11.5 and 11.6 once Q2 and Q3 are answered.

Owner decisions (2026-12-09):
- Q1: the back link uses `?from=` on links into the stock page.
- Q2: the colour-blind-safe palette is a header setting, kept in a cookie; values and signs show everywhere regardless.
- Q3: write a short `DESIGN.md` with the 4-size type scale (12 / 13 / 14 / 20) in `@theme`, with a 12 px floor.

## Phase 12 — Owner requests (one PR per step)

- [x] **12.1 Draw reference lines on a stock's chart** (owner request 2026-12-09, PR #19).
  - Where: the price chart on the stock page, which the Screener, Signals and other lists open. The Screener table itself has no chart.
  - Build:
    - Draw tools above the chart: Horizontal line (click to place at a price), Vertical line (at a session), Trend line (click two points). Esc cancels.
    - Lines can be dragged: horizontal up and down, vertical sideways, a trend line as a whole or by either end. Dates snap to trading days. Arrow keys nudge a focused line.
    - A list under the chart edits each line's exact price or date, a note ("Support") and a colour, or deletes it.
    - Drawn in a Recharts z-index layer above the chart's own reference lines, so they never swallow clicks.
    - Saved per symbol (the same list for TCS and TCS.NS) in this browser, through `lib/drawings.ts`, which drops malformed saved data.
  - Not yet: saving in the database so lines follow the owner across devices. It needs the app's first database-write path, which the Journal's open-trade fix needs too, so both are planned together (12.2).
  - Tests: vitest for `lib/drawings.ts`; e2e `@drawings` places, notes, reloads, drags and deletes lines, draws vertical and trend lines, and keeps lines per symbol.

- [x] **12.2a Passcode sign-in** (owner request 2026-12-10, PR #22).
  - Why: production runs with `AUTH_DISABLED=1`, so nothing can be saved to the owner's database rows (RLS needs a signed-in owner). The owner asked for a passcode instead of an email code each time.
  - Build:
    - `/login` asks for email and passcode (Supabase email-and-password sign-in, sign-ups still off), with "Email me a one-time code instead" as the fallback.
    - The System page shows sign-in status, **Set passcode** (8 to 72 characters, entered twice) and **Sign out**.
    - The passcode goes straight to Supabase Auth; swingT never stores or logs it.
    - Error messages never say whether the email or the passcode was wrong.
  - Owner steps after merge:
    1. Sign in once with the email code.
    2. Set a passcode on System.
    3. Remove `AUTH_DISABLED` in Vercel and redeploy, which restores the owner gate (guardrail 3).
  - Tests: vitest for the passcode rules and messages; e2e `@signin` for the forms and the signed-out state. The sign-in itself is checked by hand on production.

- [x] **12.2b Log open trades and keep them in the database** (PR #23; found 2026-12-09; migration 0005 approved 2026-12-10).
  - Seen: the Journal's Add silently does nothing without an exit price, so an open trade can't be logged. Logged trades live in one browser only. Nothing tracks open positions, though PRD R26–R27 ask for it and `swing_positions` (owner-write RLS) exists unused.
  - Build: migration `0005` makes `target` optional and adds side, notes, tags and `created_at`. Server Actions (zod, owner-checked) log, close and delete trades in LIVE; DEMO keeps browser storage. The Journal shows open and closed trades, and Portfolio shows open positions in LIVE.
  - Done as built:
    - `lib/journal.ts` holds the shared rules: zod schema, plain-language problems, R and P&L, and row mapping. The form uses them, and so do the Server Actions in `app/journal/actions.ts`.
    - Server Actions: `logTrade`, `closeTrade` and `deleteTrade`. Each validates with zod, requires `getOwner()`, and writes through the owner's session (RLS applies; no service role).
    - US trades store rupee P&L at the latest `USDINR=X` close.
    - Indian symbols are saved with `.NS`.
    - Journal: an Open trades panel (last price, P&L, distance to stop, days, Close and Delete), and errors that are stated, never silent. Signed out in LIVE, trades stay in the browser and the page says so. Signed in, browser-kept trades can be moved to the account.
    - Portfolio in LIVE lists open trades at the latest close.
    - pgTAP: anon can't read trades, a non-owner sees none and can't insert, a closed trade needs its exit, and side is LONG or SHORT.

## Roadmap Phases 13–16 — ideas from the TradeOS, LSEG and earnings-research plugins (approved 2026-12-09)

Source: a review of the `tradeos:analyze`, `lseg` (swap curve, macro rates, FX carry, option volatility) and `earnings-reviewer` / `equity-research` (morning note, earnings preview and recap, catalysts) skills. Those plugins run on paid data and serve derivatives desks. swingT takes **what they show and how they reason**, rebuilt on free data inside the guardrails:
- the worker computes and stores every number (guardrail 4);
- no derivatives, curve trades or leverage (guardrail 7);
- no price targets or predictions (guardrail 10);
- free sources only (guardrail 5).

Order: finish Phase 11, then 12.2 (open trades in `swing_positions`), then 12.3. Phases 13 to 16 follow, one PR per step.

- [x] **12.3 Chart lines in the database** (PR #27). Saved checks move to 14.3 with their alerts.
  - Migration `0006_chart_drawings` adds one row per symbol, holding that symbol's lines as a JSON list of at most 50. It has a symbol-format check, RLS `owner_all` (`is_owner()`), revokes all from anon, and has pgTAP tests.
  - Server Action `saveChartLines` (`app/stock/[ticker]/actions.ts`): zod-validates the symbol and the list, requires `getOwner()`, writes with the owner's session (upsert, or delete when empty).
  - Stock page: in LIVE when signed in, lines load from and save to the account (saving 0.7 s after the last change, so a drag is one write), with "Saving…" / "Saved to your account" / error status. Otherwise the browser keeps them as before, and the list says where they're kept. Lines saved in the browser can be moved to the account with one click.

- [x] **12.4 Paper trades that are saved and can be exited** (owner request 2026-12-22, PR #44).
  - Seen: "Paper buy" only relabelled the button. No position was created, nothing survived a reload, and there was no exit.
  - Migration `0011_paper_trades`: a separate table, so paper results never mix with `swing_positions`. RLS `owner_all` (`is_owner()`), all revoked from anon, one open trade per symbol, and an exit needs its price, time and rupee rate together. pgTAP tests are in `rls.test.sql`.
  - `lib/paper.ts` holds the rules (zod, sizing from the Trade limits, status against stop and target, results). The form and the Server Actions in `app/paper-trades/actions.ts` (`openPaper`, `exitPaper`, `deletePaper`, `movePaper`) both use them; the actions require `getOwner()` and write through the owner's session.
  - Storage: the account when signed in on LIVE; otherwise this browser, with DEMO and LIVE kept apart.
  - Not included: automatic exits at the stop or target. The status says a level was reached and the owner exits.
  - Tests: vitest `lib/paper.test.ts`; e2e `paper-trades.spec.ts`. Saving to the account needs a signed-in session, so it is checked by hand after the owner signs in.

### Phase 13 — Chart intelligence (from TradeOS)
- [ ] **13.1 Indicator toggles** on the stock chart: Bollinger, ATR bands, SuperTrend, pivots and Z-score. Computed in the browser from the stored bars the chart already receives, so there are no market calls.
- [ ] **13.2 Fibonacci tool and automatic support and resistance.** Fibonacci reuses the drawing tools. A worker job `levels` stores swing-pivot levels per symbol, and they show as lines you can keep.
- [ ] **13.3 Weekly and monthly views and a "chart read" card**: trend state, nearest levels, momentum and volatility regime, each backed by evidence.
- [ ] **13.4 New rule setups**: squeeze, breakout-retest, RSI divergence and range mean-reversion. Each has a stop, and its measured edge shows on Signals. Trading logic is frozen, so this needs the owner's explicit request (guardrail 6).

### Phase 14 — Relative strength and alerts (from TradeOS)
- [ ] **14.1 Ratio chart** of each stock against its home index, on the stock page.
- [ ] **14.2 Relative-strength ranking**, 0 to 100 on trend, momentum and volatility of the ratio, for the universe or the watchlist.
- [ ] **14.3 Saved checks with Telegram alerts**, for example "close above my line", "RSI leaves 30" or "within 1% of stop". The daily job checks them, and the live bridge does so intraday. Needs the Telegram secrets.

### Phase 15 — Catalysts and earnings (from earnings-reviewer and equity-research)
- [ ] **15.1 Catalyst feed**: a worker job `catalysts` stores NSE announcements and board-meeting dates, and SEC filings for US names, each with its source link.
- [ ] **15.2 Earnings calendar** on the stock page, Watchlist and Portfolio, with a "results inside your holding window" risk flag on signals and open trades.
- [ ] **15.3 Post-results card**, comparing quarter on quarter and year on year (there are no paid consensus figures, and the card says so). The assistant's "what happened around this move" lists dated events and never claims they caused it.

### Phase 16 — Morning note and macro (from LSEG and earnings-reviewer)
- [ ] **16.1 Rates and macro panel**:
  - FRED US Treasuries and breakevens;
  - India 10y and the RBI repo rate;
  - USD/INR and crude;
  - 2s10s slope, real 10y and curve shape.

  These feed the regime line. A worker job `macro_rates` stores them.
- [ ] **16.2 Briefing as a morning note**:
  - a top line from the rules;
  - overnight markets;
  - your names' moves;
  - events today;
  - rule ideas, each with its invalidation.

  "Nothing material overnight" is a valid note.
- [ ] **16.3 Morning note on Telegram** at 08:30 IST.
- [ ] **16.4 Realised volatility per stock, and CSV/XLSX export** of the journal, positions and screener (PRD R24).

Budget: the new jobs add about 2 to 4 minutes a day of Actions time. Each new table gets retention in `public.prune`.

## Phase 17 — Interaction and motion (from the audit of 2026-12-10; one PR per step)

Source: the interaction and motion audit (private artifact "swingT interaction and motion audit"). It measured production:
- on-page controls: 2–15 ms;
- page changes: 0.31–0.47 s, with no feedback;
- LIVE pages: 1.0–1.4 s;
- DEMO→LIVE: 1.5 s, with no feedback.

The main cause: pages render at `iad1` (Washington, D.C.) while requests enter at `bom1` and Supabase is in `ap-south-1` (both Mumbai). The audit has 13 findings (I1–I13) and proposes motion tokens: 100/150/200/300 ms, `cubic-bezier(.2,0,0,1)`, off under reduced motion.

- [x] **17.1 Render in Mumbai and keep visited pages for 30 s** (I1, I4; PR #28).
  - `web/vercel.json` sets `regions: ["bom1"]` (Hobby allows one function region).
  - `next.config.ts` sets `experimental.staleTimes.dynamic: 30`. Writes already call `router.refresh()` or `revalidatePath`, and sign-in now refreshes too, so nothing stale shows after a change.
  - Done when: `x-vercel-id` reads `bom1::bom1`; first byte under 0.25 s in DEMO; LIVE pages roughly halve; revisits within 30 s make no request.
- [x] **17.2 Feedback within 100 ms on every page change** (I2, I5; PR #29).
  - `components/PageSkeleton.tsx`, re-exported as `loading.tsx` by each page folder. Not used by `/stock/[ticker]`: a loading boundary streams the page before `notFound()` can set a 404.
  - `AppShell` marks the clicked link current at once and shows a top progress bar after 150 ms, giving up after 15 s.
  - `app/error.tsx` has Try again and Open overview.
  - Reduced motion stops the skeleton pulse, the progress bar and the dot.
  - Follow-up: React hydration error #418 was seen once on `/system` in a full e2e run on this branch. It wasn't reproduced in 208 repeat runs. Found and fixed in 17.7.
- [x] **17.3 Pending and success states for server actions, Undo instead of confirm** (PR #30) (I3, I8, I9): `useTransition`, optimistic switches, "Saving…" / "Saved", a 5 s Undo toast, highlighting a new trade row, and the R result when a trade is closed.
- [ ] **17.4 Motion tokens, button states and reduced motion** (I6, I10, I11): `:active`, `:disabled` and `:focus-visible` styles; token durations; the agent panel slide and step fade.
- [ ] **17.5 Price tick flash** (I7): up or down tint fading over 600 ms, respecting the palette and reduced motion.
- [ ] **17.6 Chart line hover, selection, undo, and keyboard shortcuts** (I12, I13).
- [x] **17.7 Fix the intermittent hydration error #418** (the Briefing smoke flake; PR #40).
  - Seen about once in 900 production loads, on any page with a loading boundary.
  - Cause: React 19.2, bundled with Next.js 15.5, has a hydration bug.
    - The page under `AppShell`'s content `<div>` can't render until its client chunks load, including `app/error`, which comes from the CDN.
    - If one arrives after hydration has started, that `<div>` suspends and React retries it from inside itself, then reports a mismatch.
    - React 19.3 fixes the retry (`replaySuspendedUnitOfWork` resets the hydration cursor).
  - Fix: `AppShell` hands the page to a `PageSlot` function component, which React retries correctly.
    - The slot element is memoized on `children`.
    - A new element on every shell render reached the page's loading boundary before it hydrated, and React then re-rendered the page in the browser on 7 of 9 loads.
  - Tests: `e2e/hydration.spec.ts` (`@shell`) holds the `app/error` and page chunks until hydration has started.
    - Without the fix, 4–6 of its 8 runs hit #418 on every try.
    - With the fix, 64 of 64 passed.
  - Follow-ups:
    - Already on `main`: React sometimes drops the streamed server HTML and renders the page in the browser, with nothing logged. It happened on 7 of 45 loads of `/trade`, `/briefing` and `/overview` locally, and on 3 of 45 with this fix.
      - Likely cause: a context update (for example `LiveQuotes` `setNow`) reaching the page's loading boundary before it hydrates.
      - Check for it: keep the server's first `<h1>` connected after hydration. That check was dropped from this PR because `main` fails it too.
    - Upgrade to Next.js 16 / React 19.3, then remove `PageSlot`. Done in 17.8.

- [x] **17.8 Upgrade to Next.js 16 and React 19.3** (PR #41).
  - From Next.js 15.5.29 and React 19.1.0 (19.2 bundled) to Next.js 16.5.3 and React 19.3.1, pinned exactly. Next.js 16.5.3 bundles React 19.3.0 canary, which has the #418 fix.
  - Changes the upgrade guide requires here:
    - `middleware.ts` → `proxy.ts`, with the function renamed `proxy`. The owner gate is unchanged. It now runs on Node.js (proxy can't run on Edge).
      - Checked on a production build with auth on: pages redirect to `/login` (307), `/api/chat` and `/api/agent` return 401, `/login` and static files load.
    - Builds use Turbopack. There's no custom webpack config.
    - The ESLint config uses `eslint-config-next/core-web-vitals` and `/typescript` directly, without `FlatCompat`.
    - `next build` rewrote `tsconfig.json` (`jsx: react-jsx`, `.next/dev/types` included).
  - `PageSlot` and its memo are removed from `AppShell`, because React 19.3 fixes the bug they worked around.
  - `e2e/hydration.spec.ts` now reads the error page's and Briefing page's own chunks from the build's client reference manifest, because Turbopack chunk names carry no route. It fails if it held no chunk back, and it skips against an external server.
    - On this branch: 24 of 24 passed, with chunks held on every run.
    - Checked that it still catches the bug: on `main` built with Turbopack (Next.js 15.5, React 19.2) and `PageSlot` removed, 11 of 16 runs failed with #418.
  - `e2e/shell.spec.ts` "comes from the cache" now counts only navigation fetches. Next.js 16's router may prefetch a visible link again even when the page is cached. The revisit itself still makes no request (checked with a probe on both versions).
  - Gate: lint (0 errors, 18 warnings), typecheck, vitest 117 passed / 1 skipped, build, release check, no secrets in `.next/static`. Full e2e: 137 of 138 passed with Playwright's own server (the one failure is below); 130 passed and 8 skipped against a separate server, plus the hydration spec on its own.
  - Nothing else in the guide applies: no sync request APIs, `revalidateTag`, `next/image`, AMP, runtime config or `next lint`.
  - Follow-ups:
    - Migrate the 18 places flagged by the new React Hooks rules (`set-state-in-effect`, `immutability`, `purity`), then remove the warn override in `eslint.config.mjs`. Done in 17.9.
    - Prefetch requests roughly double: about 30 on Next.js 15 against about 55 on Next.js 16 for Screener → Signals → Screener (incremental prefetching). Each one is a short function call on Vercel. That is far inside Hobby limits for one user, but if it ever matters, turn off prefetch for the long lists of stock links.
    - Watch: "on a phone › every page opens from More" stalled on Picks ("Loading the page" for over 8 s) in 3 of 24 runs with 4 local workers and full tracing.
      - It did not stall with tracing off (24/24), under CI settings with 2 workers (24/24), in 648 navigations from a probe script, or on `main` (0/24).
      - The navigation response arrived; its stream didn't finish while the machine was overloaded. If CI shows it, fix or quarantine with `test.fixme`.
    - `npm audit` reports critical advisories in `tinypool`, a dev-only dependency of vitest 3.2.7. The fix needs vitest 5, a major upgrade; this step doesn't change it.

- [x] **17.9 Fix the React hooks lint warnings** (PR #42).
  - `lib/browser-store.ts`:
    - `useStored(key, fallback, codec)` reads localStorage through `useSyncExternalStore`. The server value is used while hydrating, the setter writes and notifies every reader (other tabs through the `storage` event), and a refused write still shows for the visit.
    - `useNow(ms)` is a shared clock that is 0 on the server.
    - `useBrowserValue` is for values read once.
    - Existing saved formats are kept (`"c"`/`"e"`, `"1"`/`"0"`, plain widths, JSON).
  - Sites:
    - `AppShell`: navigation, panel width (follows the drag, saved on release), paper loop and clock. A landed navigation clears the pending state during render, and the DEMO/LIVE switch derives its shown mode from the transition.
    - `ShellContext`: agent panel reopen.
    - `PaletteToggle`: reads `<html data-palette>`.
    - `LiveQuotes`: clock; the feed reads as "connecting" until hydrated.
    - `TradeClient`: guardrails, with older saves filled in with the defaults.
    - `JournalClient`: notes and browser trades. The draft is derived from the chosen day, the prefill comes from `page.tsx`'s search params, and the equity curve is a plain loop.
    - `PriceChart`: browser lines come from the store. Account lines are edited in state and saved 700 ms after the last edit, from a timer.
    - Signals page: 30-day window by IST date.
  - The warn override is removed; lint has 0 problems.
  - Tests:
    - vitest: 121 passed, including the new `lib/browser-store.test.ts`.
    - Full e2e: 138 of 138.
    - Browser checks on a production build:
      - navigation, paper loop, agent panel and width, palette, risk guardrails and journal note all survive a reload;
      - the "Log this trade" prefill is in the server HTML;
      - browser chart lines: listed, deleted, restored with Undo, and still there after a reload;
      - no console errors.
  - Not checked: saving chart lines to the account in LIVE (needs a signed-in session). The code path was reviewed, not run.

- [x] **17.10 The stock chart follows the live price** (PR #43).
  - `lib/live-bar.ts` (pure): `sessionDate` gives a quote's session in the exchange's timezone, and `mergeLiveBar` puts the price into the stored bars.
    - Same session as the last bar: its close moves, and its high and low widen.
    - Later session: a provisional bar is added from the prices seen since the app was opened. `quotes_live` has no open, high or low, so the readout shows the open as "—" and the candle is dashed (a short solid mark until its price has moved).
    - Stale quote, or one from an older session than the last bar: nothing changes.
  - `useLiveBars` builds on `useLivePrice`, so header and chart can't disagree. The first render has no clock or live value.
  - `feedLabel` replaces "Prices: idle" with "Prices stopped 14 days ago".
  - Missing NSE bars:
    - Both runs at about 20:00 UTC (16 and 21 Dec 2026, after midnight IST) got no NSE bar for that day; the runs at 16:33 and 17:00 UTC did.
    - On 22 Dec, Yahoo returned London's last bar with an open, high, low and volume but no close, after midnight in London. `_clean` drops bars without a close. The NSE response of 21 Dec wasn't kept, so the same cause there is very likely but not proven.
    - `fill_last_close` takes the final price from the same source, only if it was made on that bar's day. A bar whose high or low is over 10% beyond its open and close is left out: Yahoo's unfinished AZN.L bar had a high of 16,636 beside a close of 13,678.
    - `session_market`: `GOLDBEES.NS` and `SILVERBEES.NS` are filed under METALS and waited for the New York close. Yahoo no longer has their 18 Dec bar, so that day stays missing.
    - The refresh job reports `partial` with the markets that are behind.
  - Follow-ups:
    - The 16:30 IST run started at 01:30 IST on 22 Dec, because GitHub delays scheduled runs by hours. The bars arrive correctly now, but late.
    - Exchange holidays aren't known to the worker or to `sessionDate`, so a holiday shows a market as behind.
    - The price bridge has to run on the owner's PC for any live price to show.

- [x] **17.11 Stored prices survive a split or bonus issue** (PR #53). Migration `0016` applied and Trent's page checked on 2026-12-26.
  - Trent showed a 33% fall on 1 January 2026 that never happened. Yahoo adjusted its bonus issue of 4 June 2026 only part of the way back. The app therefore showed Trent 26.0% below its one-year high instead of 7.3%.
  - `finish_splits` corrects this when a split is recorded and one day moved by exactly its size. Splits smaller than 1.2 are left alone, because they can't be told apart from a normal day.
  - A new split now reloads the stock's whole stored history. Before, the daily job fetched about a week, so every older day would have stayed at the price before the split.
  - Rows without volume whose high equals their low are no longer stored for NSE symbols. Yahoo makes them up on market holidays.
  - Migration `0016_trent_prices` repairs the stored rows: 55 for Trent corrected, 53 made-up rows removed.
  - Checked: apart from Trent, the stored closes of 76 of 77 other symbols average the same as Yahoo's. The other one, NIFTYBEES, had one of the made-up rows. Currency pairs were not compared.

## Phase 18 — Movers & news, with a news analyst that forecasts, measures and learns (owner request 2026-12-11)

Goal: when swingT opens, the first panel answers two questions.
- **Movers → why:** what moved, and what news or filing is linked to it.
- **News → impact:** what's breaking, which stocks, sectors and connected names it touches, and which way the analyst expects them to move.

Then, as time passes, it checks whether each view was right, and learns from the misses.

Owner decisions (2026-12-11):
- The news analyst may forecast direction (guardrail 10 amendment in CLAUDE.md). Other modules keep the no-prediction rule.
- Sources: exchange filings (NSE and BSE announcements, SEC EDGAR), Finnhub news (the existing key), and Indian market news RSS. Each feed's terms are checked before it's switched on.
- Freshness: the local live bridge polls in market hours and stamps prices at publication; a daily Actions run catches up overnight.
- Coverage: whatever the news links to. That means the named companies, their industry and sector peers, and connected names through a themes map (crude oil → oil marketers, paints, aviation; rupee → IT and pharma exporters; rates → banks, NBFCs, realty), plus the index.

Design rules:
- The worker fetches, links, measures and scores (guardrail 4). Pages only read.
- The analyst runs in the worker or bridge, never on Vercel.
- The language model gives only a category and a direction. Every number is computed by code.
- Cost: the analyst is the one paid part, using the existing Claude API key. It runs on a small model set by `NEWS_MODEL`, with a daily cap on headlines and tokens. Actual cost is measured in the first week and reported on System.
- Storage: news, views and scores have retention in `public.prune` (60 days for raw headlines; scores kept as monthly aggregates), staying under 350 MB.

- [x] **18.1 News ingestion and linking (worker and bridge)** (PR #32).
  - Built: `worker/swingt/news.py` (parsers for Finnhub, SEC EDGAR submissions and RSS, a linker, price marks), `news_themes.yaml`, `jobs news` (daily Actions at 07:30 and 16:30 IST), `live.py --news-every`, and migration `0007_news`.
  - Source status (2026-12-11):
    - Finnhub waits for `FINNHUB_API_KEY` (not yet in `worker/.env` or Actions).
    - SEC EDGAR waits for `SEC_USER_AGENT` (contact required by the SEC's fair-access policy: at most 10 requests/s, a declared User-Agent).
    - The terms of Economic Times, Moneycontrol and Business Standard RSS, and of the NSE and BSE announcements, could not be read (blocked or timed out), so those sources stay off. The owner can check them in a browser and list allowed feeds under `news.rss`.
  - Follow-up: Indian coverage is thin until an Indian source is cleared, since Finnhub's free news is mostly US.

  - Migration: `news_items` (source, url, headline, short summary, published and fetched times, kind, linked symbols, sectors and themes) and `news_price_marks` (each linked symbol's and the index's last price at publication, from `quotes_live`). Owner-only RLS and RLS tests; the migration is applied only after approval.
  - Fetchers: NSE and BSE announcements, SEC EDGAR, Finnhub company and market news, RSS. De-duplicated by URL hash.
  - Linker: ticker, company name and alias matching, then sector and industry peers from `instruments`, then the themes map (`worker/swingt/news_themes.yaml`).
  - Done when a dry run links real headlines to symbols, peers and themes, and pytest covers the linker.
- [x] **18.2 Measure the move** (PR #33).
  - `worker/swingt/news_measure.py` and `jobs news_measure`, with migration `0008_news_impacts`.
  - The base is the price mark when the bridge has one; otherwise the last close before publication, in which case a large move is labelled "around" the news, not "after" it, because its timing is unknown.
  - "Before" uses the move beyond the index from the last close to the price mark.
  - Frozen (`final`) once the 1- or 5-session close is in.
  - Original spec: For each linked symbol, the worker computes:
  - the move since publication (now, after 1 session, after 5 sessions);
  - the move against the index, and how large it is for this stock (60-session typical move).

  Each link gets a label: "Large move after the news", "Moved before the news", or "Within its usual range". pytest covers it.
- [x] **18.3 Movers & news on Overview, a News page, and a stock News tab (web)** (PR #34).
  - Built: `lib/news.ts` (labels, `moverRows`, `bestImpact`), `repo.news`, sample news in `lib/mock`, `components/news/`, `app/news/`, and a News section on the stock page (a section, not a tab, since the stock page has no tabs).
  - Movers & news caps open trades and watchlist names at three each, so the day's movers always show.
  - Original spec:
  - Movers: your watchlist and open trades first, then the biggest movers, each with its linked headlines.
  - A news feed showing linked names, sectors and themes, the measured move and its label, and a source link.
  - Tagged e2e specs `@news` (DEMO sample data).
- [x] **Fix: pre-open dry run (2026-12-11)** (PR #35). Owner asked for a pre-open walk-through in LIVE. Fixed: near-trigger setups showing a ₹0 stop and target; the Briefing's market-trend line; missing 3-month and 1-year returns on the stock page; fundamentals never loaded (the weekly job hadn't run yet); the agent not saying what it cannot answer.
  - Follow-ups:
    - `TATAMOTORS.NS` returns 404 at the fundamentals source (the company has demerged); update the universe.
    - The screener's 3-month and 1-year columns are still empty in LIVE (the worker doesn't persist them).
    - Run `refresh_fundamentals` once after any fresh setup, not only on Saturdays.
    - The owner asked about options context, market depth and automatic support and resistance. Options and depth need an owner decision on guardrails 7 and 5; automatic levels are step 13.2.
- [x] **18.4 News analyst views** (PR #36).
  - Model: Claude Opus 5.5, effort low, with a $10/month cap (owner decision 2026-12-11; set in `news.analyst` in `local/config.yaml`).
  - Built: `worker/swingt/news_analyst.py`, `jobs news_analyst` (daily runs and the bridge), migration `0009_news_views` (two tables, update-blocking trigger), and views on News, Overview and the stock page.
  - The model sees only what was known at publication: the headline, its source and the linked names, not later prices.
  - Follow-up: run a few real headlines once `ANTHROPIC_API_KEY` is set, and check the cost per headline against the $0.026 estimate.
  - Original spec:
  - For each new headline, the analyst gives:
    - an event type (results, order or contract, rating, regulation, management, macro);
    - a direction per linked symbol, sector or theme (up, down or flat);
    - a horizon (1 or 5 sessions), a confidence (low, medium or high), and a one-line reason that cites the headline.
  - It reads the headline and summary, the linked names, the measured context, and its own track record.
  - Stored in `news_views` (migration, RLS). Shown with the guardrail 10 label.
  - Tests: output schema validation, a refusal path, the cost cap, and no numbers allowed in the reason.
- [x] **18.5 Score and learn** (PR #37).
  - Built: `worker/swingt/news_score.py`, `jobs news_score` (daily runs after `news_measure`, and the bridge), migration `0010_news_scores` (`news_view_scores`, update-blocked; `news_track_record`), and the track-record line beside every analyst view.
  - Scoring: a view on a stock is judged on `news_impacts.z` at its horizon. Below 0.5 usual moves counts as flat; a called move that stays flat is "unclear", not a miss.
  - Groups with at least 10 judged views and a hit rate under 40% get a written rule in the analyst's instructions to use low confidence.
  - Follow-ups: views on sectors and themes are not scored yet (they need a sector or theme move series); check the first real scores once `ANTHROPIC_API_KEY` is set.
  - Original spec:
  - After each view's horizon, the worker scores it against the measured move relative to the index and the stock's usual range: hit, miss or flat, plus the size of the error.
  - It builds a track record by event type, sector, theme, source and confidence, with sample sizes.
  - That track record is fed back into the analyst's instructions. For example: "results headlines: your high-confidence views were right 9 of 20 times; use medium unless…".
  - Sources and themes that keep misleading are down-weighted by rule.
  - The UI shows each view's live hit rate, and "Not enough history yet" below 10 cases.
  - Tests: scoring maths, track-record aggregation, and that no score can be edited.
- [ ] **18.6 First thing on launch.**
  - Movers & news becomes Overview's first panel, with an "Updated 4 min ago" freshness line.
  - An optional Telegram digest at 08:30 IST, shared with 16.3.

## Phase 19 — F&O and real orders through Upstox (owner request 2026-12-24)

**Status: approved by the owner on 2026-12-24.** 19.1 is built (PR #46) and on hold since 2026-12-25: the owner chose to skip creating the sign-in user for now, and merging it without one would lock everyone out. 19.2 onwards go ahead without it. Nothing that can send an order exists yet.

Goal: trade NSE futures and options from swingT the way shares work today. Pick a contract, size it and check it against the limits, then paper trade it, log it, or send the real order to Upstox.

Owner decision (2026-12-24): F&O with real orders, not only paper trades and records.

**New wording for guardrail 7** (in `CLAUDE.md` since 2026-12-24):

> 7. **No order without the owner's own approval.**
>    - A real order leaves only through the order service on the owner's server, and only after the owner approves that exact order on their phone. The Desk rules, the paper loop, the assistant, scheduled jobs and Claude Code never create, approve or send one.
>    - Allowed: NSE shares, futures (bought or sold short, always with a stop), and options bought outright or as a two-leg spread. Never: an option sold on its own, commodities, currency, or shares bought on a broker loan.
>    - Every order is a limit order inside limits kept on the server. An order over a limit is refused, never resized.
>    - The assistant gives decision support, not licensed advice, and never predicts prices.

The same change also touches:
- guardrail 4: order keys and the day's order token live only on the order server, never in Supabase, Vercel, GitHub or the browser;
- guardrail 5: a second paid exception beside the Claude API, the order server;
- the PRD's non-goals and decision D6;
- the `@guardrail` test that expects "swingT does not place orders" on Trade. It changes in 19.4, when Trade gets its order flow.

Unchanged: guardrail 6 (the Desk rules stay shares-only) and guardrail 8 (no account number, PIN, password or authenticator secret is stored).

### What the checks found (2026-12-24)
- **Data:** the existing read-only Upstox token returns contracts, option chains, charges and margins for Nifty and all 49 listed shares. It can't place orders. History for expired contracts needs Upstox's paid plan, so F&O backtests are out.
- **Size:** at the default limit of ₹10,000 a trade, no future on the list fits one lot with the usual 2 × ATR stop (cheapest ₹13,185, median ₹31,752). No at-the-money January call fits either (median about ₹21,000 a lot). A call spread about one day's range wide fits for 28 of the 49 that could be priced.
- **Exchange rules:** every order sent through an API counts as an algo order, even one the owner clicks ([NSE FAQ](https://nsearchives.nseindia.com/web/sites/default/files/inline-files/FAQ_Retail_Algo_03112025_NSE.pdf)). It must come from a registered fixed IP address and can't be a market order. Under 10 orders a second, no strategy registration is needed ([Upstox](https://upstox.com/developer/api-documentation/announcements/algo-trading-circular)).
- **Undertaking:** since 20 November 2026 only people running a program they wrote themselves may do this. They accept that they can't use the exchange's investor-grievance process for losses the program causes ([MediaNama](https://www.medianama.com/2026/11/223-nse-bse-algorithmic-trading-tech-savvy-traders-static-ip-address/)). Upstox asks its customers to accept it ([forum](https://community.upstox.com/t/19185)).
- **Own server:** Upstox's forum answer is that a self-written program on a rented server is fine for one's own account ([forum](https://community.upstox.com/t/19363)).
- **Test mode:** Upstox's test mode covers placing, changing and cancelling plain orders. It doesn't list trigger orders, which carry the stop and target.
- **Expiry:** stock contracts settle in shares. Upstox closes the position at 12:00 on expiry day unless the owner agreed to delivery and holds the full contract value ([Upstox](https://upstox.com/announcements/physical-settlement/important-update-on-physical-settlement-of-contracts-with-an-oct-2026-expiry/)).

### Ways to send the order

| Way | For | Against |
|---|---|---|
| **Upstox's API from a small rented server (recommended)** | The broker already in use. Entry, stop and target go in together, and fills come back by themselves. | About $5 a month, the undertaking, and a service to look after |
| Zerodha's order page: swingT fills it in, the owner confirms there | No server and no order keys. swingT can't send anything by itself. | Needs a Zerodha account with F&O. Stop, target and fills are entered by hand. |
| Upstox's own order page (Uplink Business) | The same, with the current broker | Not open to personal accounts |
| This PC with a fixed address from the internet provider | No server bill | The PC must stay on, and order keys would sit on a daily-use machine |

### How an order travels
1. On Trade, **Review order** shows the contract, lots, limit price, stop, target, cost or margin, charges, the most that can be lost, and which limits pass.
2. **Send for approval** saves a request. It lapses after 2 minutes.
3. The order service checks the request against its own limits and Upstox's live price. It then shows the order on the owner's phone in Telegram, written from what it will actually send, with Approve and Reject.
4. On Approve it checks the price once more and sends one trigger order (Upstox calls it GTT): entry at the limit price, stop and target. Upstox holds the stop and target, so they work even if the server is off.
5. Trade shows the state: waiting, sent, open, filled, refused (with the reason) or lapsed. A fill writes the Journal entry with the real price and charges.
6. Changing a stop, cancelling and exiting use the same approval. Limits never block an exit.
7. **Stop new orders** cancels entries that haven't filled and refuses new ones until the owner switches it back on from the phone. Open positions keep their stop and target.

**Each trading day** the owner presses **Connect Upstox** and signs in on Upstox's own page. Upstox hands swingT a one-time code, and only the server can swap it for that day's token, because only the server has the app secret. The token ends at 03:30 IST. No sign-in, no orders.

**The service** is `python -m swingt.orders`, running on the server beside the price bridge. It only makes outgoing connections, so no web port is open. Its database login can read contracts and prices, and write only the order tables and the Journal.

### Starting limits
Kept in a file on the server. The site shows them but can't change them, so raising one is a deliberate edit there.

| Limit | Starting value |
|---|---|
| Most that can be lost on one order | ₹10,000, charges included. A bought option or spread counts at its full cost; a share or future counts the distance to its stop. |
| Size | One lot, and one position per contract |
| Money tied up in one position | 20% of capital: shares by value, options by cost, futures by margin |
| New orders a day | 2 |
| Loss in a day that stops new orders | ₹20,000, closed and open positions together |
| Open risk across all positions | 6% of capital |
| Price | Within 2% of the live price (5% for options). Refused if the gap between bid and ask is over 3%. |
| Hours | 09:20 to 15:15 IST on trading days |
| Expiry | No new contract on its expiry day. Stock contracts: none in the last 5 trading days, with a daily reminder to exit. |

On paper, an order over the limit can still be saved, marked "Over your limit".

### When something goes wrong
- **No clear reply from Upstox:** the service looks the order up and tells the owner. It never sends the same request twice.
- **Records differ:** every minute in market hours it compares positions and waiting stops at Upstox with swingT's records. A difference, or a position without a stop, sends an alert and blocks new orders. This uses the read-only token, which can read positions [from a registered address](https://upstox.com/developer/api-documentation/announcements/analytics-token-static-ip), so it also works on days the owner hasn't signed in.
- **Fills** come from Upstox's trade list, not from the trigger order's status. Users have [reported it wrong](https://community.upstox.com/t/17893), once with the stop cancelled after a target that was never reached. The check above catches a missing stop within a minute.
- **Service offline:** System and Trade say so, and Trade can't send.
- **Turning it off:** stop the service on the server. Paper trades and records carry on without it.
- **A stop is not a guarantee.** It becomes a limit order, and a fast fall can skip past it.

### Data (each migration waits for the owner's yes)
- `0012`: drops the temporary public read policies from 0003, 0004 and 0007 to 0010, and makes the one sign-in user the owner.
- `0013`: `fno_contracts` (underlying, type, strike, expiry, lot size, margin per lot) and `fno_quotes` (latest price, bid, ask, open interest, delta). No price history. About 12,000 contracts for the 51 underlyings, up to 65 days ahead. Signed-out visitors can't read either table, whether or not `0012` is in place.
- `0014`: `paper_trades` and `swing_positions` gain the contract, lots and lot size.
- `0015`: `order_requests`, `order_events` and `order_service`. The owner can add a request, read all three, and stop new orders. Only the service changes a status, under its own role `swingt_orders`, and events can't be edited or deleted. The worker's service key gets no access. `order_service` is one row: last seen, stopped or not, and the current limits. The daily sign-in and its one-time code come with 19.5.
- RLS tests ship with each one. No account number is stored.

### Steps (one PR each)
- [ ] **19.1 Close the live site.**
  - Found on 24 December 2026: Supabase had no sign-in user, `app_owner` was empty (so the database recognised no owner), sign-ups were on, and every new table started out readable by anyone. The live price feed joined as a signed-out visitor even when the owner was signed in, so closing the database would have stopped it without a word.
  - Build: the live site and previews always ask for sign-in (`AUTH_DISABLED=1` works on localhost only); migration `0012`; the price feed reads the session before it joins; a signed-out test lane, `npm run e2e:signedout`, that also runs against production.
  - Order, because merging closes the site:
    1. Owner: add the sign-in user in Supabase and turn sign-ups off.
    2. Owner: sign in on the live site. System must say "Signed in as the owner."
    3. Check there is exactly one sign-in user, apply `0012` with the owner's yes, then the owner checks LIVE. Live prices need the bridge running to check.
    4. Merge with the owner's yes, then run the signed-out lane against production.
  - Why first: Upstox's prices are [for private use only](https://upstox.com/developer/api-documentation/api-usage-policy), and nothing can be saved in LIVE without sign-in.
  - Done when: a signed-out visitor sees only the sign-in page, and the public key can't read a price or news row.
- [ ] **19.2 Contracts and prices (worker and bridge).**
  - Built 2026-12-25. `0013` applied and merged the same day (PR #48) with no new security advisors.
  - Checked live on 2026-12-25: the job ran on GitHub in 45 seconds and stored 11,829 contracts; one bridge refresh stored 5,625 prices and 153 futures margins in 22 seconds. Of those prices, 647 have no last trade because the contract hasn't traded.
  - Contracts load once a day on GitHub Actions from Upstox's public file (`fno_contracts` job). The price bridge refreshes every future and the 21 strikes nearest the money every 5 minutes in market hours, and futures margins once a day. It uses about 1,330 of the 2,000 requests Upstox allows per half hour.
  - Moved to 19.3: keeping prices for contracts the owner holds, because a trade can't name a contract until `0014`.
  - Checked on 2026-12-25 against NSE's own file for 24 December: 11,756 contracts match on strike, expiry and lot size, none differ, and 73 are not in that file. The two tables settle at about 8 MB in a local copy of the database.
  - Done when: lots and expiries match Upstox's app for Nifty, Bank Nifty and five shares, and the database grows by less than 10 MB.
- [ ] **19.3 F&O on Trade, Paper trades and the Journal (web).**
  - Built 2026-12-25. `0014` applied the same day with no new security advisors; waiting for the owner's yes to merge (PR #49).
  - Contracts the owner holds stay priced in `fno_quotes` every 5 minutes, even when their strike is no longer near the money. Changed from the plan, which had them join the live prices: signed-out visitors can read `quotes_live` until 19.1 merges, so it would show them what the owner holds.
  - A contract picker, sizing in lots, cost or margin, charges, and the most that can be lost. "No lot fits" comes with the numbers. F&O charge rates are stored apart from the frozen `costs.py`.
  - Paper trades show days to expiry. After it, the exit form suggests a settlement price worked out from the underlying's stored close that day. It is an estimate: the exchange settles on an average over the end of the session, and sources disagree on the exact window, so the owner can correct it.
  - Portfolio leaves contracts out of its totals and says so; they are in the Journal. A future's contract value isn't money held.
  - Results of contracts are after charges. Share results on Paper Loop still leave them out.
  - Checked: the ten order totals from Upstox's calculator match to the paisa (futures and options, bought and sold). A paper option runs from entry to exit, and an expired one settles, in the DEMO browser tests. Not checked: saving in LIVE, which needs the sign-in user (19.1).
  - Done when: charges for five sample orders match Upstox's calculator, and a paper option trade runs from entry to exit and from entry to expiry.
- [ ] **19.4 Order service in Upstox's test mode.**
  - The service, the phone approval, the limits, the history and **Stop new orders**. Needs a `/security-review` pass.
  - Tests first, against a stand-in for Upstox: every limit, repeated and lapsed requests, unclear replies, approval from another chat, a token for another account.
  - DEMO gets a simulated service, so the browser tests cover the whole flow and never reach Upstox.
  - CI runs `rls.test.sql`, which so far has only been run by hand.
  - Built 2026-12-25. `0015` applied the same day with no new security advisors; waiting for the owner's yes to merge (PR #51). The service has not yet spoken to Upstox's test mode or a real phone: that needs the owner's sandbox token, bot and database password (below).
  - **Test mode only.** Test orders go to the same address as live ones and only the token decides, so the service first asks Upstox for the account profile and for a price. A token that can read either is live and is refused; so is any answer that isn't a plain "invalid token". Checked on 2026-12-25 with the owner's read-only token, which can't open the profile but can read a price. There is no live mode in the code, and `order_service.mode` can only be `test`.
  - Upstox's test mode has no trigger orders and can't look an order up. So 19.4 sends only the plain entry order (limit, good for the day, never split) and records Upstox's answer. **Moved to 19.5:** stop and target at the broker, fills and their Journal entry, stop changes, exits, the daily sign-in, looking up an unclear order, the comparison with Upstox's positions, and the expiry reminder.
  - Sent at most once: the claim is saved in the database before the call, the call is never repeated, and a request found half-sent after a restart becomes "No clear answer". The database itself refuses a second claim, a claim after 2 minutes, and a new order while orders are stopped.
  - Shares and contracts are looked up in Upstox's own daily file, not in `fno_contracts`: a changed row in our database can't swap the contract behind the name on the phone.
  - The limits count open NSE trades in the Journal and today's orders. US trades are left out. If a price or a position can't be read, the order is refused.
  - Upstox hadn't listed the 2027 holidays on 2026-12-25, so until it does, a holiday close to expiry could be counted as a trading day.
  - Share charges use the shared cost settings with ₹20 brokerage, which is Upstox's [published rate](https://upstox.com/brokerage-charges/). Two shared settings are lower than Upstox's: the depository charge on a sale (₹15.93, Upstox ₹20 plus GST) and the exchange charge (0.00297%, Upstox 0.00307%). Left as they are (guardrail 6); the settings also add 0.1% slippage each way, which more than covers it on orders above about ₹4,000.
  - Owner, to try it: give the role `swingt_orders` a password; create the Upstox sandbox app and a second Telegram bot; fill in `worker/.env.orders` (names in `worker/.env.example`); copy `worker/order_limits.example.toml` to `order_limits.toml`; run `python -m swingt.orders --check`, then without `--check`.
  - Done when: a test order goes from Trade to the phone to Upstox's test mode and back, and stopping the service mid-order never sends it twice.
- [ ] **19.5 Server, and one share for real.**
  - Also everything 19.4 left out because test mode can't do it: stop and target at the broker, fills into the Journal, stop changes and exits, the daily sign-in, looking up unclear orders, the comparison with Upstox's positions, and the expiry reminder.
  - The price bridge moves to the server too, so prices no longer depend on a PC. The server allows key-only login and updates itself.
  - First live order: one NIFTYBEES unit (about ₹290), placed and approved by the owner. This is also the first real test of the stop and target.
  - Done when: the entry, stop, target and exit all show in Upstox, and swingT's record matches the contract note.
- [ ] **19.6 F&O live, one lot at a time.**
  - Opens once 19.5 passes and 10 paper F&O trades have closed or settled with charges that match Upstox's calculator. The owner confirms the limits first.
- [ ] **19.7 Two-leg spreads,** on paper first and then live. The bought leg goes first and is sold last, so a half-filled spread is never an option sold on its own.

Left out: selling options on their own, more than two legs, automatic entries, F&O backtests, and BSE, commodity or currency contracts.

### Only the owner can do these
- Rent the server and pay for it: about $5 a month for the smallest [AWS Lightsail](https://aws.amazon.com/lightsail/pricing/) plan with a public IPv4 address. It has a Mumbai region. Needed from 19.5.
- In Upstox: check that F&O is switched on, create the order app, register the server's address (it can change once a week), and accept the undertaking. For shares, also allow Upstox to sell from the demat account (eDIS or DDPI), or a stop on shares held overnight can't sell.
- Put the app key, app secret and Telegram bot token on the server.
- Approve every real order, the first test included. Claude Code never places or approves one.

## Phase 20 — Algo Lab: build, simulate, paper trade and improve algos (owner request 2026-12-25)

**Status:** design approved by the owner on 2026-12-25. 20.1 to 20.3 are built. None of the twelve algos passed the one-year test; the owner kept four for paper trading (2026-12-26).

**Goal:** a section where the owner can build algos, see what each would have done over the past year, let each one paper trade on its own, and have them improve from their results. Every algo is judged by the same honest test, so a lucky one is not mistaken for a good one.

### What the owner decided (2026-12-25)
- **Market:** the NSE shares swingT already tracks, on daily prices, held for days to weeks.
- **Learning:** algos tune their own settings, and Claude also suggests new rules. The owner approves every change.
- **Models:** Opus and Fable agents build the first set. Later the app calls Claude to suggest new rules.
- **First set:** ten or more at once, ranked in one table.

### What the checks found (2026-12-25)
- **ReelRadar** has five testable rule types: average crossover, oversold dip, breakout, volume-level pullback and volume spike. Its "self-improving AI trading" reel gives a loop (idea, test, lesson, next idea) and no proof that it makes money.
- **The current Desk rules** lost about 5% a year in a quick test on three years of prices, after costs and tax: 117 trades, while the Nifty 50 rose about 6% a year. This was one run that also included three ETFs, and its first ten months or so were warm-up without trades. Those rules stay as they are.
- **Prices:** Yahoo gives up to seven years for all 49 tracked shares in about 13 seconds. Eternal starts in 2021 and Jio Financial in 2023. Tata Motors, the 50th on the list, has no prices under its old symbol. The database holds 14 months.
- **Speed:** one algo over three years takes about 3 seconds to simulate.

### The first twelve algos
All of them only buy: shares held overnight can't be sold short. Each has a stop, and all use the same position limits and costs as the worker's settings.

| Family | Algo | Buys when | From |
|---|---|---|---|
| Trend | Average crossover | a short average rises above a long one | ReelRadar |
| Trend | Relative-strength leaders | the share is among the strongest against the Nifty | Phase 14 |
| Trend | Pullback in an uptrend | a rising share dips and recovers | Desk rule, for comparison |
| Breakout | 55-day breakout | it closes above its 55-day high on heavy volume | Desk rule, ReelRadar |
| Breakout | Squeeze | it breaks out of an unusually narrow range | 13.4 |
| Breakout | Breakout and retest | it breaks out, returns to that level and holds | ReelRadar, 13.4 |
| Reversal | Oversold dip | it is oversold inside a long uptrend | ReelRadar |
| Reversal | Range low | it touches the bottom of a sideways range | 13.4 |
| Reversal | RSI divergence | the price makes a new low but momentum does not | 13.4 |
| Volume | Volume-level pullback | it falls back to the price where most volume traded | ReelRadar |
| Volume | Volume spike | it rises on unusually heavy volume | ReelRadar |
| Volume | False break | it dips under a recent low and closes back above it | ReelRadar ("smart money trap") |

Two comparison lines sit beside them: the Nifty 50, and holding all the same shares equally.

### How an algo is judged
1. **Learning years:** settings are chosen on prices up to 24 December 2025 only. The building agents never receive later prices.
2. **The one-year simulation:** 25 December 2025 to 24 December 2026, run once per algo with settings fixed. Signals use the day's close and buy at the next day's open, with costs and tax. Prices are adjusted for dividends and splits, so an algo and holding are compared fairly.
3. **Pass mark**, set now and not lowered later. All of these are needed:
   - at least 30 trades in the year;
   - a better result after costs than holding the same shares equally;
   - a fall from its peak of no more than 20%;
   - at most a 1 in 200 chance of being luck, measured against 1,000 random versions that buy as often, on random days and shares, with the same exits.
4. **Paper trading from today** is the final test, because nobody can have seen those prices.

The random test matters because of the number of algos. With a normal 1-in-20 luck test, the chance that at least one of twelve useless algos passes is about 46%. At 1 in 200 it is about 6%. **It is possible that none pass.** Then the page says so, and they stay on paper.

Known limits: today's list leaves out shares that have since dropped out of the index, which flatters every past result. The comparison with holding the same shares removes part of that. The pullback and breakout rules have already been measured on 2026 prices, so their one-year result is less clean than the others.

### How an algo improves
- **Tuning, monthly:** each algo tries up to 8 variations of its own settings. A variation must win on the older prices and on the latest 12 months. The page shows how many were tried.
- **New rules, monthly:** Claude reads the losing trades and the measured results and suggests up to 3 new rules. It picks from swingT's own building blocks and never writes code. The worker tests each one like any other algo.
- **The owner decides:** a winner appears as a suggestion with old and new results side by side, and Approve or Reject. Nothing changes without that.
- **The old version keeps paper trading for 3 months** after a change, so the page can show whether the change helped.
- Versions, results and rejected ideas are never edited or deleted, so the same failed idea is not tried again.

### How it is built
- **Each algo is a list of rules, not a program.** One small engine reads the rules. Considered instead: a separate Python program per algo. That is freer, but the owner could not build one on screen, and running code written by a model would be a security risk.
- **The same engine** runs the simulation and the daily paper trading, so the two can't drift apart.
- **Paper trading** runs in the 16:30 IST job. Each algo has its own pretend account of ₹5 lakh, apart from the owner's own paper trades.
- **The Algos section** has the ranked list, a page per algo (rules in plain words, the year's result against both comparison lines, every trade, versions), suggestions to approve, and **Build an algo**. An algo built on screen is simulated by the next 16:30 job, because Vercel does no heavy work (guardrail 4).
- **Old prices are not stored.** The monthly job downloads them again. Only trades, results and versions are saved, in migration `0017` with owner-only access and tests.
- **Budget (estimates):** about 30 extra GitHub Actions minutes a month. Claude suggestions are capped at $5 a month, and that part starts only with the last step.

### Limits that do not move
- Algos are paper only. They never create, suggest or send a real order, and never feed Signals, Trade, the Journal or the order service (guardrail 7).
- `strategy.py`, `risk.py`, `costs.py`, `desk.py` and the Desk settings are not changed (guardrail 6).
- The model never computes or states a result. The worker measures every number (guardrail 10).

### Steps (one PR each)
- [x] **20.1 Engine and honest test.** The rule blocks, the simulator, costs, the random test and both comparison lines. Tests first. *Done when:* two algos worked out by hand match trade for trade, and a test proves that no rule can see a later price.
  - Built in `worker/swingt/algos.py` (rules) and `worker/swingt/algo_sim.py` (simulator, luck test, pass mark and a command). Both hand-worked algos match, and every block is checked against prices cut off at several dates.
  - The luck test first read "better than 199 of 200 random versions". That is really about a 1 in 100 chance, so it now uses 1,000 versions to measure the intended 1 in 200.
  - Checked against the existing backtester on six years of real prices with the same breakout rule: 729 trades in both, 710 with the same exit. The 19 others were stopped on the day of buying.
  - **Found in the existing backtester** (`backtest.py`, used only by the local command line), not changed here: it ignores a stop hit on the day of buying, and it decides on buying at the open using that same day's index close. Its results are therefore a little too good.
- [x] **20.2 The twelve algos.** (PR #52) Four Opus agents build one family each on the learning years only. A Fable agent then tries to break the results. The one-year simulation runs once, and the owner gets a ranked report. *Done when:* the owner has gone through all twelve and marked each keep, change or drop.
  - Run on 2026-12-25. **None passed.** Results, suggestions and limits: `docs/ALGO_RESULTS.md`. The algos are in `worker/swingt/algo_set.json`.
  - Owner's decision on 2026-12-26: keep `volume_level`, `leaders`, `rsi_divergence` and `range_low` for paper trading, and drop the other eight. `algo_set.json` keeps all twelve as the record of the test.
  - Fable needs paid usage credits, so a separate Opus agent did the review. It rebuilt the simulator and matched every trade.
- [x] **20.3 Algos section and daily paper trading.** (PR #54) Migration `0017`, the daily job, the list and the algo pages, in DEMO and LIVE.
  - Only the four kept algos trade on paper.
  - First fix the two flaws the review found: random versions must not buy what the algo's own sell rule rejects at once, and losses carry over the March year end. The pass mark stays the same.
- [ ] **20.4 Build an algo, and monthly tuning** with suggestions to approve.
- [ ] **20.5 New rules from Claude,** with the $5 monthly cap.

### Only the owner can do these
- Approve migration `0017`, each merge, and every change to an algo.
- Finish the sign-in user parked in 19.1 before using the section in LIVE. Without it, LIVE can't show the owner's algos or save a decision. DEMO and the 20.2 report work without it.
- Check that the Claude API key is set in GitHub Actions before 20.5.

---

## Effort and order of risk

| Phase | Sessions | Biggest risk | Kill-switch |
|---|---|---|---|
| 1 | 1 | — | — |
| 2 | 1 | RLS mistakes | rls.test.sql must pass before Phase 5 |
| 3 | 2 | Bulk upsert speed over the pooler | Use `COPY` + merge if executemany > 60s for a backfill chunk |
| 4 | 0.5 | Yahoo blocking runner IPs | Laptop fallback; consider Kite data (₹500/month) only if free sources fail repeatedly |
| 5 | 3 | Over-building UI | Ship read-only pages first; edits wait for Phase 6 |
| 6 | 2 | Form sprawl in Settings | JSON editor with zod validation is acceptable for rarely changed keys |
| 7 | 1 | — | — |

---

## Verification snippets

RLS check used to validate `0001_init.sql` (Postgres 16 with Supabase role stubs). It printed:
- owner holdings = 1;
- intruder holdings = 0;
- anon denied;
- owner can't write `job_runs`;
- `prune()` ok;
- settings history row written on update.

```sql
insert into public.app_owner(email) values ('owner@example.com');
insert into public.holdings(sleeve,ticker,qty,avg_cost) values ('india_equity','NIFTYBEES.NS',10,250);
set role authenticated;
select set_config('request.jwt.claims','{"email":"owner@example.com"}',false);
select count(*) from public.holdings;           -- 1
select set_config('request.jwt.claims','{"email":"intruder@example.com"}',false);
select count(*) from public.holdings;           -- 0
reset role; set role anon;
select count(*) from public.holdings;           -- ERROR: permission denied
```
