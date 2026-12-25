"""Algo rules (plan step 20.1): what a rule may say, what each block means, and that no rule sees a later price."""
import copy

import numpy as np
import pandas as pd
import pytest

from swingt import algos, indicators
from swingt.data import synthetic


def bars(closes, start="2024-01-01", spread=1.0, volume=1000.0):
    d = pd.bdate_range(start, periods=len(closes))
    c = pd.Series(closes, index=d, dtype=float)
    v = pd.Series(volume, index=d, dtype=float)
    return pd.DataFrame({"open": c, "high": c + spread, "low": c - spread, "close": c, "volume": v})


@pytest.fixture(scope="module")
def panel():
    prices = {f"S{i}": synthetic(420, seed=i) for i in range(6)}
    prices["LATE"] = synthetic(420, seed=50).iloc[150:]                     # listed later than the others
    gappy = synthetic(420, seed=51)
    prices["GAPPY"] = gappy.drop(gappy.index[[200, 201, 333]])               # days missing in the middle
    index = synthetic(420, seed=99)
    return algos.Panel.of(prices, index.drop(index.index[[202, 260]]))       # and the index misses days too


CUTS = (2, 25, 120, 202, 260, 334, 419)


BASE = {"key": "t", "name": "Test", "buy": [[">", "close", ["sma", "close", "$slow"]]], "rank": ["strength", 63],
        "exit": {"stop_atr": 2.0, "target_r": 2.5, "max_days": 20}, "settings": {"slow": 50}, "tune": {"slow": [20, 50]}}


def algo(**kw):
    return {**copy.deepcopy(BASE), **kw}


# One example of every block. The test below fails if a block is added without one.
EXAMPLES = {
    "sma": ["sma", "close", 20], "ema": ["ema", "close", 20], "highest": ["highest", "high", 20], "lowest": ["lowest", "low", 20],
    "ago": ["ago", "close", 3], "change": ["change", "close", 10], "spread": ["spread", "close", 20],
    "rank_in": ["rank_in", "volume", 60], "rsi": ["rsi", 14], "atr": ["atr", 14], "strength": ["strength", 63],
    "place": ["place", ["change", "close", 20]], "index": ["index", ["sma", "close", 50]], "at_low": ["at_low", ["rsi", 14], 20],
    "volume_level": ["volume_level", 60], "plus": ["plus", "close", 1], "minus": ["minus", "high", "low"],
    "times": ["times", 2, ["atr", 14]], "over": ["over", "close", "open"],
}


def test_every_block_has_an_example():
    assert set(EXAMPLES) == set(algos.BLOCKS)


@pytest.mark.parametrize("name", sorted(EXAMPLES))
def test_no_block_sees_a_later_price(panel, name):
    """Every value up to a day is the same whether or not any later day exists."""
    full = algos.value(EXAMPLES[name], panel)
    assert full.notna().any().any()
    for cut in CUTS:
        day = panel.close.index[cut]
        part = algos.value(EXAMPLES[name], panel.until(day))
        assert part.index[-1] == day
        pd.testing.assert_frame_equal(part, full.loc[:day], check_freq=False, rtol=1e-9)


def test_conditions_do_not_see_a_later_price(panel):
    conds = [["crosses_above", "close", ["sma", "close", 20]], ["crosses_below", "close", ["ema", "close", 10]],
             ["within", 5, ["<", ["rsi", 14], 40]], ["not", ["within", 3, [">", "close", "open"]]]]
    for c in conds:
        full = algos.holds(c, panel)
        assert full.any().any()
        for cut in CUTS:
            day = panel.close.index[cut]
            pd.testing.assert_frame_equal(algos.holds(c, panel.until(day)), full.loc[:day], check_freq=False)


def test_values_match_the_indicators_the_worker_already_uses(panel):
    s = panel.close["S1"]
    df = pd.DataFrame({k: getattr(panel, k)["S1"] for k in ("open", "high", "low", "close")})
    pd.testing.assert_series_equal(algos.value(["rsi", 14], panel)["S1"], indicators.rsi(s, 14), check_names=False)
    pd.testing.assert_series_equal(algos.value(["atr", 14], panel)["S1"], indicators.atr(df, 14), check_names=False)
    pd.testing.assert_series_equal(algos.value(["ema", "close", 20], panel)["S1"], indicators.ema(s, 20), check_names=False)


def test_a_missing_day_does_not_break_the_average(panel):
    """Averages count the share's own trading days, so a gap costs one day and not a whole window."""
    v = algos.value(["sma", "close", 20], panel)["GAPPY"]
    assert v.iloc[200:202].isna().all() and v.iloc[202:210].notna().all()


