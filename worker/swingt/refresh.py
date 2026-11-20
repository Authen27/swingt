"""Daily data refresh into the local store.

  python -m swingt.refresh              # prices for every market + FX + mutual funds + NFOs
  python -m swingt.refresh --prices     # prices only
  python -m swingt.refresh --mf         # mutual funds only
  python -m swingt.refresh --demo       # fill the store with synthetic data (offline preview)

Suggested schedule (IST): 07:30 (US/UK/JP closes + crypto), 16:30 (India close),
23:30 (AMFI NAVs are published in the evening).
"""
import argparse
import datetime as dt
import os
import numpy as np
import pandas as pd
import yaml

from .store import Store
from .sources import make_source
from . import mf


def load_cfg(path="config.yaml") -> dict:
    with open(path) as f:
        return yaml.safe_load(f)


def load_watchlist(cfg) -> pd.DataFrame:
    return pd.read_csv(cfg["data"]["watchlist"])


def refresh_prices(store: Store, cfg: dict) -> str:
    wl = load_watchlist(cfg)
    default_start = dt.date.today() - dt.timedelta(days=cfg["data"]["history_days"])
    notes = []
    groups: dict[str, list[str]] = {}
    for m, mc in cfg["markets"].items():
        tick = wl.loc[wl["market"] == m, "ticker"].tolist() + [mc["benchmark"]]
        groups.setdefault(mc.get("source", "yfinance"), []).extend(tick)
    groups.setdefault("yfinance", []).extend(cfg.get("fx", {}).values())
    for kind, tickers in groups.items():
        tickers = sorted(set(tickers))
        # incremental: start a few days before the oldest "last date" among these tickers
        lasts = [store.last_date(t) for t in tickers]
        start = default_start if any(l is None for l in lasts) else (min(lasts) - pd.Timedelta(days=7)).date()
        try:
            got = make_source(kind, cfg).fetch(tickers, start)
            n = sum(store.upsert_ohlcv(t, df) for t, df in got.items())
            missing = sorted(set(tickers) - set(got))
            notes.append(f"{kind}: {len(got)}/{len(tickers)} tickers, {n} rows"
                         + (f"; missing {missing[:8]}" if missing else ""))
        except Exception as e:
            notes.append(f"{kind}: FAILED {e}")
    return " | ".join(notes)


# ------------------------------------------------------------------ demo data
def seed_demo(store: Store, cfg: dict):
    from .data import synthetic
    wl = load_watchlist(cfg)
    tickers = wl["ticker"].tolist() + [m["benchmark"] for m in cfg["markets"].values()]
    for i, t in enumerate(sorted(set(tickers))):
        drift = 0.0002 + 0.0007 * ((i * 7) % 5) / 4
        vol = 0.035 if t.endswith("-USD") else 0.017
        df = synthetic(n=430, seed=500 + i, drift=drift, vol=vol,
                       start=(dt.date.today() - dt.timedelta(days=620)).isoformat())
        df = df[df.index <= pd.Timestamp(dt.date.today())]
        store.upsert_ohlcv(t, df)
    for k, (fx_ticker, level) in enumerate({"USDINR=X": 88.5, "GBPINR=X": 116.0,
                                            "EURINR=X": 101.0, "JPYINR=X": 0.58}.items()):
        df = synthetic(n=430, seed=900 + k, drift=0.0001, vol=0.003,
                       start=(dt.date.today() - dt.timedelta(days=620)).isoformat())
        df[["open", "high", "low", "close"]] *= level / df["close"].iloc[0]
        store.upsert_ohlcv(fx_ticker, df[df.index <= pd.Timestamp(dt.date.today())])
    # mutual funds
    rng = np.random.default_rng(7)
    cats = ["Equity Scheme - Flexi Cap Fund", "Equity Scheme - Mid Cap Fund", "Other Scheme - Index Funds",
            "Equity Scheme - ELSS", "Other Scheme - FoF Overseas", "Equity Scheme - Small Cap Fund"]
    schemes, navs = [], []
    idx = pd.bdate_range(end=dt.date.today(), periods=1300)
    for j in range(36):
        code = 900000 + j
        cat = cats[j % len(cats)]
        schemes.append({"code": code, "name": f"DEMO {cat.split(' - ')[-1]} {j} - Direct Plan - Growth",
                        "amc": f"DEMO AMC {j % 7}", "category": cat, "structure": "Open Ended", "isin": ""})
        r = rng.normal(0.0004 + 0.0002 * (j % 4) / 3, 0.011, len(idx))
        nav = 50 * np.exp(np.cumsum(r))
        navs += [(code, d.date().isoformat(), float(v)) for d, v in zip(idx, nav)]
    store.upsert_schemes(schemes)
    store.upsert_navs(navs)
    matched = mf.match_schemes(pd.DataFrame(schemes), cfg)
    store.set_matched(set(matched["code"]))
    store.db.execute("UPDATE mf_scheme SET backfilled=1")
    store.upsert_nfos([
        {"scheme_id": 1, "amc": "DEMO AMC 1", "name": "DEMO Nifty Momentum 30 Index Fund", "matched": 1},
        {"scheme_id": 2, "amc": "DEMO AMC 2", "name": "DEMO Silver ETF Fund of Fund", "matched": 1},
        {"scheme_id": 3, "amc": "DEMO AMC 3", "name": "DEMO Banking & PSU Debt Fund", "matched": 0},
    ])
    store.log("demo", "ok", "synthetic data — not real prices")


def main(argv=None):
    ap = argparse.ArgumentParser(prog="swingt.refresh")
    ap.add_argument("--config", default="config.yaml")
    ap.add_argument("--prices", action="store_true")
    ap.add_argument("--mf", action="store_true")
    ap.add_argument("--demo", action="store_true")
    a = ap.parse_args(argv)
    cfg = load_cfg(a.config)
    os.makedirs(os.path.dirname(cfg["data"]["store"]) or ".", exist_ok=True)
    store = Store(cfg["data"]["store"])
    if a.demo:
        seed_demo(store, cfg)
        print("demo data loaded")
        return
    both = not (a.prices or a.mf)
    if a.prices or both:
        msg = refresh_prices(store, cfg)
        store.log("prices", "ok" if "FAILED" not in msg else "partial", msg)
        print("prices:", msg)
    if a.mf or both:
        try:
            msg = mf.refresh_mf(store, cfg)
            store.log("mf", "ok", msg)
        except Exception as e:
            msg = f"FAILED {e}"
            store.log("mf", "fail", msg)
        print("mutual funds:", msg)


if __name__ == "__main__":
    main()
