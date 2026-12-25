import argparse
import datetime as dt

import pytest

from swingt import fno

UTC = dt.timezone.utc
NOW = dt.datetime(2026, 12, 28, 4, 30, tzinfo=UTC)  # Monday 10:00 IST
TODAY = dt.date(2026, 12, 28)


def expiry_ms(d: str) -> int:
    """Upstox stamps an expiry at 23:59:59 IST on the day."""
    return int(dt.datetime.fromisoformat(d + "T23:59:59+05:30").timestamp() * 1000)


def raw(symbol, kind, expiry, strike=0.0, key="NSE_FO|1", und="RELIANCE", und_key="NSE_EQ|INE002A01018", lot=500, tick=5.0, **k):
    return {"segment": "NSE_FO", "instrument_type": kind, "trading_symbol": symbol, "instrument_key": key,
            "underlying_symbol": und, "underlying_key": und_key, "expiry": expiry_ms(expiry), "strike_price": strike,
            "lot_size": lot, "tick_size": tick, "weekly": False, **k}


FUT = raw("RELIANCE FUT 25 JAN 27", "FUT", "2027-01-25", key="NSE_FO|10", tick=10.0)
CE = raw("RELIANCE 1240 CE 25 JAN 27", "CE", "2027-01-25", 1240.0, key="NSE_FO|11")
NIFTY_PE = raw("NIFTY 25500 PE 05 JAN 27", "PE", "2027-01-05", 25500.0, key="NSE_FO|12", und="NIFTY",
               und_key="NSE_INDEX|Nifty 50", lot=65, weekly=True)
BANK = raw("BANKNIFTY FUT 25 JAN 27", "FUT", "2027-01-25", key="NSE_FO|13", und="BANKNIFTY", und_key="NSE_INDEX|Nifty Bank", lot=30)
TICKERS = ["RELIANCE.NS", "NIFTYBEES.NS"]


# ---------------------------------------------------------------- contracts
def test_contract_rows_use_the_apps_tickers_and_rupee_ticks():
    rows = {r["symbol"]: r for r in fno.contract_rows([FUT, CE, NIFTY_PE, BANK], TICKERS, TODAY)}
    assert rows["RELIANCE 1240 CE 25 JAN 27"] == {
        "symbol": "RELIANCE 1240 CE 25 JAN 27", "instrument_key": "NSE_FO|11", "underlying": "RELIANCE.NS",
        "underlying_key": "NSE_EQ|INE002A01018", "kind": "CE", "strike": 1240.0, "expiry": dt.date(2027, 1, 25),
        "lot_size": 500, "tick_size": 0.05, "weekly": False}
    assert rows["RELIANCE FUT 25 JAN 27"]["strike"] is None          # Upstox sends 0 for a future
    assert rows["RELIANCE FUT 25 JAN 27"]["tick_size"] == 0.1        # sent in paise
    assert rows["NIFTY 25500 PE 05 JAN 27"]["underlying"] == "^NSEI" and rows["NIFTY 25500 PE 05 JAN 27"]["weekly"]
    assert rows["BANKNIFTY FUT 25 JAN 27"]["underlying"] == "^NSEBANK"


def test_contract_rows_leave_out_what_cannot_be_traded_here():
    rows = fno.contract_rows([
        raw("TCS FUT 25 JAN 27", "FUT", "2027-01-25", und="TCS", und_key="NSE_EQ|X"),       # not on the app's list
        raw("RELIANCE FUT 24 DEC 26", "FUT", "2026-12-24"),                                 # expired
        raw("RELIANCE FUT 30 MAR 27", "FUT", "2027-03-30"),                                 # too far out
        {**FUT, "segment": "NSE_COM"},                                                      # commodity (guardrail 7)
        raw("RELIANCE FUT 28 DEC 26", "FUT", "2026-12-28", key="NSE_FO|14"),                 # expires today: still listed
    ], TICKERS, TODAY)
    assert [r["symbol"] for r in rows] == ["RELIANCE FUT 28 DEC 26"]


# ---------------------------------------------------------------- prices
def leg(key, ltp=10.0, bid=9.5, ask=10.5, oi=1000.0, delta=0.5):
    return {"instrument_key": key, "market_data": {"ltp": ltp, "bid_price": bid, "ask_price": ask, "oi": oi},
            "option_greeks": {"delta": delta}}


def chain(strikes, spot):
    return {"data": [{"strike_price": float(k), "underlying_spot_price": spot, "call_options": leg(f"C{k}"), "put_options": leg(f"P{k}", delta=-0.5)}
                     for k in strikes]}


