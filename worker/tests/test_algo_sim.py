"""The algo simulator and the honest test (plan step 20.1)."""
import json
import os

import numpy as np
import pandas as pd
import pytest

from swingt import algo_sim, algos, jobs
from swingt.data import synthetic


@pytest.fixture
def cfg():
    c = jobs.load_cfg(os.path.join(os.path.dirname(__file__), "..", "..", "local", "config.yaml"))
    c["universe"] = {**c["universe"], "min_avg_turnover_cr": 0}
    return c


def frame(rows, start="2025-06-02"):
    """rows of (open, high, low, close)"""
    d = pd.bdate_range(start, periods=len(rows))
    return pd.DataFrame(rows, index=d, columns=["open", "high", "low", "close"], dtype=float).assign(volume=1e6)


QUIET = [(100, 101, 99, 100)] * 20        # 20 quiet days: the usual daily range (ATR) is exactly 2
JUMP = (100, 104, 100, 103)               # the signal day: range 4, so ATR = (2 * 13 + 4) / 14
ATR = 30 / 14
FLAT = [(1000, 1000, 1000, 1000)] * 40


def algo(**ex):
    return {"key": "t", "name": "T", "buy": [["crosses_above", "close", 102]], "rank": "close",
            "exit": {"stop_atr": 2, "target_r": 2, "max_days": 20, **ex}}


def run(rows, cfg, a=None, **kw):
    p = algos.Panel.of({"A": frame(QUIET + rows)}, frame(FLAT[:20 + len(rows)]))
    return algo_sim.simulate(a or algo(), p, cfg, {}, p.close.index[0], p.close.index[-1], **kw)


def buy_cost(v):
    """0.1% transaction tax, 0.00297% exchange fee, 10 rupees a crore, 18% GST on the fees, 0.015% stamp, 0.1% slippage"""
    return v * 0.001 + v * 0.0000297 + v * 0.000001 + (v * 0.0000297 + v * 0.000001) * 0.18 + v * 0.00015 + v * 0.001


def sell_cost(v):
    return v * 0.001 + v * 0.0000297 + v * 0.000001 + (v * 0.0000297 + v * 0.000001) * 0.18 + 15.93 + v * 0.001


def test_hand_worked_breakout_reaches_its_target(cfg):
    r = run([JUMP, (103, 105, 102, 104), (104, 113, 103, 112), (112, 113, 111, 112)], cfg)
    stop, target = 103 - 2 * ATR, 103 + 4 * ATR                 # 98.714 and 111.571
    qty = 970                                                   # 20% of 5,00,000 is 1,00,000, at 103 = 970.9 shares
    [t] = r.trades
    assert (t.symbol, t.entry, t.qty, t.reason, t.days) == ("A", 103, qty, "target", 1)
    assert t.first_stop == pytest.approx(stop) and t.exit == pytest.approx(target)
    assert t.entry_day == r.equity.index[21] and t.exit_day == r.equity.index[22]
    pnl = (target - 103) * qty - buy_cost(103 * qty) - sell_cost(target * qty)
    assert t.pnl == pytest.approx(pnl) and pnl == pytest.approx(7859.56, abs=0.01)
    tax = pnl * 0.20 * 1.04
    assert r.tax == pytest.approx(tax)
    assert r.equity.iloc[-1] == pytest.approx(500_000 + pnl - tax)


def test_hand_worked_dip_buyer_sells_by_its_rule_then_is_stopped(cfg):
    """Buys a close under 95, sells the open after a close back above 99. The second trade gaps below its stop."""
    a = {"key": "d", "name": "Dip", "buy": [["crosses_below", "close", 95]], "rank": "close",
         "exit": {"stop_atr": 2, "max_days": 20, "sell": [[">", "close", 99]]}}
    rows = [(100, 100, 94, 94), (95, 97, 94, 96), (96, 100, 96, 99.5), (100, 101, 99, 100),        # buy 95, sell 100
            (100, 100, 94, 94), (94, 95, 93, 94), (80, 82, 79, 81), (81, 82, 80, 81)]              # buy 94, gap to 80
    r = run(rows, cfg, a)
    atr1 = (2 * 13 + 6) / 14
    atr2 = (((atr1 * 13 + 3) / 14 * 13 + 4) / 14 * 13 + 2) / 14
    atr2 = (atr2 * 13 + 6) / 14
    one, two = r.trades
    assert (one.entry, one.exit, one.reason, one.days) == (95, 100, "rule", 2)
    assert one.first_stop == pytest.approx(95 - 2 * atr1) and one.qty == 1052      # 1,00,000 / 95
    assert (two.entry, two.exit, two.reason, two.days) == (94, 80, "gap below stop", 1)
    assert two.first_stop == pytest.approx(94 - 2 * atr2)
    first = 5 * 1052 - buy_cost(95 * 1052) - sell_cost(100 * 1052)
    q = int((500_000 + first) * 0.01 / (2 * atr2))                                 # 1% at risk is now the tighter limit
    assert two.qty == q
    assert two.pnl == pytest.approx(-14 * q - buy_cost(94 * q) - sell_cost(80 * q))
    assert r.tax == 0                                                              # the year ends with a loss
    assert r.equity.iloc[-1] == pytest.approx(500_000 + first + two.pnl)


