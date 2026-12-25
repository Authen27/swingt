"""Algo rules (plan Phase 20). An algo is data, not code: a list of conditions built from the blocks below, plus exits.

    {"key": "crossover", "name": "Average crossover",
     "buy":  [["crosses_above", ["sma", "close", "$fast"], ["sma", "close", "$slow"]]],   all must hold at the close
     "rank": ["strength", 63],                                    which shares come first when there are too many
     "exit": {"stop_atr": 2, "target_r": 2.5, "trail": ["ema", "close", 20], "max_days": 20, "sell": [conditions]},
     "settings": {"fast": 20, "slow": 50}, "tune": {"fast": [10, 20], "slow": [50, 100]}}

Every block uses the day itself and earlier days only. Nothing here can look ahead, run code or place an order.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, fields

import numpy as np
import pandas as pd

from . import indicators

MAX_N, MAX_DEPTH, MAX_CONDITIONS, MAX_CHOICES = 260, 6, 8, 12
FIELDS = ("open", "high", "low", "close", "volume")


@dataclass
class Panel:
    """Daily prices of all shares side by side: one row per day, one column per share. `index` is the market index."""
    open: pd.DataFrame
    high: pd.DataFrame
    low: pd.DataFrame
    close: pd.DataFrame
    volume: pd.DataFrame
    index: pd.DataFrame

    @classmethod
    def of(cls, prices: dict[str, pd.DataFrame], index: pd.DataFrame) -> "Panel":
        return cls(*(pd.DataFrame({s: df[f] for s, df in sorted(prices.items())}).sort_index() for f in FIELDS), index=index.sort_index())

    def until(self, day) -> "Panel":
        return Panel(**{f.name: getattr(self, f.name).loc[:day] for f in fields(self)})


# ---------------------------------------------------------------- blocks
def _each(f, x: pd.DataFrame) -> pd.DataFrame:
    """Apply f to each share over its own trading days, so a missing day doesn't break a window."""
    return pd.DataFrame({c: f(x[c].dropna()) for c in x}, index=x.index, columns=x.columns, dtype=float)


def _over(a, b):
    return (a / b.where(b != 0)).replace([np.inf, -np.inf], np.nan)


def _atr(p: Panel, n: int) -> pd.DataFrame:
    def one(s):
        df = pd.DataFrame({"high": p.high[s], "low": p.low[s], "close": p.close[s]}).dropna()
        return indicators.atr(df, n)
    return pd.DataFrame({s: one(s) for s in p.close}, index=p.close.index, dtype=float)


def _change(x: pd.DataFrame, n: int) -> pd.DataFrame:
    return _each(lambda s: 100 * (s / s.shift(n) - 1), x).replace([np.inf, -np.inf], np.nan)


def _on_index(p: Panel, f) -> pd.DataFrame:
    """Work f out on the index alone and give every share the same value."""
    one = {k: p.index[[k]].set_axis(["index"], axis=1) for k in FIELDS}
    v = f(Panel(**one, index=p.index))["index"].reindex(p.close.index, method="ffill")
    return pd.DataFrame({s: v for s in p.close}, index=p.close.index, columns=p.close.columns, dtype=float)


def _windows(a: np.ndarray, n: int) -> np.ndarray:
    return np.lib.stride_tricks.sliding_window_view(a, n)


def _at_low(p: Panel, x: pd.DataFrame, n: int) -> pd.DataFrame:
    """x on the day of the lowest low in the n days before today."""
    out = pd.DataFrame(np.nan, index=x.index, columns=x.columns)
    for s in x:
        d = pd.DataFrame({"low": p.low[s], "x": x[s]})[p.low[s].notna()]
        if len(d) <= n:
            continue
        w = _windows(d["low"].to_numpy()[:-1], n)
        at = np.arange(len(w)) + w.argmin(axis=1)
        out.loc[d.index[n:], s] = d["x"].to_numpy()[at]
    return out


def _volume_level(p: Panel, n: int, bins: int = 24) -> pd.DataFrame:
    """The price at which most volume traded in the last n days. Daily bars only: each day's volume counts at its
    typical price, so this is an approximation of a real volume profile."""
    out = pd.DataFrame(np.nan, index=p.close.index, columns=p.close.columns)
    for s in p.close:
        d = pd.DataFrame({"hi": p.high[s], "lo": p.low[s], "c": p.close[s], "v": p.volume[s]}).dropna()
        if len(d) < n:
            continue
        price, vol = _windows(d[["hi", "lo", "c"]].mean(axis=1).to_numpy(), n), _windows(d["v"].to_numpy(), n)
        lo, hi = price.min(axis=1, keepdims=True), price.max(axis=1, keepdims=True)
        step = np.where(hi > lo, (hi - lo) / bins, 1.0)
        b = np.minimum(((price - lo) / step).astype(int), bins - 1)
        rows = np.arange(len(b))[:, None]
        total = np.bincount((b + rows * bins).ravel(), weights=vol.ravel(), minlength=len(b) * bins).reshape(-1, bins)
        out.loc[d.index[n - 1:], s] = (lo[:, 0] + (total.argmax(axis=1) + 0.5) * step[:, 0])
    return out


