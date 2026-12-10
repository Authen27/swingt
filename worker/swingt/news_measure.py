"""Measure how each stock linked to a news item actually moved (plan step 18.2). No forecasting here.

For each linked symbol: the move from the price at publication (the bridge's price mark, or the last close before
publication) to now, the first close after it (1d) and the fifth (5d); the same for its index; the excess move; and
that excess in units of the stock's usual move (60-session standard deviation of daily returns, scaled by the square
root of the sessions elapsed). Labels:
  large_after   |z| >= 2 and the base is the price at publication: the move came after the news
  large_around  |z| >= 2 but the base is a daily close: the move is around the news, its timing unknown
  before        the stock had already moved >= 2 usual moves beyond the index when the news arrived
  usual         neither
"""
from __future__ import annotations

import datetime as dt
import math
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd

UTC = dt.timezone.utc
CLOSE = {"IN": (15, 30, "Asia/Kolkata"), "US": (16, 0, "America/New_York"), "UK": (16, 30, "Europe/London"),
         "JP": (15, 0, "Asia/Tokyo"), "CRYPTO": (0, 0, "UTC"), "METALS": (17, 0, "America/New_York")}
BIG = 2.0          # usual moves that count as large
FLAT = 0.25        # below this fraction of a usual move, the direction is "flat"


def session_close_utc(d: dt.date, market: str) -> dt.datetime:
    h, m, tz = CLOSE.get(market, CLOSE["US"])
    return dt.datetime(d.year, d.month, d.day, h, m, tzinfo=ZoneInfo(tz)).astimezone(UTC)


def last_close_before(closes: pd.Series, t: dt.datetime, market: str):
    for d in reversed(closes.index):
        if session_close_utc(d, market) <= t:
            return d, float(closes[d])
    return None


def nth_close_after(closes: pd.Series, t: dt.datetime, market: str, n: int):
    after = [d for d in closes.index if session_close_utc(d, market) > t]
    return (after[n - 1], float(closes[after[n - 1]])) if len(after) >= n else None


def typical_move(closes: pd.Series, before: dt.date, n: int = 60) -> float | None:
    """Standard deviation of daily returns in percent over the n sessions up to `before`; None below 20 returns."""
    s = closes[[d for d in closes.index if d <= before]].tail(n + 1)
    r = s.pct_change().dropna()
    return float(r.std() * 100) if len(r) >= 20 and r.std() > 0 else None


def classify(z: float, pre_z: float | None, base_source: str) -> str:
    if abs(z) >= BIG:
        return "large_after" if base_source == "mark" else "large_around"
    if pre_z is not None and abs(pre_z) >= BIG:
        return "before"
    return "usual"


def direction(excess: float, typical: float) -> str:
    return "flat" if abs(excess) < FLAT * typical else ("up" if excess > 0 else "down")


def _ret(a: float, b: float) -> float:
    return (b / a - 1) * 100


def measure(published: dt.datetime, symbols: list[str], marks: dict, closes: dict, live: dict,
            index_of: dict, market_of: dict, now: dt.datetime) -> list[dict]:
    """Rows for news_impacts (without news_id). marks: symbol -> (ltp, index_symbol, index_ltp)."""
    rows = []
    for s in symbols:
        c, mkt = closes.get(s), market_of.get(s, "US")
        if c is None or c.empty:
            continue
        ix = index_of.get(s)
        ic = closes.get(ix) if ix else None
        prev = last_close_before(c, published, mkt)
        if prev is None:
            continue
        typical = typical_move(c, prev[0])
        if typical is None:
            continue
        iprev = last_close_before(ic, published, mkt) if ic is not None else None
        if s in marks:
            base, base_src = marks[s][0], "mark"
            ibase = marks[s][2] or (iprev[1] if iprev else None)
            pre = _ret(prev[1], base) - (_ret(iprev[1], ibase) if iprev and ibase else 0.0)
            pre_z = pre / typical
        else:
            base, base_src, ibase, pre, pre_z = prev[1], "close", (iprev[1] if iprev else None), None, None

        points = []
        lv = live.get(s)
        if lv and lv[1] > published:
            ilv = live.get(ix) if ix else None
            k = max(1, sum(1 for d in c.index if published < session_close_utc(d, mkt) <= now))
            points.append(("now", lv[0], ilv[0] if ilv else None, k, False))
        for h, n in (("1d", 1), ("5d", 5)):
            p = nth_close_after(c, published, mkt, n)
            if p:
                ip = ic.get(p[0]) if ic is not None else None
                points.append((h, p[1], float(ip) if ip is not None and not pd.isna(ip) else None, n, True))
        if not any(h == "now" for h, *_ in points):
            latest = [d for d in c.index if session_close_utc(d, mkt) > published]
            if latest:
                d = latest[-1]
                ip = ic.get(d) if ic is not None else None
                points.append(("now", float(c[d]), float(ip) if ip is not None and not pd.isna(ip) else None, len(latest), False))

        for h, price, iprice, k, final in points:
            ret = _ret(base, price)
            iret = _ret(ibase, iprice) if ibase and iprice else None
            excess = ret - (iret or 0.0)
            th = typical * math.sqrt(k)
            z = excess / th
            rows.append({"symbol": s, "horizon": h, "base_source": base_src, "base_price": round(base, 6),
                         "price": round(price, 6), "ret_pct": round(ret, 4),
                         "index_ret_pct": round(iret, 4) if iret is not None else None,
                         "excess_pct": round(excess, 4), "typical_pct": round(th, 4), "z": round(z, 3),
                         "pre_move_pct": round(pre, 4) if pre is not None else None,
                         "label": classify(z, pre_z, base_src), "direction": direction(excess, th), "final": final})
    return rows
