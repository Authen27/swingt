"""Rules for orders the owner approves (plan step 19.4): what may be sent, the limits, and the words on the phone.

Pure functions. The order service (orders.py) gathers the facts and runs these twice, before asking and again after the
approval. A fact that couldn't be read refuses the order: a limit never passes because something is missing. The Desk's
rules and share cost model are used as they are and never changed from here (guardrail 6)."""
from __future__ import annotations

import copy
import dataclasses
import datetime as dt
import math
import re
import tomllib
from typing import Callable

from . import costs, live

QUOTE_MAX_AGE = dt.timedelta(seconds=60)
SHARE_BROKERAGE = 20.0  # rupees an order: assumed for Upstox, where the shared cost settings carry another broker's zero


# ---------------------------------------------------------------- limits
@dataclasses.dataclass(frozen=True)
class Limits:
    capital: float
    max_loss: float
    max_position_pct: float
    max_lots: float
    orders_per_day: float
    day_loss: float
    open_risk_pct: float
    price_band_pct: float
    option_price_band_pct: float
    max_spread_pct: float
    first_time: str
    last_time: str
    stock_expiry_sessions: float

    @property
    def max_position(self) -> float:
        return self.capital * self.max_position_pct / 100

    @property
    def open_risk(self) -> float:
        return self.capital * self.open_risk_pct / 100


