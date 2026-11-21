import datetime as dt
import os

import pandas as pd

from swingt import jobs
from swingt.data import synthetic

CFG = jobs.load_cfg(os.path.join(os.path.dirname(__file__), "..", "..", "local", "config.yaml"))


def _prices(tickers):
    out = {}
    start = (dt.date.today() - dt.timedelta(days=620)).isoformat()
    for i, t in enumerate(tickers):
        df = synthetic(n=430, seed=100 + i, drift=0.0005, vol=0.018, start=start)
        out[t] = df[df.index <= pd.Timestamp(dt.date.today())]
    return out


def test_universe_rows_adds_benchmarks():
    markets, inst = jobs.universe_rows(CFG, pd.read_csv(jobs.UNIVERSE))
    tickers = {r["ticker"] for r in inst}
    assert {m["code"] for m in markets} == set(CFG["markets"])
    for mc in CFG["markets"].values():
        assert mc["benchmark"] in tickers
    assert len(tickers) == len(inst)


def test_build_outputs_shapes():
    inst = pd.DataFrame([
        {"ticker": "AAA.NS", "market": "IN", "asset_class": "equity", "sector": "IT", "name": "A"},
        {"ticker": "BBB.NS", "market": "IN", "asset_class": "equity", "sector": "Energy", "name": "B"},
        {"ticker": "^NSEI", "market": "IN", "asset_class": "index", "sector": "Benchmark", "name": "N"},
    ])
    res = jobs.build_outputs(_prices(["AAA.NS", "BBB.NS", "^NSEI"]), inst, CFG)
    assert {r["ticker"] for r in res["snapshots"]} == {"AAA.NS", "BBB.NS"}
    reg = {r["market"]: r for r in res["regimes"]}
    assert reg["IN"]["state"] in ("risk-on", "risk-off")
    assert reg["US"]["state"] == "unknown" and reg["US"]["stale"]
    assert {r["horizon"] for r in res["setup_edge"]} == set(jobs.EDGE_HORIZONS)
    assert {r["setup"] for r in res["setup_edge"]} == {"breakout", "pullback", "base"}
    for r in res["setups"]:
        assert r["status"] in ("triggered", "near")


def test_fundamentals_row_scales_percentages():
    row = jobs.fundamentals_row("X", {"returnOnEquity": 0.21, "trailingPE": 25.0, "dividendYield": 1.4,
                                      "marketCap": 1e12, "debtToEquity": float("nan")})
    assert round(row["roe"], 6) == 21.0
    assert row["pe_ttm"] == 25.0
    assert row["dividend_yield"] == 1.4
    assert row["debt_to_equity"] is None
