"""Daily paper trading of algos (plan step 20.3). Paper only: nothing here can create, suggest or send an order, and
nothing here feeds Signals, Trade or the Journal.

Each algo has its own pretend account. The daily loop is the simulator's own (algo_sim._run), one day at a time, so the
simulation and paper trading can't drift apart. An account is saved after each day and carried on from there: what it
did on earlier days is never worked out again, so later price corrections can't change its history.

Prices are the app's stored daily prices: adjusted for splits but not for dividends. That leaves out a little income,
for the algo and for the shares it is compared with alike.
"""
from __future__ import annotations

import dataclasses
import json
import os

import pandas as pd

from . import algo_sim, algos, costs

KEPT = ("volume_level", "leaders", "rsi_divergence", "range_low")   # the owner's choice of 2026-12-26 (docs/ALGO_RESULTS.md)
INDEX = algo_sim.INDEX
READY = 0.9        # a day counts once this share of the symbols has a price; until then Yahoo isn't done
RESTATED = 0.03    # a stored close that later differs by more than this was restated for a split or bonus issue
HERE = os.path.dirname(__file__)


def first_set() -> tuple[list[dict], dict[str, dict]]:
    """(the twelve algos of step 20.2, their one-year test with the two flaws of the first run fixed)"""
    out = []
    for name in ("algo_set.json", "algo_set_test.json"):
        with open(os.path.join(HERE, name), encoding="utf-8") as f:
            out.append(json.load(f))
    return out[0], out[1]


def panel(prices: dict[str, pd.DataFrame]) -> algos.Panel:
    """Prices of the shares and the index, up to the last day that is complete."""
    ok = {t: df[(df[["open", "high", "low", "close"]] > 0).all(axis=1)] for t, df in prices.items()}
    index = ok.pop(INDEX)
    p = algos.Panel.of(ok, index)
    some = p.close.notna().mean(axis=1)
    p = algos.Panel(**{f: getattr(p, f)[some >= 0.5] for f in algos.FIELDS}, index=index)      # leaves out market holidays
    ready = p.close.index[(some[some >= 0.5] >= READY) & p.close.index.isin(index.index)]
    return p.until(ready[-1])


# ---------------------------------------------------------------- the account as stored text
def _trade(t: algo_sim.Trade) -> dict:
    d = dataclasses.asdict(t)
    return {**d, "entry_day": str(t.entry_day.date()), "exit_day": None if t.exit_day is None else str(t.exit_day.date())}


def _row(t: algo_sim.Trade, name: str, last: float) -> dict:
    d = _trade(t)
    done = t.exit_day is not None
    return {"symbol": t.symbol, "name": name, "sector": t.sector, "entry_day": d["entry_day"], "entry": t.entry, "qty": t.qty,
            "stop": t.stop, "target": t.target, "last": float(last), "exit_day": d["exit_day"], "exit": t.exit,
            "reason": t.reason, "cost": round(t.cost, 2), "pnl": round(t.pnl, 2) if done else None}


def _open_book(state: dict, last: pd.Series) -> algo_sim.Book:
    """The stored account, with its share counts and levels restated for any split since."""
    book = algo_sim.Book(state["cash"], state["tax"], state["gains"], state["year"], selling=set(state["selling"]), pending=list(state["pending"]))
    units = (state["hold"] or {}).get("units", {})
    for s, was in state["closes"].items():
        ratio = was / last[s]
        if abs(ratio - 1) > RESTATED:
            if s in units:
                units[s] *= ratio
            for t in state["held"]:
                if t["symbol"] == s:
                    t["qty"] *= ratio
                    for k in ("entry", "stop", "first_stop", "target"):
                        t[k] = None if t[k] is None else t[k] / ratio
    for t in state["held"]:
        book.held[t["symbol"]] = algo_sim.Trade(**{**t, "entry_day": pd.Timestamp(t["entry_day"])})
    return book


