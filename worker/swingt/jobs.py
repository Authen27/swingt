"""Cloud jobs: python -m swingt.jobs <job> [--markets IN,US] [--days N] [--dry-run]

Jobs
  seed                 markets + instruments from config.yaml and swingt/universe.csv (idempotent)
  refresh_prices       incremental daily OHLCV into prices_daily (yfinance)
  backfill             like refresh_prices but always fetches --days of history
  refresh_fundamentals company metrics from yfinance into fundamentals (weekly is enough)
  compute              regimes, snapshots, setups, setup_edge -> one compute_runs row
  fno_contracts        futures and options contracts from Upstox's public file into fno_contracts
  algo_paper           paper trades the kept algos on their own pretend accounts (plan Phase 20); no orders
  prune                retention via public.prune()
  keepalive            one tiny read so the free project is never paused

Not yet ported to the cloud (exit 0 with a note): refresh_mf, compute_funds, brief.
Trading logic (strategy/indicators/analytics) is reused unchanged.
"""
from __future__ import annotations

import argparse
import datetime as dt
import os
import sys

import numpy as np
import pandas as pd
import yaml

from . import analytics, indicators

HERE = os.path.dirname(__file__)
CONFIG = os.environ.get("SWINGT_CONFIG", os.path.join(HERE, "..", "..", "local", "config.yaml"))
UNIVERSE = os.path.join(HERE, "universe.csv")
EDGE_HORIZONS = (5, 10, 20)
PENDING = {"refresh_mf", "compute_funds", "brief"}


def load_cfg(path: str = CONFIG) -> dict:
    with open(path, encoding="utf-8") as f:
        return yaml.safe_load(f)


def _num(x):
    if x is None:
        return None
    try:
        v = float(x)
    except (TypeError, ValueError):
        return None
    return None if np.isnan(v) or np.isinf(v) else v


# ====================================================================== pure computation (tested)
def universe_rows(cfg: dict, universe: pd.DataFrame) -> tuple[list[dict], list[dict]]:
    markets = [{"code": m, "name": c["name"], "benchmark": c["benchmark"], "currency": c["currency"],
                "source": c.get("source", "yfinance"), "active": True} for m, c in cfg["markets"].items()]
    inst = {r.ticker: {"ticker": r.ticker, "market": r.market, "asset_class": r.asset_class,
                       "sector": r.sector, "name": r.name, "active": True}
            for r in universe.itertuples(index=False)}
    for m, c in cfg["markets"].items():
        inst.setdefault(c["benchmark"], {"ticker": c["benchmark"], "market": m, "asset_class": "index",
                                         "sector": "Benchmark", "name": f"{c['name']} benchmark", "active": True})
    return markets, list(inst.values())


