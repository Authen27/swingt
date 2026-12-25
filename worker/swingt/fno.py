"""NSE futures and options: the contract list and the latest prices (plan step 19.2). Lookups only: nothing here can
place an order.

  load_contracts    once a day on GitHub Actions, from Upstox's public file (no token)       -> fno_contracts
  refresh_prices    every few minutes in market hours, from the price bridge (its token)     -> fno_quotes
  refresh_margins   once a day from the bridge: what one lot of each future ties up           -> fno_contracts

Upstox allows 2,000 requests per 30 minutes. A refresh is one request per underlying and expiry (about 160) plus one
for the futures, so every 5 minutes uses about half of that and leaves room for the bridge's own polling.
"""
from __future__ import annotations

import datetime as dt
import gzip
import json
import threading
from typing import Callable, Iterable

from . import live

UTC = dt.timezone.utc
KEEP_DAYS = 65        # always holds at least the next two monthly expiries
STRIKES_EACH_SIDE = 10
MAX_FAILURES = 10     # stop a refresh early when Upstox is clearly down
API = "https://api.upstox.com"
COLUMNS = "symbol,instrument_key,underlying,underlying_key,kind,strike,expiry,lot_size,tick_size,weekly"


class LookupFailed(Exception):
    """One request failed. The message never holds a token or a URL."""


class TokenRejected(Exception):
    pass


# ---------------------------------------------------------------- pure
def contract_rows(instruments: Iterable[dict], tickers: Iterable[str], today: dt.date) -> list[dict]:
    """fno_contracts rows for the app's NSE shares, Nifty and Bank Nifty, up to KEEP_DAYS ahead."""
    names = {t[:-3]: t for t in tickers if t.endswith(".NS")}
    indices = {key: t for t, key in live.UPSTOX_INDEX.items()}
    last, out = today + dt.timedelta(days=KEEP_DAYS), []
    for i in instruments:
        if i.get("segment") != "NSE_FO" or i.get("instrument_type") not in ("FUT", "CE", "PE"):
            continue
        under = indices.get(i["underlying_key"]) or names.get(i["underlying_symbol"])
        expiry = dt.datetime.fromtimestamp(i["expiry"] / 1000, live.IST).date()
        if not under or not today <= expiry <= last:
            continue
        out.append({"symbol": i["trading_symbol"], "instrument_key": i["instrument_key"], "underlying": under,
                    "underlying_key": i["underlying_key"], "kind": i["instrument_type"],
                    "strike": None if i["instrument_type"] == "FUT" else float(i["strike_price"]), "expiry": expiry,
                    "lot_size": int(i["lot_size"]), "tick_size": round(i["tick_size"] / 100, 4),  # the file is in paise
                    "weekly": bool(i.get("weekly"))})
    return out


def _price(v) -> float | None:
    return float(v) if v else None  # Upstox sends 0 when there is no trade, bid or offer


def _quote(symbol: str, ltp, bid, ask, oi, delta, ts: dt.datetime) -> dict | None:
    row = {"symbol": symbol, "ltp": _price(ltp), "bid": _price(bid), "ask": _price(ask),
           "oi": None if oi is None else float(oi), "delta": _price(delta), "ts": ts}
    return row if row["ltp"] or row["bid"] or row["ask"] else None


def chain_rows(payload: dict, names: dict[str, str], ts: dt.datetime, each_side: int = STRIKES_EACH_SIDE) -> list[dict]:
    """fno_quotes rows from one option chain, for the strikes nearest the underlying's price."""
    strikes = sorted(payload.get("data") or [], key=lambda r: r["strike_price"])
    if not strikes:
        return []
    mid = min(range(len(strikes)), key=lambda n: abs(strikes[n]["strike_price"] - strikes[n]["underlying_spot_price"]))
    out = []
    for r in strikes[max(0, mid - each_side):mid + each_side + 1]:
        for o in (r.get("call_options") or {}, r.get("put_options") or {}):
            symbol, m = names.get(o.get("instrument_key", "")), o.get("market_data") or {}
            if symbol and (q := _quote(symbol, m.get("ltp"), m.get("bid_price"), m.get("ask_price"), m.get("oi"),
                                       (o.get("option_greeks") or {}).get("delta"), ts)):
                out.append(q)
    return out


