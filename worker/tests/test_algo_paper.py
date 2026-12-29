"""Daily paper trading of algos (plan step 20.3)."""
import argparse
import copy
import datetime as dt
import json
import os

import numpy as np
import pandas as pd
import pytest

from swingt import algo_paper, algo_sim, algos, jobs
from swingt.data import synthetic
from test_algo_sim import FLAT, JUMP, QUIET, REAL, algo, buy_cost, frame


@pytest.fixture
def cfg():
    c = jobs.load_cfg(os.path.join(os.path.dirname(__file__), "..", "..", "local", "config.yaml"))
    c["universe"] = {**c["universe"], "min_avg_turnover_cr": 0}
    return c


@pytest.fixture(scope="module")
def market():
    return algos.Panel.of({f"S{i}": synthetic(700, seed=i) for i in range(12)}, synthetic(700, seed=99))


def step(state, a, p, cfg):
    """One evening's run, with the account stored as text in between, as the database does."""
    new, trades, days = algo_paper.advance(copy.deepcopy(state), a, p, cfg, {}, {})
    return json.loads(json.dumps(new)), json.loads(json.dumps(trades)), days


def test_day_by_day_gives_the_same_trades_as_the_simulation(market, cfg):
    a = {**REAL, "exit": {**REAL["exit"], "sell": [["<", "close", ["sma", "close", 100]]]}}
    d = market.close.index
    start, end = 300, 420
    state, closed, worth = None, [], []
    for i in range(start, end + 1):
        state, trades, days = step(state, a, market.until(d[i]), cfg)
        closed += [t for t in trades if t["exit_day"]]
        worth += days
    sim = algo_sim.simulate(a, market, cfg, {}, d[start], d[end])
    want = [(t.symbol, str(t.entry_day.date()), str(t.exit_day.date()), t.qty, round(t.exit, 6), t.reason) for t in sim.trades if t.reason != "still held"]
    assert len(want) > 10
    assert [(t["symbol"], t["entry_day"], t["exit_day"], t["qty"], round(t["exit"], 6), t["reason"]) for t in closed] == want
    assert [x["d"] for x in worth] == [str(x.date()) for x in d[start:end + 1]]


def test_catching_up_after_missed_evenings_gives_the_same_account(market, cfg):
    d = market.close.index
    each, _, _ = step(None, REAL, market.until(d[300]), cfg)
    late = copy.deepcopy(each)
    got = []
    for i in range(301, 331):
        each, trades, _ = step(each, REAL, market.until(d[i]), cfg)
        got += [t for t in trades if t["exit_day"]]
    late, trades, days = step(late, REAL, market.until(d[330]), cfg)
    assert late == each and [t for t in trades if t["exit_day"]] == got and len(days) == 30


def test_the_first_evening_only_opens_the_account(cfg):
    p = algos.Panel.of({"A": frame(QUIET + [JUMP])}, frame(FLAT[:21]))
    state, trades, days = step(None, algo(), p, cfg)
    assert trades == [] and state["pending"] == ["A"] and state["cash"] == 500_000
    assert days == [{"d": str(p.close.index[-1].date()), "worth": 500_000, "held": 500_000, "nifty": 500_000}]
    assert state["closes"] == {"A": 103}     # so the job still loads a share picked tonight and taken off the list tomorrow


def test_nothing_new_changes_nothing(cfg):
    p = algos.Panel.of({"A": frame(QUIET + [JUMP])}, frame(FLAT[:21]))
    state, _, _ = step(None, algo(), p, cfg)
    assert step(state, algo(), p, cfg) == (state, [], [])


def test_worth_and_both_comparison_lines_by_hand(cfg):
    rows = QUIET + [JUMP, (103, 105, 102, 104)]
    p = algos.Panel.of({"A": frame(rows), "B": frame([(50, 50, 50, 50)] * 21 + [(50, 55, 50, 55)])},
                       frame(FLAT[:21] + [(1000, 1020, 1000, 1010)]))
    state, _, _ = step(None, algo(), p.until(p.close.index[20]), cfg)
    state, [t], [day] = step(state, algo(), p, cfg)
    assert (t["symbol"], t["entry"], t["qty"], t["last"], t["exit_day"], t["pnl"]) == ("A", 103, 970, 104, None, None)
    assert day["worth"] == pytest.approx(500_000 + 970 - buy_cost(103 * 970), abs=0.01)
    assert day["held"] == pytest.approx(250_000 * 104 / 103 + 250_000 * 1.1 - 2 * buy_cost(250_000), abs=0.01)
    assert day["nifty"] == pytest.approx(505_000)


