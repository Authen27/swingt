import datetime as dt

from swingt.jobs import bar_closed, fundamentals_row

UTC = dt.timezone.utc


def test_todays_bar_is_skipped_until_its_session_closes():
    # Regression (PR #38): the 07:30 IST run started at 09:29 IST and stored 15 minutes of trading as a close.
    d = dt.date(2026, 12, 11)
    assert bar_closed("IN", d, dt.datetime(2026, 12, 11, 3, 59, tzinfo=UTC)) is False   # 09:29 IST
    assert bar_closed("IN", d, dt.datetime(2026, 12, 11, 11, 0, tzinfo=UTC)) is True    # 16:30 IST
    assert bar_closed("IN", dt.date(2026, 12, 10), dt.datetime(2026, 12, 11, 3, 59, tzinfo=UTC)) is True
    assert bar_closed("US", d, dt.datetime(2026, 12, 11, 20, 0, tzinfo=UTC)) is False  # 15:00 New York
    assert bar_closed("CRYPTO", d, dt.datetime(2026, 12, 11, 23, 0, tzinfo=UTC)) is False
    assert bar_closed("CRYPTO", d, dt.datetime(2026, 12, 12, 0, 0, tzinfo=UTC)) is True
    assert bar_closed(None, d, dt.datetime(2026, 12, 11, 3, 0, tzinfo=UTC)) is True     # FX: no session


def test_dividend_yield_is_not_inflated():
    # Regression (PR #38): a 0.21% yield was stored as 21%.
    assert fundamentals_row("APOLLOHOSP.NS", {"dividendYield": 0.21, "trailingAnnualDividendYield": 0.0021})["dividend_yield"] == 0.21
    assert fundamentals_row("X", {"dividendYield": 0.21})["dividend_yield"] == 0.21
    assert fundamentals_row("Y", {"dividendYield": 3.1, "trailingAnnualDividendYield": 0.031})["dividend_yield"] == 3.1
