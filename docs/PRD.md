# PRD — SwingT Cloud (personal, single user)

| | |
|---|---|
| Owner | Uday Reddy (only user) |
| Status | Ready for build — v1 |
| Date | 20 Nov 2026 |
| Hosting | Vercel Hobby (web) · Supabase Free (Postgres + Auth) · GitHub Actions on a private repo (scheduled Python jobs) |
| Budget | ₹0/month. Any design choice that needs a paid tier is out of scope for v1. |

---

## 1. Problem

The SwingT prototype works on a laptop: a Python package that pulls prices for India, US, UK, Japan, crypto and metals, plus mutual-fund NAVs and open NFOs. It runs a rules engine (the **Desk Brief**) and shows a Streamlit dashboard. It needs to:

1. run its data jobs without the laptop being on,
2. be readable from a phone anywhere,
3. keep holdings, settings and the trade journal in one durable place,
4. stay private to one person, and
5. cost nothing.

## 2. Goals and non-goals

### Goals (v1)
1. **Hands-off data:** prices, FX, NAVs and NFOs refresh on schedule; the Desk Brief is produced daily and pushed to Telegram.
2. **One private dashboard:** the six existing views (Brief, Markets, Movers, Setups, Portfolio, Funds & NFOs) plus Settings and System health, usable on mobile.
3. **Edit in the app, not in files:** holdings, watchlist, interests, allocation policy, the LRS remittance ledger and swing-trade decisions are all edited in the UI.
4. **Single source of truth:** Supabase Postgres replaces the SQLite files and the YAML/CSV config.
5. **Free forever at personal scale,** with a measured margin against every free-tier limit (section 9).

### Non-goals (v1)
- Other users, sharing, or any commercial use (also a Vercel Hobby condition).
- **Automated order placement.** No rule, job or assistant ever places an order. From plan Phase 19 the owner can send an order they approve themselves (R41, D6). Until then orders stay manual in the broker app, and the app records them.
- Intraday data, tick polling, real-time quotes.
- Derivatives in the Desk's rules, backtests and assistant, which stay shares-only. From plan Phase 19 the owner can paper trade, log and send NSE futures and options (R40, R41).
- Price prediction. "Setups forming" stays a rules-and-base-rates view, never a forecast.
- Running Streamlit in the cloud. It stays as an optional local tool only.

## 3. User and core jobs

One user, three moments a day (IST):

| When | Job | Surface |
|---|---|---|
| 07:45 | Read the Desk Brief after US/UK/Japan/crypto closes | Telegram message → tap through to the Brief page |
| 16:45 | After India's close: check movers and setups; approve or skip proposals | Movers, Setups pages (mobile) |
| Evening / Sunday | Record fills, update holdings and the LRS ledger, review allocation, funds and NFOs | Portfolio, Funds, Settings (desktop) |

## 4. Product principles

1. **Rules decide, the app reports.** Every Brief line names the rule that produced it.
2. **Precompute, then read.** Heavy work runs in scheduled jobs; pages only read finished tables. No page waits on a market-data API.
3. **Fail loud, not silent.** Stale data is shown as stale, with its timestamp. A failed job alerts Telegram.
4. **Stay inside the free tier by design,** not by luck. Retention rules and size monitors are features.
5. **No secrets in the browser.** The browser only ever holds the user's session.

## 5. Scope — features and requirements

Priority: **P0** = v1 must-have, **P1** = v1 if time allows, **P2** = later.

### 5.1 Access and security (P0)
- R1. Login with Supabase Auth email OTP (magic link or 6-digit code). Public sign-ups disabled in Supabase.
- R2. Only one email (`OWNER_EMAIL`) may use the app. Next.js middleware rejects any other session, and Row Level Security repeats the check in the database.
- R3. Every table has RLS enabled. The browser uses the publishable/anon key with the user's session. The service-role key exists only in GitHub Actions secrets.
- R4. Session lasts 30 days on a trusted device; "sign out everywhere" in Settings.
- R5. No PAN, account numbers or broker credentials are ever stored. Holdings use broker names only.