def build_outputs(prices: dict[str, pd.DataFrame], instruments: pd.DataFrame, cfg: dict) -> dict:
    """prices: {ticker: OHLCV df indexed by date}. Returns rows per output table (no as_of)."""
    out = {"regimes": [], "snapshots": [], "setups": [], "setup_edge": []}
    sectors = dict(zip(instruments["ticker"], instruments["sector"].fillna("")))
    for m, mc in cfg["markets"].items():
        bench = prices.get(mc["benchmark"])
        rg = analytics.regime(bench, cfg)
        last = bench.index[-1].date() if bench is not None and len(bench) else None
        stale = last is None or (dt.date.today() - last).days > (3 if m == "CRYPTO" else 5)
        out["regimes"].append({"market": m, "state": rg["state"], "close": rg.get("close"), "sma": rg.get("sma"),
                               "dist_pct": rg.get("dist_pct"), "chg_1d_pct": rg.get("chg_1d_pct"), "stale": stale})

        tick = instruments.loc[(instruments["market"] == m) & (instruments["asset_class"] != "index"), "ticker"]
        data = analytics.enrich_all({t: prices[t] for t in tick if t in prices}, cfg, bench)
        if not data:
            continue
        snap = analytics.snapshot(data, sectors, m)
        for r in snap.to_dict("records"):
            out["snapshots"].append({
                "ticker": r["symbol"], "market": m, "d": r["date"], "close": r["close"],
                "chg_1d_pct": r["chg_1d_pct"], "chg_1w_pct": r["chg_1w_pct"], "chg_1m_pct": r["chg_1m_pct"],
                "vol_x_avg": r["vol_x_avg"], "rsi": r["rsi"], "above_200dma": r["above_200dma"],
                "above_50ema": r["above_50ema"], "pct_from_52w_high": r["pct_from_52w_high"],
                "new_52w_high": r["new_52w_high"], "new_52w_low": r["new_52w_low"],
                "rs_vs_bench_3m_pct": r["rs_vs_nifty_3m_pct"]})
        for df, status in ((analytics.setups_today(data, cfg), "triggered"),
                           (analytics.setups_near(data, cfg), "near")):
            for r in (df.to_dict("records") if not df.empty else []):
                out["setups"].append({
                    "ticker": r["symbol"], "market": m, "setup": r["setup"], "status": status,
                    "close": r.get("close"), "trigger": r.get("trigger"), "needs_pct": r.get("needs_pct"),
                    "stop": r.get("stop"), "target": r.get("target"), "note": r.get("note")})
        for h in EDGE_HORIZONS:
            e = analytics.setup_edge(data, cfg, h)
            for r in e.to_dict("records"):
                setup = {"any day (base rate)": "base"}.get(r["Setup"], r["Setup"])
                out["setup_edge"].append({
                    "market": m, "setup": setup, "horizon": h, "times_seen": int(r["Times seen"]),
                    "pct_higher": r[f"% higher after {h} sessions"],
                    "median_ret": r[f"Median {h}-session return %"],
                    "worst_decile": r["Worst 10% of outcomes %"]})
    return out


FUND_FIELDS = {
    "market_cap": "marketCap", "pe_ttm": "trailingPE", "pe_forward": "forwardPE", "pb": "priceToBook",
    "ps_ttm": "priceToSalesTrailing12Months", "ev_ebitda": "enterpriseToEbitda", "peg": "trailingPegRatio",
    "roe": "returnOnEquity", "roa": "returnOnAssets", "gross_margin": "grossMargins",
    "operating_margin": "operatingMargins", "profit_margin": "profitMargins",
    "revenue_growth": "revenueGrowth", "earnings_growth": "earningsGrowth",
    "debt_to_equity": "debtToEquity", "current_ratio": "currentRatio",
    "dividend_yield": "dividendYield", "payout_ratio": "payoutRatio", "beta": "beta",
    "eps_ttm": "trailingEps", "book_value": "bookValue", "revenue": "totalRevenue",
    "free_cash_flow": "freeCashflow", "target_mean_price": "targetMeanPrice",
}
PCT_FIELDS = {"roe", "roa", "gross_margin", "operating_margin", "profit_margin", "revenue_growth",
              "earnings_growth", "payout_ratio"}


def fundamentals_row(ticker: str, info: dict) -> dict:
    row = {"ticker": ticker, "currency": info.get("financialCurrency") or info.get("currency"),
           "industry": info.get("industry"), "summary": (info.get("longBusinessSummary") or "")[:1200] or None,
           "updated_at": dt.datetime.now(dt.timezone.utc)}
    for col, key in FUND_FIELDS.items():
        v = _num(info.get(key))
        if v is not None and col in PCT_FIELDS:
            v *= 100  # store percentages as 0-100
        row[col] = v
    # yfinance reports dividendYield already in percent (0.21 means 0.21%). trailingAnnualDividendYield is a
    # fraction on every version, so prefer it; the old "below 1 means a fraction" guess inflated every yield
    # under 1% a hundredfold (Apollo Hospitals showed 21%, dry run 2026-12-11).
    tr = _num(info.get("trailingAnnualDividendYield"))
    if tr is not None:
        row["dividend_yield"] = tr * 100
    return row


# ====================================================================== jobs
def _db():
    from .cloud import CloudDB
    return CloudDB()


