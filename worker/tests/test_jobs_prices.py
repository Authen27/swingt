import argparse
import datetime as dt

import pandas as pd
import pytest

from swingt.jobs import (bar_closed, fundamentals_row, job_refresh_prices, last_session, markets_behind,
                         session_market)
from swingt.sources import YFinanceSource, fill_last_close, finish_splits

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


# ---------------------------------------------------------------- splits, bonus issues and days without trading
def _days(n, close=300.0, start="2025-12-01"):
    d = pd.bdate_range(start, periods=n)
    return pd.DataFrame({"open": close, "high": close * 1.01, "low": close * 0.99, "close": close, "volume": 900.0}, index=d)


def _splits(df, day, ratio):
    return pd.Series([ratio if d == pd.Timestamp(day) else 0.0 for d in df.index], index=df.index)


def _unadjusted_before(df, day, ratio):
    df = df.copy()
    early = df.index < day
    df.loc[early, ["open", "high", "low", "close"]] *= ratio
    df.loc[early, "volume"] /= ratio
    return df


@pytest.mark.parametrize("ratio", [1.5, 5.0, 0.1])
def test_a_split_adjusted_only_part_of_the_way_back_is_finished(ratio):
    # Yahoo, Dec 2026: Trent's 1:2 bonus of 4 June 2026 was adjusted back to 1 January only, a false 33% fall.
    good = _days(180)
    half = _unadjusted_before(good, "2026-01-01", ratio)
    pd.testing.assert_frame_equal(finish_splits(half, _splits(good, "2026-06-04", ratio)), good)
    pd.testing.assert_frame_equal(finish_splits(good, _splits(good, "2026-06-04", ratio)), good)


def test_a_real_fall_is_never_taken_for_a_split():
    fell = _unadjusted_before(_days(180), "2026-01-01", 1.5)
    none = _splits(fell, "2026-06-04", 0.0)
    pd.testing.assert_frame_equal(finish_splits(fell, none), fell)
    pd.testing.assert_frame_equal(finish_splits(fell, _splits(fell, "2026-06-04", 5.0)), fell)      # another size
    pd.testing.assert_frame_equal(finish_splits(fell, _splits(fell, "2025-12-15", 1.5)), fell)      # before the fall


def test_a_small_stock_dividend_does_not_change_normal_days():
    # 1.03 is within a normal day's move, so there is no telling whether it was adjusted.
    df = _days(180)
    pd.testing.assert_frame_equal(finish_splits(df, _splits(df, "2026-06-04", 1.03)), df)


def test_fetch_finishes_splits_and_leaves_out_days_without_trading(monkeypatch):
    import yfinance as yf
    good = _days(180)
    raw = _unadjusted_before(good, "2026-01-01", 1.5)
    raw["Stock Splits"] = _splits(good, "2026-06-04", 1.5)
    shut = pd.Timestamp("2026-01-15")                        # NSE holiday: Yahoo repeats the last price
    raw.loc[shut, ["open", "high", "low", "close", "volume"]] = [300.0, 300.0, 300.0, 300.0, 0.0]
    index = _days(180).assign(volume=0.0)                    # an index has no volume and must stay
    index.loc[shut, ["high", "low"]] = 300.0
    asked = {}

    def download(*a, **kw):
        asked.update(kw)
        title = {"open": "Open", "high": "High", "low": "Low", "close": "Close", "volume": "Volume"}
        return pd.concat({"TRENT.NS": raw.rename(columns=title), "^NSEI": index.rename(columns=title)}, axis=1)
    monkeypatch.setattr(yf, "download", download)
    out = YFinanceSource().fetch(["TRENT.NS", "^NSEI"], dt.date(2025, 12, 1))
    assert asked["actions"] is True
    assert out["TRENT.NS"]["close"].eq(300.0).all() and shut not in out["TRENT.NS"].index
    assert len(out["TRENT.NS"]) == 179 and len(out["^NSEI"]) == 180
    assert out["TRENT.NS"].attrs.get("split") is True and not out["^NSEI"].attrs.get("split")


def test_a_new_split_reloads_the_whole_stored_history(monkeypatch):
    # A refresh fetches about a week. Without this, every older day would stay at the price before the split.
    class DB(FakeDB):
        def select(self, table, params=None):
            if table == "prices_daily":
                assert params["ticker"] == "eq.TCS.NS" and params["order"] == "d" and params["limit"] == 1
                return [{"d": "2025-10-13"}]
            return super().select(table, params)
    calls = []

    def fetch(self, tickers, start):
        calls.append((tickers, start))
        out = {}
        for t in tickers:
            out[t] = pd.DataFrame({c: [1.0] for c in ("open", "high", "low", "close", "volume")},
                                  index=[pd.Timestamp("2026-12-21") if len(calls) == 1 else pd.Timestamp("2025-10-13")])
            if t == "TCS.NS":
                out[t].attrs["split"] = True
        return out
    monkeypatch.setattr(YFinanceSource, "fetch", fetch)
    db, detail = DB({"TCS.NS": "2026-12-18", "INFY.NS": "2026-12-18"}), {}
    args = argparse.Namespace(markets=["IN"], dry_run=False)
    job_refresh_prices(db, {"data": {"history_days": 400}}, args, detail, now=dt.datetime(2026, 12, 21, 20, 0, tzinfo=UTC))
    assert calls == [(["INFY.NS", "TCS.NS"], dt.date(2026, 12, 11)), (["TCS.NS"], dt.date(2025, 10, 13))]
    assert {(r["ticker"], str(r["d"])) for r in db.saved} == {("INFY.NS", "2026-12-21"), ("TCS.NS", "2025-10-13")}
    assert detail["split_history_reloaded"] == ["TCS.NS"]