def test_worth_already_leaves_out_the_tax_due_on_gains(cfg):
    rows = QUIET + [JUMP, (103, 105, 102, 104), (104, 113, 103, 112)]
    p = algos.Panel.of({"A": frame(rows)}, frame(FLAT[:23]))
    state, trades, days = step(None, algo(), p.until(p.close.index[20]), cfg)
    state, [t], days = step(state, algo(), p, cfg)
    assert t["reason"] == "target" and t["pnl"] > 0
    assert days[-1]["worth"] == pytest.approx(500_000 + t["pnl"] * (1 - 0.208), abs=0.01)


@pytest.mark.parametrize("ratio", [1.5, 5.0, 0.1])
def test_a_split_after_buying_changes_the_shares_and_not_the_result(cfg, ratio):
    rows = QUIET + [JUMP, (103, 105, 102, 104), (104, 106, 103, 105), (105, 106, 104, 105)]
    before = algos.Panel.of({"A": frame(rows)}, frame(FLAT[:24]))
    after = algos.Panel.of({"A": frame([tuple(x / ratio for x in r) for r in rows])}, frame(FLAT[:24]))
    d = before.close.index
    state, _, _ = step(None, algo(), before.until(d[20]), cfg)
    state, _, _ = step(state, algo(), before.until(d[21]), cfg)
    plain, [a], x = step(state, algo(), before, cfg)
    split, [b], y = step(state, algo(), after, cfg)              # Yahoo has restated every price since
    assert b["qty"] == pytest.approx(a["qty"] * ratio) and b["entry"] == pytest.approx(a["entry"] / ratio)
    assert b["stop"] == pytest.approx(a["stop"] / ratio) and b["target"] == pytest.approx(a["target"] / ratio)
    for p, q in zip(x, y):
        assert p["worth"] == pytest.approx(q["worth"], abs=0.01) and p["held"] == pytest.approx(q["held"], abs=0.01)


def test_a_small_price_correction_is_not_a_split(cfg):
    rows = QUIET + [JUMP, (103, 105, 102, 104), (104, 106, 103, 105)]
    p = algos.Panel.of({"A": frame(rows)}, frame(FLAT[:23]))
    d = p.close.index
    state, _, _ = step(None, algo(), p.until(d[20]), cfg)
    state, _, _ = step(state, algo(), p.until(d[21]), cfg)
    p.close.loc[d[21], "A"] = 104.5
    _, [t], _ = step(state, algo(), p, cfg)
    assert t["qty"] == 970


# ---------------------------------------------------------------- which days are ready
def prices(n=30, shares=10):
    return {**{f"S{i}": synthetic(700, seed=i).iloc[-n:] for i in range(shares)}, "^NSEI": synthetic(700, seed=99).iloc[-n:]}


def test_a_half_loaded_last_day_waits(market):
    px = prices()
    full = algo_paper.panel(px)
    assert len(full.close) == 30
    last = full.close.index[-1]
    for s in ("S1", "S2"):
        px[s] = px[s].drop(last)
    assert algo_paper.panel(px).close.index[-1] == full.close.index[-2]      # 8 of 10 shares: Yahoo isn't ready
    px = prices()
    px["^NSEI"] = px["^NSEI"].drop(last)
    assert algo_paper.panel(px).close.index[-1] == full.close.index[-2]


def test_a_gap_in_an_older_day_does_not_block_the_rest():
    px = prices()
    day = px["S1"].index[-3]
    for s in ("S1", "S2"):
        px[s] = px[s].drop(day)
    p = algo_paper.panel(px)
    assert len(p.close) == 30 and np.isnan(p.close.loc[day, "S1"])


def test_a_price_of_zero_is_no_price():
    # _load_prices turns a missing open into 0, which would look like a crash through the stop.
    px = prices()
    day = px["S1"].index[-2]
    px["S1"] = px["S1"].copy()
    px["S1"].loc[day, "open"] = 0.0
    p = algo_paper.panel(px)
    assert np.isnan(p.open.loc[day, "S1"]) and np.isnan(p.close.loc[day, "S1"])


# ---------------------------------------------------------------- the job
class DB:
    def __init__(self, px, versions=(), accounts=()):
        self.px, self.versions, self.accounts, self.saved = px, list(versions), {a["version_id"]: a for a in accounts}, []

    def select(self, table, params=None):
        if table == "instruments":
            return [{"ticker": t, "market": "IN", "asset_class": "index" if t == "^NSEI" else "equity", "sector": "IT", "name": f"Name {t}"} for t in self.px]
        if table == "prices_daily":
            return [{"ticker": t, "d": str(d.date()), **{k: float(v) for k, v in r.items()}} for t, df in self.px.items() for d, r in df.iterrows()]
        if table == "algo_versions":
            return copy.deepcopy(self.versions)
        if table == "algo_accounts":
            return copy.deepcopy(list(self.accounts.values()))
        raise AssertionError(table)

    def insert(self, table, rows, returning=False):
        assert table == "algo_versions"
        self.versions += [{**json.loads(json.dumps(r)), "id": i} for i, r in enumerate(rows, 1)]
        return []

    def rpc(self, fn, args=None):
        assert fn == "algo_save"
        args = json.loads(json.dumps(args))
        assert self.accounts.get(args["p_version"], {}).get("last_day") == args["p_before"]
        self.accounts[args["p_version"]] = {"version_id": args["p_version"], "last_day": args["p_state"]["last_day"], "state": args["p_state"]}
        self.saved.append(args)


