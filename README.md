> **Cloud version:** see `docs/PRD.md` and `docs/IMPLEMENTATION_PLAN.md` (Vercel + Supabase + GitHub Actions, free tier, single user). Start with `CLAUDE.md`.

# SwingT

End-of-day swing-trading system for NSE cash equity (delivery/CNC, long-only).
Fundamentals decide **what** is tradeable; technicals decide **when**; risk rules decide **how much**;
broker-side GTT orders handle **exits** so nothing needs to poll the market all day.

> Not investment advice. This is tooling for your own capital. Run it in paper mode for at least
> 60 trades before risking money, and keep it to trading capital you can lose without changing your life.

## Daily schedule (IST, trading days)

| Time  | Command                     | What happens |
|-------|-----------------------------|--------------|
| 16:00 | `python -m swingt.cli scan` | EOD scan of the quality universe → ranked proposals with stop, target, qty to Telegram |
| evening | `python -m swingt.cli approve SYM …` | **You** decide. 5–10 minutes. Skip anything you don't understand. |
| 09:10 | `python -m swingt.cli place` | Limit buys (max 0.5% above signal close) |
| 09:30 | `python -m swingt.cli reconcile` | Live only: attaches a GTT OCO (stop + target) to each filled buy |
| 15:45 | `python -m swingt.cli manage` | Detects exits, trails stops after +1R (modifies GTT), flags time stops |
| Sunday | refresh `data/fundamentals.csv` | Export from your screener; quality gate changes quarterly at most |

Example crontab (server clock in IST):
```
0 16 * * 1-5   cd ~/swingt && python -m swingt.cli scan
10 9 * * 1-5   cd ~/swingt && python -m swingt.cli place
30 9 * * 1-5   cd ~/swingt && python -m swingt.cli reconcile
45 15 * * 1-5  cd ~/swingt && python -m swingt.cli manage
```
Add an NSE holiday check before going live.

## Setup

```
pip install -r requirements.txt
python -m pytest -q                         # 12 tests
python -m swingt.cli backtest --synthetic   # plumbing check only — random data has no edge
```

1. **Data for backtests:** put one CSV per symbol (`date,open,high,low,close,volume`) plus `NIFTY 50.csv`
   in a folder, then `python -m swingt.cli backtest --csv-dir that/folder --out trades.csv`.
   Use survivorship-free history (include stocks that left the index) or results will flatter you.
2. **Fundamentals:** `data/fundamentals.csv` with columns
   `symbol,sector,mcap_cr,roce_pct,debt_to_equity,sales_growth_3y_pct,promoter_pledge_pct`.
3. **Universe:** `data/universe.csv` — start with Nifty 200 constituents.
4. **Broker (Zerodha):** the free Kite Connect *Personal* plan covers orders and GTT but has **no market data**;
   the ₹500/month *Connect* plan adds historical candles and live quotes. Set `KITE_API_KEY` and a daily
   `KITE_ACCESS_TOKEN` (login + 2FA each morning).
5. **SEBI retail-algo rules (in force since 1 Apr 2026):** API orders only from a **static IP** whitelisted
   with your broker. A home broadband IP won't do — use a static IP from your ISP or a small cloud VM.
6. **Alerts:** set `SWINGT_TG_TOKEN` and `SWINGT_TG_CHAT`, otherwise messages print to stdout.
7. Flip `mode: live` in `config.yaml` only after the paper-trading gate in the plan is passed.

## Module map

| File | Role |
|------|------|
| `fundamentals.py` | Quality gate (ROCE, leverage, growth, pledge, size) + composite rank |
| `indicators.py`   | SMA/EMA/RSI/ATR/relative strength, all causal |
| `strategy.py`     | Pullback-in-uptrend and volume breakout setups; market regime filter |
| `risk.py`         | 1% risk sizing, position/sector/heat caps |
| `costs.py`        | STT, exchange, SEBI, stamp, GST, DP, slippage; STCG 20% + cess |
| `backtest.py`     | Portfolio backtest with the same rules as live, pessimistic fills |
| `broker.py`       | Paper broker and Kite broker (CNC limit + GTT OCO) |
| `journal.py`      | SQLite audit trail: signals, decisions, positions, trades |
| `cli.py`          | The daily commands |

## Known gaps (fix before live)
- No NSE holiday calendar; no corporate-action adjustment check on CSV data.
- Live `manage` marks a GTT exit at the day's close — reconcile against the contract note.
- Benchmark in backtests is the price index, untaxed; the honest comparison is a Nifty 50 index fund after LTCG.
- Time-stop exits are alerted, not auto-sold.

---

# Dashboard: all markets, mutual funds, crypto, metals

```
pip install -r requirements.txt
python -m swingt.refresh --demo     # offline preview with synthetic data
streamlit run app.py                   # opens http://localhost:8501
python -m swingt.refresh            # real data: prices for every market + FX + mutual funds + NFOs
python -m swingt.cli brief          # the Desk Brief as text / Telegram
```

| Tab | What it shows |
|-----|---------------|
| Desk brief | Rules engine output: regime per market, circuit breakers, allocation vs targets, compliance flags (LRS, TCS, US estate tax, crypto tax), the only trades permitted today, standing orders |
| Markets | Each market's benchmark vs its 200-day average, watchlist breadth |
| Movers | Gainers/losers over 1D/1W/1M across chosen markets, unusual volume, 52-week highs/lows |
| Setups forming | Setups triggered today, instruments within 2% of a trigger, and the historical record of each setup vs the base rate |
| Portfolio | Holdings across brokers valued in INR, allocation vs target, swing journal |
| Mutual funds & NFOs | Funds matching your interests, ranked by 3-year return per unit of risk; NAV movers; open NFOs |

**Choose your data sources** in `config.yaml` → `markets.<M>.source`: `yfinance` (default, global, free),
`bhavcopy` (NSE official, India only) or `kite` (Zerodha, ₹500/month). Mutual funds use AMFI's daily NAV file
and mfapi.in for history; NFOs come from AMFI's new-fund-offer feed (scheme and AMC only, no dates).

**Tell it what you care about:** `data/watchlist.csv` (any Yahoo ticker: `AAPL`, `HSBA.L`, `7203.T`, `BTC-USD`,
`GC=F`, `GOLDBEES.NS`), `interests:` (fund categories, keywords, AMC exclusions), and `policy:` (target weights,
caps, circuit breakers). Record what you own in `data/holdings.csv`.

**Schedule (IST):** `refresh --prices` at 07:30 (US/UK/Japan closes) and 16:30 (India close); `refresh --mf` at 23:30
(AMFI NAVs post in the evening); `cli brief` at 07:45.

**Not verified against live endpoints from the build environment** (its network is sandboxed). Parsers are tested
against the published formats; run `python -m swingt.refresh` once and check the "missing" list it prints.
