# Changelog

All notable changes to swingT, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow [Semantic Versioning](https://semver.org/) (see "Versioning and releases" in `CLAUDE.md`).

There is one product version for the whole repo: `web/package.json` and `worker/pyproject.toml` always carry the same number, and `npm run check:release` fails CI if they differ. Each entry names the PR, and any feature it rolls out is listed under **Rolled out** with its test-lane tag from `web/e2e/features.json`. From 0.5.0 on, each release is tagged `vX.Y.Z` on its merge commit. Versions before 0.5.0 were reconstructed from the git history on 2026-11-23 and have no git tags.

## [Unreleased]

### Added
- **Algos section and daily paper trading** (plan step 20.3, PR #54). Paper only: nothing here sends an order or feeds Signals, Trade or the Journal.
  - **Algos** ranks the four algos the owner kept by paper result, beside holding the same shares and the Nifty 50, and lists the eight dropped ones with their one-year test.
  - Each algo has a page with its rules in plain words, its account day by day, what it holds and sold, and every trade of its one-year test.
  - A new `algo_paper` job runs after the daily price jobs. Each algo has its own pretend ₹5 lakh, buys at the next open and is saved each day; past days and finished trades can't be changed. A half-loaded day waits for the next run, and missed days are caught up.
  - Prices are the app's stored ones, adjusted for splits and bonus issues but not for dividends.
  - Migration `0017_algos`: `algo_versions`, `algo_accounts`, `algo_trades` and `algo_days`, readable by the owner only and written by the worker only. The weekly backup includes them. Applied to the live database on 2026-12-29.
- **The first twelve algos and their one-year test** (plan step 20.2, PR #52). None passed: none beat holding the same shares, and none did better than chance can explain. The owner kept four for paper trading and dropped eight. Results are in `docs/ALGO_RESULTS.md`. Paper only, and no page shows them yet.
- **Orders in Upstox's test mode, approved on your phone** (plan step 19.4, PR #51). No real order can be sent: the order service refuses to start with a live token.
  - Trade has **Review order** for NSE shares, futures and options: what it can lose, cost or margin, charges, and which limits it passes. **Send for approval** asks on your phone, and the request lapses after 2 minutes.
  - **Orders** on Trade shows how each request ended. **Stop new orders** withdraws requests and cancels open test orders; only the phone can allow orders again. Cancelling one order needs the phone too.
  - The order service (`python -m swingt.orders`) checks every limit in the plan with live prices, before asking and again after the approval, and never sends a request twice.
  - DEMO simulates the service and the phone in the browser. System shows whether the service is running.
  - Migration `0015_order_requests`: `order_requests`, `order_events` and `order_service`, with a separate database role for the service. Applied to the live database on 2026-12-25.
- **Algo simulator and honest test** (plan step 20.1, PR #50). Worker only: no page shows it yet, nothing is stored, and nothing can place an order.
  - An algo is a list of rules built from 19 blocks, not code. Bad or unknown rules are refused with a reason.
  - The simulator buys at the next day's open, with the worker's position limits, delivery costs, slippage and tax.
  - The pass mark needs at least 30 trades, a better result than holding the same shares, a fall of no more than 20%, and at most a 1 in 200 chance of being luck.
  - `python -m swingt.algo_sim prices` saves daily prices up to 24 December 2025 unless told otherwise, and `judge` tests one algo over up to a year.
- **Futures and options on Trade, Paper Loop and the Journal** (plan step 19.3, PR #49). Records only: nothing can place an order.
  - Trade has a **Futures & options** switch: pick a share or index, expiry and strike, and see how many lots fit your limits, the most you can lose, the cost or margin, charges and break-even. Futures can be long or short and need a stop; options can only be bought.
  - **Paper trade it** saves the contract to Paper Loop. It shows days to expiry, "Over your limit" when it is, and after expiry an estimated settlement price you can correct.
  - **Log this trade** carries the contract into the Journal. Results of contracts are after an estimate of Upstox's charges and taxes.
  - Portfolio totals leave contracts out, and say so.
  - While the price bridge runs, contracts in an open trade stay priced even after the market moves away from their strike.
  - Migration `0014_fno_trades`: `paper_trades` and `swing_positions` gain the contract and lot size, and paper trades a direction. The database refuses an option sold on its own, a future or share without a stop, and part lots. Applied to the live database on 2026-12-25.
- **Futures and options contracts and prices** (plan step 19.2, PR #48). Data only: no page shows them yet, and nothing can place an order.
  - A daily `fno_contracts` job stores the futures and options of the app's NSE shares, Nifty and Bank Nifty, up to 65 days ahead, with lot size, tick size and expiry.
  - While the price bridge runs, it refreshes the price, bid, ask, open interest and delta of every future and the strikes near the money every 5 minutes in market hours, and the margin for one lot of each future once a day. `--fno-every` changes or stops this.
  - Migration `0013_fno_contracts` adds `fno_contracts` and `fno_quotes`: owner read, worker writes, nothing for signed-out visitors. Applied to the live database on 2026-12-25.

### Rolled out
- **Algos** `@algos`: live in DEMO. LIVE shows them once the owner can sign in (plan step 19.1).
- `@fno`: live. In LIVE it needs sign-in, because Upstox's prices are for the owner's own use.
- `@orders`: DEMO only until the owner starts the order service. Until then, LIVE says it is offline.

### Changed
- GitHub's checks now run the database access tests (`npm run test:db`) and the order service's SQL on a real Postgres (PR #51).
- **Real orders and F&O are now in scope** (plan Phase 19, PR #48): guardrail 7 now allows an order that the owner approves themselves. Nothing that can send one is built yet.

### Fixed
- Prices for the algo simulator (PR #52): a bonus issue that Yahoo adjusted only part of the way back no longer looks like a fall, and days without real trading are left out.
- **Prices around a split or bonus issue** (plan step 17.11, PR #53). Trent showed a 33% fall on 1 January 2026 that never happened, and stood 26.0% below its one-year high instead of 7.3%.
  - A new split now reloads the stock's whole history, so older prices no longer stay at the old level.
  - Made-up prices on NSE market holidays are no longer stored.
  - Migration `0016_trent_prices` repairs the stored prices. Applied to the live database on 2026-12-26.
- Browser tests on Trade, Paper Loop and the Journal no longer fail now and then with "resolved to 2 elements" (PR #50). The app was fine: the tests could catch a hidden copy of the page while it loaded. Tests only.

## [0.10.0] - 2026-12-24

### Added
- **Paper trades that are saved and can be exited** (plan step 12.4, PR #44). Before, "Paper buy" only changed the button's label.
  - Paper Loop has a **New paper buy** form (from a scan pick or any symbol), an **Exit** button on each open position, and a list of closed paper trades with rupee result, return and R.
  - Stop and target start from the stock's triggered setup when there is one, otherwise 5% below the price and 2.5 times the risk. Quantity follows the limits set on Trade.
  - The win rate, average R, open P&L and 30-day track record now count these trades.
  - Signed in on LIVE, they are saved to the account (`paper_trades`). In DEMO, or before signing in, they stay in this browser, and the page says so. Browser-kept LIVE trades can be moved to the account.
  - Migration `0011_paper_trades`: owner-only access, one open paper trade per symbol. Applied to the live database on 2026-12-22. Kept apart from the Journal's real trades.

### Rolled out
- `@paper`: live (was demo-only).

### Changed
- **Next.js 16.5.3 and React 19.3.1** (plan step 17.8, PR #41), up from Next.js 15.5.29 and React 19.1.0 (19.2 bundled). Builds now use Turbopack.
  - `middleware.ts` is now `proxy.ts` (the Next.js 16 name), with the owner gate unchanged. It now runs on Node.js instead of Edge.
  - The ESLint config uses `eslint-config-next`'s own flat config.
  - Three new React Hooks lint rules report the code they flag as warnings until it is migrated (18 places).
  - React 19.3 fixes the hydration bug behind error #418, so the `PageSlot` workaround from PR #40 is removed.
  - The `@shell` regression test now finds the error and Briefing page chunks in the build manifest, because Turbopack chunk names are hashes. It also fails if it holds no chunk back.

### Fixed
- **The stock chart follows the live price** (plan step 17.10, PR #43). The page header moved with live prices while the chart stayed at the stored close.
  - The last candle, the open/high/low/close readout, the line view, the moving averages and RSI now use the same price as the header, live or delayed. A stale price, or one older than the newest bar, changes nothing.
  - In a session that has no stored bar yet, the chart adds a provisional candle (dashed once its price has moved) built only from prices seen since the app was opened. Its open shows as "—" because it isn't known.
  - A line under the chart says how fresh it is: live, delayed, simulated (DEMO) or "Last close" with its date.
- **Header price label** (plan step 17.10, PR #43): "Prices: idle", with the age in seconds in a tooltip, is now "Prices stopped 14 days ago".
- **Missing daily bars** (plan step 17.10, PR #43):
  - Yahoo blanks the close of the last daily bar for some hours after midnight at the exchange, and the job dropped such bars without a word. It now takes the final price Yahoo reports for that same day.
  - NSE gold and silver funds are filed under Metals, so their bars waited for the New York close. They now follow the NSE close.
  - `refresh_prices` reports `partial`, naming the market and dates, when a market's newest bar is older than its last expected session. Exchange holidays aren't known to it, so a holiday also shows this.
- **React hooks lint warnings** (plan step 17.9, PR #42): the 18 places flagged by the React rules that Next.js 16 added are fixed, and the rules are back to errors.
  - Values kept in the browser (navigation width, paper-loop switch, agent panel, risk guardrails, journal notes, trades and chart lines kept in the browser) are read with a new `lib/browser-store.ts` instead of being loaded in a mount effect.
  - The header clock and feed age use a shared clock from the same file.
  - The Journal's "Log this trade" form is filled in on the server from the link.
  - The Journal's Save button now keeps saying "Saved" until the note is edited; before, it switched back at once.
  - Signals counts the last 30 days by IST calendar day.
- **Intermittent hydration error #418** (plan step 17.7, PR #40): about once in 900 loads, a page logged React hydration error #418 and was rebuilt in the browser, which made the Briefing smoke test flaky. The cause is a React 19.2 bug, triggered when a page's code chunk arrives after hydration has started. `AppShell` now hands the page to a small component that React retries correctly. A new `@shell` regression test holds the chunks back to reproduce it.

## [0.9.0] - 2026-12-12

### Added
- **The news analyst, scored** (plan step 18.5, PR #37):
  - A new `news_score` worker job judges each stock view once its horizon has closed, against the measured move beyond the index in units of the stock's usual move: hit, miss or unclear (a called move that stayed within half a usual move), plus the size of the error. Scores can't be edited.
  - It rebuilds the track record by confidence, event type, source, sector, theme and horizon, with sample sizes, and writes it into the analyst's instructions. Groups with at least 10 judged views and a hit rate under 40% get a rule to use low confidence.
  - Each analyst view now shows its outcome once scored and the analyst's hit rate beside it, or "Track record: not enough history yet" below 10 judged views.
  - Migration `0010_news_scores` adds `news_view_scores` and `news_track_record`: owner read, worker writes, deleted with their news item.
- **News analyst views** (plan step 18.4, PR #36; guardrail 10 amendment of 2026-12-11):
  - For each new linked headline, a new `news_analyst` worker job asks **Claude Opus 5.5** (owner decision) for an event type and, per linked stock, sector or theme, a direction (up, down, flat), a horizon (next session or 5 sessions), a confidence and a one-line reason citing the headline.
  - It is a single structured-output call at low effort, with Anthropic's server-side refusal fallback on.
  - The model never gives a number: reasons with digits, and views on targets the headline isn't linked to, are dropped.
  - **Monthly cost cap: $10** (owner decision). A call is made only if its worst case still fits under the cap. Every call's tokens and cost are recorded, including refusals.
  - Views are shown only on the news surfaces (News, Overview's Movers & news, the stock page's News section), under "Analyst view, a forecast, not advice" with "Track record: not enough history yet" until 18.5 scores them. An e2e guardrail check confirms they never appear on Signals, Screener, Picks, Trade, Journal or Paper Loop.
  - Migration `0009_news_views` adds `news_analyses` and `news_views`: owner read, worker writes, and a trigger blocks every update, so views are never edited.
  - Needs `ANTHROPIC_API_KEY` as an Actions secret, and in `worker/.env` for the bridge; until then the job skips.
- **Movers & news** (web, plan step 18.3, PR #34):
  - **Overview** opens with *Movers & news*: up to three of your open trades, then up to three watchlist names, then the day's largest moves. Each row shows the move, the move against its index, and its newest linked headlines with what was measured after them. A *Latest news* panel sits beside it.
  - A new **News** page (in the sidebar under Markets) lists headlines and filings with their linked stocks, themes and sectors. For each stock it shows the measured label ("Large move after the news", "Large move around the news", "Moved before the news" or "Within its usual range"), its move against the index, and over what span.
  - Each **stock page** gets a News section with that stock's headlines and measurements.
  - Every surface carries the note that a measurement shows what happened after a headline, not that the headline caused it.
  - DEMO shows sample headlines, labelled as samples. LIVE reads `news_items` and `news_impacts` and stays empty until a news source is switched on.
  - Registry tag `@news` (status live).
- **The move after the news, measured** (worker, plan step 18.2, PR #33). A new `news_measure` job measures each stock linked to a news item:
  - its move from the price at publication (the bridge's price mark, or else the last close before publication) to now, the next close and the fifth;
  - the same for its index, and the excess move;
  - that excess in units of the stock's usual move (the 60-session standard deviation, scaled by the sessions elapsed).

  Labels: "Large move after the news" (at least 2 usual moves, timed from the price at publication), "Large move around the news" (the same, but timed from a daily close), "Moved before the news" and "Within its usual range". A horizon is frozen once its close is in. It runs after `news` in the daily runs and in the bridge. Migration `0008_news_impacts` (owner read, worker writes; deleted with its news item).
- **News ingestion and linking** (worker, plan step 18.1, PR #32). A new `news` job fetches headlines and filings and links each one to the companies it names (by name, alias or symbol, plus the symbols the source attaches), their sectors, and themes from `worker/swingt/news_themes.yaml` (crude oil, rupee, rates, inflation, monsoon, metals, gold, defence, AI chips, budget and tax, China, US FDA). When a fresh live quote exists it also stamps each linked stock's price, and its index's, at publication. It runs in the daily 07:30 and 16:30 IST Actions runs, and every few minutes from the live bridge with `--news-every 5`. Sources switch on by key: Finnhub (`FINNHUB_API_KEY`) and SEC EDGAR (`SEC_USER_AGENT`). RSS and NSE/BSE announcements stay off until their terms are confirmed. Migration `0007_news` adds `news_items` and `news_price_marks` (owner read, worker writes, 60-day retention).
- **Chart lines follow you across devices** (`@drawings`, plan step 12.3, PR #27). In LIVE, signed in, the lines you draw on a stock's chart are saved to your account (new `chart_drawings` table, owner only, migration `0006_chart_drawings`). The list under the chart says where your lines are kept and shows when they're saving. Lines kept in this browser can be moved to your account with one click. DEMO, and LIVE when signed out, keep lines in the browser as before.

### Changed
- Saving and deleting say what's happening, and deleting can be undone (interaction audit I3, I8 and I9, plan step 17.3, PR #30):
  - The DEMO/LIVE switch flips the moment you click and shows "Switching to LIVE…" while the other data loads, no longer a silent 1.5 s.
  - Journal buttons read "Saving…" while they work. A saved trade shows "Saved RELIANCE · open" and its row briefly highlights. Closing a trade states its result, for example "Closed RELIANCE · +1.17R · +₹700".
  - Deleting a trade, removing a watchlist symbol or deleting a chart line happens at once, with a 5-second **Undo**, replacing the browser's confirmation box. A trade saved to your account is only deleted when the notice expires.
  - Notices appear bottom-right (above the tab bar on phones), are read out politely by screen readers, and rise in over 200 ms unless reduced motion is on.
- Every click to another page is answered at once (interaction audit I2 and I5, plan step 17.2, PR #29):
  - The clicked page shows as current in the menu immediately, not when it arrives.
  - A loading skeleton in the page's usual shape appears while the server works. If a change takes longer than 150 ms without one (the stock page), a thin progress bar runs at the top.
  - A page that fails to load shows "This page didn't load" with **Try again** and **Open overview**, no longer the framework's error screen.
  - Animations stop under the system's reduced-motion setting, including the pulsing dot.
- Pages render in Mumbai (`bom1`), next to you and the database, no longer in Washington, D.C. (`iad1`), and a visited page is kept for 30 seconds, so going back to it is instant (interaction audit I1 and I4, plan step 17.1, PR #28). Signing in clears that cache so signed-in pages show at once.

### Fixed
- **Second pre-open dry run fixes** (PR #38):
  - A price run that starts after a market opens no longer stores the day's first minutes as its close. GitHub started the 07:30 IST run at 09:29 IST on 11 Dec, which put a partial bar under RSI, setups, the trend line and the volume ratio until the evening run. Bars are now kept only once their session has closed (IN 15:30 IST, US 16:00 New York, crypto at UTC midnight).
  - Dividend yields under 1% were stored a hundredfold too high (Apollo Hospitals showed 21%). They now come from the trailing yield, which is a fraction on every yfinance version.
  - Signals opened on Pending and said "No signals match" while setups were near trigger. It now opens on Near trigger when nothing is pending.
- **The menu now highlights the page you clicked at once** (PR #34). The shell's click listener ran after Next's links had cancelled the click's default, so it treated every menu click as already handled and waited for the server. It only looked instant when the page was already prefetched. It now listens in the capture phase.
- **Pre-open dry run fixes** (PR #35), found using LIVE as the owner would before the NSE open:
  - A setup that has not triggered showed "Stop ₹0.00 · Target ₹0.00" and was filed as Expired. It now reads "Near trigger", with "stop and target are set when it triggers", on Signals (with a new Near trigger filter), Picks and the stock page. A Size link no longer carries a zero stop.
  - Briefing said "At least one market is below its 200-day average. No new longs there." even with NIFTY 50 above its average. It now names the markets where new longs are allowed and those where only exits are managed. It also lists near-trigger setups, with how far each is from its trigger.
  - The stock page showed "—" for 3-month and 1-year returns in LIVE. They are now computed from the stored price history.
  - Fundamentals were empty in LIVE because the weekly fundamentals job had not run since launch. It was run once (69 symbols saved).
  - The agent quietly re-ran a generic analysis when asked for options, the order book, intraday volume or support and resistance. It now says first what swingT does not cover: derivatives are out of scope by design; there is no order book or intraday data; support and resistance are not computed yet.
- Much of the text was 10–11 px, and figures were cut off on phones (UX audit F9 and F15, plan step 11.6, PR #26):
  - A new `DESIGN.md` sets a four-size type scale: caption 12, body-small 13, body 14 and title 20. It lives in `globals.css` under `@theme` as `text-caption`, `text-body-sm`, `text-body` and `text-title`, and nothing on screen is smaller than 12 px. All 8–13 px literals and chart font sizes moved onto the scale.
  - Table headers and KPI labels are sentence case at 12 px, no longer 11 px capitals.
  - Icon-only buttons (Ask, remove, delete, month arrows, collapse menu) are at least 32 × 32 px.
  - KPI values shrink with the screen, and sparklines hide on phones, so "₹5,82,591" no longer reads "₹5…" at 375 px.
- Colour was the only signal for gains and losses (UX audit F10, plan step 11.5, PR #25):
  - **Colour-blind colours**, a toggle in the header (and under More → Display on phones), shows gains in blue and losses in orange instead of green and red. The 50-day line on the stock chart turns green so it can't be mistaken for a loss. The choice is kept in a cookie, like the DEMO/LIVE switch, so pages load in the chosen colours.
  - Research's sector bars print their value with its sign ("+5.78%", "−6.88%"), placed clear of the sector names.
  - Changes already carry their sign everywhere. Stops and targets already sit under labelled columns.

### Database
- Migrations applied to the live database (dates in UTC): `0006_chart_drawings` on 2026-12-10 (PR #27), `0007_news` and `0008_news_impacts` on 2026-12-10 (PRs #32, #33), `0009_news_views` on 2026-12-11 (PR #36) and `0010_news_scores` on 2026-12-12 (PR #37), each before its PR merged. 0010 is recorded in the database's migration history as `news_scores`.

### Rolled out
- `@news`: Movers & news on Overview, the News page and the stock page's News section, live (PR #34). LIVE stays empty until a news source key (`FINNHUB_API_KEY` or `SEC_USER_AGENT`) is set as an Actions secret (PRs #32, #33).
- `@news`: the news analyst's views and their scores, live on the news surfaces only (PRs #36, #37). The jobs skip until `ANTHROPIC_API_KEY` is set as an Actions secret.
- `@drawings`: chart lines saved to your account in LIVE when signed in, live (PR #27).
- Interaction audit fixes 17.1–17.3 and UX audit fixes 11.5–11.6, live (PRs #25, #26, #28–#30).

## [0.8.0] - 2026-12-10

### Added
- **Passcode sign-in** (`@signin`, owner request, plan step 12.2a, PR #22). `/login` takes your email and passcode, with a one-time email code as the fallback. The System page shows whether you're signed in, lets you **Set passcode** (8 to 72 characters) and **Sign out**. The passcode is handled by Supabase Auth only; swingT never stores or logs it. Sign-in errors never say whether the email or the passcode was wrong.
- **Chart drawings** (`@drawings`, owner request, plan step 12.1, PR #19). On a stock's price chart you can draw horizontal lines (support, resistance), vertical lines (an event date) and trend lines between two clicked points. Lines can be dragged into place, or set exactly in a list under the chart, which also takes a note and a colour. They're saved per symbol in this browser.

### Changed
- Wayfinding (UX audit F6 and F14, plan step 11.1, PR #16):
  - Each browser tab is titled with its page, for example "Signals · swingT", and a stock page with its symbol ("TCS · swingT").
  - Page titles match the nav: "Paper Loop" (was Paper Trade Loop), "Journal" (was Trade Journal), and one "Briefing" title.
  - The lines under Screener, Signals, Picks, Swing Leaders and Watchlist say what makes each list different.
  - The stock page's back link returns to the page you came from ("← Watchlist"), using a `?from=` value on links into it. Only nav pages are accepted; anything else falls back to Screener.

### Fixed
- **The Journal couldn't log a trade that was still open** (plan step 12.2b, PR #23). Add silently did nothing without an exit price, logged trades lived in one browser only, and nothing tracked open trades.
  - Log a trade you placed with its market, side, entry, quantity, initial stop and optional target. Leave the exit empty while it's open.
  - **Open trades** lists each trade with its last price, P&L, distance to the stop and days held. **Close** it later with the exit price, date and reason, or delete it.
  - Any problem is stated in plain words, for example "Enter the quantity." or "For a short trade, the stop must be above the entry."
  - **LIVE, signed in:** trades are saved to your account (`swing_positions`) and appear on every device. Portfolio lists your open trades at the latest close. Trades you kept in this browser can be moved to your account in one click.
  - **LIVE, signed out:** trades stay in the browser, and the page says so.
  - **DEMO:** unchanged; trades are kept in this browser.
  - **Database (migration `0005_swing_positions_journal`):** `target` is optional; `side`, `notes`, `tags` and `created_at` are added; checks ensure a closed trade has its exit and prices are positive. RLS is unchanged (owner only), and new pgTAP tests cover it.
- Tables and charts (UX audit F12 and F13, plan step 11.4, PR #21):
  - Screener, Swing Leaders and Journal tables scroll with the page instead of inside a fixed-height card (two scrollbars). Their header row stays in view on desktop. Panels clip with `overflow: clip`, so a sticky header works inside them; on narrow screens wide tables still scroll sideways.
  - Paper Loop's open positions take the full width, so Last check is no longer cut off, and the verdict shows once ("Hold", not "HOLD Hold"), coloured by meaning.
  - The equity charts on Overview and Portfolio name their lines ("Portfolio", "Nifty 50"), and the Overview card no longer leaves an empty band under the chart.
  - The Journal's Cumulative R chart titles its axis "R, cumulative", with ticks such as "4R".
- Dates and money were written several ways (UX audit F11, plan step 11.3, PR #20):
  - `lib/format.ts` has three IST date helpers: `dateShort` (8 Dec 2026) for tables, logs and chart tooltips, `dateHeading` (Tue, 8 Dec) for headings, and `dateTick` (08 Dec) for chart axes. They replace six local formats, including the raw `2026-12-08` in the Overview and Journal trade lists.
  - Market cap of a lakh crore or more reads "₹13.26 lakh Cr", no longer "₹13,26,000 Cr".
  - Stops, targets and plan prices keep their currency (Portfolio, Paper Loop, Picks, stock page). Portfolio's "values in ₹" note is replaced, because each position shows its own currency.
  - The journal calendar shows "−₹2.4k" / "+₹1.3k", no longer "-2.4k".
  - Briefing's LRS line gives both units: "₹6.2 lakh of the USD 250,000 limit (about ₹2.2 crore)".
- Copy slips (UX audit F16, plan step 11.7, guardrail 9, PR #18):
  - System shows job names in plain words ("Refresh prices", not `refresh_prices`) and statuses as OK / Failed / Running. An unknown job name is turned into words rather than shown raw.
  - System's agent provider reads "Built-in rules · Bedrock not connected" (or "Bedrock" when it is set up) in place of "Mock · AWS AI connection pending". Only whether the model is set is checked; its value never reaches the page.
  - System's empty state no longer names a secret; it says jobs run in GitHub Actions once its Supabase secrets are set.
  - Briefing: "Weakest SELL labels" matches "Strongest BUY labels".
  - Picks: "Size" is now "Size position". Research: "Run" is now "Run deep dive".
  - Demo business summaries keep acronyms in capitals ("IT services within the IT sector").
  - The `@guardrail` lane now also checks the System page for internal names.
- Controls without a name (UX audit F8, plan step 11.2, PR #17):
  - Screener's four filters show visible labels (Market, Sector, Signal, RSI), and its preset and column buttons are named groups that say which one is selected.
  - Signals' three button groups are labelled Horizon, Market and Status and say which choice is on.
  - Icon-only Ask buttons say what they ask ("Ask the agent: Analyze RELIANCE"), including Research's 12. The screener search, the watchlist's add box, Trade's capital fields, the agent's message box and the sign-in fields all have names.
  - Paper Loop's schedule is a plain list instead of chips that looked like buttons.
  - A new `@guardrail` check opens every page, with the agent panel open, and fails if any button, select, input or text box has no name a screen reader can say. A title or placeholder alone doesn't count.
- An unknown symbol or address showed the framework's default 404 with no way back. Now: "We couldn't find that symbol. Check it or search the screener." with **Open screener**, and "Page not found" with **Open overview** (PR #16).

### Database
- Migration `0005_swing_positions_journal` was applied to the live database on 2026-12-10, before PR #23 merged.

### Rolled out
- `@drawings`: chart drawings on the stock page, saved per symbol in the browser, live (PR #19).
- `@signin`: passcode sign-in, live (PR #22). The owner gate stays off until you remove `AUTH_DISABLED` in Vercel.
- `@journal` and `@portfolio`: open trades are saved to your account and Portfolio lists them in LIVE. Live once you're signed in (PR #23).
- UX audit fixes 11.1–11.4 and 11.7, live (PRs #16, #17, #18, #20, #21).

## [0.7.0] - 2026-12-09

### Added
- **Trading terms explained where they appear** (UX audit F7, plan step 10.5, PR #14):
  - `lib/glossary.ts` gives plain definitions for 14 terms, among them R, R:R, expectancy, last price, BTST, RSI (14), 52-week high, volume vs average, relative strength vs index, trend template, portfolio heat, confidence, score and held. Confidence is described as coming from the rules, not a probability of profit.
  - Definitions show on hover with a dotted underline, using the native `title` pattern as the owner decided. They cover table headers on Screener, Swing Leaders, Signals, Overview, Journal and Paper Loop, and cards on Portfolio, Journal and the stock page.

### Changed
- Spelled out "95% conf." → "95% confidence", "Longterm" → "Long-term", "LTP" → "Last price" and "From 52W high" → "From 52-week high" (PR #14).
- Header: "FEED: SIMULATED" → "Prices: simulated" (LIVE: "Prices: connecting / no data / N live / idle"), and the "PAPER" and "AUTO: OFF" chips are one toggle, "Paper loop: off" (PR #14).

### Fixed
- The position sizer read like an order ticket (UX audit F5, plan step 10.4, guardrails 7 and 10, PR #13):
  - The full-width green BUY and red SELL toggle is now a neutral **Long / Short** switch.
  - "Max safe quantity" is now "Max quantity at your limits".
  - A stop on the wrong side shows its own message, for example "For a long trade, the stop must be below the entry (100)."
  - Placeholders read "e.g. 1450", so they don't look like entered values.
  - A result offers **Log this trade**, which opens the Journal's form filled in, and **Copy order details**, which copies one line ending "place it yourself with your broker".
- LIVE mode showed zeros as if they were results (UX audit F4, plan step 10.3, PR #12):
  - Journal: "Win rate 0.0% · Profit factor 0.00" became "—" with "No closed trades yet". The statistics come from a tested `tradeStats`, which also leaves a figure empty when it can't be measured, such as profit factor with no losing trades.
  - Overview: "₹0 · 0 holdings" became "—" with "No positions recorded".
  - Paper Loop: no longer shows a made-up "Day 18 / 30" with no paper data.
  - Portfolio: says live position tracking isn't connected yet and links to the Journal.
  - The generic message no longer tells the owner to "run the worker jobs".
  - `Empty` accepts one optional action link.
- The same measure showed different numbers on different pages (UX audit F2 and F3, plan step 10.2, PR #11):
  - Signals' first card is now **Pending signals**, the same count as Overview, with "new today" and "in total" beneath. "Today" uses the IST date.
  - Each win rate says what it counts: Journal (all closed trades), Signals (your closed trades, last 30 days) and Paper Loop (closed paper trades).
  - Briefing calls its BUY and SELL counts score labels and says they are not signals.
  - The demo equity curves end at the portfolio value; they started at ₹10 lakh before.
  - Trade's capital is labelled "Planning capital", separate from the portfolio value.
  - Demo trade dates no longer move by a day between pages: they are whole IST days (`istDaysAgo` in `lib/dates.ts`) instead of the current time minus fractional days, cut in UTC.
- Phones: 8 of 13 pages had no route, because the bottom bar held 5 pages and there was no menu. The bar is now Overview, Watchlist, Signals, Portfolio and **More**. More opens `/more`, which lists every page in the sidebar's groups, and is the current tab on any page without a tab of its own. The sidebar, bottom bar and More page share one page list (`components/shell/nav.ts`). UX audit finding F1, plan step 10.1 (PR #10).

### Rolled out
- `@shell`: the `/more` page and the More tab on phones, live (PR #10).
- Plain-language definitions for trading terms, under the existing `@signals`, `@overview`, `@journal`, `@portfolio`, `@stock` and `@screener` tags, live (PR #14).

## [0.6.0] - 2026-12-07

### Added
- **Assistant watchlist check** (`@watchcheck`, PR #8). Ask "What changed on my watchlist?" (today, this week or this month). For each saved symbol the assistant shows:
  - its move against its home index over the same sessions;
  - that move compared with the name's usual move over the last 60 sessions;
  - whether it crossed its 200-day average, or its RSI crossed 70 or 30.

  Flagged names come first. Every figure is in the evidence ledger; there are no BUY/SELL labels and no view on any name. The agent panel now sends the browser watchlist with each question (at most 25 symbols). The method is inspired by the Bigdata.com watchlist skill; no text or code was copied.
- Live bridge reads Upstox's read-only **Analytics Token** (`UPSTOX_ANALYTICS_TOKEN`, valid one year, cannot place orders) in place of the daily OAuth token, which stays as a fallback. The bridge loads `worker/.env` itself, printing only the variable names, never values. `--any-hours` polls outside NSE hours to check a token. `worker/.env.example` lists the names (PR #6).

### Fixed
- LIVE mode: the assistant's market-regime step had no index history (`repo.indexBars` returned nothing). It now reads Nifty, S&P 500, FTSE and Nikkei closes from `prices_daily` (PR #8).
- LIVE mode in production never read `quotes_live`: the public Supabase URL and key in Vercel started with a hidden byte-order mark (U+FEFF), so every browser read failed silently. Both variables were re-set without it and production was redeployed on 2026-11-26 (config only, no code change) (PR #6).
- The bridge reported an empty `KEY=` line in `.env` as loaded, which hid a missing service key (PR #6).
- Watchlist: Indian symbols saved in one data mode vanished in the other, because DEMO uses `RELIANCE` and live data uses `RELIANCE.NS`. Saved symbols now match with or without the `.NS`/`.BO` suffix, on the watchlist and the stock page's Watch button (`web/lib/symbols.ts`) (PR #7).

### Rolled out
- `@watchcheck`: assistant watchlist check, live (PR #8).
- `@live`: real India prices from the Upstox bridge, checked in NSE hours on 2026-12-07 (PR #6).

### Operations
- No database migrations in this release.
- Actions secrets fixed (`SUPABASE_URL` re-set without a byte-order mark, `SUPABASE_SERVICE_ROLE_KEY` added). Supabase was restored from a free-tier pause, and the first `seed`, `backfill` and `compute` run loaded live data on 2026-12-07.

## [0.5.0] - 2026-11-23

### Added
- **Test lane** (PR #4): Playwright end-to-end suite in DEMO mode (`npm run e2e`), with one tag per feature, a `@smoke` page check on every change, and `npm run e2e:affected` to run the tests for changed files plus smoke. The feature registry is `web/e2e/features.json`. CI runs the full suite on every PR.
- Playwright MCP server in `.mcp.json`, for driving the app from Claude Code while a change is being built.
- `npm run check:release`: checks that web and worker versions match, that this changelog has the current version, and that every feature has an e2e tag.
- System page shows the app version and links to this changelog.

### Fixed
- Journal calendar: in IST each day's P&L showed one day early, and the UTC server rendered a different calendar from the browser (React hydration error #418). Calendar dates are now IST date strings (`web/lib/dates.ts`). The e2e server runs in UTC with an IST browser, so this class of bug fails locally too (PR #4, found by the new CI lane).
- Overview equity-curve axis showed "₹0 Cr"; amounts now use lakh or crore by size (PR #3).
- Briefing and Portfolio showed different portfolio heat in DEMO; both use one formula now (PR #3).
- US trades showed dollar prices without a currency next to rupee P&L (PR #3).
- Stock page price did not update with live or simulated ticks (PR #3).
- Watchlist: Enter adds the symbol, duplicates show a hint, and the list no longer flashes "empty" while loading (PR #3).

### Changed
- Copy: broker is Upstox for NSE/BSE. The paper loop says "Simulated only: no orders are sent", in line with guardrail 7 (PR #3).
- Web and worker versions aligned at 0.4.0, the version in production (PR #4), then released as 0.5.0.

### Rolled out
- `@system` App version and changelog link on the System page.
- `@journal` Calendar P&L on the correct IST day.
- `@overview` `@briefing` `@portfolio` `@stock` `@watchlist` `@paper` `@trade` Fixes and copy changes listed above.
- Engineering: test lane in CI on every PR; production smoke lane after each release (`E2E_BASE_URL=<production URL> npm run e2e:smoke`).

## [0.4.0] - 2026-11-23

### Added
- Live price bridge: `worker/swingt/live.py` streams Upstox (NSE), Finnhub (US) and Binance (crypto) prices into `quotes_live` (migration 0004), and the browser receives them over Supabase Realtime. Throttled to ≥ 30 s per changed price, with a 120 s heartbeat and 60 symbols per feed (PR #2).
- Agent tests (vitest) and a 40-case intent bench, `npm run bench:intents` (PR #1).

### Rolled out
- `@live` Live prices on Watchlist, Screener and the header feed label. Simulated ticks in DEMO; LIVE waits for the owner's Upstox token.

## [0.3.0] - 2026-11-22

### Added
- Pro interface: 13 pages, DEMO/LIVE data switch, docked agent panel.
- Agent pipeline: orchestrator, quant, governance and explainability, with an evidence ledger and a claim verifier.

### Rolled out
- `@shell` `@overview` `@briefing` `@watchlist` `@research` `@signals` `@paper` `@portfolio` `@trade` `@journal` `@agent`

## [0.2.0] - 2026-11-21

### Added
- Cloud worker jobs on GitHub Actions, fundamentals refresh, first dashboard pages.
- Temporary `AUTH_DISABLED` flag; assistant hidden behind `ASSISTANT_ENABLED`.

### Rolled out
- `@screener` `@stock` `@system`

## [0.1.0] - 2026-11-20

### Added
- Repo restructured into `worker/`, `local/` and `web/`; renamed swingT.
- Assistant chat with specialist agents; owner-only email OTP sign-in.
- Delivery workflow, agent rules and guardrails in `CLAUDE.md`.

### Security
- Next.js upgraded to 15.5.29 (security patch).
- `search_path` set on the settings trigger; public `EXECUTE` revoked on owner helper functions.

### Rolled out
- `@guardrail` Single-user owner gate, no secrets in the browser, plain-language labels.