### 5.2 Data pipeline — scheduled worker (P0)
- R6. The existing `swingt` Python package becomes the **worker**, run by GitHub Actions on a schedule (times in section 7.3).
- R7. Prices: incremental daily OHLCV for every active instrument, each market's benchmark, and FX pairs to INR. Source per market from Settings (`yfinance` default; `bhavcopy` or `kite` for India). If the primary source fails, India falls back to NSE bhavcopy.
- R8. Mutual funds: AMFI NAVAll daily, interest matching, one-time history backfill per newly matched scheme (mfapi.in), open NFOs from AMFI.
- R9. Compute and **persist** everything pages need:
  - snapshots
  - regimes
  - movers inputs
  - setups (triggered and near)
  - setup edge stats
  - fund metrics
  - valued holdings and allocation
  - circuit-breaker state
  - the Desk Brief lines

  Each run writes an `as_of` set; pages read the latest.
- R10. Data-quality gate: if more than 20% of active instruments in a market didn't update, mark the market's data **stale**, still write what succeeded, and send a Telegram alert.
- R11. Every job writes a `job_runs` row (start, end, status, counts, error text).
- R12. Manual "Run now" for each job from the System page (triggers a GitHub `workflow_dispatch` through a server-side route that holds a fine-scoped GitHub token). P1.

### 5.3 Desk Brief (P0)
- R13. Same rules as the prototype:
  - regime per market
  - circuit breakers
  - allocation bands and hard caps
  - compliance (LRS usage vs USD 250k, TCS above ₹10 lakh, US-situs exposure vs USD 60k, crypto tax)
  - triggered setups with size
  - near-trigger count
  - standing orders
- R14. Severity chips (ACTION / BLOCK / WATCH / OK), the rule key shown under each line, counts at the top.
- R15. Telegram push at 07:45 IST: ACTION and BLOCK lines in full, counts for the rest, and a link to the Brief page.
- R16. Brief history: the last 90 days are browsable by date. P1.

### 5.4 Markets, Movers, Setups (P0)
- R17. **Markets:** one card per market showing:
  - benchmark level and day change;
  - regime state and distance from the 200-day average;
  - watchlist breadth;
  - a benchmark chart with the 200-day average (1 year).
- R18. **Movers:** filter by market (multi-select) and horizon (1D / 1W / 1M). Shows:
  - top N gainers and losers;
  - unusual volume (with direction);
  - new 52-week highs and lows;
  - a bar chart of changes.
- R19. **Setups:**
  - triggered and near-trigger tables, with regime, trigger, move needed, stop and target;
  - the edge table (setup vs base rate) per market and horizon, with sample size;
  - a per-ticker chart (close, 20/50 EMA, 200 SMA, RSI pane).
- R20. Plain-language column labels everywhere. No internal field names in the UI.

### 5.5 Portfolio (P0)
- R21. **Holdings:**
  - CRUD (sleeve, ticker or CASH, qty, avg cost, currency, account, note);
  - valued in INR at the latest close and FX;
  - P&L % per row.
- R22. **Allocation:** current vs target per sleeve, band edges, and the rupees to add or trim.
- R23. **LRS ledger:**
  - CRUD for remittances (date, INR amount, USD amount, bank, purpose);
  - FY-to-date totals feed the compliance rules, replacing the single config number.
- R24. CSV import/export of holdings. P1.

### 5.6 Swing book (P0 for the journal, P1 for the workflow)
- R25. The worker's scan writes **proposals**: setup, stop, target, size, rupee risk.
- R26. In the UI each proposal can be:
  - **approved** or **skipped**, with a one-line reason;
  - **filled**, with the actual fill price and quantity (manual entry, because the order is placed in the broker app);
  - **closed**, with exit price, date and reason.
- R27. The journal shows open positions (distance to stop and target, days held, time-stop flag) and closed trades (P&L, R multiple, costs).
- R28. The circuit breakers read from this journal.

