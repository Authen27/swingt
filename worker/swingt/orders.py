"""The order service (plan step 19.4): sends an order the owner asked for on Trade, after they approve it on their phone.

  python -m swingt.orders [--check]

Upstox's TEST MODE ONLY. Test orders go to the same address as real ones and only the token tells them apart, so the
service refuses to start if the token can read an account or a price. There is no live mode to switch on.

One loop, one thread, outgoing connections only:
  request on the site -> checks -> message on the phone -> Approve -> checks again -> claim in the database -> one HTTP call
The claim is saved before the call and the call is never repeated, so a request is sent at most once. An answer that isn't
clear is recorded as unclear for the owner to look up. The database enforces the same steps (migration 0015).

Settings: worker/.env.orders (git-ignored, names in .env.example) and worker/order_limits.toml.
"""
from __future__ import annotations

import argparse
import dataclasses
import datetime as dt
import logging
import os
import sys
import time
from typing import Callable

import httpx

from . import fno, live, order_rules as rules

UTC = dt.timezone.utc
HERE = os.path.dirname(os.path.abspath(__file__))
API, ORDER_API = "https://api.upstox.com", "https://api-hft.upstox.com"  # orders: the same address for test and live
NAMES = ("ORDERS_DB_URL", "UPSTOX_SANDBOX_TOKEN", "UPSTOX_ANALYTICS_TOKEN", "ORDERS_TELEGRAM_BOT_TOKEN", "ORDERS_TELEGRAM_APPROVER_ID")
LAPSE = dt.timedelta(minutes=2)
BEAT = dt.timedelta(seconds=15)


class SetupError(Exception):
    """The service must not start. The message never holds a secret."""


class PhoneFailed(Exception):
    pass


@dataclasses.dataclass(frozen=True)
class Outcome:
    kind: str                   # sent, refused (certainly not placed) or unclear
    order_id: str | None = None
    note: str = ""


@dataclasses.dataclass(frozen=True)
class Quote:
    bid: float | None
    ask: float | None
    last: float | None
    change: float | None        # since the previous close
    at: dt.datetime


# ---------------------------------------------------------------- Upstox: orders, test mode only
def require_test_token(token: str, env: dict, transport: httpx.BaseTransport | None = None) -> None:
    """Refuse a token that is, or might be, a live one. A test token works for test orders only, so it can read neither the
    account nor a price. Both are asked: the read-only live token can't open the account either. Anything but a plain
    "invalid token" refuses: at night Upstox turns live tokens away too, with another code."""
    if any(v == token for k, v in env.items() if k != "UPSTOX_SANDBOX_TOKEN"):
        raise SetupError("UPSTOX_SANDBOX_TOKEN is also used for something else. Use the token of the Upstox sandbox app.")
    try:
        with httpx.Client(timeout=10, transport=transport, headers={"Authorization": f"Bearer {token}", "Accept": "application/json"}) as http:
            replies = [http.get(API + "/v2/user/profile"), http.get(live.UPSTOX_LTP, params={"instrument_key": "NSE_INDEX|Nifty 50"})]
    except httpx.HTTPError as e:
        raise SetupError(f"Couldn't check the test token ({type(e).__name__}).") from None
    if any(r.status_code == 200 for r in replies):
        raise SetupError("UPSTOX_SANDBOX_TOKEN can read account or price data, so it is a live token. Nothing was started.")
    for r in replies:
        if not (r.status_code == 401 or (400 <= r.status_code < 500 and "UDAPI100050" in r.text)):
            raise SetupError(f"Couldn't tell whether the token is a test token (HTTP {r.status_code}).")