def test_a_stop_hit_on_the_day_of_buying_counts(cfg):
    [t] = run([JUMP, (103, 104, 98, 103), (103, 104, 102, 103)], cfg).trades
    assert (t.reason, t.days) == ("stop", 0) and t.exit == pytest.approx(103 - 2 * ATR)


def test_when_a_day_touches_stop_and_target_the_stop_wins(cfg):
    [t] = run([JUMP, (103, 104, 102, 103), (103, 120, 90, 110)], cfg).trades
    assert t.reason == "stop"


def test_an_open_far_above_the_signal_is_not_chased(cfg):
    assert run([JUMP, (105.1, 106, 104, 105), (105, 106, 104, 105)], cfg).trades == []      # 2% above 103 is 105.06


def test_the_trailing_stop_starts_after_one_risk_and_applies_from_the_next_day(cfg):
    up = (108, 109, 107, 108)                                   # closes above 103 + 4.286, so the stop trails to 106
    r = run([JUMP, (103, 104, 102, 103), up, (107, 107.5, 105, 107), (107, 108, 106, 107)], cfg, algo(target_r=None, trail=["minus", "close", 2]))
    t = r.trades[0]
    assert t.reason == "trailing stop" and t.exit == pytest.approx(106) and t.first_stop == pytest.approx(103 - 2 * ATR)


def test_a_trade_ends_at_the_close_of_its_last_day(cfg):
    calm = (103, 104, 102, 103.5)
    [t] = run([JUMP, (103, 104, 102, 103)] + [calm] * 6, cfg, algo(max_days=3)).trades
    assert (t.reason, t.days, t.exit) == ("time", 3, 103.5)


def test_what_is_still_held_on_the_last_day_is_valued_as_if_sold(cfg):
    r = run([JUMP, (103, 104, 102, 103), (104, 105, 103, 104)], cfg)
    assert [t.reason for t in r.trades] == ["still held"] and r.trades[0].exit == 104


def test_a_signal_on_the_last_day_buys_nothing(cfg):
    assert run([JUMP], cfg).trades == []


def test_nothing_happens_outside_the_window(cfg):
    p = algos.Panel.of({"A": frame(QUIET + [JUMP, (103, 104, 102, 103), (104, 105, 103, 104)])}, frame(FLAT[:23]))
    after = algo_sim.simulate(algo(), p, cfg, {}, p.close.index[21], p.close.index[-1])
    assert after.trades == [] and len(after.equity) == 2          # the signal came before the window


def test_position_limits_hold(cfg):
    names = {f"S{i}": frame(QUIET + [JUMP] + [(103, 104, 102, 103)] * 5) for i in range(12)}
    p = algos.Panel.of(names, frame(FLAT[:26]))
    sectors = {s: "Banks" if i < 6 else f"Other {i}" for i, s in enumerate(names)}
    r = algo_sim.simulate(algo(), p, cfg, sectors, p.close.index[0], p.close.index[-1])
    # 20% each, so five fit in the money at most; two at most from one sector
    assert len(r.trades) <= 5 and sum(sectors[t.symbol] == "Banks" for t in r.trades) == 2
    assert min(r.equity) > 0 and sum(t.entry * t.qty for t in r.trades) <= 500_000


def test_the_highest_ranked_share_is_bought_first(cfg):
    cfg["capital"]["max_positions"] = 1
    names = {s: frame(QUIET + [JUMP] + [(103, 104, 102, 103)] * 3) for s in "ABC"}
    names["B"]["volume"] = 9e6
    p = algos.Panel.of(names, frame(FLAT[:24]))
    r = algo_sim.simulate({**algo(), "rank": "volume"}, p, cfg, {}, p.close.index[0], p.close.index[-1])
    assert [t.symbol for t in r.trades] == ["B"]