def future_rows(payload: dict, names: dict[str, str], ts: dt.datetime) -> list[dict]:
    """fno_quotes rows from the full market quote (the option chain has no futures)."""
    out = []
    for v in (payload.get("data") or {}).values():
        symbol, depth = names.get(v.get("instrument_token", "")), v.get("depth") or {}
        best = {side: (depth.get(side) or [{}])[0].get("price") for side in ("buy", "sell")}
        if symbol and (q := _quote(symbol, v.get("last_price"), best["buy"], best["sell"], v.get("oi"), None, ts)):
            out.append(q)
    return out


class Schedule:
    """When the bridge should refresh: every few minutes in market hours, and margins once a day."""

    def __init__(self, every_minutes: float, any_hours: bool = False):
        self.every, self.any_hours = dt.timedelta(minutes=every_minutes), any_hours
        self.last: dt.datetime | None = None
        self.margin_day: dt.date | None = None

    def next(self, now: dt.datetime) -> tuple[bool, bool]:
        """(refresh prices now, refresh margins now)"""
        if not (self.any_hours or live.india_session_open(now)) or (self.last and now - self.last < self.every):
            return False, False
        day = now.astimezone(live.IST).date()
        margins, self.last, self.margin_day = day != self.margin_day, now, day
        return True, margins


# ---------------------------------------------------------------- Upstox (read-only)
def fetch_instruments() -> list[dict]:
    import httpx
    r = httpx.get(live.UPSTOX_INSTRUMENTS, timeout=60)
    r.raise_for_status()
    return json.loads(gzip.decompress(r.content))


class Upstox:
    def __init__(self, token: str):
        import httpx
        self.http = httpx.Client(timeout=20, headers={"Authorization": f"Bearer {token}", "Accept": "application/json"})

    def _call(self, method: str, path: str, **kw) -> dict:
        import httpx
        try:
            r = self.http.request(method, API + path, **kw)
            if r.status_code in (401, 403):
                raise TokenRejected(f"HTTP {r.status_code}")
            if r.status_code != 200:
                raise LookupFailed(f"HTTP {r.status_code}")
            return r.json()
        except (httpx.HTTPError, ValueError) as e:
            raise LookupFailed(type(e).__name__) from None

    def chain(self, underlying_key: str, expiry: str) -> dict:
        return self._call("GET", "/v2/option/chain", params={"instrument_key": underlying_key, "expiry_date": expiry})

    def quotes(self, keys: list[str]) -> dict:
        return self._call("GET", "/v2/market-quote/quotes", params={"instrument_key": ",".join(keys)})

    def margins(self, legs: list[dict]) -> list[float]:
        """Margin to buy (or, with "action": "SELL", to sell short) each contract on its own. A calculation only: nothing is placed."""
        body = {"instruments": [{"instrument_key": x["instrument_key"], "quantity": x["lot_size"],
                                 "transaction_type": x.get("action", "BUY"), "product": "D"} for x in legs]}
        got = [m["total_margin"] for m in self._call("POST", "/v2/charges/margin", json=body)["data"]["margins"]]
        if len(got) != len(legs):
            raise LookupFailed("margin answer has the wrong length")
        return got


# ---------------------------------------------------------------- jobs
def load_contracts(db, a, detail: dict, now: dt.datetime | None = None, fetch: Callable[[], list[dict]] = fetch_instruments) -> None:
    now = now or dt.datetime.now(UTC)
    tickers = [r["ticker"] for r in db.select("instruments", {"select": "ticker", "market": "eq.IN", "active": "eq.true"})]
    rows = contract_rows(fetch(), tickers, now.astimezone(live.IST).date())
    found = {r["underlying"] for r in rows}
    if not set(live.UPSTOX_INDEX) <= found:  # always listed, so the file is cut off or has changed shape
        raise RuntimeError("the Upstox contract file has no Nifty or Bank Nifty contracts; nothing was changed")
    detail.update(contracts=len(rows), underlyings=len(found), last_expiry=max(r["expiry"] for r in rows).isoformat())
    if a.dry_run:
        return
    db.upsert("fno_contracts", [{**r, "updated_at": now} for r in rows], "symbol")
    db.delete("fno_contracts", {"updated_at": f"lt.{now.isoformat()}"})  # expired, or no longer listed