def _instruments(db, markets: list[str] | None) -> pd.DataFrame:
    df = pd.DataFrame(db.select("instruments", {"select": "ticker,market,asset_class,sector,name",
                                                "active": "eq.true"}))
    if df.empty:
        raise RuntimeError("instruments is empty - run the seed job first")
    return df[df["market"].isin(markets)] if markets else df


def job_seed(db, cfg, a, detail):
    markets, inst = universe_rows(cfg, pd.read_csv(UNIVERSE))
    if a.dry_run:
        detail.update(markets=len(markets), instruments=len(inst))
        return
    db.upsert("markets", markets, "code")
    db.upsert("instruments", inst, "ticker")
    detail.update(markets=len(markets), instruments=len(inst))


def bar_closed(market: str | None, d: dt.date, now: dt.datetime) -> bool:
    """False for a daily bar whose session has not closed yet. A run that starts after the open (GitHub delays
    scheduled runs, by two hours on 11 Dec) would otherwise store a few minutes of trading as that day's close.
    Markets without a known session (FX) are kept as they are."""
    from .news_measure import CLOSE, session_close_utc
    if market not in CLOSE:
        return True
    close = session_close_utc(d, market)
    if market == "CRYPTO":  # a UTC day's bar closes at the next midnight
        close += dt.timedelta(days=1)
    return now >= close


def session_market(ticker: str, market: str | None) -> str | None:
    """The market whose session a symbol trades in: gold and silver funds on the NSE are filed under METALS."""
    return "IN" if ticker.endswith(".NS") else market


def last_session(market: str, now: dt.datetime) -> dt.date:
    """The newest day whose session has closed. Exchange holidays are not known here, so a holiday counts too."""
    d = now.date() + dt.timedelta(days=1)
    while not bar_closed(market, d, now) or (market != "CRYPTO" and d.weekday() > 4):
        d -= dt.timedelta(days=1)
    return d


LATE_SHARE = 0.2  # a market counts as behind when more than this share of its symbols misses the last session


def markets_behind(newest: dict[str, dt.date], market_of: dict[str, str], now: dt.datetime) -> dict[str, dict]:
    """Markets whose stored bars stop before the last expected session. newest: {ticker: last stored day}."""
    from .news_measure import CLOSE
    days: dict[str, list[dt.date]] = {}
    for t, d in newest.items():
        m = session_market(t, market_of.get(t))
        if m in CLOSE:
            days.setdefault(m, []).append(d)
    out = {}
    for m, ds in days.items():
        want = last_session(m, now)
        late = sum(d < want for d in ds)
        if max(ds) < want or late > LATE_SHARE * len(ds):
            out[m] = {"expected": want.isoformat(), "newest": max(ds).isoformat(), "behind": late, "of": len(ds)}
    return out