# name: (what each part must be, how to work it out). "x" is a value, "n" a number of days from 1 to 260.
BLOCKS = {
    "sma": ("xn", lambda p, x, n: _each(lambda s: indicators.sma(s, n), x)),
    "ema": ("xn", lambda p, x, n: _each(lambda s: indicators.ema(s, n), x)),
    "highest": ("xn", lambda p, x, n: _each(lambda s: s.rolling(n).max(), x)),
    "lowest": ("xn", lambda p, x, n: _each(lambda s: s.rolling(n).min(), x)),
    "ago": ("xn", lambda p, x, n: _each(lambda s: s.shift(n), x)),
    "change": ("xn", lambda p, x, n: _change(x, n)),                                   # % over n days
    "spread": ("xn", lambda p, x, n: _each(lambda s: s.rolling(n).std(), x)),          # standard deviation
    "rank_in": ("xn", lambda p, x, n: _each(lambda s: 100 * s.rolling(n).rank(pct=True), x)),  # 100 = highest of n days
    "rsi": ("n", lambda p, n: _each(lambda s: indicators.rsi(s, n), p.close)),
    "atr": ("n", _atr),
    "strength": ("n", lambda p, n: _change(p.close, n) - _on_index(p, lambda i: _change(i.close, n))),
    "place": ("x", lambda p, x: 100 * x.rank(axis=1, pct=True)),                       # among all shares that day, 100 = highest
    "index": ("i", None),                                                             # worked out on the market index
    "at_low": ("xn", _at_low),
    "volume_level": ("n", _volume_level),
    "plus": ("xx", lambda p, a, b: a + b),
    "minus": ("xx", lambda p, a, b: a - b),
    "times": ("xx", lambda p, a, b: a * b),
    "over": ("xx", lambda p, a, b: _over(a, b)),
}
COMPARE = (">", "<", "crosses_above", "crosses_below")


def value(term, p: Panel) -> pd.DataFrame:
    if isinstance(term, str):
        return getattr(p, term).astype(float)
    if isinstance(term, (int, float)):
        return pd.DataFrame(float(term), index=p.close.index, columns=p.close.columns)
    name, *parts = term
    if name == "index":
        return _on_index(p, lambda i: value(parts[0], i))
    kinds, f = BLOCKS[name]
    return f(p, *(value(a, p) if k == "x" else a for k, a in zip(kinds, parts)))


def _truth(cond, p: Panel) -> tuple[pd.DataFrame, pd.DataFrame]:
    """(it holds, it is known). An unknown value, such as a 200-day average on day 50, never counts as true."""
    op, *a = cond
    if op == "not":
        yes, known = _truth(a[0], p)
        return known & ~yes, known
    if op == "within":
        yes, known = _truth(a[1], p)
        recent = yes.rolling(a[0], min_periods=1).max().astype(bool)
        return recent & known, known
    left, right = value(a[0], p), value(a[1], p)
    known = left.notna() & right.notna()
    if op == ">":
        return left > right, known
    if op == "<":
        return left < right, known
    if op == "crosses_below":
        left, right = right, left
    before = _each(lambda s: s.shift(1), (left - right).where(known))
    return (left > right) & (before <= 0), known & before.notna()


def holds(cond, p: Panel) -> pd.DataFrame:
    return _truth(cond, p)[0]


# ---------------------------------------------------------------- checking an algo before it runs
KEYS = {"key", "name", "family", "why", "buy", "rank", "exit", "settings", "tune"}
EXIT_KEYS = {"stop_atr", "target_r", "trail", "max_days", "sell"}


def _number(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) and abs(v) <= 1e9


def _fill(part, settings: dict):
    """Replace "$name" with its setting. An unknown name is left in place for the check to report."""
    if isinstance(part, str) and part.startswith("$"):
        return settings.get(part[1:], part)
    if isinstance(part, list):
        return [_fill(x, settings) for x in part]
    if isinstance(part, dict):
        return {k: _fill(v, settings) for k, v in part.items()}
    return part


def _check_days(n, out: list[str]) -> None:
    if type(n) is not int or not 1 <= n <= MAX_N:
        out.append(f"A number of days must be a whole number between 1 and {MAX_N}, not {n!r}.")


def _check_term(t, out: list[str], depth: int) -> None:
    if depth > MAX_DEPTH:
        out.append("The rule is nested too deep.")
    elif isinstance(t, str):
        if t not in FIELDS:
            out.append(f"Unknown value or setting: {t}.")
    elif isinstance(t, list) and t and isinstance(t[0], str):
        if t[0] not in BLOCKS:
            out.append(f"Unknown block: {t[0]}.")
            return
        kinds = BLOCKS[t[0]][0]
        if len(t) - 1 != len(kinds):
            out.append(f"The block {t[0]} needs {len(kinds)} parts.")
            return
        for k, a in zip(kinds, t[1:]):
            _check_days(a, out) if k == "n" else _check_term(a, out, depth + 1)
    elif not _number(t):
        out.append(f"Not a value, block or number: {t!r}.")