def test_chain_rows_keep_only_strikes_near_the_money():
    names = {f"{s}{k}": f"{s}-{k}" for s in "CP" for k in range(100, 200, 10)}
    rows = fno.chain_rows(chain(range(100, 200, 10), 146.0), names, NOW, each_side=1)
    # The strike at the money (150), and one on each side of it.
    assert [r["symbol"] for r in rows] == ["C-140", "P-140", "C-150", "P-150", "C-160", "P-160"]
    assert rows[0] == {"symbol": "C-140", "ltp": 10.0, "bid": 9.5, "ask": 10.5, "oi": 1000.0, "delta": 0.5, "ts": NOW}


def test_a_missing_price_is_blank_not_zero():
    payload = {"data": [{"strike_price": 100.0, "underlying_spot_price": 100.0,
                         "call_options": leg("C", ltp=0, bid=0, ask=4.0, oi=0, delta=0), "put_options": leg("P", ltp=0, bid=0, ask=0)}]}
    rows = fno.chain_rows(payload, {"C": "call", "P": "put"}, NOW)
    assert rows == [{"symbol": "call", "ltp": None, "bid": None, "ask": 4.0, "oi": 0.0, "delta": None, "ts": NOW}]


def test_chain_rows_skip_contracts_we_do_not_store_and_empty_answers():
    assert fno.chain_rows(chain([100], 100.0), {"C100": "call"}, NOW)[0]["symbol"] == "call"
    assert len(fno.chain_rows(chain([100], 100.0), {"C100": "call"}, NOW)) == 1
    assert fno.chain_rows({"data": []}, {}, NOW) == [] and fno.chain_rows({}, {}, NOW) == []


def test_future_rows_read_the_best_bid_and_ask():
    payload = {"data": {"NSE_FO:RELIANCE27JANFUT": {
        "instrument_token": "NSE_FO|10", "last_price": 1240.5, "oi": 5.0,
        "depth": {"buy": [{"price": 1240.4}, {"price": 1240.3}], "sell": [{"price": 1240.6}]}}}}
    assert fno.future_rows(payload, {"NSE_FO|10": "RELIANCE FUT 25 JAN 27"}, NOW) == [
        {"symbol": "RELIANCE FUT 25 JAN 27", "ltp": 1240.5, "bid": 1240.4, "ask": 1240.6, "oi": 5.0, "delta": None, "ts": NOW}]


# ---------------------------------------------------------------- jobs
class FakeDB:
    def __init__(self, tables=None):
        self.tables, self.saved, self.deleted = tables or {}, [], []

    def select(self, table, params=None):
        return self.tables.get(table, [])

    def upsert(self, table, rows, on_conflict, chunk=1000):
        self.saved.append((table, rows, on_conflict))

    def delete(self, table, params):
        self.deleted.append((table, params))


INST = [{"ticker": "RELIANCE.NS", "market": "IN", "asset_class": "equity", "sector": "Energy", "name": "Reliance"},
        {"ticker": "NIFTYBEES.NS", "market": "IN", "asset_class": "etf", "sector": "Index", "name": "Nifty BeES"},
        {"ticker": "AAPL", "market": "US", "asset_class": "equity", "sector": "IT", "name": "Apple"}]


def args(dry=False):
    return argparse.Namespace(dry_run=dry, markets=None)


def test_contracts_job_saves_the_list_then_drops_what_left_it():
    db, detail = FakeDB({"instruments": INST}), {}
    fno.load_contracts(db, args(), detail, now=NOW, fetch=lambda: [FUT, CE, NIFTY_PE, BANK])
    (table, rows, key), = db.saved
    assert (table, key, len(rows)) == ("fno_contracts", "symbol", 4)
    assert all(r["updated_at"] == NOW for r in rows) and "margin_per_lot" not in rows[0]  # a margin already stored stays
    assert db.deleted == [("fno_contracts", {"updated_at": f"lt.{NOW.isoformat()}"})]
    assert detail == {"contracts": 4, "underlyings": 3, "last_expiry": "2027-01-25"}


def test_contracts_job_deletes_nothing_when_the_file_looks_wrong():
    # A cut-off or reshaped file must not empty the table.
    db = FakeDB({"instruments": INST})
    for bad in ([], [CE, FUT]):   # nothing at all; no index contracts
        with pytest.raises(RuntimeError, match="contract file"):
            fno.load_contracts(db, args(), {}, now=NOW, fetch=lambda: bad)
    assert db.saved == [] and db.deleted == []


def test_contracts_job_dry_run_writes_nothing():
    db, detail = FakeDB({"instruments": INST}), {}
    fno.load_contracts(db, args(dry=True), detail, now=NOW, fetch=lambda: [FUT, NIFTY_PE, BANK])
    assert detail["contracts"] == 3 and db.saved == [] and db.deleted == []