class SandboxBroker:
    """Places and cancels plain orders in Upstox's test mode. One call each, never repeated."""

    def __init__(self, token: str, transport: httpx.BaseTransport | None = None):
        self.http = httpx.Client(timeout=15, transport=transport, headers={"Authorization": f"Bearer {token}", "Accept": "application/json"})

    def place(self, payload: dict) -> Outcome:
        def order_id(data):
            ids = data["order_ids"]
            return ids[0] if len(ids) == 1 else None
        return self._once(order_id, "POST", "/v3/order/place", json=payload)

    def cancel(self, order_id: str) -> Outcome:
        return self._once(lambda data: data["order_id"], "DELETE", "/v3/order/cancel", params={"order_id": order_id})

    def _once(self, read: Callable, method: str, path: str, **kw) -> Outcome:
        try:
            r = self.http.request(method, ORDER_API + path, **kw)
        except (httpx.ConnectError, httpx.ConnectTimeout):
            return Outcome("refused", None, "Couldn't connect to Upstox.")  # it never left
        except httpx.HTTPError as e:
            return Outcome("unclear", None, f"The connection broke ({type(e).__name__}).")
        try:
            body = r.json()
        except ValueError:
            body = None
        if r.status_code == 200:
            try:
                got = read(body["data"]) if body["status"] == "success" else None
            except (KeyError, TypeError, IndexError):
                got = None
            return Outcome("sent", str(got)[:64]) if got else Outcome("unclear", None, "Upstox's reply had no order number.")
        if 400 <= r.status_code < 500 and r.status_code != 408:
            try:
                why = str(body["errors"][0]["message"])[:200]
            except (KeyError, TypeError, IndexError):
                why = ""
            return Outcome("refused", None, f"Upstox refused it (HTTP {r.status_code}). {why}".strip())
        return Outcome("unclear", None, f"Upstox answered HTTP {r.status_code}.")


# ---------------------------------------------------------------- Upstox: reading, with the read-only token
class Market:
    def __init__(self, token: str):
        self.api = fno.Upstox(token)

    def _read(self, fn: Callable):
        try:
            return fn()
        except fno.TokenRejected as e:
            raise fno.LookupFailed(f"token refused, {e}") from None
        except (httpx.HTTPError, KeyError, TypeError, ValueError, IndexError, OSError) as e:
            raise fno.LookupFailed(type(e).__name__) from None

    def instruments(self) -> list[dict]:
        return self._read(fno.fetch_instruments)

    def quote(self, key: str) -> Quote:
        def read():
            q = next(v for v in self.api.quotes([key])["data"].values() if v["instrument_token"] == key)
            best = {side: (q["depth"][side] or [{}])[0].get("price") or None for side in ("buy", "sell")}
            return Quote(best["buy"], best["sell"], q["last_price"] or None, q.get("net_change"), dt.datetime.fromisoformat(q["timestamp"]))
        try:
            return self._read(read)
        except StopIteration:
            raise fno.LookupFailed("no quote") from None

    def is_open(self) -> bool:
        return self._read(lambda: self.api._call("GET", "/v2/market/status/NSE")["data"]["status"] == "NORMAL_OPEN")

    def closed_days(self) -> set[dt.date]:
        """Weekday holidays Upstox lists. It adds a new year's list late, so far-off dates can be missing."""
        return self._read(lambda: {dt.date.fromisoformat(h["date"]) for h in self.api._call("GET", "/v2/market/holidays")["data"] if "NSE" in h["closed_exchanges"]})

    def margin(self, key: str, qty: int, action: str) -> float:
        return self._read(lambda: float(self.api.margins([{"instrument_key": key, "lot_size": qty, "action": action}])[0]))


def listed(instruments: list[dict]) -> dict[str, rules.Instrument]:
    """What may be ordered, by the name the site uses: NSE's normal share series, and NSE futures and options."""
    out = {}
    for i in instruments:
        share = i.get("segment") == "NSE_EQ" and i.get("instrument_type") == "EQ"
        if not share and not (i.get("segment") == "NSE_FO" and i.get("instrument_type") in ("FUT", "CE", "PE")):
            continue
        out[i["trading_symbol"]] = rules.Instrument(
            i["instrument_key"], i["trading_symbol"], i["instrument_type"], int(i["lot_size"]), round(i["tick_size"] / 100, 4),
            None if share else dt.datetime.fromtimestamp(i["expiry"] / 1000, live.IST).date(), share or not i["underlying_key"].startswith("NSE_INDEX|"))
    return out