def _check_condition(c, out: list[str], depth: int = 1) -> None:
    if depth > MAX_DEPTH:
        out.append("The rule is nested too deep.")
    elif not isinstance(c, list) or not c or not isinstance(c[0], str) or c[0] not in (*COMPARE, "within", "not"):
        out.append(f"This is not a condition: {c!r}.")
    elif c[0] == "not":
        _check_condition(c[1], out, depth + 1) if len(c) == 2 else out.append("'not' needs one condition.")
    elif c[0] == "within":
        if len(c) != 3:
            out.append("'within' needs a number of days and a condition.")
        else:
            _check_days(c[1], out)
            _check_condition(c[2], out, depth + 1)
    elif len(c) != 3:
        out.append(f"The comparison {c[0]} needs two sides.")
    else:
        for side in c[1:]:
            _check_term(side, out, depth + 1)


def _check_conditions(cs, what: str, out: list[str]) -> None:
    if not isinstance(cs, list) or not cs:
        out.append(f"{what} needs at least one condition.")
    elif len(cs) > MAX_CONDITIONS:
        out.append(f"{what} can have at most {MAX_CONDITIONS} conditions.")
    else:
        for c in cs:
            _check_condition(c, out)


def _check_rules(algo: dict) -> list[str]:
    out: list[str] = []
    _check_conditions(algo.get("buy"), "The buy rule", out)
    _check_term(algo.get("rank"), out, 1)
    ex = algo.get("exit")
    if not isinstance(ex, dict):
        return out + ["The algo needs exits, with a stop."]
    out += [f"Unknown exit: {k}." for k in ex if k not in EXIT_KEYS]
    if not _number(ex.get("stop_atr")) or not 0.5 <= ex["stop_atr"] <= 6:
        out.append("Every algo needs a stop between 0.5 and 6 times the usual daily range (stop_atr).")
    if ex.get("target_r") is not None and (not _number(ex["target_r"]) or not 0.5 <= ex["target_r"] <= 20):
        out.append("The target must be between 0.5 and 20 times the risk (target_r).")
    if type(ex.get("max_days")) is not int or not 1 <= ex["max_days"] <= 120:
        out.append("The longest holding time must be between 1 and 120 days (max_days).")
    if ex.get("trail") is not None:
        _check_term(ex["trail"], out, 1)
    if ex.get("sell") is not None:
        _check_conditions(ex["sell"], "The sell rule", out)
    return out


def problems(algo) -> list[str]:
    """Why this algo can't run, in plain words. Empty when it can. Every value it may be tuned to is checked too."""
    if not isinstance(algo, dict):
        return ["An algo must be a set of named parts."]
    out = [f"Unknown part: {k}." for k in algo if k not in KEYS]
    if not isinstance(algo.get("name"), str) or not algo["name"].strip():
        out.append("The algo needs a name.")
    settings, tune = algo.get("settings") or {}, algo.get("tune") or {}
    if not isinstance(settings, dict) or not isinstance(tune, dict) or not all(_number(v) for v in settings.values()):
        return out + ["Settings must be named numbers."]
    out += _check_rules(_fill(algo, settings))
    for k, choices in tune.items():
        if k not in settings:
            out.append(f"The setting {k} can be tuned but isn't set.")
        elif not isinstance(choices, list) or not 1 <= len(choices) <= MAX_CHOICES or not all(_number(v) for v in choices):
            out.append(f"The choices for {k} must be 1 to {MAX_CHOICES} numbers.")
        elif settings[k] not in choices:
            out.append(f"The setting {k} is {settings[k]}, which is not one of its choices.")
        else:
            out += [f"With {k} at {v}: {x}" for v in choices if v != settings[k] for x in _check_rules(_fill(algo, {**settings, k: v}))]
    return list(dict.fromkeys(out))


# ---------------------------------------------------------------- what the simulator needs
@dataclass
class Signals:
    """What the rules say at each day's close. A buy or sell is acted on at the next day's open."""
    buy: pd.DataFrame
    rank: pd.DataFrame
    atr: pd.DataFrame
    trail: pd.DataFrame | None
    sell: pd.DataFrame | None
    exit: dict


def _all(conds: list, p: Panel) -> pd.DataFrame:
    out = holds(conds[0], p)
    for c in conds[1:]:
        out = out & holds(c, p)
    return out


def signals(algo: dict, p: Panel) -> Signals:
    bad = problems(algo)
    if bad:
        raise ValueError(" ".join(bad))
    a = _fill(algo, algo.get("settings") or {})
    ex = a["exit"]
    return Signals(buy=_all(a["buy"], p), rank=value(a["rank"], p), atr=_atr(p, 14),
                   trail=None if ex.get("trail") is None else value(ex["trail"], p),
                   sell=None if ex.get("sell") is None else _all(ex["sell"], p), exit=ex)