def job_refresh_prices(db, cfg, a, detail, force_days: int | None = None, now: dt.datetime | None = None):
    from .sources import YFinanceSource
    inst = _instruments(db, a.markets)
    tickers = sorted(set(inst["ticker"]) | set(cfg.get("fx", {}).values()) if not a.markets else set(inst["ticker"]))
    lasts = {r["ticker"]: r["last_d"] for r in db.rpc("last_price_dates")} if not force_days else {}
    hist = force_days or cfg["data"]["history_days"]
    fresh = [t for t in tickers if t in lasts]
    new = [t for t in tickers if t not in lasts]
    got: dict[str, pd.DataFrame] = {}
    src = YFinanceSource()
    if new:
        got.update(src.fetch(new, dt.date.today() - dt.timedelta(days=hist)))
    if fresh:
        start = min(dt.date.fromisoformat(lasts[t]) for t in fresh) - dt.timedelta(days=7)
        got.update(src.fetch(fresh, start))
        # Yahoo restates every earlier price after a split, so the stored history has to be loaded again
        split = [t for t in fresh if t in got and got[t].attrs.get("split")]
        for t in split:
            first = db.select("prices_daily", {"select": "d", "ticker": f"eq.{t}", "order": "d", "limit": 1})
            got.update(src.fetch([t], dt.date.fromisoformat(first[0]["d"])))
        if split:
            detail["split_history_reloaded"] = split
    market_of = dict(zip(inst["ticker"], inst["market"]))
    now = now or dt.datetime.now(dt.timezone.utc)
    rows = [{"ticker": t, "d": idx.date(), "open": r.open, "high": r.high, "low": r.low,
             "close": r.close, "volume": r.volume}
            for t, df in got.items() for idx, r in df.iterrows()
            if bar_closed(session_market(t, market_of.get(t)), idx.date(), now)]
    detail["open_bars_skipped"] = sum(len(df) for df in got.values()) - len(rows)
    missing = sorted(set(tickers) - set(got))
    detail.update(tickers=len(tickers), fetched=len(got), rows=len(rows), missing=missing[:20])
    if missing and len(missing) > 0.2 * len(tickers):
        detail["partial"] = True
    newest = {t: dt.date.fromisoformat(d) for t, d in lasts.items() if t in market_of}
    for r in rows:
        newest[r["ticker"]] = max(r["d"], newest.get(r["ticker"], r["d"]))
    behind = markets_behind(newest, market_of, now)
    if behind:  # shown on the System page, so plain words
        detail["partial"] = True
        detail["behind"] = "; ".join(f"{m} newest {b['newest']}, expected {b['expected']} unless a holiday "
                                     f"({b['behind']} of {b['of']} symbols)" for m, b in sorted(behind.items()))
    if not a.dry_run and rows:
        db.upsert("prices_daily", rows, "ticker,d")


def _load_prices(db, tickers: list[str], days: int) -> dict[str, pd.DataFrame]:
    since = (dt.date.today() - dt.timedelta(days=days)).isoformat()
    out: dict[str, pd.DataFrame] = {}
    for i in range(0, len(tickers), 40):
        chunk = tickers[i:i + 40]
        lst = ",".join(f'"{t}"' for t in chunk)
        rows = db.select("prices_daily", {"select": "ticker,d,open,high,low,close,volume",
                                          "ticker": f"in.({lst})", "d": f"gte.{since}", "order": "ticker,d"})
        if not rows:
            continue
        df = pd.DataFrame(rows)
        df["d"] = pd.to_datetime(df["d"])
        for t, g in df.groupby("ticker"):
            out[t] = g.set_index("d")[["open", "high", "low", "close", "volume"]].astype(float).fillna(0.0)
    return out


def job_compute(db, cfg, a, detail):
    inst = _instruments(db, None)
    prices = _load_prices(db, sorted(inst["ticker"]), cfg["data"]["history_days"] + 30)
    res = build_outputs(prices, inst, cfg)
    detail.update({k: len(v) for k, v in res.items()})
    if a.dry_run:
        return
    as_of = dt.datetime.now(dt.timezone.utc).replace(microsecond=0)
    db.insert("compute_runs", [{"as_of": as_of, "scope": "all"}])
    for table, keys in (("regimes", "as_of,market"), ("snapshots", "as_of,ticker"),
                        ("setups", "as_of,ticker,setup"), ("setup_edge", "as_of,market,setup,horizon")):
        rows = [{"as_of": as_of, **r} for r in res[table]]
        if table == "setups":  # a ticker can be both triggered and near for one setup only once
            rows = list({(r["ticker"], r["setup"]): r for r in rows}.values())
        if rows:
            db.upsert(table, rows, keys)
    detail["as_of"] = as_of.isoformat()


