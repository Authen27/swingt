"""The order service (plan 19.4) against stand-ins for Upstox, the phone and the database. Nothing here reaches a network."""
import datetime as dt
import os

import httpx
import pytest

from swingt import fno, live, order_rules as rules, orders
from swingt.jobs import load_cfg

HERE = os.path.dirname(__file__)
LIMITS = rules.load_limits(os.path.join(HERE, "..", "order_limits.example.toml"))
NOW = dt.datetime(2026, 12, 28, 10, 0, tzinfo=live.IST)
ME, CE = 4242, "RELIANCE 1300 CE 25 JAN 27"
INSTRUMENTS = [
    {"segment": "NSE_EQ", "instrument_type": "EQ", "trading_symbol": "NIFTYBEES", "instrument_key": "NSE_EQ|3", "tick_size": 1.0, "lot_size": 1},
    {"segment": "NSE_EQ", "instrument_type": "BE", "trading_symbol": "SLOWCO", "instrument_key": "NSE_EQ|4", "tick_size": 5.0, "lot_size": 1},
    {"segment": "NSE_FO", "instrument_type": "CE", "trading_symbol": CE, "instrument_key": "NSE_FO|2", "tick_size": 5.0, "lot_size": 500,
     "underlying_key": "NSE_EQ|INE002A01018", "expiry": dt.datetime(2027, 1, 25, 23, 59, tzinfo=live.IST).timestamp() * 1000},
    {"segment": "MCX_FO", "instrument_type": "FUT", "trading_symbol": "GOLD FUT 05 FEB 27", "instrument_key": "MCX_FO|9", "tick_size": 100, "lot_size": 1, "expiry": 0}]


class Store:
    """The database, with the same step rules as migration 0015."""
    NEXT = {"waiting": {"asked", "refused", "lapsed"}, "asked": {"sending", "refused", "rejected", "lapsed"}, "sending": {"sent", "refused", "unclear"}, "sent": {"cancelled"}}

    def __init__(self, clock):
        self.rows, self.stopped, self.clock, self.held, self.log, self.fail_on = [], False, clock, [], [], None

    def add(self, **k):
        base = dict(id=len(self.rows) + 1, created_at=self.clock(), action="open", cancels=None, ticker="NIFTYBEES.NS", contract=None, side="LONG", qty=10,
                    lot_size=None, price=290.0, stop=280.0, target=None, status="waiting", reason="", loss=None, tied=None, message_id=None, broker_order_id=None)
        self.rows.append({**base, **k})
        return self.rows[-1]

    def state(self):
        return self.stopped

    def beat(self, limits): pass
    def set_stopped(self, on): self.stopped = on
    def requests(self, *status): return [dict(r) for r in self.rows if r["status"] in status]
    def get(self, i): return next((dict(r) for r in self.rows if r["id"] == i), None)
    def orders_since(self, start): return [dict(r) for r in self.rows if r["action"] == "open" and r["created_at"] >= start and r["status"] in ("sending", "sent", "unclear", "cancelled")]
    def positions(self, today): return self.held

    def step(self, i, was, to, **k):
        if self.fail_on == to:
            raise RuntimeError("database gone")
        r = next(r for r in self.rows if r["id"] == i)
        if r["status"] != was or to not in self.NEXT.get(was, ()):
            return False
        if to == "sending" and (self.clock() > r["created_at"] + dt.timedelta(minutes=2) or (self.stopped and r["action"] == "open")):
            return False
        r.update(status=to, **k)
        self.log.append((i, to))
        return True


class Market:
    def __init__(self, clock):
        self.clock, self.price, self.open, self.down = clock, {"NSE_EQ|3": 290.0, "NSE_FO|2": 15.0}, True, set()

    def _up(self, what):
        if what in self.down:
            raise fno.LookupFailed("HTTP 500")

    def instruments(self):
        self._up("instruments")
        return INSTRUMENTS

    def quote(self, key):
        self._up("quote")
        p = self.price[key]
        return orders.Quote(p - 0.01, p + 0.01, p, -1.0, self.clock())

    def is_open(self):
        self._up("open")
        return self.open

    def closed_days(self):
        self._up("days")
        return {dt.date(2027, 1, 26)}

    def margin(self, key, qty, action): return 100_000.0


