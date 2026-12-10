import datetime as dt

import numpy as np
import pandas as pd
import pytest

from swingt import news_measure as nm

UTC = dt.timezone.utc


def _closes(start: str, values: list[float]) -> pd.Series:
    days = pd.bdate_range(start, periods=len(values))
    return pd.Series(values, index=[d.date() for d in days])


def _flat_with_noise(n: int, level: float = 100.0, vol: float = 0.01, seed: int = 1) -> list[float]:
    r = np.random.default_rng(seed).normal(0, vol, n)
    return list(level * np.cumprod(1 + r))


def test_session_close_times():
    assert nm.session_close_utc(dt.date(2026, 12, 10), "IN") == dt.datetime(2026, 12, 10, 10, 0, tzinfo=UTC)
    assert nm.session_close_utc(dt.date(2026, 12, 10), "US") == dt.datetime(2026, 12, 10, 21, 0, tzinfo=UTC)


def test_last_close_before_and_nth_close_after():
    s = _closes("2026-12-07", [100, 101, 102, 103, 104])  # Mon..Fri
    pub = dt.datetime(2026, 12, 9, 6, 0, tzinfo=UTC)       # Wed 11:30 IST, before the close
    assert nm.last_close_before(s, pub, "IN") == (dt.date(2026, 12, 8), 101)
    assert nm.nth_close_after(s, pub, "IN", 1) == (dt.date(2026, 12, 9), 102)
    assert nm.nth_close_after(s, pub, "IN", 5) is None


def test_typical_move_needs_history():
    s = _closes("2026-08-03", _flat_with_noise(80))
    t = nm.typical_move(s, s.index[-1])
    assert 0.5 < t < 1.6
    assert nm.typical_move(s.iloc[:10], s.index[9]) is None


def test_classify():
    assert nm.classify(2.5, None, "mark") == "large_after"
    assert nm.classify(-2.1, None, "close") == "large_around"
    assert nm.classify(0.4, 2.6, "mark") == "before"
    assert nm.classify(0.4, 0.5, "mark") == "usual"
    assert nm.direction(1.0, 2.0) == "up" and nm.direction(-1.0, 2.0) == "down" and nm.direction(0.1, 2.0) == "flat"


def test_measure_marks_a_large_move_after_the_news():
    hist = _flat_with_noise(70, vol=0.01, seed=3)
    stock = _closes("2026-09-01", hist + [hist[-1] * 1.06])   # +6% on the day after the news
    index = _closes("2026-09-01", _flat_with_noise(71, level=24000, vol=0.005, seed=4))
    pub = nm.session_close_utc(stock.index[-2], "IN") + dt.timedelta(hours=2)   # after the close before the jump
    rows = nm.measure(pub, ["X.NS"], marks={}, closes={"X.NS": stock, "^NSEI": index}, live={},
                      index_of={"X.NS": "^NSEI"}, market_of={"X.NS": "IN"}, now=pub + dt.timedelta(days=2))
    one = next(r for r in rows if r["horizon"] == "1d")
    assert one["base_source"] == "close"
    assert one["ret_pct"] == pytest.approx(6.0, abs=0.01)
    assert one["label"] == "large_around" and one["direction"] == "up" and one["final"] is True
    assert not any(r["horizon"] == "5d" for r in rows)


def test_measure_uses_the_price_mark_and_spots_a_move_before_the_news():
    hist = _flat_with_noise(70, vol=0.01, seed=5)
    stock = _closes("2026-09-01", hist)
    index = _closes("2026-09-01", _flat_with_noise(70, level=24000, vol=0.004, seed=6))
    last = stock.index[-1]
    pub = nm.session_close_utc(last, "IN") - dt.timedelta(hours=2)    # during the last session
    mark_ltp = float(stock.iloc[-2]) * 1.05                             # already +5% when the news arrived
    rows = nm.measure(pub, ["X.NS"], marks={"X.NS": (mark_ltp, "^NSEI", float(index.iloc[-2]))},
                      closes={"X.NS": stock.copy(), "^NSEI": index}, live={"X.NS": (mark_ltp, pub + dt.timedelta(hours=1))},
                      index_of={"X.NS": "^NSEI"}, market_of={"X.NS": "IN"}, now=pub + dt.timedelta(hours=1))
    now = next(r for r in rows if r["horizon"] == "now")
    assert now["base_source"] == "mark"
    assert now["pre_move_pct"] == pytest.approx(5.0, abs=0.6)
    assert now["label"] == "before"