### 5.7 Funds and NFOs (P0)
- R29. A table of funds matching the interest filters, ranked by 3-year return per unit of risk (sortable). It includes:
  - 1D / 1M / 3M / 1Y returns;
  - 3Y and 5Y CAGR;
  - 3Y volatility and worst fall;
  - rank within category.
- R30. NAV movers today, up and down.
- R31. NAV comparison chart, rebased to 100 (up to 5 funds).
- R32. Open NFOs, with a "matches interests" flag and first-seen date; the NFO rule shown as a caption.

### 5.8 Settings (P0)
- R33. Editable forms (validated, saved to the `settings` table):
  - policy: targets, bands, caps, circuit breakers;
  - capital and risk;
  - setup and exit parameters;
  - interests: fund categories, keywords, exclusions;
  - dashboard thresholds;
  - market sources.

  Each change is versioned in `settings_history`.
- R34. **Watchlist:**
  - add or remove tickers (market, asset class, sector, name);
  - a ticker check that confirms the symbol has data after the next refresh.
- R35. A warning banner when a strategy parameter changes: "Backtest results no longer apply until you re-run the backtest."

### 5.9 System (P0)
- R36. **Job health:**
  - last run, status and duration for each job, and a warning when a job hasn't started 12 hours after it was due;
  - data freshness per market;
  - stale flags.
- R37. **Database size** vs the 500 MB limit, with row counts per table. Warning at 70%, alert at 85%.
- R38. A link to the latest weekly backup artifact.

### 5.10 Local tools kept (P1)
- R39. The `swingt` CLI (backtest, paper scan) keeps working locally, pointed at either SQLite or the cloud database via an env var.

### 5.11 F&O and real orders (plan Phase 19)
- R40. **NSE futures and options:** pick a contract, size it in lots, and see its cost or margin, charges and the most that can be lost. Paper trade it or log it like a share.
- R41. **Real orders:** an order goes to Upstox only after the owner approves that exact order on their phone, and only inside limits kept on the order server. Entry, stop and target go in together, and every step is recorded.

## 6. User experience

- Mobile-first layout. Bottom nav on phone: Brief · Movers · Setups · Portfolio · More. Sidebar on desktop.
- Severity colours: ACTION orange, BLOCK red, WATCH amber, OK green. Never colour alone: always the word too.
- Every page header shows "Data as of <timestamp IST>" and a stale badge when applicable.
- Numbers: Indian digit grouping for INR (₹12,34,567), native currency for foreign prices, % to 2 dp.
- Light/dark follow the system setting.
- Empty states tell you what to do ("Add holdings to see allocation"), never just "No data".

## 7. Architecture

### 7.1 Components
```
                 ┌──────────────── GitHub (private repo) ────────────────┐
                 │  Actions (scheduled)                                  │
 Yahoo / NSE ───▶│  worker: python -m swingt.jobs <job>               │
 AMFI / mfapi    │   ├─ refresh_prices  ├─ refresh_mf  ├─ compute        │
                 │   ├─ brief (+Telegram) ├─ backup (pg_dump artifact)   │
                 └───────────────┬───────────────────────────────────────┘
                                 │ service-role (secrets only)
                                 ▼
                     ┌────────── Supabase (Free) ──────────┐
                     │ Postgres: market data, computed     │
                     │ outputs, holdings, journal, settings│
                     │ Auth: email OTP, 1 user, RLS        │
                     └───────────────┬─────────────────────┘
                                     │ anon/publishable key + user session (RLS)
                                     ▼
                     ┌────────── Vercel (Hobby) ───────────┐
                     │ Next.js App Router (TypeScript)     │
                     │ Server Components read; Server      │
                     │ Actions write user-owned tables     │
                     └─────────────────────────────────────┘
                                     ▲
                                Phone / laptop
```

### 7.2 Key decisions