def test_thinly_traded_and_penny_shares_are_skipped(cfg):
    cfg["universe"]["min_avg_turnover_cr"] = 10_000
    assert run([JUMP, (103, 104, 102, 103), (104, 105, 103, 104)], cfg).trades == []


def test_a_share_with_a_missing_day_keeps_its_position(cfg):
    f = frame(QUIET + [JUMP, (103, 104, 102, 103), (103, 104, 102, 103), (104, 105, 103, 104)])
    p = algos.Panel.of({"A": f.drop(f.index[22]), "B": frame([(50, 51, 49, 50)] * 24)}, frame(FLAT[:24]))
    r = algo_sim.simulate(algo(), p, cfg, {}, p.close.index[0], p.close.index[-1])
    assert [t.reason for t in r.trades] == ["still held"] and r.equity.notna().all()


@pytest.fixture(scope="module")
def market():
    return algos.Panel.of({f"S{i}": synthetic(700, seed=i) for i in range(12)}, synthetic(700, seed=99))


REAL = {"key": "x", "name": "Dip in an uptrend", "buy": [[">", "close", ["sma", "close", 100]], ["within", 5, ["<", ["rsi", 14], 45]],
        [">", "close", ["ema", "close", 20]]], "rank": ["strength", 63],
        "exit": {"stop_atr": 2, "target_r": 2.5, "trail": ["ema", "close", 20], "max_days": 20}}


def test_the_simulator_never_uses_a_later_price(market, cfg):
    """Cut the prices off at a day: everything finished before that day is the same trade for trade."""
    d = market.close.index
    full = algo_sim.simulate(REAL, market, cfg, {}, d[300], d[-1])
    assert len(full.trades) > 20
    for cut in (d[400], d[555]):
        part = algo_sim.simulate(REAL, market.until(cut), cfg, {}, d[300], cut)
        done = lambda r: [t for t in r.trades if t.exit_day < cut]  # noqa: E731
        assert done(part) == done(full) and len(done(part)) > 5
        pd.testing.assert_series_equal(part.equity.iloc[:-1], full.equity.loc[:cut].iloc[:-1])


def test_money_adds_up(market, cfg):
    d = market.close.index
    r = algo_sim.simulate(REAL, market, cfg, {}, d[300], d[-1])
    assert r.equity.iloc[-1] == pytest.approx(500_000 + sum(t.pnl for t in r.trades) - r.tax)


# ---------------------------------------------------------------- comparison lines, luck and the pass mark
def test_holding_every_share_equally_by_hand(cfg):
    p = algos.Panel.of({"A": frame([(100, 100, 100, 100), (110, 120, 110, 120)]), "B": frame([(50, 50, 50, 50), (50, 50, 50, 50)])}, frame(FLAT[:2]))
    end = 250_000 * 1.2 + 250_000
    gain = end - 500_000 - 2 * buy_cost(250_000) - sell_cost(300_000) - sell_cost(250_000)
    assert algo_sim.hold_equally(p, cfg, p.close.index[0], p.close.index[-1]) == pytest.approx((gain - gain * 0.208) / 5000)


def test_index_result(cfg):
    p = algos.Panel.of({"A": frame(FLAT[:2])}, frame([(100, 100, 100, 100), (100, 110, 100, 110)]))
    assert algo_sim.index_result(p, p.close.index[0], p.close.index[-1]) == pytest.approx(10)


def test_a_rule_that_sees_the_future_beats_luck_and_a_random_one_does_not(market, cfg):
    d = market.close.index
    lo, hi = d[450], d[-1]
    s = algos.signals(REAL, market)
    s.buy = market.close.shift(-5) > market.close * 1.06              # cheats, so the test must notice it
    cheat = algo_sim.luck(s, market, cfg, {}, lo, hi, tries=200)
    rng = np.random.default_rng(3)
    s.buy = pd.DataFrame(rng.random(market.close.shape) < 0.05, index=d, columns=market.close.columns)
    assert cheat == pytest.approx(1 / 201)
    assert algo_sim.luck(s, market, cfg, {}, lo, hi, tries=200) > 0.02


