import argparse
import datetime as dt

import pandas as pd

from swingt.jobs import (bar_closed, fundamentals_row, job_refresh_prices, last_session, markets_behind,
                         session_market)
from swingt.sources import YFinanceSource, fill_last_close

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


# ---------------------------------------------------------------- 17.10: bars Yahoo returns without a close
def _bars(rows):
    df = pd.DataFrame(rows, columns=["d", "Open", "High", "Low", "Close", "Volume"])
    return df.assign(d=pd.to_datetime(df["d"])).set_index("d")


TCS = [("2026-12-18", 2511.0, 2540.0, 2468.3, 2540.0, 4418554), ("2026-12-21", 2527.0, 2539.9, 2496.1, None, 3171974)]


def test_a_finished_bar_without_a_close_takes_the_final_price_yahoo_reports():
    # Regression (plan 17.10): after midnight in the exchange's timezone Yahoo blanks the last daily close, and the
    # whole bar was dropped without a word (NSE on 16 and 21 Dec 2026, 20:00 UTC runs).
    at = dt.datetime(2026, 12, 21, 10, 9, 2, tzinfo=UTC)
    got = fill_last_close(_bars(TCS), 2513.7, at, "Asia/Kolkata")
    assert got["Close"].tolist() == [2540.0, 2513.7]


def test_a_missing_close_is_not_filled_from_another_day_or_an_empty_bar():
    df = _bars(TCS)
    other_day = dt.datetime(2026, 12, 22, 4, 0, tzinfo=UTC)
    assert pd.isna(fill_last_close(df, 2520.0, other_day, "Asia/Kolkata")["Close"].iloc[-1])
    assert pd.isna(fill_last_close(df, None, None, "Asia/Kolkata")["Close"].iloc[-1])
    empty = _bars([TCS[0], ("2026-12-21", None, None, None, None, None)])
    at = dt.datetime(2026, 12, 21, 10, 9, tzinfo=UTC)
    assert pd.isna(fill_last_close(empty, 2513.7, at, "Asia/Kolkata")["Close"].iloc[-1])


def test_fetch_fills_a_blank_close_and_only_asks_yahoo_again_for_that_symbol(monkeypatch):
    import yfinance as yf
    raw = pd.concat({"TCS.NS": _bars(TCS), "INFY.NS": _bars([(*TCS[0][:5], 1), (*TCS[1][:4], 1500.0, 1)])}, axis=1)
    monkeypatch.setattr(yf, "download", lambda *a, **k: raw)
    asked = []

    def meta(self, ticker):
        asked.append(ticker)
        return {"regularMarketPrice": 2513.7, "exchangeTimezoneName": "Asia/Kolkata",
                "regularMarketTime": int(dt.datetime(2026, 12, 21, 10, 9, tzinfo=UTC).timestamp())}
    monkeypatch.setattr(YFinanceSource, "_quote_meta", meta)
    out = YFinanceSource().fetch(["TCS.NS", "INFY.NS"], dt.date(2026, 12, 18))
    assert asked == ["TCS.NS"]
    assert out["TCS.NS"].index[-1].date() == dt.date(2026, 12, 21) and out["TCS.NS"]["close"].iloc[-1] == 2513.7


def test_nse_funds_filed_under_metals_close_with_the_nse():
    # Regression (plan 17.10): GOLDBEES.NS waited for the New York close, by when Yahoo had blanked its bar.
    assert session_market("GOLDBEES.NS", "METALS") == "IN"
    assert session_market("GC=F", "METALS") == "METALS"
    assert session_market("USDINR=X", None) is None


def test_last_expected_session():
    at = lambda *a: dt.datetime(*a, tzinfo=UTC)  # noqa: E731
    assert last_session("IN", at(2026, 12, 21, 20, 0)) == dt.date(2026, 12, 21)
    assert last_session("IN", at(2026, 12, 21, 9, 0)) == dt.date(2026, 12, 18)     # Monday, still open: Friday
    assert last_session("US", at(2026, 12, 21, 20, 0)) == dt.date(2026, 12, 18)    # 15:00 New York
    assert last_session("IN", at(2026, 12, 20, 12, 0)) == dt.date(2026, 12, 18)    # Sunday
    assert last_session("CRYPTO", at(2026, 12, 20, 12, 0)) == dt.date(2026, 12, 19)


def test_markets_behind_reports_what_is_missing():
    now = dt.datetime(2026, 12, 21, 20, 0, tzinfo=UTC)
    d18, d21 = dt.date(2026, 12, 18), dt.date(2026, 12, 21)
    got = markets_behind({"TCS.NS": d18, "INFY.NS": d18, "GC=F": d18, "USDINR=X": d18},
                         {"TCS.NS": "IN", "INFY.NS": "IN", "GC=F": "METALS"}, now)
    assert got == {"IN": {"expected": "2026-12-21", "newest": "2026-12-18", "behind": 2, "of": 2}}
    assert markets_behind({"TCS.NS": d21}, {"TCS.NS": "IN"}, now) == {}


class FakeDB:
    def __init__(self, lasts):
        self.lasts, self.saved = lasts, []

    def select(self, table, params=None):
        return [{"ticker": t, "market": "IN", "asset_class": "equity", "sector": "IT", "name": t} for t in self.lasts]

    def rpc(self, fn, args=None):
        return [{"ticker": t, "last_d": d} for t, d in self.lasts.items()]

    def upsert(self, table, rows, on_conflict):
        self.saved += rows


def _refresh(monkeypatch, newest: dt.date):
    now = dt.datetime(2026, 12, 21, 20, 0, tzinfo=UTC)
    df = pd.DataFrame({c: [1.0] for c in ("open", "high", "low", "close", "volume")}, index=[pd.Timestamp(newest)])
    monkeypatch.setattr(YFinanceSource, "fetch", lambda self, tickers, start: {t: df for t in tickers})
    detail, db = {}, FakeDB({"TCS.NS": "2026-12-17", "INFY.NS": "2026-12-17"})
    args = argparse.Namespace(markets=["IN"], dry_run=False)
    job_refresh_prices(db, {"data": {"history_days": 400}}, args, detail, now=now)
    return detail


def test_refresh_is_partial_when_a_market_misses_its_last_session(monkeypatch):
    # Regression (plan 17.10): the run of 21 Dec 2026 stored nothing newer than 18 Dec and still said ok.
    detail = _refresh(monkeypatch, dt.date(2026, 12, 18))
    assert detail["partial"] is True
    assert detail["behind"] == "IN newest 2026-12-18, expected 2026-12-21 unless a holiday (2 of 2 symbols)"


def test_refresh_stays_ok_when_the_last_session_is_stored(monkeypatch):
    detail = _refresh(monkeypatch, dt.date(2026, 12, 21))
    assert "partial" not in detail and "behind" not in detail


def test_a_blank_close_bar_with_an_impossible_range_is_left_out():
    # Yahoo, 22 Dec 2026: AZN.L's blank-close bar had a high of 16636 beside an open of 13644 and a price of 13678.
    azn = _bars([("2026-12-21", 13644.0, 16636.0, 13484.0, None, 1634956)])
    at = dt.datetime(2026, 12, 21, 16, 36, tzinfo=UTC)
    assert pd.isna(fill_last_close(azn, 13678.0, at, "Europe/London")["Close"].iloc[-1])