def run_job(db, cfg, monkeypatch, **kw):
    detail = {}
    monkeypatch.setattr(jobs, "_load_prices", lambda db, tickers, days: {t: db.px[t] for t in tickers if t in db.px})
    jobs.job_algo_paper(db, cfg, argparse.Namespace(dry_run=False, markets=None, **kw), detail)
    return detail


def test_the_first_run_stores_all_twelve_and_opens_the_four_kept(cfg, monkeypatch):
    db = DB(prices(300))
    detail = run_job(db, cfg, monkeypatch)
    assert len(db.versions) == 12 and all(v["version"] == 1 and v["test"]["passed"] is False for v in db.versions)
    keys = {v["id"]: v["key"] for v in db.versions}
    assert sorted(keys[s["p_version"]] for s in db.saved) == ["leaders", "range_low", "rsi_divergence", "volume_level"]
    assert all(s["p_trades"] == [] and len(s["p_days"]) == 1 for s in db.saved)
    assert detail == {"started": 4, "bought": 0, "sold": 0, "prices_up_to": str(db.px["S1"].index[-1].date())}


def test_a_second_run_the_same_day_saves_nothing(cfg, monkeypatch):
    db = DB(prices(300))
    run_job(db, cfg, monkeypatch)
    db.saved.clear()
    detail = run_job(db, cfg, monkeypatch)
    assert db.saved == [] and len(db.versions) == 12 and "started" not in detail


def test_a_dry_run_writes_nothing(cfg, monkeypatch):
    db = DB(prices(300))
    monkeypatch.setattr(jobs, "_load_prices", lambda db, tickers, days: db.px)
    jobs.job_algo_paper(db, cfg, argparse.Namespace(dry_run=True, markets=None), {})
    assert db.saved == [] and db.versions == []


def test_the_dropped_algos_never_get_an_account(cfg, monkeypatch):
    px = prices(300)
    db = DB({t: df.iloc[:-5] for t, df in px.items()})
    run_job(db, cfg, monkeypatch)
    db.px = px
    detail = run_job(db, cfg, monkeypatch)
    assert len(db.accounts) == 4 and detail["prices_up_to"] == str(px["S1"].index[-1].date())
    assert all(len(s["p_days"]) == 5 for s in db.saved[4:])


def test_a_share_taken_off_the_list_does_not_stop_the_accounts_that_hold_it(cfg, monkeypatch):
    px = prices(300)
    db = DB({t: df.iloc[:-2] for t, df in px.items()})
    run_job(db, cfg, monkeypatch)
    db.px = {t: df.iloc[:-1] for t, df in px.items()}
    run_job(db, cfg, monkeypatch)                                # every share is now in the held-equally line
    db.px = {**px, "S1": px["S1"].iloc[:-1]}
    every = db.select
    monkeypatch.setattr(db, "select", lambda t, p=None: [r for r in every(t, p) if r.get("ticker") != "S1"])
    db.saved.clear()
    run_job(db, cfg, monkeypatch)
    assert len(db.saved) == 4 and all("S1" in s["p_state"]["closes"] for s in db.saved)


# ---------------------------------------------------------------- the stored one-year results
def test_the_stored_results_belong_to_the_frozen_set():
    set_, first = algo_paper.first_set()
    assert set(first) == {a["key"] for a in set_} and len(first) == 12
    assert set(algo_paper.KEPT) <= set(first)
    for k, t in first.items():
        assert t["passed"] is False and len(t["trade_list"]) == t["trades"], k
        assert t["days"][-1]["worth"] == pytest.approx(500_000 * (1 + t["result"] / 100), abs=1), k
        assert t["days"][-1]["held"] == pytest.approx(500_000 * (1 + t["held"] / 100), abs=1), k
        assert t["days"][-1]["nifty"] == pytest.approx(500_000 * (1 + t["index"] / 100), abs=1), k
        assert (t["from"], t["to"]) == ("2025-12-25", "2026-12-24")


def test_nothing_here_can_reach_an_order_or_a_signal():
    """Guardrail 7: paper only. The module and its job name no order, signal, Journal or broker table."""
    import inspect
    src = inspect.getsource(algo_paper) + inspect.getsource(jobs.job_algo_paper)
    for word in ("order_requests", "swing_positions", "paper_trades", "setups", "upstox", "swingt.orders", "import orders"):
        assert word not in src.lower(), word