def test_useless_rules_pass_the_luck_test_about_as_often_as_promised(market, cfg):
    """The chance figure must be honest: over many useless rules it is spread evenly, not bunched near zero."""
    d = market.close.index
    s, got = algos.signals(REAL, market), []
    for seed in range(40):
        rng = np.random.default_rng(seed)
        s.buy = pd.DataFrame(rng.random(market.close.shape) < 0.04, index=d, columns=market.close.columns)
        s.rank = pd.DataFrame(rng.random(market.close.shape), index=d, columns=market.close.columns)
        got.append(algo_sim.luck(s, market, cfg, {}, d[560], d[-1], tries=39))
    assert 0.3 < np.mean(got) < 0.7 and np.mean(np.array(got) <= 0.1) < 0.3


def test_the_same_luck_test_gives_the_same_answer(market, cfg):
    d, s = market.close.index, algos.signals(REAL, market)
    assert algo_sim.luck(s, market, cfg, {}, d[600], d[-1], tries=30) == algo_sim.luck(s, market, cfg, {}, d[600], d[-1], tries=30)


def verdict(**kw):
    base = dict(result=20.0, held=10.0, index=8.0, drawdown=12.0, trades=40, chance=0.004)
    return algo_sim.checks(**{**base, **kw})


def test_pass_mark():
    assert all(c["ok"] for c in verdict())
    for bad in ({"trades": 29}, {"result": 10.0}, {"drawdown": 20.1}, {"chance": 0.006}):
        assert [c["ok"] for c in verdict(**bad)].count(False) == 1, bad
    assert all(c["ok"] for c in verdict(trades=30, drawdown=20.0, chance=0.005))


def test_judge_puts_it_together(market, cfg):
    d = market.close.index
    j = algo_sim.judge(REAL, market, cfg, {}, d[450], d[-1], tries=20)
    assert j["passed"] is False                      # 20 tries can never show 1 in 200
    assert j["trades"] == len(j["run"].trades) and j["drawdown"] >= 0 and set(j) >= {"result", "held", "index", "chance", "checks"}


def test_judge_refuses_more_than_a_year(market, cfg):
    d = market.close.index
    with pytest.raises(ValueError, match="one year"):
        algo_sim.judge(REAL, market, cfg, {}, d[0], d[-1], tries=5)


def test_an_algo_that_never_trades_does_not_pass(market, cfg):
    d = market.close.index
    j = algo_sim.judge({**REAL, "buy": [[">", "close", 1e8]]}, market, cfg, {}, d[600], d[-1], tries=20)
    assert j["trades"] == 0 and j["result"] == 0 and j["chance"] == 1 and not j["passed"]


# ---------------------------------------------------------------- real prices and the command
def fake_download(tickers, **kw):
    d = pd.bdate_range("2025-01-01", "2026-12-24")
    assert kw["auto_adjust"] is True                     # dividends count, for the algos and for holding
    one = pd.DataFrame({"Open": 100.0, "High": 101.0, "Low": 99.0, "Close": 100.0, "Volume": 1e6}, index=d)
    return pd.concat({t: one for t in tickers if t != "TATAMOTORS.NS"}, axis=1)


def test_learning_prices_stop_at_the_learning_date(cfg):
    p, sectors, missing = algo_sim.load_prices(cfg, download=fake_download)
    assert p.close.index[-1] == pd.Timestamp("2025-12-24") == p.index.index[-1]
    assert p.close.shape[1] == 49 and missing == ["TATAMOTORS.NS"] and "^NSEI" not in p.close
    assert sectors["ADANIENT.NS"] == "Industrials"


def test_later_prices_need_to_be_asked_for(cfg):
    p, _, _ = algo_sim.load_prices(cfg, until=None, download=fake_download)
    assert p.close.index[-1] == pd.Timestamp("2026-12-24")


def with_split(adjusted_from):
    """Yahoo's prices for one share with a 3-for-2 split on 2026-06-04, adjusted back only as far as `adjusted_from`."""
    def download(tickers, **kw):
        assert kw["actions"], "without the split records the gap can't be told from a real fall"
        df = fake_download(tickers, **kw)
        early = df.index < adjusted_from
        for f in ("Open", "High", "Low", "Close"):
            df.loc[early, ("TRENT.NS", f)] *= 1.5
        df.loc[early, ("TRENT.NS", "Volume")] /= 1.5
        df[("TRENT.NS", "Stock Splits")] = np.where(df.index == "2026-06-04", 1.5, 0.0)
        return df
    return download


def test_a_split_that_yahoo_adjusted_only_partly_is_finished(cfg):
    good, _, _ = algo_sim.load_prices(cfg, until=None, download=with_split("2000-01-01"))
    half, _, _ = algo_sim.load_prices(cfg, until=None, download=with_split("2026-01-01"))
    for f in algos.FIELDS:
        pd.testing.assert_frame_equal(getattr(half, f), getattr(good, f))