# ---------------------------------------------------------------- the phone
class Telegram:
    """The service's own bot. It writes to one chat, the owner's, and asks Telegram for presses and commands."""

    def __init__(self, token: str, chat: int, transport: httpx.BaseTransport | None = None):
        self.base, self.chat, self.offset = f"https://api.telegram.org/bot{token}/", chat, None
        self.http = httpx.Client(timeout=15, transport=transport)

    def _call(self, method: str, **body):
        try:
            r = self.http.post(self.base + method, json=body)
            got = r.json()
        except (httpx.HTTPError, ValueError) as e:
            raise PhoneFailed(type(e).__name__) from None  # the address holds the token, so never show it
        if r.status_code != 200 or not got.get("ok"):
            raise PhoneFailed(f"HTTP {r.status_code}")
        return got["result"]

    def check(self) -> None:
        self._call("getMe")

    def send(self, text: str, request_id: int | None = None) -> int:
        keys = {} if request_id is None else {"reply_markup": {"inline_keyboard": [[
            {"text": "Approve", "callback_data": f"approve:{request_id}"}, {"text": "Reject", "callback_data": f"reject:{request_id}"}]]}}
        return self._call("sendMessage", chat_id=self.chat, text=text, **keys)["message_id"]

    def edit(self, message_id: int, text: str) -> None:
        self._call("editMessageText", chat_id=self.chat, message_id=message_id, text=text)  # also takes the buttons away

    def answer(self, press_id: str, text: str) -> None:
        self._call("answerCallbackQuery", callback_query_id=press_id, text=text)

    def updates(self) -> list[dict]:
        got = self._call("getUpdates", timeout=2, allowed_updates=["message", "callback_query"], **({} if self.offset is None else {"offset": self.offset}))
        if got:
            self.offset = got[-1]["update_id"] + 1
        return got


# ---------------------------------------------------------------- the database
class Store:
    """The order tables, signed in as `swingt_orders`. Every statement is saved at once (autocommit)."""
    COLUMNS = "id, created_at, action, cancels, ticker, contract, side, qty, lot_size, price, stop, target, status, reason, loss, tied, message_id, broker_order_id"

    def __init__(self, conn):
        self.db = conn

    @classmethod
    def connect(cls, url: str) -> "Store":
        import psycopg
        from psycopg.rows import dict_row
        kw = {} if "sslmode=" in url or "@localhost" in url or "@127.0.0.1" in url else {"sslmode": "require"}
        try:
            conn = psycopg.connect(url, autocommit=True, row_factory=dict_row, connect_timeout=10, prepare_threshold=None, **kw)
        except psycopg.Error as e:
            raise ConnectionError(type(e).__name__) from None
        conn.execute("set statement_timeout = '10s'")
        if conn.execute("select current_user as u").fetchone()["u"] != "swingt_orders":
            conn.close()
            raise SetupError("ORDERS_DB_URL must sign in as swingt_orders, not with a wider login.")
        if not conn.execute("select pg_try_advisory_lock(1904) as ok").fetchone()["ok"]:
            conn.close()
            raise SetupError("The order service is already running somewhere else.")
        return cls(conn)

    def state(self) -> bool:
        return self.db.execute("select stopped from order_service").fetchone()["stopped"]

    def beat(self, limits: dict) -> None:
        import json
        self.db.execute("update order_service set last_seen = clock_timestamp(), limits = %s::jsonb", (json.dumps(limits),))

    def set_stopped(self, on: bool) -> None:
        self.db.execute("update order_service set stopped = %s where stopped <> %s", (on, on))

    def requests(self, *status: str) -> list[dict]:
        return self.db.execute(f"select {self.COLUMNS} from order_requests where status = any(%s) order by id", (list(status),)).fetchall()

    def get(self, i: int) -> dict | None:
        return self.db.execute(f"select {self.COLUMNS} from order_requests where id = %s", (i,)).fetchone()

    def orders_since(self, start: dt.datetime) -> list[dict]:
        return self.db.execute(f"select {self.COLUMNS} from order_requests where action = 'open' and created_at >= %s "
                               "and status in ('sending', 'sent', 'unclear', 'cancelled') order by id", (start,)).fetchall()

    def positions(self, today: dt.date) -> list[dict]:
        """NSE trades in the Journal: the open ones, and those closed today."""
        return self.db.execute("select ticker, contract, side, entry, qty, stop, entry_date, status, pnl_inr as pnl from swing_positions "
                               "where market = 'IN' and (status = 'open' or exit_date = %s)", (today,)).fetchall()

    def step(self, i: int, was: str, to: str, **fields) -> bool:
        """Move a request on, only if it is still where we think it is. False: it wasn't, or the database said no."""
        import psycopg
        assert set(fields) <= {"reason", "loss", "tied", "message_id", "broker_order_id"}
        sets = "".join(f", {k} = %({k})s" for k in fields)
        try:
            return self.db.execute(f"update order_requests set status = %(to)s{sets} where id = %(i)s and status = %(was)s",
                                   {**fields, "to": to, "i": i, "was": was}).rowcount == 1
        except psycopg.errors.CheckViolation:
            return False