def job_algo_paper(db, cfg, a, detail):
    """Carry every algo's paper account on to the newest complete day. Safe to run again: a day is only done once."""
    from . import algo_paper
    inst = _instruments(db, ["IN"])
    shares = inst[inst["asset_class"] == "equity"]
    accounts = {r["version_id"]: r["state"] for r in db.select("algo_accounts", {"select": "version_id,state"})}
    # a share an account still holds stays in, even after it is taken off the app's list
    tickers = sorted(set(shares["ticker"]).union(*(s["closes"] for s in accounts.values())))
    p = algo_paper.panel(_load_prices(db, [*tickers, algo_paper.INDEX], cfg["data"]["history_days"] + 30))
    sectors, names = ({r["ticker"]: r[k] or "" for r in shares.to_dict("records")} for k in ("sector", "name"))
    get = {"select": "id,key,rules", "order": "id"}
    versions = db.select("algo_versions", get)
    if not versions:
        set_, tests = algo_paper.first_set()
        rows = [{"key": x["key"], "version": 1, "rules": x, "test": tests[x["key"]]} for x in set_]
        if not a.dry_run:
            db.insert("algo_versions", rows)
            versions = db.select("algo_versions", get)
        else:
            versions = [{"id": i, **r} for i, r in enumerate(rows, 1)]
    detail.update({"bought": 0, "sold": 0, "prices_up_to": str(p.close.index[-1].date())})
    for v in versions:
        was = accounts.get(v["id"])
        if was is None and v["key"] not in algo_paper.KEPT:
            continue
        before = was and was["last_day"]
        state, trades, days = algo_paper.advance(was, v["rules"], p, cfg, sectors, names)
        if not days:
            continue
        if was is None:
            detail["started"] = detail.get("started", 0) + 1
        else:
            detail["bought"] += sum(t["entry_day"] > before for t in trades)
            detail["sold"] += sum(t["exit_day"] is not None for t in trades)
        if not a.dry_run:
            db.rpc("algo_save", {"p_version": v["id"], "p_before": before, "p_state": state, "p_trades": trades, "p_days": days})


def job_refresh_fundamentals(db, cfg, a, detail):
    import time
    import yfinance as yf
    inst = _instruments(db, a.markets)
    tick = inst.loc[inst["asset_class"].isin(["equity", "etf"]), "ticker"].tolist()
    rows, failed = [], []
    for t in tick:
        try:
            info = yf.Ticker(t).info or {}
            if info:
                rows.append(fundamentals_row(t, info))
            else:
                failed.append(t)
        except Exception:
            failed.append(t)
        time.sleep(0.4)
    detail.update(tickers=len(tick), saved=len(rows), failed=failed[:20])
    if failed and len(failed) > 0.2 * len(tick):
        detail["partial"] = True
    if not a.dry_run and rows:
        db.upsert("fundamentals", rows, "ticker")


def job_news(db, cfg, a, detail):
    """Fetch news and filings, link them to stocks, sectors and themes, and stamp prices at publication (18.1).

    Sources switch on by configuration and keys: Finnhub with FINNHUB_API_KEY, SEC EDGAR with SEC_USER_AGENT (the
    SEC asks for a descriptive User-Agent), RSS feeds listed under news.rss once their terms are checked.
    """
    from . import news
    ncfg = cfg.get("news") or {}
    hours = int(ncfg.get("lookback_hours", 48))
    since = dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=hours)
    inst = _instruments(db, None)
    us = inst.loc[(inst["market"] == "US") & inst["asset_class"].isin(["equity", "etf"]), "ticker"].tolist()
    items, used = [], []
    if ncfg.get("finnhub", True) and os.environ.get("FINNHUB_API_KEY"):
        items += news.fetch_finnhub(us, since.date(), os.environ["FINNHUB_API_KEY"]); used.append("finnhub")
    if ncfg.get("sec", True) and os.environ.get("SEC_USER_AGENT"):
        items += news.fetch_sec(us, since, os.environ["SEC_USER_AGENT"]); used.append("sec")
    if ncfg.get("rss"):
        items += news.fetch_rss(ncfg["rss"]); used.append("rss")
    items = [i for i in items if i.published_at >= since]

    themes = news.load_themes()
    index = news.build_index(inst.to_dict("records"), themes)
    seen = {r["url_hash"] for r in db.select("news_items", {"select": "url_hash", "published_at": f"gte.{since.isoformat()}"})} \
        if not a.dry_run else set()
    rows, keep = {}, []
    for it in items:
        ln = news.link(it.headline, it.summary, it.hints, index, themes)
        if not (ln.symbols or ln.themes):
            continue  # unlinked headlines are noise here
        row = news.to_row(it, ln)
        if row["url_hash"] in seen or row["url_hash"] in rows:
            continue
        rows[row["url_hash"]] = row
        keep.append((it, ln))
    detail.update(sources=",".join(used) or "none", fetched=len(items), linked=len(rows))
    if a.dry_run:
        for it, ln in keep[:15]:
            print(f"{it.published_at:%d %b %H:%M} {it.source:<12} {it.headline[:80]!r} -> {ln.symbols} {ln.sectors} {ln.themes}")
        return
    if not rows:
        return
    saved = db.insert("news_items", list(rows.values()), returning=True)
    bench = {m: c["benchmark"] for m, c in cfg["markets"].items()}
    index_of = {r["ticker"]: bench.get(r["market"]) for r in inst.to_dict("records")}
    quotes = {q["ticker"]: (q["ltp"], dt.datetime.fromisoformat(q["ts"])) for q in db.select("quotes_live", {"select": "ticker,ltp,ts"})}
    marks = []
    for r in saved:
        marks += news.price_marks(r["id"], dt.datetime.fromisoformat(r["published_at"]), r["symbols"], quotes, index_of)
    if marks:
        db.upsert("news_price_marks", marks, "news_id,symbol")
    detail.update(saved=len(saved), price_marks=len(marks))