STORED = [{"symbol": "RELIANCE FUT 25 JAN 27", "instrument_key": "NSE_FO|10", "underlying": "RELIANCE.NS",
           "underlying_key": "NSE_EQ|INE002A01018", "kind": "FUT", "strike": None, "expiry": "2027-01-25", "lot_size": 500, "tick_size": 0.1, "weekly": False},
          {"symbol": "RELIANCE 100 CE 25 JAN 27", "instrument_key": "C100", "underlying": "RELIANCE.NS",
           "underlying_key": "NSE_EQ|INE002A01018", "kind": "CE", "strike": 100.0, "expiry": "2027-01-25", "lot_size": 500, "tick_size": 0.05, "weekly": False}]


class FakeUpstox:
    def __init__(self, fail_chain=False):
        self.calls, self.fail_chain = [], fail_chain

    def chain(self, underlying_key, expiry):
        self.calls.append((underlying_key, expiry))
        if self.fail_chain:
            raise fno.LookupFailed("HTTP 500")
        return chain([100], 100.0)

    def quotes(self, keys):
        return {"data": {"x": {"instrument_token": keys[0], "last_price": 1240.0, "oi": 1.0, "depth": {}}}}

    def margins(self, legs):
        return [161871.2 for _ in legs]


def test_price_refresh_covers_futures_and_near_strikes():
    db, api = FakeDB({"fno_contracts": STORED}), FakeUpstox()
    done = fno.refresh_prices(db, api, now=NOW)
    (table, rows, key), = db.saved
    assert (table, key) == ("fno_quotes", "symbol")
    assert [r["symbol"] for r in rows] == ["RELIANCE FUT 25 JAN 27", "RELIANCE 100 CE 25 JAN 27"]
    assert api.calls == [("NSE_EQ|INE002A01018", "2027-01-25")] and done == {"prices": 2, "failed": 0}


def test_held_contracts_stay_priced_after_the_price_moves_away():
    far = {**STORED[1], "symbol": "RELIANCE 160 CE 25 JAN 27", "instrument_key": "C160", "strike": 160.0}
    api, asked = FakeUpstox(), []
    api.quotes = lambda keys: asked.append(keys) or {"data": {k: {"instrument_token": k, "last_price": 2.5} for k in keys}}
    held = {"paper_trades": [{"contract": far["symbol"]}, {"contract": "RELIANCE 100 CE 25 JAN 27"}],
            "swing_positions": [{"contract": far["symbol"]}, {"contract": "RELIANCE 90 CE 24 NOV 26"}]}  # the last has expired
    db = FakeDB({"fno_contracts": [*STORED, far], **held})
    assert fno.refresh_prices(db, api, now=NOW) == {"prices": 3, "failed": 0}
    assert asked == [["NSE_FO|10"], ["C160"]]  # only what the option chain left out
    assert {r["symbol"]: r["ltp"] for r in db.saved[0][1]}[far["symbol"]] == 2.5


def test_one_failed_lookup_keeps_the_other_prices_and_is_counted():
    db = FakeDB({"fno_contracts": STORED})
    assert fno.refresh_prices(db, FakeUpstox(fail_chain=True), now=NOW) == {"prices": 1, "failed": 1}
    assert [r["symbol"] for r in db.saved[0][1]] == ["RELIANCE FUT 25 JAN 27"]


def test_margins_are_saved_per_lot_for_futures_only():
    db = FakeDB({"fno_contracts": STORED})
    assert fno.refresh_margins(db, FakeUpstox(), now=NOW) == 1
    (table, rows, key), = db.saved
    assert (table, key) == ("fno_contracts", "symbol")
    assert rows == [{**STORED[0], "margin_per_lot": 161871.2, "margin_at": NOW}]


def test_refresh_runs_in_market_hours_every_few_minutes_and_margins_once_a_day():
    due = fno.Schedule(every_minutes=5)
    at = lambda h, m, day=28: dt.datetime(2026, 12, day, h, m, tzinfo=UTC)  # noqa: E731
    assert due.next(at(3, 40)) == (False, False)      # 09:10 IST, before the open
    assert due.next(at(3, 46)) == (True, True)        # first look of the day also asks for margins
    assert due.next(at(3, 48)) == (False, False)
    assert due.next(at(3, 51)) == (True, False)
    assert due.next(at(10, 5)) == (False, False)      # 15:35 IST, closed
    assert due.next(at(3, 46, 29)) == (True, True)
    assert due.next(at(4, 0, 27)) == (False, False)   # Sunday
    assert fno.Schedule(5, any_hours=True).next(at(4, 0, 27)) == (True, True)


def test_a_delete_needs_a_filter():
    from swingt.cloud import CloudDB
    with pytest.raises(ValueError):
        CloudDB("https://example.invalid", "k").delete("fno_contracts", {})