# ---------------------------------------------------------------- the service
def _order(r: dict) -> rules.Order:
    return rules.Order(r["id"], r["ticker"], r["contract"], r["side"], r["qty"], r["lot_size"], r["price"], r["stop"], r["target"])


def _name(r: dict) -> str:
    return r["contract"] or r["ticker"].removesuffix(".NS")


class Service:
    def __init__(self, store, market, broker, phone, approver: int, limits: rules.Limits, cfg: dict,
                 log: Callable[[str], None] = print, clock: Callable[[], dt.datetime] = lambda: dt.datetime.now(UTC)):
        self.store, self.market, self.broker, self.phone, self.approver = store, market, broker, phone, approver
        self.limits, self.cfg, self.log, self.clock = limits, cfg, log, clock
        self.shown: dict[int, tuple[dict | None, str]] = {}  # request -> what will be sent, and the text on the phone
        self.listed: dict[str, rules.Instrument] = {}
        self.listed_on: dt.date | None = None
        self.was_stopped = False
        self.beaten: dt.datetime | None = None

    # ------------------------------------------------------------ the loop
    def start(self) -> None:
        """Settle what an earlier run left behind. A request that was being sent is never sent again."""
        self.was_stopped = False  # so a stop that was cut short finishes cancelling
        for r in self.store.requests("sending"):
            if self.store.step(r["id"], "sending", "unclear", reason="The service stopped while this was being sent."):
                self.tell(f"Request {r['id']} may or may not have reached Upstox: the service stopped while sending it. Check Upstox. It won't be sent again.")
        for r in self.store.requests("asked"):
            self.finish(r, "asked", "lapsed", "The service restarted. Ask again.")

    def tick(self) -> None:
        now = self.clock()
        if self.beaten is None or now - self.beaten >= BEAT:
            self.store.beat(dataclasses.asdict(self.limits))
            self.beaten = now
        self.notice_stop(self.store.state())
        for r in self.store.requests("waiting"):
            self.ask(r)
        for r in self.store.requests("asked"):
            if self.late(r):
                self.finish(r, "asked", "lapsed", "Not approved within 2 minutes.")
        try:
            updates = self.phone.updates()
        except PhoneFailed as e:
            self.log(f"phone: {e}; trying again")
            time.sleep(3)
            return
        for u in updates:
            self.heard(u)

    def late(self, r: dict) -> bool:
        return self.clock() - r["created_at"] > LAPSE

    def tell(self, text: str) -> None:
        try:
            self.phone.send(text)
        except PhoneFailed as e:
            self.log(f"phone: {e}; not told: {text}")

    def finish(self, r: dict, was: str, to: str, note: str, **fields) -> bool:
        """Record how a request ended and show it where the buttons were."""
        done = self.store.step(r["id"], was, to, reason=note[:600], **fields)
        if done:
            self.log(f"request {r['id']}: {to}")
            self.show(r, {"refused": "Not sent. ", "rejected": "Rejected. ", "lapsed": "Lapsed, not sent. ", "unclear": "No clear answer. "}.get(to, "") + note)
        return done

    def show(self, r: dict, text: str) -> None:
        before = self.shown.pop(r["id"], (None, f"Request {r['id']}"))[1]
        if r["message_id"] is None:
            return
        try:
            self.phone.edit(r["message_id"], f"{before}\n\n{text}")
        except PhoneFailed as e:
            self.log(f"phone: {e}")

    # ------------------------------------------------------------ checks
    def day(self) -> dt.date:
        return self.clock().astimezone(live.IST).date()

    def find(self, name: str) -> rules.Instrument | None:
        if self.listed_on != self.day():
            self.listed, self.listed_on = listed(self.market.instruments()), self.day()
        return self.listed.get(name)

    def book(self) -> tuple[float, float | None, set[str]]:
        """(most the open NSE positions can lose, today's result or None if it can't be worked out, their names)"""
        risk, pnl, names, today = 0.0, 0.0, set(), self.day()
        for p in self.store.positions(today):
            if p["status"] != "open":
                pnl = None if pnl is None or p["pnl"] is None else pnl + p["pnl"]
                continue
            d, name = 1 if p["side"] == "LONG" else -1, _name(p)
            names.add(name)
            risk += p["entry"] * p["qty"] if p["stop"] is None or " CE " in name or " PE " in name else max(0.0, (p["entry"] - p["stop"]) * d * p["qty"])
            try:
                i = self.find(name)
                q = self.market.quote(i.key) if i else None
            except fno.LookupFailed:
                q = None
            move = None if q is None or q.last is None else q.last - p["entry"] if p["entry_date"] == today else q.change
            pnl = None if pnl is None or move is None else pnl + move * d * p["qty"]
        return risk, pnl, names

    def problems(self, o: rules.Order, i: rules.Instrument | None, stopped: bool) -> tuple[list[str], float | None]:
        """(why it can't be sent, the money it ties up). Whatever can't be read stays None, and the rules refuse it."""
        def read(fn):
            try:
                return fn()
            except fno.LookupFailed as e:
                self.log(f"couldn't read: {e}")
                return None
        if i is None:
            return [f"{o.name} isn't on NSE's list for today."], None
        today = self.day()
        q = read(lambda: self.market.quote(i.key))
        margin = read(lambda: self.market.margin(i.key, o.qty, o.opens)) if i.kind == "FUT" else None
        shut = read(self.market.closed_days) if i.expiry else None
        risk, pnl, names = self.book()
        sent = self.store.orders_since(dt.datetime.combine(today, dt.time(), live.IST))
        live_ones = [r for r in sent if r["status"] != "cancelled"]
        risk += sum(r["loss"] or 0.0 for r in live_ones if _name(r) not in names)
        facts = rules.Facts(
            now=self.clock(), market_open=read(self.market.is_open), stopped=stopped, instrument=i,
            bid=q.bid if q else None, ask=q.ask if q else None, quote_at=q.at if q else None, margin=margin, orders_today=len(sent),
            held=frozenset(names | {_name(r) for r in live_ones}), open_risk=risk, day_pnl=pnl,
            sessions_left=None if shut is None else rules.sessions_left(today, i.expiry, lambda d: d not in shut, int(self.limits.stock_expiry_sessions) + 1))
        return [c.text for c in rules.check(o, facts, self.limits, self.cfg) if not c.ok], rules.money_tied(o, margin)

    # ------------------------------------------------------------ a request
    def ask(self, r: dict) -> None:
        if self.late(r):
            self.finish(r, "waiting", "lapsed", "The order service wasn't running.")
            return
        if r["action"] == "cancel":
            of = self.store.get(r["cancels"])
            if of is None or of["status"] != "sent":
                self.finish(r, "waiting", "refused", "That order is no longer open.")
                return
            payload, extra = None, {}
            text = f"TEST MODE\n\nCancel order {of['id']}: {'buy' if of['side'] == 'LONG' else 'sell short'} {of['qty']:,} {_name(of)} at {rules.inr(of['price'], 2)}\n\nRequest {r['id']}. Approve within 2 minutes of asking."
        else:
            o = _order(r)
            try:
                i = self.find(o.name)
            except fno.LookupFailed:
                self.finish(r, "waiting", "refused", "Couldn't read Upstox's list of shares and contracts.")
                return
            why, tied = self.problems(o, i, self.store.state())
            if why:
                self.finish(r, "waiting", "refused", " ".join(why))
                return
            payload, loss = rules.payload(o, i), rules.most_lost(o, self.cfg)
            extra, text = {"loss": loss, "tied": tied}, rules.phone_text(payload, o, i, loss, tied)
        try:
            message = self.phone.send(text, r["id"])
        except PhoneFailed as e:
            self.log(f"phone: {e}")
            self.finish(r, "waiting", "refused", "Couldn't reach your phone.")
            return
        if self.store.step(r["id"], "waiting", "asked", message_id=message, **extra):
            self.shown[r["id"]] = (payload, text)
            self.log(f"request {r['id']}: asked")

    def heard(self, u: dict) -> None:
        """A press or a command. Only from the owner, in the owner's own chat with the bot; anything else is dropped."""
        press, said = u.get("callback_query") or {}, u.get("message") or {}
        sender, chat = (press or said).get("from", {}).get("id"), ((press.get("message") or {}) if press else said).get("chat", {}).get("id")
        if sender != self.approver or chat != self.approver:
            self.log("phone: ignored something that wasn't from the owner")
            return
        if press:
            what, _, number = str(press.get("data") or "").partition(":")
            r = self.store.get(int(number)) if number.isdigit() and len(number) < 16 else None
            if r is None or what not in ("approve", "reject") or r["status"] != "asked" or r["message_id"] != press["message"].get("message_id"):
                reply = "This request is no longer open."
            elif self.late(r):
                self.finish(r, "asked", "lapsed", "Not approved within 2 minutes.")
                reply = "Too late: it lapsed."
            elif what == "reject":
                self.finish(r, "asked", "rejected", "You rejected it on your phone.")
                reply = "Rejected."
            else:
                reply = self.approved(r)
            try:
                self.phone.answer(press["id"], reply)
            except PhoneFailed:
                pass  # the message itself already shows the result
            return
        text = str(said.get("text") or "").strip().lower()
        if text == "/stop":
            self.store.set_stopped(True)
            self.notice_stop(True)
        elif text == "/resume":
            if self.clock().timestamp() - (said.get("date") or 0) > LAPSE.total_seconds():
                self.tell("That /resume is old, so it was ignored. Send it again to allow new orders.")
                return
            self.store.set_stopped(False)
            self.notice_stop(False)
            self.tell("New orders are allowed again. Each one still needs your approval.")
        else:
            self.tell(f"New orders are {'stopped' if self.store.state() else 'allowed'} (test mode). Commands: /stop, /resume.")

    def approved(self, r: dict) -> str:
        """Check once more, claim it in the database, then make the one call."""
        payload = self.shown.get(r["id"], (None, ""))[0]
        of = None
        if r["action"] == "cancel":
            of = self.store.get(r["cancels"])
            why = [] if of and of["status"] == "sent" else ["That order is no longer open."]
        else:
            o = _order(r)
            try:
                i = self.find(o.name)
                same = i is not None and payload is not None and rules.payload(o, i) == payload
                why = self.problems(o, i, self.store.state())[0] if same else ["The order no longer matches what you were shown. Ask again."]
            except fno.LookupFailed:
                why = ["Couldn't read Upstox's list of shares and contracts."]
        if why:
            self.finish(r, "asked", "refused", " ".join(why))
            return "Not sent."
        if not self.store.step(r["id"], "asked", "sending"):  # saved before the call; the database allows it once
            self.finish(r, "asked", "refused", "It lapsed, or new orders were stopped.")
            return "Not sent."
        out = self.broker.cancel(of["broker_order_id"]) if of else self.broker.place(payload)
        note = out.note if out.kind != "sent" else "Cancelled at Upstox (test mode)." if of else f"Sent to Upstox (test mode), order {out.order_id}."
        if out.kind == "unclear":
            note += " It may or may not have gone through. Check Upstox. It won't be sent again."
        try:
            self.finish(r, "sending", out.kind, note, **({"broker_order_id": out.order_id} if out.order_id else {}))
            if of and out.kind == "sent":
                self.store.step(of["id"], "sent", "cancelled", reason="You cancelled it.")
        except Exception:
            self.tell(f"Request {r['id']}: {note} This couldn't be saved.")
            raise
        return {"sent": "Done.", "refused": "Upstox refused it."}.get(out.kind, "No clear answer: check Upstox.")

    # ------------------------------------------------------------ stopping
    def notice_stop(self, stopped: bool) -> None:
        """On the change to stopped, from the site or the phone: withdraw what is waiting and cancel what hasn't filled."""
        before, self.was_stopped = self.was_stopped, stopped
        if not stopped or before:
            return
        for r in self.store.requests("asked"):
            if r["action"] == "open":
                self.finish(r, "asked", "refused", "New orders were stopped.")
        lines = ["New orders are stopped. Send /resume here to allow them again."]
        for r in self.store.orders_since(dt.datetime.combine(self.day(), dt.time(), live.IST)):
            if r["status"] != "sent":
                continue
            out = self.broker.cancel(r["broker_order_id"])
            if out.kind == "sent":
                self.store.step(r["id"], "sent", "cancelled", reason="Cancelled because new orders were stopped.")
                lines.append(f"Cancelled order {r['id']}, {_name(r)}.")
            else:
                lines.append(f"Couldn't cancel order {r['id']}, {_name(r)}. {out.note} Check it in Upstox.")
        self.tell("\n".join(lines))