def job_news_analyst(db, cfg, a, detail):
    """The news analyst's views on recent linked headlines (18.4), within a monthly cost cap.

    Needs ANTHROPIC_API_KEY. Each headline is analysed once; refusals and invalid answers are recorded with their
    cost and not retried. An API error stops the run without recording, so the headline is tried again next run.
    """
    from . import news_analyst as na
    acfg = (cfg.get("news") or {}).get("analyst") or {}
    s = na.Settings(model=acfg.get("model", "claude-opus-5-5"), effort=acfg.get("effort", "low"),
                    max_tokens=int(acfg.get("max_tokens", 4000)), monthly_cap_usd=float(acfg.get("monthly_cap_usd", 10)),
                    max_per_run=int(acfg.get("max_per_run", 20)))
    if not acfg.get("enabled", True):
        detail["skipped"] = "disabled in config"; return
    now = dt.datetime.now(dt.timezone.utc)
    since = (now - dt.timedelta(hours=int(acfg.get("lookback_hours", 48)))).isoformat()
    items = db.select("news_items", {"select": "id,headline,summary,source,kind,published_at,symbols,sectors,themes",
                                     "published_at": f"gte.{since}", "order": "published_at.desc"})
    done = {r["news_id"] for r in db.select("news_analyses", {"select": "news_id", "news_id": _in([i["id"] for i in items])})} \
        if items else set()
    todo = [i for i in items if i["id"] not in done][: s.max_per_run]
    month = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0).isoformat()
    spend = sum(float(r["cost_usd"]) for r in db.select("news_analyses", {"select": "cost_usd", "created_at": f"gte.{month}"}))
    detail.update(pending=len(todo), month_spend_usd=round(spend, 4), cap_usd=s.monthly_cap_usd, model=s.model)
    inst = _instruments(db, None)
    names = {r["ticker"]: (r["name"] or r["ticker"], r["sector"] or "-") for r in inst.to_dict("records")}
    from . import news_score
    track = news_score.track_record_text(db.select("news_track_record", {"select": "grp,value,views,hits,misses,unclear"}))
    if a.dry_run:
        for it in todo[:5]:
            print(na.user_message(it, names, track), "\n---")
        return
    if not os.environ.get("ANTHROPIC_API_KEY"):
        detail["skipped"] = "ANTHROPIC_API_KEY not set"; return
    import anthropic
    client = anthropic.Anthropic()
    made = views = 0
    for it in todo:
        if not na.within_cap(spend, s):
            detail["capped"] = True
            break
        try:
            res = na.analyse(client, it, names, track, s)
        except anthropic.APIError as e:
            detail["api_error"] = type(e).__name__
            break
        row = db.insert("news_analyses", [{"news_id": it["id"], "status": res.status, "event_type": res.event_type,
                                           "model": res.model[:60], "prompt_version": na.PROMPT_VERSION,
                                           "input_tokens": res.input_tokens, "output_tokens": res.output_tokens,
                                           "cost_usd": res.cost_usd, "note": res.note[:300]}], returning=True)[0]
        if res.views:
            db.insert("news_views", [{"analysis_id": row["id"], "news_id": it["id"], **v} for v in res.views])
        spend += res.cost_usd; made += 1; views += len(res.views)
    detail.update(analysed=made, views=views, month_spend_usd=round(spend, 4))


