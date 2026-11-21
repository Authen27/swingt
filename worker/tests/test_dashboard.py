import os
import sys
import io
import zipfile
import datetime as dt
import pandas as pd
import yaml
import pytest

ROOT = os.path.dirname(os.path.dirname(__file__))
sys.path.insert(0, ROOT)

from swingt import mf, sources, analytics, desk, refresh  # noqa: E402
from swingt.store import Store  # noqa: E402

NAVALL = """Scheme Code;ISIN Div Payout/ ISIN Growth;ISIN Div Reinvestment;Scheme Name;Net Asset Value;Date

Open Ended Schemes(Equity Scheme - Flexi Cap Fund)

Parag Parikh Mutual Fund

122639;INF879O01027;-;Parag Parikh Flexi Cap Fund - Direct Plan - Growth;95.1234;19-Nov-2026
122640;INF879O01019;-;Parag Parikh Flexi Cap Fund - Regular Plan - Growth;88.0000;19-Nov-2026
122641;-;INF879O01035;Parag Parikh Flexi Cap Fund - Direct Plan - IDCW;30.1;19-Nov-2026

Open Ended Schemes(Debt Scheme - Liquid Fund)

Some AMC Mutual Fund

111111;INF000000001;-;Some Liquid Fund - Direct Plan - Growth;N.A.;19-Nov-2026
"""


@pytest.fixture
def cfg():
    local = os.path.join(ROOT, "..", "local")
    with open(os.path.join(local, "config.yaml")) as f:
        c = yaml.safe_load(f)
    # config paths are relative to local/ (where the Streamlit app runs)
    for k in ("watchlist", "holdings"):
        c["data"][k] = os.path.join(local, c["data"][k])
    return c


def test_parse_navall():
    schemes, navs = mf.parse_navall(NAVALL)
    assert len(schemes) == 4
    s = schemes[0]
    assert s["category"] == "Equity Scheme - Flexi Cap Fund" and s["amc"] == "Parag Parikh Mutual Fund"
    assert s["structure"] == "Open Ended"
    assert (122639, "2026-11-19", 95.1234) in navs
    assert all(n[0] != 111111 for n in navs)  # N.A. skipped
    assert schemes[2]["isin"] == "INF879O01035"


def test_match_schemes_filters_to_direct_growth(cfg):
    schemes, _ = mf.parse_navall(NAVALL)
    m = mf.match_schemes(pd.DataFrame(schemes), cfg)
    assert m["code"].tolist() == [122639]


def test_parse_mfapi_and_nfo():
    navs = mf.parse_mfapi({"meta": {"scheme_code": 122639},
                           "data": [{"date": "19-11-2026", "nav": "95.12"}, {"date": "bad", "nav": "x"}]})
    assert navs == [(122639, "2026-11-19", 95.12)]
    nf = mf.parse_nfo({"NewFundOffer": [{"MutualFund": "Axis Mutual Fund", "items": [
        {"Scheme_Id": 14475, "MutualFund": "Axis Mutual Fund", "SchemeName": "Axis Nifty Momentum Index Fund", "MF_Id": 53}]}]})
    assert nf[0]["scheme_id"] == 14475 and nf[0]["amc"] == "Axis Mutual Fund"


def test_nfo_matching(cfg):
    assert mf.nfo_matches("Axis Nifty Momentum 30 Index Fund", cfg)
    assert not mf.nfo_matches("XYZ Banking and PSU Debt Fund", cfg)


def test_parse_bhavcopy_udiff():
    csv = ("TradDt,BizDt,Sgmt,Src,FinInstrmTp,FinInstrmId,ISIN,TckrSymb,SctySrs,XpryDt,FininstrmActlXpryDt,StrkPric,"
           "OptnTp,FinInstrmNm,OpnPric,HghPric,LwPric,ClsPric,LastPric,PrvsClsgPric,UndrlygPric,SttlmPric,OpnIntrst,"
           "ChngInOpnIntrst,TtlTradgVol,TtlTrfVal,TtlNbOfTxsExctd,SsnId,NewBrdLotQty,Rmks,Rsvd1,Rsvd2,Rsvd3,Rsvd4\n"
           "2026-11-19,2026-11-19,CM,NSE,STK,2885,INE002A01018,RELIANCE,EQ,,,,,RELIANCE INDUSTRIES LTD,1500,1520,1490,"
           "1510,1511,1495,,1510,,,1234567,1860000000,50000,F1,1,,,,,\n"
           "2026-11-19,2026-11-19,CM,NSE,STK,9999,INE999,SOMEBOND,N1,,,,,BOND,100,100,100,100,100,100,,100,,,10,1000,1,F1,1,,,,,\n")
    df = sources.parse_bhavcopy(csv.encode())
    assert df["symbol"].tolist() == ["RELIANCE"]
    assert df["close"].iloc[0] == 1510 and df["volume"].iloc[0] == 1234567


