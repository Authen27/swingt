"""Order rules (plan 19.4): pure checks, nothing here talks to a broker."""
import dataclasses
import datetime as dt
import os

import pytest

from swingt import live, order_rules as rules
from swingt.jobs import load_cfg

HERE = os.path.dirname(__file__)
LIMITS = rules.load_limits(os.path.join(HERE, "..", "order_limits.example.toml"))
CFG = load_cfg()
NOW = dt.datetime(2026, 12, 28, 10, 0, tzinfo=live.IST)  # a Monday
FUT = rules.Instrument("NSE_FO|1", "RELIANCE FUT 25 JAN 27", "FUT", 500, 0.1, dt.date(2027, 1, 25), True)
CE = rules.Instrument("NSE_FO|2", "RELIANCE 1300 CE 25 JAN 27", "CE", 500, 0.05, dt.date(2027, 1, 25), True)
EQ = rules.Instrument("NSE_EQ|3", "NIFTYBEES", "EQ", 1, 0.01, None, True)
call = rules.Order(7, "RELIANCE.NS", CE.name, "LONG", 500, 500, 15.0, None, None)
fut = rules.Order(8, "RELIANCE.NS", FUT.name, "LONG", 500, 500, 1234.0, 1220.0, 1260.0)
share = rules.Order(9, "NIFTYBEES.NS", None, "LONG", 100, None, 290.0, 280.0, 310.0)


def facts(instrument=CE, price=15.0, **k):
    base = dict(now=NOW, market_open=True, stopped=False, instrument=instrument, bid=price - 0.05, ask=price + 0.05, quote_at=NOW,
                margin=110_000.0, orders_today=0, held=frozenset(), open_risk=0.0, day_pnl=0.0, sessions_left=20)
    return rules.Facts(**{**base, **k})


def failed(order=call, limits=LIMITS, **k):
    inst = k.pop("instrument", {"CE": CE, "PE": CE, "FUT": FUT, "EQ": EQ}[order.kind])
    k.setdefault("price", order.price)
    return [c.rule for c in rules.check(order, facts(inst, **k), limits, CFG) if not c.ok]


# ---------------------------------------------------------------- charges
@pytest.mark.parametrize("kind, action, price, qty, total", [  # Upstox's own calculator, as in web/lib/fno.test.ts
    ("FUT", "BUY", 25406, 65, 92.29), ("FUT", "SELL", 25406, 65, 884.96), ("FUT", "BUY", 1234, 500, 49.26), ("FUT", "SELL", 1234, 500, 345.42),
    ("CE", "BUY", 30, 500, 30.34), ("CE", "SELL", 30, 500, 52.39), ("PE", "BUY", 200, 65, 29.44), ("PE", "SELL", 200, 65, 48.55),
    ("PE", "BUY", 2.5, 500, 24.16), ("PE", "SELL", 2.5, 500, 26.00)])
def test_contract_charges_match_upstox(kind, action, price, qty, total):
    assert rules.charges(kind, action, price, qty, CFG) == pytest.approx(total, abs=0.005)


@pytest.mark.parametrize("action, price, qty, total", [("BUY", 290, 100, 87.0006), ("SELL", 280, 100, 96.5443), ("BUY", 1234.5, 8, 45.1912), ("SELL", 50, 1, 39.6318)])
def test_share_charges_match_the_site(action, price, qty, total):  # the same four numbers are pinned in web/lib/orders.test.ts
    assert rules.charges("EQ", action, price, qty, CFG) == pytest.approx(total, abs=0.0005)


def test_most_that_can_be_lost():
    assert rules.most_lost(call, CFG) == pytest.approx(7500 + rules.charges("CE", "BUY", 15, 500, CFG))
    assert rules.most_lost(dataclasses.replace(call, stop=10.0), CFG) == rules.most_lost(call, CFG)  # a stop doesn't make an option safer
    assert rules.most_lost(fut, CFG) == pytest.approx(7000 + 49.26 + rules.charges("FUT", "SELL", 1220, 500, CFG), abs=0.01)
    short = dataclasses.replace(fut, side="SHORT", stop=1248.0)
    assert rules.most_lost(short, CFG) == pytest.approx(7000 + 345.42 + rules.charges("FUT", "BUY", 1248, 500, CFG), abs=0.01)
    assert 1000 < rules.most_lost(share, CFG) < 1250  # ₹10 a share, plus charges and slippage both ways


# ---------------------------------------------------------------- limits
def test_a_good_order_passes_every_check():
    assert failed() == [] and failed(fut) == [] and failed(share) == []
    assert len(rules.check(call, facts(), LIMITS, CFG)) >= 12


@pytest.mark.parametrize("change, rule", [
    (dict(stopped=True), "stopped"), (dict(market_open=False), "hours"),
    (dict(now=NOW.replace(hour=9, minute=19)), "hours"), (dict(now=NOW.replace(hour=15, minute=16)), "hours"),
    (dict(orders_today=2), "orders"), (dict(held=frozenset({CE.name})), "held"),
    (dict(open_risk=53_000.0), "open_risk"), (dict(day_pnl=-20_000.0), "day_loss"),
    (dict(bid=14.2, ask=14.24), "price"), (dict(bid=14.7, ask=15.3), "spread"),
    (dict(bid=0.0), "price"), (dict(sessions_left=5), "expiry"), (dict(quote_at=NOW - dt.timedelta(seconds=61)), "price")])
def test_each_limit_refuses(change, rule):
    if "now" in change:
        change = {**change, "quote_at": change["now"]}
    assert rule in failed(**change)