def _contracts(db, now: dt.datetime) -> list[dict]:
    today = now.astimezone(live.IST).date().isoformat()
    return db.select("fno_contracts", {"select": COLUMNS, "expiry": f"gte.{today}", "order": "symbol"})


def _held(db) -> set[str]:
    """Contracts in the owner's open paper and Journal trades."""
    rows = db.select("paper_trades", {"select": "contract", "exit_at": "is.null", "contract": "not.is.null"})
    rows += db.select("swing_positions", {"select": "contract", "status": "eq.open", "contract": "not.is.null"})
    return {r["contract"] for r in rows}


def refresh_prices(db, api, now: dt.datetime | None = None) -> dict:
    """Latest price, bid, ask and open interest for every future, the strikes near the money, and every held contract."""
    now = now or dt.datetime.now(UTC)
    contracts = _contracts(db, now)
    names = {c["instrument_key"]: c["symbol"] for c in contracts}
    futures = [c["instrument_key"] for c in contracts if c["kind"] == "FUT"]
    chains = sorted({(c["underlying_key"], c["expiry"]) for c in contracts if c["kind"] != "FUT"})
    rows, failed = [], 0
    lookups = [lambda b=futures[i:i + 500]: future_rows(api.quotes(b), names, now) for i in range(0, len(futures), 500)]
    lookups += [lambda k=key, e=expiry: chain_rows(api.chain(k, e), names, now) for key, expiry in chains]
    for look in lookups:
        try:
            rows += look()
        except LookupFailed:
            failed += 1
            if failed >= MAX_FAILURES:
                break
    done = {r["symbol"] for r in rows}
    held = _held(db) - done if failed < MAX_FAILURES else set()
    if far := [k for k, s in names.items() if s in held]:
        try:
            rows += future_rows(api.quotes(far), names, now)  # the full quote reads options too
        except LookupFailed:
            failed += 1
    if rows:
        db.upsert("fno_quotes", rows, "symbol")
    return {"prices": len(rows), "failed": failed}


def refresh_margins(db, api, now: dt.datetime | None = None, chunk: int = 20) -> int:
    """What one lot of each future ties up. A bought option costs its premium, so it needs no margin figure."""
    now = now or dt.datetime.now(UTC)
    futures = [c for c in _contracts(db, now) if c["kind"] == "FUT"]
    rows = []
    for i in range(0, len(futures), chunk):
        part = futures[i:i + chunk]
        rows += [{**c, "margin_per_lot": m, "margin_at": now} for c, m in zip(part, api.margins(part))]
    if rows:
        db.upsert("fno_contracts", rows, "symbol")
    return len(rows)


def loop(every_minutes: float, stop: threading.Event, log, any_hours: bool = False) -> None:
    """The bridge's F&O thread. A failure is logged and tried again; it never stops the price feeds."""
    from .cloud import CloudDB
    if not (token := live.upstox_token()):
        log("F&O prices off: UPSTOX_ANALYTICS_TOKEN not set")
        return
    db, api, due = CloudDB(), Upstox(token), Schedule(every_minutes, any_hours)
    while not stop.is_set():
        prices, margins = due.next(dt.datetime.now(UTC))
        try:
            if prices:
                got = refresh_prices(db, api)
                log(f"F&O: {got['prices']} prices" + (f", {got['failed']} lookups failed" if got["failed"] else ""))
            if margins:
                log(f"F&O: {refresh_margins(db, api)} futures margins")
        except TokenRejected as e:
            log(f"F&O prices off: Upstox refused the token ({e})")
            return
        except Exception as e:
            if margins:
                due.margin_day = None  # try the margins again on the next refresh
            log(f"F&O: {type(e).__name__}; trying again in {every_minutes:g} min")
        stop.wait(15)