| # | Decision | Why | Rejected alternative |
|---|---|---|---|
| D1 | Scheduled jobs run in **GitHub Actions**, not Vercel | Vercel Hobby cron is limited to daily runs and functions cap at 300s. The bhavcopy and mfapi backfills run for minutes. GitHub Free gives a private repo 2,000 Actions minutes a month. | Vercel cron (too coarse, too short); Supabase Edge Functions (Deno: the Python logic would need a rewrite) |
| D2 | Frontend is **Next.js on Vercel**, Python stays in the worker | Streamlit needs a persistent server and WebSockets, which Vercel's serverless model doesn't support | Streamlit Community Cloud (public by default and sleeps); rewriting the analytics in TypeScript (duplicate logic) |
| D3 | **Precompute everything** into tables; pages are read-only queries | Pages stay fast, need no market API calls, and fit Hobby function limits | Computing analytics in Vercel functions |
| D4 | Worker writes through **Postgres (pooler connection)** for bulk data, plus one REST call per run as a heartbeat | `COPY`/batched upserts are far faster than REST for ~100k rows; the REST heartbeat guards against the 7-day inactivity pause | REST-only (slow bulk loads) |
| D5 | **Settings in the database** (`settings` jsonb rows), seeded from `config.yaml` | Editable from a phone; one source of truth for worker and web | YAML in the repo (needs a commit to change) |
| D6 | **Orders go out only with the owner's approval, from a small rented server** (2026-12-24; manual until plan step 19.5) | API orders must come from a registered fixed address, which Vercel and GitHub can't give. Approving each order on the phone keeps the owner in control. | Zerodha's order page (stop, target and fills entered by hand); sending from the owner's PC (order keys on a daily-use machine) |
| D7 | Charts with **Recharts**, UI with **Tailwind + shadcn/ui** | Small, well known, works in Server/Client Component splits | Heavy charting libraries |

### 7.3 Schedules (cron in UTC; IST = UTC + 5:30)

| Job | Cron (UTC) | IST | Notes |
|---|---|---|---|
| `refresh_prices` + `compute` | `0 2 * * 2-6` | 07:30 Tue–Sat | After the US/UK/Japan closes. Crypto runs every day (see next row). |
| `refresh_prices` (crypto only) + `compute` | `0 2 * * 0,1` | 07:30 Sun–Mon | Weekend crypto |
| `brief` (+ Telegram) | `15 2 * * *` | 07:45 daily | Reads the latest compute |
| `refresh_prices` (India) + `compute` | `0 11 * * 1-5` | 16:30 Mon–Fri | After the NSE close |
| `refresh_mf` + `compute_funds` | `0 18 * * *` | 23:30 daily | AMFI NAVs post in the evening |
| `backup` | `30 20 * * 0` | Mon 02:00 | `pg_dump` of user-owned tables → Actions artifact, kept 90 days |
| `keepalive` | `0 6 * * *` | 11:30 daily | One REST read. Belt-and-braces against the inactivity pause. |

GitHub Actions cron can run several minutes late. Nothing here depends on to-the-minute timing.

## 8. Data model (summary — full DDL in `supabase/migrations/0001_init.sql`)

| Table | Written by | Read by | Purpose |
|---|---|---|---|
| `markets` | seed / Settings | worker, web | code, name, benchmark, currency, source |
| `instruments` | Settings (watchlist) | worker, web | ticker, market, asset_class, sector, name, active |
| `prices_daily` | worker | worker, web (charts) | OHLCV per ticker per date |
| `regimes` | worker | web | per market per `as_of` |
| `snapshots` | worker | web | per ticker per `as_of`: returns, RSI, volume ratio, 52W, relative strength |
| `setups` | worker | web | triggered / near, trigger, stop, target, move needed |
| `setup_edge` | worker | web | per market × setup × horizon |
| `brief_lines` | worker | web, Telegram | severity, section, text, rule, position |
| `holdings` | web | worker | the user's positions across brokers |
| `allocation` | worker | web | per sleeve per `as_of` |
| `lrs_remittances` | web | worker | ledger for LRS/TCS rules |
| `mf_schemes`, `mf_nav`, `mf_metrics` | worker | web | fund universe, NAV history, computed metrics |
| `nfos` | worker | web | open NFOs, first/last seen, matched |
| `swing_proposals`, `swing_positions`, `swing_trades` | worker + web | worker, web | the swing journal |
| `paper_trades` | web | web | simulated trades, kept apart from the journal |
| `settings`, `settings_history` | web (seeded once) | worker, web | all tunable parameters |
| `job_runs` | worker | web | health and audit |