@pytest.mark.parametrize("missing, rule", [("market_open", "hours"), ("bid", "price"), ("ask", "price"), ("quote_at", "price"), ("orders_today", "orders"),
                                           ("held", "held"), ("open_risk", "open_risk"), ("day_pnl", "day_loss"), ("sessions_left", "expiry"), ("stopped", "stopped")])
def test_a_missing_fact_refuses(missing, rule):
    assert rule in failed(**{missing: None})


def test_a_contract_that_cannot_be_found_refuses():
    got = [c for c in rules.check(call, facts(None), LIMITS, CFG) if not c.ok]
    assert [c.rule for c in got] == ["contract"]


def test_loss_size_and_lots():
    assert failed(dataclasses.replace(call, price=20.0)) == ["loss"]                  # ₹10,000 of premium, over once charges are added
    assert "size" in failed(dataclasses.replace(share, qty=700, stop=289.0))          # ₹2,03,000 of shares
    assert failed(fut, margin=200_001.0) == ["size"] and failed(fut, margin=None) == ["size"]
    assert "lots" in failed(dataclasses.replace(call, qty=1000, price=5.0))
    assert "lots" in failed(dataclasses.replace(call, qty=250))                       # not a whole lot
    assert "lots" in failed(dataclasses.replace(call, lot_size=250))                  # the site's lot size is out of date


def test_price_must_be_on_the_tick_and_near_the_live_price():
    assert failed(dataclasses.replace(call, price=15.03), price=15.0) == ["tick"]
    assert failed(dataclasses.replace(fut, price=1259.0, stop=1250.0), price=1234.0) == ["price"]  # 2.03% away
    assert failed(dataclasses.replace(call, price=15.7), price=15.0) == []                          # options get 5%


def test_what_may_be_traded():
    assert "allowed" in failed(dataclasses.replace(call, side="SHORT"))               # never an option sold on its own
    assert "allowed" in failed(dataclasses.replace(share, side="SHORT", stop=300.0))
    assert "stop" in failed(dataclasses.replace(fut, stop=None)) and "stop" in failed(dataclasses.replace(share, stop=295.0))
    assert "stop" in failed(dataclasses.replace(fut, target=1200.0))
    assert failed(dataclasses.replace(share, ticker="AAPL")) == ["contract"]
    assert "allowed" in failed(dataclasses.replace(share, ticker="AAPL"), instrument=dataclasses.replace(EQ, name="AAPL"))


def test_expiry_rules_differ_for_index_contracts():
    index = dataclasses.replace(CE, stock=False)
    assert failed(sessions_left=1, instrument=index) == []
    assert "expiry" in failed(instrument=dataclasses.replace(index, expiry=NOW.date()), sessions_left=1)


def test_sessions_left_counts_trading_days_up_to_expiry():
    holiday = dt.date(2027, 1, 26)
    is_open = lambda d: d.weekday() < 5 and d != holiday  # noqa: E731
    assert rules.sessions_left(dt.date(2027, 1, 25), dt.date(2027, 1, 28), is_open) == 3
    assert rules.sessions_left(dt.date(2026, 12, 28), dt.date(2027, 3, 30), lambda d: pytest.fail("far away: no lookup needed") if d > dt.date(2027, 1, 31) else True) > 5


# ---------------------------------------------------------------- limits file
def test_the_limits_file_must_be_complete(tmp_path):
    text = open(os.path.join(HERE, "..", "order_limits.example.toml"), encoding="utf-8").read()
    p = tmp_path / "l.toml"
    for bad in (text.replace("day_loss", "day_los"), text.replace("max_lots = 1 ", "max_lots = 0 "), text + "\nextra = 1", text.replace('"09:20"', '"9.20"'),
                text.replace("capital = 1000000", 'capital = "lots"'), text.replace("max_loss = 10000", "max_loss = nan")):
        p.write_text(bad, encoding="utf-8")
        with pytest.raises(ValueError):
            rules.load_limits(str(p))
    with pytest.raises(FileNotFoundError):
        rules.load_limits(str(tmp_path / "none.toml"))


# ---------------------------------------------------------------- what is sent, and what the phone shows
def test_payload_is_a_plain_day_limit_order():
    assert rules.payload(fut, FUT) == {
        "quantity": 500, "product": "D", "validity": "DAY", "price": 1234.0, "tag": "swingt-8", "instrument_token": "NSE_FO|1", "order_type": "LIMIT",
        "transaction_type": "BUY", "disclosed_quantity": 0, "trigger_price": 0, "is_amo": False, "slice": False}
    assert rules.payload(dataclasses.replace(fut, side="SHORT"), FUT)["transaction_type"] == "SELL"


def test_phone_text_is_written_from_the_payload():
    p = {**rules.payload(fut, FUT), "quantity": 1500, "price": 999.5}  # if the two ever differ, the phone must show what is sent
    text = rules.phone_text(p, fut, FUT, 7500.0, 110_000.0)
    assert "TEST" in text.splitlines()[0] and "Buy 1,500 RELIANCE FUT 25 JAN 27" in text and "₹999.50" in text and "₹1,234.00" not in text
    assert "₹7,500" in text and "₹1,10,000" in text and "₹1,220.00" in text


def test_indian_digit_grouping():
    assert [rules.inr(v) for v in (999, 1000, 100000, 12345678)] == ["₹999", "₹1,000", "₹1,00,000", "₹1,23,45,678"]
    assert rules.inr(-1234.5, 2) == "-₹1,234.50"