def advance(state: dict | None, algo: dict, p: algos.Panel, cfg: dict, sectors: dict, names: dict) -> tuple[dict, list[dict], list[dict]]:
    """Carry an account on to the newest day in p. Returns the account to store, the trades that are new or changed, and
    one line per new day: what the account is worth after costs and the tax due so far, beside both comparison lines."""
    start = float(cfg["capital"]["starting_inr"])
    days, last = p.close.index, p.close.ffill()
    if state is None:
        todo, book, hold, nifty = days[-1:], algo_sim.Book(start), None, None
    else:
        before = pd.Timestamp(state["last_day"])
        todo = days[days > before]
        if not len(todo):
            return state, [], []
        book, hold, nifty = _open_book(state, last.loc[:before].iloc[-1]), state["hold"], state["nifty"]

    s, sold, lines = algos.signals(algo, p), [], []
    for day in todo:
        at = days.get_loc(day)
        m = algo_sim._Market(s, p, cfg, days[at] if book.year is None else days[at - 1], day)
        opening = book.year is None
        run = algo_sim._run(m, m.buy, m.rank, cfg, sectors, book)
        sold += run.trades
        if hold is None and not opening:                        # both comparison lines buy at the first open
            o = p.open.loc[day].dropna()
            each = start / len(o)
            hold = {"units": {k: each / v for k, v in o.items()}, "cost": len(o) * costs.leg_cost(each, "buy", cfg)}
            nifty = float(p.index["open"].loc[:day].iloc[-1])
        now = last.loc[day]
        lines.append({"d": str(day.date()), "worth": round(float(run.equity.iloc[-1]) - costs.stcg_tax(book.gains, cfg), 2),
                      "held": start if hold is None else round(float(sum(u * now[k] for k, u in hold["units"].items())) - hold["cost"], 2),
                      "nifty": start if nifty is None else round(start * float(p.index["close"].loc[:day].iloc[-1]) / nifty, 2)})
    now = last.iloc[-1]
    known = {*book.held, *book.pending, *(hold or {}).get("units", {})}
    new = {"last_day": str(todo[-1].date()), "cash": book.cash, "tax": book.tax, "gains": book.gains, "year": book.year,
           "held": [_trade(t) for t in book.held.values()], "selling": sorted(book.selling), "pending": book.pending,
           "hold": hold, "nifty": nifty, "closes": {k: float(now[k]) for k in sorted(known)}}
    rows = [_row(t, names.get(t.symbol, t.symbol), t.exit) for t in sold]
    return new, rows + [_row(t, names.get(t.symbol, t.symbol), now[t.symbol]) for t in book.held.values()], lines


# ---------------------------------------------------------------- the one-year test, as stored beside an algo
def year_record(algo: dict, p: algos.Panel, cfg: dict, sectors: dict, start: str, end: str, tries: int = algo_sim.TRIES) -> dict:
    """What the app shows about the one-year test. On the last day everything is sold, in all lines but the index."""
    j = algo_sim.judge(algo, p, cfg, sectors, start, end, tries)
    run, money = j.pop("run"), float(cfg["capital"]["starting_inr"])
    o, c = p.open.loc[start:end].iloc[0].dropna(), p.close.loc[start:end].ffill()
    each = money / len(o)
    held = (c[o.index] * (each / o)).sum(axis=1) - len(o) * costs.leg_cost(each, "buy", cfg)
    held.iloc[-1] = money * (1 + j["held"] / 100)
    x = p.index.loc[start:end]
    nifty = (money * x["close"] / x["open"].iloc[0]).reindex(c.index, method="ffill")
    return {**j, "from": start, "to": end,
            "days": [{"d": str(d.date()), "worth": round(float(run.equity[d])), "held": round(float(held[d])), "nifty": round(float(nifty[d]))} for d in c.index],
            "trade_list": [{k: v for k, v in _row(t, t.symbol, t.exit).items() if k in ("symbol", "entry_day", "entry", "qty", "exit_day", "exit", "reason", "pnl")} for t in run.trades]}