def test_blocks_by_hand():
    p = algos.Panel.of({"A": bars([10, 11, 12, 9, 13]), "B": bars([10, 10, 10, 10, 20])}, bars([100, 100, 100, 100, 110]))
    last = lambda t: algos.value(t, p).iloc[-1]  # noqa: E731
    assert last(["highest", "close", 3])["A"] == 13
    assert last(["ago", "close", 1])["A"] == 9
    assert last(["highest", ["ago", "close", 1], 3])["A"] == 12
    assert last(["change", "close", 4])["B"] == pytest.approx(100)
    assert last(["strength", 4])["A"] == pytest.approx(30 - 10)               # in points against the index
    assert last(["place", ["change", "close", 4]]).to_dict() == {"A": 50.0, "B": 100.0}
    assert last(["index", "close"]).to_dict() == {"A": 110, "B": 110}
    assert last(["at_low", "close", 4])["A"] == 9                             # the lowest low before today was day 4
    assert last(["over", "close", 0]).isna().all()                            # dividing by zero gives nothing, not infinity


def test_volume_level_is_where_most_volume_traded():
    p = bars([10] * 5 + [20] * 5, spread=0.5)
    p.loc[p.index[:5], "volume"] = 5000.0
    v = algos.value(["volume_level", 10], algos.Panel.of({"A": p}, p))["A"].iloc[-1]
    assert abs(v - 10) < 0.5


def test_crossing_needs_both_days():
    p = algos.Panel.of({"A": bars([10, 9, 11, 12])}, bars([1, 1, 1, 1]))
    assert algos.holds(["crosses_above", "close", 10], p)["A"].tolist() == [False, False, True, False]


def test_unknown_values_never_count_as_true(panel):
    early = algos.holds(["not", [">", ["sma", "close", 200], 0]], panel).iloc[:150]
    assert not early.any().any()


def test_a_good_algo_has_no_problems():
    assert algos.problems(BASE) == []


@pytest.mark.parametrize("change, says", [
    ({"buy": []}, "at least one"),
    ({"buy": [[">", "close", ["os.system", 1]]]}, "os.system"),
    ({"buy": [[">", "tomorrow", 1]]}, "tomorrow"),
    ({"buy": [[">", "close", ["ago", "close", -1]]]}, "between 1 and 260"),
    ({"buy": [[">", "close", ["ago", "close", 0]]]}, "between 1 and 260"),
    ({"buy": [[">", "close", ["sma", "close", 5000]]]}, "between 1 and 260"),
    ({"buy": [[">", "close", ["sma", "close", 2.5]]]}, "between 1 and 260"),
    ({"buy": [[">", "close", ["sma", "close", True]]]}, "between 1 and 260"),
    ({"buy": [[">", "close", float("nan")]]}, "number"),
    ({"buy": [[">", "close", "$missing"]]}, "missing"),
    ({"buy": [[">", "close"]]}, "two sides"),
    ({"buy": ["close"]}, "not a condition"),
    ({"buy": [[">", "close", 1]] * 9}, "at most 8"),
    ({"buy": [["within", 5, ["within", 5, ["within", 5, ["within", 5, ["within", 5, ["within", 5, [">", "close", 1]]]]]]]]}, "too deep"),
    ({"exit": {"max_days": 20}}, "stop"),
    ({"exit": {"stop_atr": 0, "max_days": 20}}, "stop"),
    ({"exit": {"stop_atr": 2, "max_days": 0}}, "days"),
    ({"exit": {"stop_atr": 2, "max_days": 20, "leverage": 5}}, "leverage"),
    ({"exit": {"stop_atr": 2, "max_days": 20, "target_r": -1}}, "target"),
    ({"tune": {"slow": [20, 100]}}, "slow"),
    ({"tune": {"fast": [1, 2]}}, "fast"),
    ({"code": "print(1)"}, "code"),
])
def test_bad_algos_are_refused_with_a_reason(change, says):
    found = algos.problems(algo(**change))
    assert found and any(says in p for p in found), found


def test_a_refused_algo_never_runs(panel):
    with pytest.raises(ValueError, match="tomorrow"):
        algos.signals(algo(buy=[[">", "tomorrow", 1]]), panel)


@pytest.mark.parametrize("junk", [None, [], "close", {"buy": {"a": 1}}, {"buy": [[]], "exit": []}, {"buy": [[[], [], []]], "exit": {"stop_atr": "x"}}])
def test_junk_is_refused_without_a_crash(junk):
    assert algos.problems(junk)


def test_settings_change_the_rule(panel):
    a, b = algos.signals(BASE, panel), algos.signals(algo(settings={"slow": 20}), panel)
    assert not a.buy.equals(b.buy)
    assert a.buy.dtypes.eq(bool).all() and np.isfinite(a.rank.iloc[-1]).any()