class Broker:
    def __init__(self): self.sent, self.cancels, self.answer, self.cancel_answer = [], [], orders.Outcome("sent", "T-1"), orders.Outcome("sent", "T-1")

    def place(self, payload):
        self.sent.append(payload)
        return self.answer

    def cancel(self, order_id):
        self.cancels.append(order_id)
        return self.cancel_answer


class Phone:
    def __init__(self): self.sent, self.edits, self.answers, self.inbox, self.down = [], {}, [], [], False

    def send(self, text, request_id=None):
        if self.down:
            raise orders.PhoneFailed("ConnectError")
        self.sent.append((text, request_id))
        return 100 + len(self.sent)

    def edit(self, message_id, text): self.edits[message_id] = text
    def answer(self, press_id, text): self.answers.append(text)

    def updates(self):
        out, self.inbox = self.inbox, []
        return out


class Rig:
    def __init__(self):
        self.now = NOW
        clock = lambda: self.now  # noqa: E731
        self.store, self.market, self.broker, self.phone, self.lines = Store(clock), Market(clock), Broker(), Phone(), []
        self.service = orders.Service(self.store, self.market, self.broker, self.phone, ME, LIMITS, load_cfg(), log=self.lines.append, clock=clock)

    def press(self, what, i, message=None, by=ME, chat=ME):
        row = self.store.get(i)
        self.phone.inbox.append({"update_id": 1, "callback_query": {"id": "p", "from": {"id": by}, "data": f"{what}:{i}",
                                 "message": {"message_id": message or row["message_id"], "chat": {"id": chat}}}})
        self.service.tick()
        return self.store.get(i)["status"]

    def say(self, text, by=ME, chat=ME, age=0):
        self.phone.inbox.append({"update_id": 1, "message": {"from": {"id": by}, "chat": {"id": chat}, "text": text, "date": self.now.timestamp() - age}})
        self.service.tick()

    def later(self, seconds): self.now += dt.timedelta(seconds=seconds)


@pytest.fixture
def rig():
    return Rig()


def ask(rig, **k):
    i = rig.store.add(**k)["id"]
    rig.service.tick()
    return i


# ---------------------------------------------------------------- the normal way
def test_from_request_to_phone_to_broker_once(rig):
    i = ask(rig)
    row = rig.store.get(i)
    assert row["status"] == "asked" and rig.broker.sent == []       # nothing goes out before the approval
    assert "Buy 10 NIFTYBEES" in rig.phone.sent[0][0] and rig.phone.sent[0][1] == i and row["loss"] > 100 and row["tied"] == 2900
    assert rig.press("approve", i) == "sent"
    assert rig.store.get(i)["broker_order_id"] == "T-1"
    assert [p["tag"] for p in rig.broker.sent] == ["swingt-1"] and rig.broker.sent[0]["instrument_token"] == "NSE_EQ|3"
    assert "Sent to Upstox" in rig.phone.edits[row["message_id"]]
    rig.press("approve", i); rig.press("approve", i)
    assert len(rig.broker.sent) == 1


def test_the_claim_is_saved_before_anything_is_sent(rig):
    i = ask(rig)
    seen = []
    rig.broker.place = lambda p: seen.append(rig.store.get(i)["status"]) or orders.Outcome("sent", "T-9")
    rig.press("approve", i)
    assert seen == ["sending"]


def test_a_contract_order(rig):
    i = ask(rig, ticker="RELIANCE.NS", contract=CE, qty=500, lot_size=500, price=15.0, stop=None)
    assert rig.press("approve", i) == "sent" and rig.broker.sent[0]["quantity"] == 500


def test_reject(rig):
    i = ask(rig)
    assert rig.press("reject", i) == "rejected" and rig.broker.sent == []
    assert rig.press("approve", i) == "rejected" and rig.broker.sent == []