def test_parse_index_close():
    csv = ("Index Name,Index Date,Open Index Value,High Index Value,Low Index Value,Closing Index Value,"
           "Points Change,Change(%),Volume,Turnover (Rs. Cr.),P/E,P/B,Div Yield\n"
           "Nifty 50,19-11-2026,26000,26100,25900,26050,50,0.19,300000000,30000,22,3.5,1.2\n")
    df = sources.parse_index_close(csv.encode(), "NIFTY 50")
    assert df["close"].iloc[0] == 26050 and df.index[0] == pd.Timestamp("2026-11-19")


@pytest.fixture
def demo_store(cfg, tmp_path):
    st = Store(str(tmp_path / "m.sqlite"))
    refresh.seed_demo(st, cfg)
    return st


def test_prepare_and_snapshot(cfg, demo_store):
    wl = refresh.load_watchlist(cfg)
    prep = analytics.prepare(demo_store, cfg, wl)
    assert set(prep) == set(cfg["markets"])
    snap = analytics.snapshot(prep["US"]["data"], market="US")
    assert len(snap) == (wl["market"] == "US").sum()
    up, down = analytics.movers(snap, "chg_1d_pct", 3)
    assert up["chg_1d_pct"].min() >= down["chg_1d_pct"].max()
    edge = analytics.setup_edge(prep["IN"]["data"], cfg, 5)
    assert edge["Times seen"].iloc[-1] > edge["Times seen"].iloc[0]


def test_fund_metrics(cfg, demo_store):
    sch = demo_store.schemes(matched_only=True)
    m = mf.fund_metrics(demo_store.nav_history(sch["code"].tolist()), sch)
    assert len(m) == len(sch) and m["rank_in_category"].min() == 1
    assert (m["max_dd_3y_pct"] <= 0).all()


def test_circuit_breakers(cfg):
    today = dt.date.today()
    losers = pd.DataFrame({"exit_date": [str(today - dt.timedelta(days=i)) for i in (3, 2, 1)],
                           "pnl": [-1000, -1000, -1000]})
    s = desk.circuit_state(losers, cfg)
    assert s["streak"] == 3 and s["paused_until"] is not None
    big = pd.DataFrame({"exit_date": [str(today)], "pnl": [-0.12 * cfg["capital"]["starting_inr"]]})
    assert desk.circuit_state(big, cfg)["size_mult"] == 0.5
    huge = pd.DataFrame({"exit_date": [str(today)], "pnl": [-0.2 * cfg["capital"]["starting_inr"]]})
    assert desk.circuit_state(huge, cfg)["halt"]


def test_brief_allocation_and_estate_flag(cfg, demo_store):
    wl = refresh.load_watchlist(cfg)
    h = pd.DataFrame([
        {"sleeve": "foreign_equity", "ticker": "VOO", "qty": 10000, "avg_cost": 100, "currency": "USD", "account": "x"},
        {"sleeve": "crypto", "ticker": "BTC-USD", "qty": 1, "avg_cost": 100, "currency": "USD", "account": "x"},
        {"sleeve": "debt_cash", "ticker": "CASH", "qty": 100000, "avg_cost": 1, "currency": "INR", "account": "x"},
    ])
    lines, ctx = desk.brief(demo_store, cfg, wl, h, pd.DataFrame(columns=["exit_date", "pnl"]))
    txt = " ".join(l.text for l in lines)
    assert "US-situs holdings" in txt and any(l.severity == "ACTION" and "estate" in l.text for l in lines)
    assert any(l.section == "Allocation" and l.severity in ("ACTION", "BLOCK") for l in lines)
    assert "STANDING ORDERS" in desk.render_text(lines)