**Retention (keeps the database well under 500 MB):**
- `prices_daily`: 3 years.
- `mf_nav`: 6 years, matched schemes only.
- Computed tables (`snapshots`, `setups`, `brief_lines` …): the last 90 `as_of` runs.
- `job_runs`: 180 days.

A nightly `prune` step enforces this.

## 9. Free-tier budget (estimates)

| Resource | Free limit | v1 estimate | Headroom |
|---|---|---|---|
| Supabase DB size | 500 MB (the database becomes read-only above it) | ~120–180 MB (prices ~30 MB for 300 tickers × 3y; MF NAV ~100 MB; computed ~20 MB) | ~3× |
| Supabase egress | 5 GB/month | < 0.5 GB (one user, precomputed tables) | 10× |
| Supabase inactivity pause | Paused after 7 days idle | Writes 3–4 times a day plus a daily keepalive | n/a |
| GitHub Actions (private repo) | 2,000 min/month | ~400 min (≈ 4 runs/day × ~3 min) | 5× |
| Vercel functions | 300s max per call; Hobby usage caps | Page reads < 1s; Server Actions < 2s | Large |
| Vercel commercial use | Personal only | Personal only | ✔ |
| Order server (from plan step 19.5) | None: about $5 a month, paid by the owner | One small server | n/a |

## 10. Risks and mitigations

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Yahoo throttles or blocks GitHub runner IPs | Medium | Stale prices | Batch requests; retry with backoff; India falls back to bhavcopy; stale flag + alert; last resort: run `jobs refresh_prices` from the laptop against the same database |
| NSE archive blocks cloud IPs | Medium | India fallback fails | Browser-like headers + pacing; alert; laptop fallback |
| Scheduled workflows don't fire on a private free repo, or GitHub disables them | Low–Medium | No refresh | Keepalive job; System page flags a job that hasn't started 12 hours after it was due; fallback trigger via Vercel's daily cron calling `workflow_dispatch` |
| Supabase project pauses | Low | App down | Daily keepalive; System page alert if the last write is more than 36h old |
| DB passes 500 MB | Low | Writes fail (read-only) | Retention + size monitor at 70% / 85% |
| Free-tier terms change | Medium over time | Cost | All limits in one config block; a monthly review item in the System page |
| Service-role key leak | Low | Full DB access | Only in Actions secrets; never in `NEXT_PUBLIC_*`; a CI check greps for it |
| Source format changes (bhavcopy, AMFI) | Medium | Parser breaks | Parsers covered by fixture tests; job fails loudly with a parse error |

## 11. Acceptance criteria (v1 is done when)

1. A fresh clone plus the README steps deploys web, database and worker with no paid plan.
2. The six scheduled jobs run unattended for 7 consecutive days with no manual action; every run appears in `job_runs`.
3. The 07:45 Telegram brief arrives daily and matches the Brief page for that `as_of`.
4. Any account other than `OWNER_EMAIL` cannot read a single row (verified by an RLS test with a second test user).
5. Holdings, watchlist, interests, policy and the LRS ledger can all be edited on a phone, and the next compute run reflects them.
6. Every page renders in under 2s on 4G, with "Data as of" visible.
7. DB size and job health are visible on the System page; a forced job failure produces a Telegram alert.
8. The full test suite (Python and web) passes in CI on every push.

## 12. Later (P2)

- Backtest runs triggered from the UI, with results stored in the database.
- Corporate-action adjustment and an NSE holiday calendar.
- Earnings / results calendar on the Setups page.
- Weekly email digest.