# ---------------------------------------------------------------- who may approve, and for how long
@pytest.mark.parametrize("who", [dict(by=999), dict(by=999, chat=999), dict(chat=-100123), dict(message=555)])
def test_only_the_owner_on_the_exact_message(rig, who):
    i = ask(rig)
    assert rig.press("approve", i, **who) == "asked" and rig.broker.sent == []


def test_an_approval_after_two_minutes_does_nothing(rig):
    i = ask(rig)
    rig.later(121)
    assert rig.press("approve", i) == "lapsed" and rig.broker.sent == []


def test_a_request_left_alone_lapses(rig):
    i = ask(rig)
    rig.later(121); rig.service.tick()
    assert rig.store.get(i)["status"] == "lapsed" and "lapsed" in rig.phone.edits[rig.store.get(i)["message_id"]].lower()
    j = rig.store.add(created_at=rig.now - dt.timedelta(minutes=10))["id"]  # asked while the service was off
    rig.service.tick()
    assert rig.store.get(j)["status"] == "lapsed" and len(rig.phone.sent) == 1


def test_garbage_from_the_phone_is_ignored(rig):
    i = ask(rig)
    for data in ("approve", "approve:x", "approve:999", "sell:1", "", None):
        rig.phone.inbox.append({"update_id": 1, "callback_query": {"id": "p", "from": {"id": ME}, "data": data, "message": {"message_id": 101, "chat": {"id": ME}}}})
    rig.phone.inbox += [{"update_id": 2}, {"update_id": 3, "message": {}}, {"update_id": 4, "callback_query": {}}]
    rig.service.tick()
    assert rig.store.get(i)["status"] == "asked" and rig.broker.sent == []


# ---------------------------------------------------------------- checks, before and after the approval
def test_a_failed_check_never_reaches_the_phone(rig):
    i = ask(rig, qty=5000)
    row = rig.store.get(i)
    assert row["status"] == "refused" and "limit" in row["reason"] and rig.phone.sent == []


def test_the_price_is_checked_again_after_the_approval(rig):
    i = ask(rig)
    rig.market.price["NSE_EQ|3"] = 320.0
    assert rig.press("approve", i) == "refused" and rig.broker.sent == [] and "live price" in rig.store.get(i)["reason"]


@pytest.mark.parametrize("what", ["instruments", "quote", "open", "days"])
def test_what_cannot_be_read_refuses(rig, what):
    rig.market.down.add(what)
    i = ask(rig, ticker="RELIANCE.NS", contract=CE, qty=500, lot_size=500, price=15.0, stop=None)
    assert rig.store.get(i)["status"] == "refused" and rig.phone.sent == []


def test_only_normal_shares_and_nse_contracts_are_listed(rig):
    for k in (dict(ticker="SLOWCO.NS"), dict(ticker="GOLD", contract="GOLD FUT 05 FEB 27", lot_size=1, qty=1)):
        assert rig.store.get(ask(rig, **k))["status"] == "refused"


def test_the_order_sent_must_be_the_one_shown(rig):
    i = ask(rig)
    rig.service.listed["NIFTYBEES"] = rules.Instrument("NSE_EQ|OTHER", "NIFTYBEES", "EQ", 1, 0.01, None, True)
    assert rig.press("approve", i) == "refused" and rig.broker.sent == []


def test_orders_today_and_positions_count(rig):
    assert rig.press("approve", ask(rig)) == "sent"
    assert "already hold" in rig.store.get(ask(rig))["reason"]              # one per name
    rig.press("approve", ask(rig, ticker="RELIANCE.NS", contract=CE, qty=500, lot_size=500, price=15.0, stop=None))
    rig.store.rows[0]["contract"] = "X"                                     # so only the count is in the way
    assert "2 new orders a day" in rig.store.get(ask(rig))["reason"]


def held(**k):
    return {**dict(ticker="NIFTYBEES.NS", contract=None, side="LONG", entry=290.0, qty=100, stop=280.0, entry_date=NOW.date() - dt.timedelta(days=9), status="open", pnl=None), **k}