def job_news_score(db, cfg, a, detail):
    """Score the analyst's stock views whose horizon has closed, then rebuild its track record (18.5)."""
    from . import news_score as ns
    views = db.select("news_views", {"select": "id,news_id,target,direction,horizon,confidence", "kind": "eq.symbol"})
    scored = {r["view_id"] for r in db.select("news_view_scores", {"select": "view_id"})}
    todo = [v for v in views if v["id"] not in scored]
    impacts = {}
    if todo:
        for r in db.select("news_impacts", {"select": "news_id,symbol,horizon,z,excess_pct", "final": "eq.true",
                                            "horizon": "in.(1d,5d)", "news_id": _in(sorted({v["news_id"] for v in todo}))}):
            impacts[(r["news_id"], r["symbol"], r["horizon"])] = r
    rows = []
    for v in todo:
        m = impacts.get((v["news_id"], v["target"], "1d" if v["horizon"] == 1 else "5d"))
        if m:
            rows.append({"view_id": v["id"], "news_id": v["news_id"], "measured_z": m["z"], "excess_pct": m["excess_pct"],
                         **ns.score(v["direction"], m["z"])})
    detail.update(pending=len(todo), scored=len(rows))
    if a.dry_run:
        for r in rows[:10]:
            print(r)
        return
    if rows:
        db.insert("news_view_scores", rows)
    # Rebuild the track record from every stored score (the last 60 days, the news retention window).
    all_scores = db.select("news_view_scores", {"select": "view_id,news_id,outcome"})
    if not all_scores:
        return
    by_view = {v["id"]: v for v in views}
    ids = sorted({s["news_id"] for s in all_scores})
    items = {r["id"]: r for r in db.select("news_items", {"select": "id,source,themes", "id": _in(ids)})}
    events = {r["news_id"]: r["event_type"] for r in db.select("news_analyses", {"select": "news_id,event_type", "news_id": _in(ids)})}
    sector = {r["ticker"]: r["sector"] for r in _instruments(db, None).to_dict("records")}
    flat = []
    for s in all_scores:
        v, it = by_view.get(s["view_id"]), items.get(s["news_id"], {})
        if not v:
            continue
        flat.append({"outcome": s["outcome"], "confidence": v["confidence"], "horizon": v["horizon"],
                     "event_type": events.get(s["news_id"]), "source": it.get("source"),
                     "sector": sector.get(v["target"]), "themes": it.get("themes") or []})
    record = ns.track_record(flat)
    now = dt.datetime.now(dt.timezone.utc).isoformat()
    db.upsert("news_track_record", [{**r, "updated_at": now} for r in record], "grp,value")
    detail["groups"] = len(record)


def _in(values) -> str:
    """PostgREST in-list with quoted values (symbols contain ^, & and dots)."""
    return "in.(" + ",".join('"' + str(v).replace('"', "") + '"' for v in values) + ")"