def test_a_real_fall_without_a_split_is_left_alone(cfg):
    def download(tickers, **kw):
        df = fake_download(tickers, **kw)
        df.loc[df.index < "2026-01-01", [("TRENT.NS", f) for f in ("Open", "High", "Low", "Close")]] *= 1.5
        return df
    p, _, _ = algo_sim.load_prices(cfg, until=None, download=download)
    assert p.close["TRENT.NS"].pct_change().min() < -0.3


def test_a_day_on_which_most_shares_did_not_trade_is_dropped(cfg):
    closed, quiet = pd.Timestamp("2026-01-15"), pd.Timestamp("2026-01-16")

    def download(tickers, **kw):
        df = fake_download(tickers, **kw)
        vol = [c for c in df.columns if c[1] == "Volume"]
        df.loc[closed, vol[1:]] = 0.0               # a market holiday with one stray trade
        df.loc[quiet, vol[:3]] = 0.0                # three shares without trades on a normal day
        return df
    p, _, _ = algo_sim.load_prices(cfg, until=None, download=download)
    assert closed not in p.close.index and closed not in p.index.index
    assert quiet in p.close.index and quiet in p.index.index


def test_the_command_judges_an_algo_from_a_file(cfg, tmp_path, market, capsys):
    f, prices = tmp_path / "a.json", tmp_path / "p.pkl"
    f.write_text(json.dumps(REAL))
    pd.to_pickle((market, {}), prices)
    d = market.close.index
    assert algo_sim.main(["judge", str(f), "--prices", str(prices), "--start", str(d[600].date()), "--end", str(d[-1].date()), "--tries", "5"]) == 0
    out = capsys.readouterr().out
    assert "Dip in an uptrend" in out and "Not explained by luck" in out
    f.write_text(json.dumps({**REAL, "buy": []}))
    assert algo_sim.main(["judge", str(f), "--prices", str(prices), "--start", str(d[600].date()), "--end", str(d[-1].date())]) == 1
    assert "at least one condition" in capsys.readouterr().out


# ---------------------------------------------------------------- the two flaws the review of 20.2 found
def test_a_loss_is_carried_over_the_year_end(cfg):
    # Regression (20.3): a loss in March lowers the tax on a gain in April, as the tax rules allow.
    n = 250
    rows = [(100, 101, 99, 100)] * n
    days = pd.bdate_range("2025-06-02", periods=n)
    a = int(np.flatnonzero(days == "2026-03-10")[0])
    b = int(np.flatnonzero(days == "2026-04-13")[0])
    rows[a:a + 2] = [JUMP, (103, 103, 90, 95)]                  # stopped in March
    rows[b:b + 3] = [JUMP, (103, 105, 102, 104), (104, 125, 103, 112)]    # reaches its target in April
    p = algos.Panel.of({"A": frame(rows)}, frame([(1000, 1000, 1000, 1000)] * n))
    r = algo_sim.simulate(algo(), p, cfg, {}, days[0], days[-1])
    loss, gain = r.trades
    assert loss.exit_day < pd.Timestamp("2026-04-01") <= gain.exit_day and loss.pnl < 0 < loss.pnl + gain.pnl
    assert r.tax == pytest.approx((loss.pnl + gain.pnl) * 0.208)
    assert r.equity.iloc[-1] == pytest.approx(500000 + loss.pnl + gain.pnl - r.tax)


def test_random_versions_never_buy_what_the_sell_rule_rejects_at_once(market, cfg, monkeypatch):
    # Regression (20.3): the random versions of relative-strength leaders bought weak shares that its own sell rule
    # sold the next day, so costs sank them and the algo looked less lucky than it was.
    p = market
    weak = ["<", "close", ["sma", "close", 20]]
    a = {"key": "t", "name": "T", "buy": [[">", "close", ["sma", "close", 20]]], "rank": "close",
         "exit": {"stop_atr": 2, "max_days": 20, "sell": [weak]}}
    seen, run_ = [], algo_sim._run

    def spy(m, buy, rank, *rest, **kw):
        seen.append(int((buy & m.sell).sum()))
        return run_(m, buy, rank, *rest, **kw)
    monkeypatch.setattr(algo_sim, "_run", spy)
    algo_sim.luck(algos.signals(a, p), p, cfg, {}, p.close.index[60], p.close.index[-1], tries=5)
    assert len(seen) == 6 and sum(seen) == 0