def test_open_risk_and_the_days_result(rig):
    s = rig.service
    rig.store.held = [held(), held(ticker="RELIANCE.NS", contract=CE, entry=20.0, qty=500, stop=None, entry_date=NOW.date()), held(status="closed", pnl=-300.0)]
    risk, pnl, names = s.book()
    assert risk == 100 * 10 + 20 * 500 and names == {"NIFTYBEES", CE}
    assert pnl == pytest.approx(-300 + 100 * -1.0 + 500 * (15.0 - 20.0))    # today's change, or since entry when bought today
    rig.store.held = [held(ticker="OLDCO.NS")]
    assert s.book()[1] is None                                              # no price: unknown, so new orders are refused
    assert "today's result" in rig.store.get(ask(rig))["reason"]


# ---------------------------------------------------------------- answers from Upstox
@pytest.mark.parametrize("kind", ["refused", "unclear"])
def test_other_answers(rig, kind):
    rig.broker.answer = orders.Outcome(kind, None, "why")
    i = ask(rig)
    assert rig.press("approve", i) == kind and "why" in rig.store.get(i)["reason"]
    for _ in range(3):
        rig.press("approve", i); rig.service.tick()
    assert len(rig.broker.sent) == 1


def test_stopping_the_service_mid_order_never_sends_twice(rig):
    i = ask(rig)
    rig.store.fail_on = "sent"                                              # the database goes away after the order went out
    with pytest.raises(RuntimeError):
        rig.press("approve", i)
    assert rig.store.get(i)["status"] == "sending" and "T-1" in rig.phone.sent[-1][0]  # the owner still hears the answer
    rig.store.fail_on = None
    again = orders.Service(rig.store, rig.market, rig.broker, rig.phone, ME, LIMITS, load_cfg(), log=rig.lines.append, clock=lambda: rig.now)
    again.start()
    assert rig.store.get(i)["status"] == "unclear" and "check" in rig.phone.sent[-1][0].lower()
    again.tick()
    assert len(rig.broker.sent) == 1


def test_a_restart_withdraws_what_was_waiting_on_the_phone(rig):
    i = ask(rig)
    rig.service.start()
    assert rig.store.get(i)["status"] == "lapsed"
    assert rig.press("approve", i) == "lapsed" and rig.broker.sent == []


def test_the_phone_cannot_be_reached(rig):
    rig.phone.down = True
    i = ask(rig)
    assert rig.store.get(i)["status"] == "refused" and "phone" in rig.store.get(i)["reason"]


# ---------------------------------------------------------------- stopping and cancelling
def test_stop_from_the_phone(rig):
    i, j = ask(rig), ask(rig, ticker="RELIANCE.NS", contract=CE, qty=500, lot_size=500, price=15.0, stop=None)
    rig.press("approve", i)
    rig.say("/stop")
    assert rig.store.stopped and rig.broker.cancels == ["T-1"] and rig.store.get(i)["status"] == "cancelled"
    assert rig.store.get(j)["status"] == "refused"
    assert rig.press("approve", j) == "refused" and len(rig.broker.sent) == 1
    assert "stopped" in rig.store.get(ask(rig))["reason"]
    rig.service.tick()
    assert rig.broker.cancels == ["T-1"]


def test_stop_from_the_site(rig):
    i = ask(rig); rig.press("approve", i)
    rig.store.stopped = True
    rig.service.tick()
    assert rig.store.get(i)["status"] == "cancelled" and "stopped" in rig.phone.sent[-1][0].lower()


def test_an_order_that_could_not_be_cancelled_is_reported(rig):
    i = ask(rig); rig.press("approve", i)
    rig.broker.cancel_answer = orders.Outcome("unclear", None, "no answer")
    rig.say("/stop")
    assert rig.store.get(i)["status"] == "sent" and "Upstox" in rig.phone.sent[-1][0]


def test_only_a_fresh_resume_from_the_owner_allows_orders_again(rig):
    rig.say("/stop")
    rig.say("/resume", by=999, chat=999); rig.say("/resume", chat=-5); rig.say("/resume", age=300); rig.say("/start")
    assert rig.store.stopped
    rig.say("/resume")
    assert not rig.store.stopped
    rig.say("/stop", by=999, chat=999)
    assert not rig.store.stopped