def job_news_measure(db, cfg, a, detail):
    """Measure how each stock linked to recent news moved, against its index and usual range (18.2)."""
    from . import news_measure as nm
    now = dt.datetime.now(dt.timezone.utc)
    since = (now - dt.timedelta(days=9)).isoformat()
    items = [r for r in db.select("news_items", {"select": "id,published_at,symbols", "published_at": f"gte.{since}"}) if r["symbols"]]
    detail["items"] = len(items)
    if not items:
        return
    ids = [r["id"] for r in items]
    final = {(r["news_id"], r["symbol"], r["horizon"]) for r in
             db.select("news_impacts", {"select": "news_id,symbol,horizon", "final": "eq.true", "news_id": _in(ids)})}
    marks = {}
    for m in db.select("news_price_marks", {"select": "news_id,symbol,ltp,index_symbol,index_ltp", "news_id": _in(ids)}):
        marks.setdefault(m["news_id"], {})[m["symbol"]] = (m["ltp"], m["index_symbol"], m["index_ltp"])
    inst = _instruments(db, None)
    bench = {m: c["benchmark"] for m, c in cfg["markets"].items()}
    market_of = dict(zip(inst["ticker"], inst["market"]))
    index_of = {t: bench.get(m) for t, m in market_of.items()}
    tickers = sorted({s for r in items for s in r["symbols"]} | {index_of[s] for r in items for s in r["symbols"] if index_of.get(s)})
    px = pd.DataFrame(db.select("prices_daily", {"select": "ticker,d,close", "ticker": _in(tickers),
                                                 "d": f"gte.{(now - dt.timedelta(days=140)).date()}", "order": "d"}))
    closes = {}
    if not px.empty:
        px["d"] = pd.to_datetime(px["d"]).dt.date
        closes = {t: g.set_index("d")["close"].astype(float) for t, g in px.groupby("ticker")}
    live = {q["ticker"]: (q["ltp"], dt.datetime.fromisoformat(q["ts"])) for q in db.select("quotes_live", {"select": "ticker,ltp,ts"})}
    rows = []
    for r in items:
        pub = dt.datetime.fromisoformat(r["published_at"])
        for row in nm.measure(pub, r["symbols"], marks.get(r["id"], {}), closes, live, index_of, market_of, now):
            if (r["id"], row["symbol"], row["horizon"]) not in final:
                rows.append({"news_id": r["id"], **row, "measured_at": now.isoformat()})
    detail.update(measured=len(rows), large=sum(1 for x in rows if x["label"].startswith("large")))
    if a.dry_run:
        for x in rows[:15]:
            print(x)
        return
    if rows:
        db.upsert("news_impacts", rows, "news_id,symbol,horizon")


def job_fno_contracts(db, cfg, a, detail):
    from . import fno
    fno.load_contracts(db, a, detail)


def job_prune(db, cfg, a, detail):
    if not a.dry_run:
        db.rpc("prune")


def job_keepalive(db, cfg, a, detail):
    detail["markets"] = len(db.select("markets", {"select": "code", "limit": "1"}))


JOBS = {
    "seed": job_seed,
    "refresh_prices": job_refresh_prices,
    "backfill": lambda db, cfg, a, d: job_refresh_prices(db, cfg, a, d, force_days=a.days),
    "refresh_fundamentals": job_refresh_fundamentals,
    "compute": job_compute,
    "fno_contracts": job_fno_contracts,
    "algo_paper": job_algo_paper,
    "prune": job_prune,
    "news": job_news,
    "news_measure": job_news_measure,
    "news_analyst": job_news_analyst,
    "news_score": job_news_score,
    "keepalive": job_keepalive,
}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(prog="swingt.jobs")
    ap.add_argument("job", choices=sorted(set(JOBS) | PENDING))
    ap.add_argument("--markets", default="", help="comma list, e.g. IN,US")
    ap.add_argument("--days", type=int, default=420)
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args(argv)
    a.markets = [m.strip() for m in a.markets.split(",") if m.strip()] or None
    if a.job in PENDING:
        print(f"{a.job}: not yet ported to the cloud worker; skipped")
        return 0
    cfg = load_cfg()
    db = _db()
    with db.job_run(a.job) as detail:
        JOBS[a.job](db, cfg, a, detail)
    print(a.job, detail)
    return 0


if __name__ == "__main__":
    sys.exit(main())