# ---------------------------------------------------------------- wiring
def settings(env: dict) -> dict[str, str]:
    missing = [k for k in NAMES if not env.get(k)]
    if missing:
        raise SetupError(f"Not set in worker/.env.orders: {', '.join(missing)}")
    if not env["ORDERS_TELEGRAM_APPROVER_ID"].isdigit():
        raise SetupError("ORDERS_TELEGRAM_APPROVER_ID must be your own Telegram user number.")
    if env["ORDERS_TELEGRAM_BOT_TOKEN"] == env.get("TELEGRAM_BOT_TOKEN"):
        raise SetupError("Orders need their own Telegram bot, not the alerts one.")
    return {k: env[k] for k in NAMES}


def run(argv=None) -> int:
    from .jobs import load_cfg
    ap = argparse.ArgumentParser(prog="swingt.orders", description="Order service, Upstox test mode only")
    ap.add_argument("--check", action="store_true", help="check the settings and connections, then stop; sends nothing")
    ap.add_argument("--env", default=os.path.join(HERE, "..", ".env.orders"))
    ap.add_argument("--limits", default=os.path.join(HERE, "..", "order_limits.toml"))
    a = ap.parse_args(argv)
    logging.getLogger("httpx").setLevel(logging.WARNING)  # its info lines hold full addresses, and Telegram's holds a token

    def log(text: str) -> None:
        print(f"{dt.datetime.now(live.IST):%H:%M:%S} {text}", flush=True)

    try:
        live.load_env(a.env)
        s, limits = settings(dict(os.environ)), rules.load_limits(a.limits)
        require_test_token(s["UPSTOX_SANDBOX_TOKEN"], dict(os.environ))
        approver = int(s["ORDERS_TELEGRAM_APPROVER_ID"])
        phone, market, broker = Telegram(s["ORDERS_TELEGRAM_BOT_TOKEN"], approver), Market(s["UPSTOX_ANALYTICS_TOKEN"]), SandboxBroker(s["UPSTOX_SANDBOX_TOKEN"])
        phone.check()
        market.is_open()
        store = Store.connect(s["ORDERS_DB_URL"])
    except FileNotFoundError:
        log(f"not started: no limits file at {os.path.normpath(a.limits)}. Copy order_limits.example.toml and check every line.")
        return 2
    except (SetupError, ValueError, PhoneFailed, fno.LookupFailed, ConnectionError) as e:
        log(f"not started: {e}" if isinstance(e, (SetupError, ValueError)) else f"not started: {type(e).__name__} ({e})")
        return 2
    if a.check:
        log("settings, limits, test token, phone, prices and database are all fine. Nothing was sent.")
        return 0

    import psycopg
    log("running in Upstox's test mode. No real order can be sent.")
    service, wait = Service(store, market, broker, phone, approver, limits, load_cfg(), log), 5
    service.start()
    while True:
        try:
            service.tick()
            wait = 5
        except KeyboardInterrupt:
            log("stopped")
            return 0
        except (psycopg.Error, ConnectionError) as e:  # start over from what the database holds; nothing is re-sent
            log(f"database: {type(e).__name__}; reconnecting in {wait} s")
            time.sleep(wait)
            wait = min(60, wait * 2)
            try:
                service.store.db.close()
                service.store = Store.connect(s["ORDERS_DB_URL"])
                service.start()
            except (psycopg.Error, ConnectionError, SetupError) as again:
                log(f"database: {type(again).__name__}")


if __name__ == "__main__":
    sys.exit(run())