def test_cancelling_one_order_uses_the_same_approval(rig):
    i = ask(rig); rig.press("approve", i)
    c = ask(rig, action="cancel", cancels=i, ticker=None, side=None, qty=None, price=None, stop=None)
    assert rig.store.get(c)["status"] == "asked" and "Cancel" in rig.phone.sent[-1][0] and "NIFTYBEES" in rig.phone.sent[-1][0] and rig.broker.cancels == []
    assert rig.press("approve", c) == "sent" and rig.broker.cancels == ["T-1"] and rig.store.get(i)["status"] == "cancelled"


def test_cancelling_works_while_orders_are_stopped(rig):
    i = ask(rig); rig.press("approve", i)
    rig.broker.cancel_answer = orders.Outcome("unclear", None, "no answer")
    rig.say("/stop")
    rig.broker.cancel_answer = orders.Outcome("sent", "T-1")
    c = ask(rig, action="cancel", cancels=i, ticker=None, side=None, qty=None, price=None, stop=None)
    assert rig.press("approve", c) == "sent" and rig.store.get(i)["status"] == "cancelled"


# ---------------------------------------------------------------- Upstox over the wire
def broker(handler):
    return orders.SandboxBroker("sandbox-token", httpx.MockTransport(handler))


OK = {"status": "success", "data": {"order_ids": ["123"]}, "metadata": {"latency": 3}}


@pytest.mark.parametrize("status, body, kind", [
    (200, OK, "sent"), (200, {"status": "success", "data": {"order_ids": []}}, "unclear"), (200, {"status": "error"}, "unclear"), (200, None, "unclear"),
    (200, {"status": "success", "data": {"order_ids": ["1", "2"]}}, "unclear"), (302, OK, "unclear"), (408, OK, "unclear"), (500, OK, "unclear"), (503, None, "unclear"),
    (400, {"errors": [{"message": "Price is not in the range"}]}, "refused"), (401, None, "refused"), (429, None, "refused")])
def test_reading_the_reply(status, body, kind):
    calls = []

    def handler(r):
        calls.append(r)
        return httpx.Response(status, json=body) if body is not None else httpx.Response(status, text="<html>")
    out = broker(handler).place({"tag": "swingt-1"})
    assert out.kind == kind and len(calls) == 1 and (out.order_id == "123") == (kind == "sent")
    assert str(calls[0].url) == "https://api-hft.upstox.com/v3/order/place" and calls[0].headers["authorization"] == "Bearer sandbox-token"
    if status == 400:
        assert "Price is not in the range" in out.note


@pytest.mark.parametrize("error, kind", [(httpx.ConnectError, "refused"), (httpx.ConnectTimeout, "refused"), (httpx.ReadTimeout, "unclear"),
                                         (httpx.WriteError, "unclear"), (httpx.RemoteProtocolError, "unclear")])
def test_a_broken_connection(error, kind):
    calls = []

    def handler(r):
        calls.append(1)
        raise error("sandbox-token in the message")
    out = broker(handler).place({})
    assert out.kind == kind and calls == [1] and "sandbox-token" not in out.note


def test_cancel_over_the_wire():
    def handler(r):
        assert r.method == "DELETE" and str(r.url) == "https://api-hft.upstox.com/v3/order/cancel?order_id=T-1"
        return httpx.Response(200, json={"status": "success", "data": {"order_id": "T-1"}})
    assert broker(handler).cancel("T-1").kind == "sent"


@pytest.mark.parametrize("status, body, ok", [
    (401, None, True), (401, {"errors": [{"errorCode": "UDAPI100050"}]}, True), (400, {"errors": [{"errorCode": "UDAPI100050"}]}, True),
    (200, {"status": "success"}, False), (400, None, False), (403, None, False), (423, {"errors": [{"errorCode": "UDAPI100074"}]}, False), (429, None, False), (500, None, False), (302, None, False)])