def load_limits(path: str) -> Limits:
    """The limits file. Anything missing, extra or not a positive number is an error, so the service won't start."""
    with open(path, "rb") as f:
        raw = tomllib.load(f)
    want = {f.name: f.type for f in dataclasses.fields(Limits)}
    if set(raw) != set(want):
        raise ValueError(f"limits file: check {', '.join(sorted(set(raw) ^ set(want)))}")
    for k, v in raw.items():
        ok = bool(re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", str(v))) if want[k] == "str" else \
            type(v) in (int, float) and math.isfinite(v) and v > 0
        if not ok:
            raise ValueError(f"limits file: {k} isn't valid")
    return Limits(**raw)


# ---------------------------------------------------------------- orders
@dataclasses.dataclass(frozen=True)
class Order:
    """A new position the owner asked for. `ticker` is the share, or a contract's underlying."""
    id: int
    ticker: str
    contract: str | None
    side: str               # LONG or SHORT
    qty: int
    lot_size: int | None
    price: float
    stop: float | None
    target: float | None

    @property
    def kind(self) -> str:
        m = re.search(r" (FUT|CE|PE) ", self.contract or "")
        return m[1] if m else "EQ"

    @property
    def name(self) -> str:
        return self.contract or self.ticker.removesuffix(".NS")

    @property
    def opens(self) -> str:
        return "BUY" if self.side == "LONG" else "SELL"

    @property
    def closes(self) -> str:
        return "SELL" if self.side == "LONG" else "BUY"


@dataclasses.dataclass(frozen=True)
class Instrument:
    """What Upstox lists. `stock`: settles in shares at expiry, unlike an index contract."""
    key: str
    name: str
    kind: str
    lot_size: int
    tick_size: float        # rupees
    expiry: dt.date | None
    stock: bool


@dataclasses.dataclass(frozen=True)
class Facts:
    """What the service read just now. None means it couldn't be read."""
    now: dt.datetime
    market_open: bool | None
    stopped: bool | None
    instrument: Instrument | None
    bid: float | None
    ask: float | None
    quote_at: dt.datetime | None
    margin: float | None                # futures only
    orders_today: int | None
    held: frozenset[str] | None         # names with an open position or an order today
    open_risk: float | None             # most the open positions and today's orders can lose
    day_pnl: float | None
    sessions_left: int | None           # trading days up to and including expiry; contracts only


@dataclasses.dataclass(frozen=True)
class Check:
    rule: str
    ok: bool
    text: str               # shown to the owner when it fails


# ---------------------------------------------------------------- charges and loss
def _paise(v: float) -> float:
    return math.floor((v + 1e-9) * 100 + 0.5) / 100


def charges(kind: str, action: str, price: float, qty: int, cfg: dict) -> float:
    """What one order costs in rupees. Contracts: Upstox's rates, the same as web/lib/fno.ts. Shares: costs.py."""
    value = price * qty
    if kind == "EQ":
        c = copy.deepcopy(cfg)
        c["costs"]["brokerage_per_order"] = max(SHARE_BROKERAGE, c["costs"]["brokerage_per_order"])
        return costs.leg_cost(value, action.lower(), c)
    fut = kind == "FUT"
    brokerage = min(20.0, _paise(value * 0.05 / 100)) if fut else 20.0
    exchange = _paise(value * (0.00183 if fut else 0.03553) / 100)
    gst = _paise((brokerage + exchange) * 0.18)
    tax = _paise(value * ((0.05 if fut else 0.15) if action == "SELL" else (0.002 if fut else 0.003)) / 100)
    return _paise(brokerage + exchange + gst + tax)


def most_lost(o: Order, cfg: dict) -> float:
    """A bought option's full cost, or the distance to the stop, with charges. A fast move can skip past a stop."""
    entry = charges(o.kind, o.opens, o.price, o.qty, cfg)
    if o.kind in ("CE", "PE"):
        return o.price * o.qty + entry
    stop = o.stop if o.stop is not None else 0.0
    return abs(o.price - stop) * o.qty + entry + charges(o.kind, o.closes, stop, o.qty, cfg)


def money_tied(o: Order, margin: float | None) -> float | None:
    return margin if o.kind == "FUT" else o.price * o.qty


def sessions_left(today: dt.date, expiry: dt.date, is_open: Callable[[dt.date], bool], enough: int = 15) -> int:
    """Trading days from today to expiry, both included. Stops counting at `enough`, so a far expiry needs few lookups."""
    n, d = 0, today
    while d <= expiry and n < enough:
        n += d.weekday() < 5 and is_open(d)
        d += dt.timedelta(days=1)
    return n


# ---------------------------------------------------------------- the checks
def inr(v: float, digits: int = 0) -> str:
    whole, _, dec = f"{abs(v):.{digits}f}".partition(".")
    head, tail = whole[:-3], whole[-3:]
    head = re.sub(r"(?<=\d)(?=(\d\d)+$)", ",", head)
    return f"{'-' if v < 0 else ''}₹{head + ',' if head else ''}{tail}{'.' + dec if dec else ''}"


def _levels(o: Order) -> bool:
    d = 1 if o.side == "LONG" else -1
    if o.stop is None:
        return o.kind in ("CE", "PE") and (o.target is None or o.target > o.price)
    return o.stop > 0 and (o.price - o.stop) * d > 0 and (o.target is None or (o.target > 0 and (o.target - o.price) * d > 0))


def check(o: Order, f: Facts, lim: Limits, cfg: dict) -> list[Check]:
    """Every rule for a new order. It may be sent only if all of them pass."""
    i = f.instrument
    if i is None or i.kind != o.kind or i.name != o.name:
        return [Check("contract", False, f"{o.name} isn't in today's list.")]
    option, contract = o.kind in ("CE", "PE"), o.kind != "EQ"
    out: list[Check] = []

    def rule(name: str, ok: bool | None, text: str) -> None:
        out.append(Check(name, ok is True, text))

    rule("allowed", (o.side == "LONG" or (o.side == "SHORT" and o.kind == "FUT")) and (contract or o.ticker.endswith(".NS")),
         "Only NSE shares and options bought, and futures bought or sold short, can be sent.")
    rule("stopped", None if f.stopped is None else not f.stopped, "New orders are stopped.")
    ist = f.now.astimezone(live.IST)
    rule("hours", None if f.market_open is None else f.market_open and ist.weekday() < 5 and lim.first_time <= f"{ist:%H:%M}" <= lim.last_time,
         f"Orders go out {lim.first_time} to {lim.last_time} IST on trading days." if f.market_open is not None else "Couldn't read whether the market is open.")
    rule("stop", _levels(o), "The stop or target is missing, or on the wrong side of the price.")
    if contract:
        rule("lots", o.lot_size == i.lot_size and o.qty > 0 and o.qty % i.lot_size == 0 and o.qty <= lim.max_lots * i.lot_size,
             f"The limit is {lim.max_lots:g} lot of {i.lot_size:,}, in whole lots.")
        rule("expiry", None if f.sessions_left is None or i.expiry is None else
             i.expiry > ist.date() and (not i.stock or f.sessions_left > lim.stock_expiry_sessions),
             f"Too close to expiry: stock contracts stop {lim.stock_expiry_sessions:g} trading days before, others on expiry day."
             if f.sessions_left is not None else "Couldn't count the trading days left.")
    rule("tick", o.price > 0 and abs(o.price / i.tick_size - round(o.price / i.tick_size)) < 1e-6, f"The price must be a multiple of {inr(i.tick_size, 2)}.")

    loss = most_lost(o, cfg)
    rule("loss", loss <= lim.max_loss, f"It can lose {inr(loss)}; the limit is {inr(lim.max_loss)}.")
    tied = money_tied(o, f.margin)
    rule("size", None if tied is None else tied <= lim.max_position,
         "Couldn't read the margin." if tied is None else f"It ties up {inr(tied)}; the limit is {inr(lim.max_position)}.")
    rule("orders", None if f.orders_today is None else f.orders_today < lim.orders_per_day,
         f"The limit is {lim.orders_per_day:g} new orders a day." if f.orders_today is not None else "Couldn't count today's orders.")
    rule("held", None if f.held is None else o.name not in f.held,
         f"You already hold {o.name}, or sent an order for it today." if f.held is not None else "Couldn't read your open positions.")
    rule("open_risk", None if f.open_risk is None else f.open_risk + loss <= lim.open_risk,
         "Couldn't work out the risk of your open positions." if f.open_risk is None else
         f"With this, open positions could lose {inr(f.open_risk + loss)}; the limit is {inr(lim.open_risk)}.")
    rule("day_loss", None if f.day_pnl is None else f.day_pnl > -lim.day_loss,
         "Couldn't work out today's result." if f.day_pnl is None else f"Today's loss is {inr(-f.day_pnl)}; new orders stop at {inr(lim.day_loss)}.")

    fresh = bool(f.bid and f.ask and f.bid > 0 and f.ask >= f.bid and f.quote_at and abs(f.now - f.quote_at) <= QUOTE_MAX_AGE)
    if not fresh:
        rule("price", None, "Couldn't read a current bid and ask.")
        return out
    mid, band = (f.bid + f.ask) / 2, lim.option_price_band_pct if option else lim.price_band_pct
    rule("price", abs(o.price / mid - 1) * 100 <= band, f"{inr(o.price, 2)} is more than {band:g}% from the live price, {inr(mid, 2)}.")
    gap = (f.ask - f.bid) / mid * 100
    rule("spread", gap <= lim.max_spread_pct, f"The gap between bid and ask is {gap:.1f}%; the limit is {lim.max_spread_pct:g}%.")
    return out


# ---------------------------------------------------------------- what is sent, and what the phone shows
def payload(o: Order, i: Instrument) -> dict:
    """The body for Upstox's Place Order V3: always a day limit order, never split."""
    return {"quantity": o.qty, "product": "D", "validity": "DAY", "price": o.price, "tag": f"swingt-{o.id}", "instrument_token": i.key,
            "order_type": "LIMIT", "transaction_type": o.opens, "disclosed_quantity": 0, "trigger_price": 0, "is_amo": False, "slice": False}


def phone_text(p: dict, o: Order, i: Instrument, loss: float, tied: float) -> str:
    """The approval message, written from the payload `p` that will be sent, not from the request."""
    lines = ["TEST MODE: no real order reaches the exchange.", "",
             f"{'Buy' if p['transaction_type'] == 'BUY' else 'Sell short'} {p['quantity']:,} {i.name}" + (f" ({p['quantity'] / i.lot_size:g} lot)" if i.kind != "EQ" else ""),
             f"Limit {inr(p['price'], 2)}, good for today", f"{'Loss if stopped' if i.kind not in ('CE', 'PE') else 'Most it can lose'}: {inr(loss)}",
             f"{'Margin' if i.kind == 'FUT' else 'Cost'}: {inr(tied)}"]
    levels = [f"{name} {inr(v, 2)}" for name, v in (("stop", o.stop), ("target", o.target)) if v is not None]
    if levels:
        lines.append(f"Not sent in test mode: {' and '.join(levels)}")
    return "\n".join([*lines, "", f"Request {o.id}. Approve within 2 minutes of asking."])