def test_a_token_that_might_be_live_is_refused(status, body, ok):
    t = httpx.MockTransport(lambda r: httpx.Response(status, json=body))
    if ok:
        orders.require_test_token("sandbox-token", {}, t)
    else:
        with pytest.raises(orders.SetupError) as e:
            orders.require_test_token("sandbox-token", {}, t)
        assert "sandbox-token" not in str(e.value)


@pytest.mark.parametrize("readable", ["/v2/user/profile", "/v3/market-quote/ltp"])
def test_a_token_that_can_read_anything_is_refused(readable):
    """Upstox's read-only token can't open the profile, so the profile alone doesn't tell (found on 2026-12-25)."""
    seen = []

    def handler(r):
        seen.append(r.url.path)
        return httpx.Response(200 if r.url.path == readable else 401)
    with pytest.raises(orders.SetupError, match="live token"):
        orders.require_test_token("t", {}, httpx.MockTransport(handler))
    orders.require_test_token("t", {}, httpx.MockTransport(lambda r: seen.append(r.url.path) or httpx.Response(401)))
    assert seen[-2:] == ["/v2/user/profile", "/v3/market-quote/ltp"]


def test_a_token_used_elsewhere_or_unreachable_is_refused():
    def down(r):
        raise httpx.ConnectError("x")
    with pytest.raises(orders.SetupError):
        orders.require_test_token("t", {}, httpx.MockTransport(down))
    with pytest.raises(orders.SetupError):
        orders.require_test_token("t", {"UPSTOX_ANALYTICS_TOKEN": "t"}, httpx.MockTransport(lambda r: httpx.Response(401)))


def test_settings_must_all_be_there():
    env = {k: "x" for k in orders.NAMES} | {"ORDERS_TELEGRAM_APPROVER_ID": "42"}
    assert orders.settings(env)["ORDERS_TELEGRAM_APPROVER_ID"] == "42"
    for k in orders.NAMES:
        with pytest.raises(orders.SetupError, match=k):
            orders.settings({**env, k: ""})
    with pytest.raises(orders.SetupError):
        orders.settings({**env, "ORDERS_TELEGRAM_APPROVER_ID": "@me"})
    with pytest.raises(orders.SetupError):
        orders.settings({**env, "ORDERS_TELEGRAM_BOT_TOKEN": "b", "TELEGRAM_BOT_TOKEN": "b"})


def test_the_phone_over_the_wire():
    seen = []

    def handler(r):
        import json
        seen.append((r.url.path.rsplit("/", 1)[1], json.loads(r.content)))
        return httpx.Response(200, json={"ok": True, "result": {"message_id": 7} if "send" in r.url.path else [{"update_id": 5}]})
    p = orders.Telegram("bot-token", 42, httpx.MockTransport(handler))
    assert p.send("hello", 3) == 7
    buttons = seen[0][1]["reply_markup"]["inline_keyboard"][0]
    assert [b["callback_data"] for b in buttons] == ["approve:3", "reject:3"] and seen[0][1]["chat_id"] == 42
    assert p.updates() == [{"update_id": 5}]
    p.updates()
    assert seen[2][1]["offset"] == 6
    bad = orders.Telegram("bot-token", 42, httpx.MockTransport(lambda r: httpx.Response(401, json={"ok": False})))
    with pytest.raises(orders.PhoneFailed) as e:
        bad.send("x")
    assert "bot-token" not in str(e.value)


def test_only_the_order_service_knows_the_order_address():
    """Guardrail 7: jobs, the bridge, the rules and the site can't reach it, and none of them loads the order service."""
    root = os.path.join(HERE, "..", "..")
    found, loads = [], []
    for base in ("worker/swingt", "web/app", "web/lib", "web/components", "local"):
        for d, _, names in os.walk(os.path.join(root, base)):
            for n in names:
                if n.endswith((".py", ".ts", ".tsx")):
                    text = open(os.path.join(d, n), encoding="utf-8").read()
                    if "api-hft" in text or "/order/place" in text:
                        found.append(n)
                    if n.endswith(".py") and ("import orders" in text or "from .orders" in text or "swingt.orders import" in text):
                        loads.append(n)
    assert found == ["orders.py"] and loads == []
