"""Simulates an algo (plan Phase 20) on daily prices, and judges it honestly. Paper only: nothing here can place an order.

How a day goes:
  1. At the open, yesterday's buy signals are bought, best ranked first, within the same position limits as the worker's
     settings (risk.py). An open more than 2% above the signal's close is skipped.
  2. Open positions are checked. A gap below the stop sells at the open. A day that touches both the stop and the target
     counts as the stop. This includes the day of buying.
  3. At the close the trailing stop moves (from the next day), and the rules are read again for tomorrow.
Costs are costs.py's delivery costs with slippage. Short-term tax is paid per financial year, and a loss carries over to
the next one. Idle cash earns nothing.

    python -m swingt.algo_sim prices learning.pkl            prices up to the learning date only
    python -m swingt.algo_sim judge algo.json --prices learning.pkl --start 2024-12-25 --end 2025-12-24
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import math
from dataclasses import dataclass, field

import numpy as np
import pandas as pd

from . import algos, costs, risk

LEARN_UNTIL = "2025-12-24"   # settings are chosen on prices up to here; the year after it is run once, at the end
INDEX = "^NSEI"
MAX_GAP_PCT = 2.0
TRIES = 1000            # random versions in the luck test
MAX_CHANCE = 0.005      # pass mark: 1 in 200
MIN_TRADES = 30
MAX_DRAWDOWN_PCT = 20.0


@dataclass
class Trade:
    symbol: str
    sector: str
    entry_day: pd.Timestamp
    entry: float
    qty: float                          # whole shares; a bonus issue during paper trading can leave a fraction
    stop: float
    first_stop: float
    target: float | None
    cost: float
    days: int = 0                       # trading days after the day of buying
    exit_day: pd.Timestamp | None = None
    exit: float | None = None
    reason: str = ""

    @property
    def pnl(self) -> float:
        return (self.exit - self.entry) * self.qty - self.cost


@dataclass
class Book:
    """An account between two days. A simulation starts a new one; paper trading (algo_paper.py) carries one on."""
    cash: float
    tax: float = 0.0
    gains: float = 0.0                                  # this financial year's result so far, with any loss carried over
    year: int | None = None
    held: dict[str, Trade] = field(default_factory=dict)
    selling: set[str] = field(default_factory=set)      # to be sold at the next open, by the algo's own sell rule
    pending: list[str] = field(default_factory=list)    # signals to buy at the next open, best first


@dataclass
class Run:
    trades: list[Trade]
    equity: pd.Series
    tax: float
    start: float

    @property
    def result(self) -> float:
        """Percent gained or lost over the window, after costs and tax."""
        return float(100 * (self.equity.iloc[-1] / self.start - 1))

    @property
    def drawdown(self) -> float:
        """The deepest fall from a peak, as a positive percent."""
        eq = np.concatenate([[self.start], self.equity.to_numpy()])
        return float(100 * (1 - eq / np.maximum.accumulate(eq)).max())


def _fy(d: pd.Timestamp) -> int:
    return d.year if d.month >= 4 else d.year - 1


class _Market:
    """Everything the daily loop needs, as arrays for the window only."""

    def __init__(self, s: algos.Signals, p: algos.Panel, cfg: dict, start, end):
        w = slice(start, end)
        cut = lambda df: df.loc[w].to_numpy()  # noqa: E731
        self.days, self.names, self.exit = p.close.loc[w].index, list(p.close.columns), s.exit
        self.open, self.high, self.low, self.close = (cut(x) for x in (p.open, p.high, p.low, p.close))
        self.last = cut(p.close.ffill())
        self.atr, self.rank, self.buy = cut(s.atr), cut(s.rank), cut(s.buy).astype(bool)
        self.trail = None if s.trail is None else cut(s.trail)
        self.sell = None if s.sell is None else cut(s.sell).astype(bool)
        turnover = algos._each(lambda x: x.rolling(20).mean(), p.close * p.volume) / 1e7
        u = cfg["universe"]
        self.tradable = (self.close >= u["min_price_inr"]) & (cut(turnover) >= u["min_avg_turnover_cr"]) & (self.atr > 0)


def _run(m: _Market, buy: np.ndarray, rank: np.ndarray, cfg: dict, sectors: dict, book: Book | None = None) -> Run:
    """Without a book: a simulation, which sells everything on its last day. With one: the book goes on from the
    window's first day, which it has already seen unless it is new, and stays open at the end."""
    ex, start, live = m.exit, float(cfg["capital"]["starting_inr"]), book is not None
    b = book if live else Book(start)
    at = {n: i for i, n in enumerate(m.names)}
    first = 1 if live and b.year is not None else 0
    done: list[Trade] = []
    equity = np.empty(len(m.days))
    order = np.where(np.isnan(rank), -np.inf, rank)
    ready = buy & m.tradable

    def close_trade(s: str, day: int, price: float, reason: str) -> None:
        t = b.held.pop(s)
        b.selling.discard(s)
        fee = costs.leg_cost(price * t.qty, "sell", cfg)
        t.exit_day, t.exit, t.reason = m.days[day], float(price), reason
        t.cost += fee
        b.cash += price * t.qty - fee
        b.gains += t.pnl
        done.append(t)

    def pay_tax() -> None:
        due = costs.stcg_tax(b.gains, cfg)
        b.cash, b.tax, b.gains = b.cash - due, b.tax + due, min(b.gains, 0.0)

    for d in range(first, len(m.days)):
        day = m.days[d]
        if b.year is not None and _fy(day) != b.year:
            pay_tax()
        b.year = _fy(day)

        if b.pending:
            worth = b.cash + sum(m.last[d - 1, at[s]] * t.qty for s, t in b.held.items())
            for s in b.pending:
                i = at[s]
                o, was, atr = m.open[d, i], m.close[d - 1, i], m.atr[d - 1, i]
                stop = o - ex["stop_atr"] * atr
                if not o > was - ex["stop_atr"] * atr or o > was * (1 + MAX_GAP_PCT / 100) or stop <= 0:
                    continue                                     # no price today, already through its stop, or run away
                qty = risk.position_size(worth, o, stop, cfg)
                fee = costs.leg_cost(o * qty, "buy", cfg)
                open_now = [{"sector": t.sector, "qty": t.qty, "entry": t.entry, "stop": t.stop} for t in b.held.values()]
                sector = sectors.get(s, "")
                if qty <= 0 or o * qty + fee > b.cash or not risk.can_add(open_now, sector, qty * (o - stop), worth, cfg)[0]:
                    continue
                b.cash -= o * qty + fee
                r = ex.get("target_r")
                b.held[s] = Trade(s, sector, day, float(o), qty, float(stop), float(stop),
                                  None if r is None else float(o + r * (o - stop)), fee)
            b.pending = []

        for s, t in list(b.held.items()):
            i = at[s]
            o, c = m.open[d, i], m.close[d, i]
            if math.isnan(c):
                continue
            if t.entry_day != day:
                t.days += 1
                if o <= t.stop:
                    close_trade(s, d, o, "gap below stop")
                    continue
                if s in b.selling:
                    close_trade(s, d, o, "rule")
                    continue
            if m.low[d, i] <= t.stop:
                close_trade(s, d, t.stop, "trailing stop" if t.stop > t.first_stop else "stop")
            elif t.target is not None and m.high[d, i] >= t.target:
                close_trade(s, d, max(t.target, o), "target")
            elif t.days >= ex["max_days"]:
                close_trade(s, d, c, "time")
            else:
                if m.trail is not None and c >= t.entry + (t.entry - t.first_stop) and m.trail[d, i] > t.stop:
                    t.stop = float(m.trail[d, i])
                if m.sell is not None and m.sell[d, i]:
                    b.selling.add(s)

        if d == len(m.days) - 1 and not live:
            for s in list(b.held):
                close_trade(s, d, m.last[d, at[s]], "still held")
            pay_tax()
        elif ready[d].any():
            ranked = sorted(np.flatnonzero(ready[d]), key=lambda i: (-order[d, i], i))
            b.pending = [m.names[i] for i in ranked if m.names[i] not in b.held]
        equity[d] = b.cash + sum(m.last[d, at[s]] * t.qty for s, t in b.held.items())
    return Run(done, pd.Series(equity[first:], index=m.days[first:], dtype=float), b.tax, start)


def simulate(algo: dict | algos.Signals, p: algos.Panel, cfg: dict, sectors: dict, start, end) -> Run:
    """Days before `start` are used only to work out averages; no trade opens on a signal from before it."""
    s = algo if isinstance(algo, algos.Signals) else algos.signals(algo, p)
    m = _Market(s, p, cfg, start, end)
    return _run(m, m.buy, m.rank, cfg, sectors)


# ---------------------------------------------------------------- the honest test
def hold_equally(p: algos.Panel, cfg: dict, start, end) -> float:
    """Percent from putting the same money in every share on the first day and selling on the last, after costs and tax."""
    o, c = p.open.loc[start:end], p.close.loc[start:end].ffill()
    first = o.iloc[0].dropna()
    each = cfg["capital"]["starting_inr"] / len(first)
    ends = each * c.iloc[-1][first.index] / first
    gain = sum(v - each - costs.leg_cost(each, "buy", cfg) - costs.leg_cost(v, "sell", cfg) for v in ends)
    return float(100 * (gain - costs.stcg_tax(gain, cfg)) / cfg["capital"]["starting_inr"])


def index_result(p: algos.Panel, start, end) -> float:
    """Percent change of the index itself. An index has no costs or tax."""
    x = p.index.loc[start:end]
    return float(100 * (x["close"].iloc[-1] / x["open"].iloc[0] - 1))


def luck(s: algos.Signals, p: algos.Panel, cfg: dict, sectors: dict, start, end, tries: int = TRIES, seed: int = 20) -> float:
    """The chance that a useless rule does at least this well. Each try moves the algo's whole pattern of buys to a random
    starting day and to other shares, so it buys as often and as clustered, but for no reason. Exits stay the same. A buy
    that the algo's own sell rule rejects the same day is left out: the algo itself would not make it."""
    m = _Market(s, p, cfg, start, end)
    real = _run(m, m.buy, m.rank, cfg, sectors)
    if not real.trades:
        return 1.0
    rng, (t, n) = np.random.default_rng(seed), m.buy.shape
    allowed = np.ones_like(m.buy) if m.sell is None else ~m.sell
    as_good = 0
    for _ in range(tries):
        days, shares = (np.arange(t) - rng.integers(t)) % t, rng.permutation(n)
        as_good += _run(m, m.buy[days][:, shares] & allowed, m.rank[days][:, shares], cfg, sectors).result >= real.result
    return (1 + as_good) / (tries + 1)


def checks(result: float, held: float, index: float, drawdown: float, trades: int, chance: float) -> list[dict]:
    """The pass mark, set on 2026-12-25 before any algo was run. Don't lower it after seeing results."""
    return [
        {"name": "Enough trades", "ok": trades >= MIN_TRADES, "value": trades, "needs": MIN_TRADES},
        {"name": "Beats holding the same shares", "ok": result > held, "value": result, "needs": held},
        {"name": "Fall from its peak", "ok": drawdown <= MAX_DRAWDOWN_PCT, "value": drawdown, "needs": MAX_DRAWDOWN_PCT},
        {"name": "Not explained by luck", "ok": chance <= MAX_CHANCE, "value": chance, "needs": MAX_CHANCE},
    ]


def judge(algo: dict, p: algos.Panel, cfg: dict, sectors: dict, start, end, tries: int = TRIES) -> dict:
    if (pd.Timestamp(end) - pd.Timestamp(start)).days > 366:
        raise ValueError("Judge at most one year at a time: over a longer time, holding shares is taxed differently.")
    s = algos.signals(algo, p)
    r = simulate(s, p, cfg, sectors, start, end)
    out = {"result": r.result, "held": hold_equally(p, cfg, start, end), "index": index_result(p, start, end),
           "drawdown": r.drawdown, "trades": len(r.trades), "chance": luck(s, p, cfg, sectors, start, end, tries)}
    found = checks(**out)
    return {**out, "checks": found, "passed": all(c["ok"] for c in found), "run": r}


# ---------------------------------------------------------------- real prices and the command
def load_prices(cfg: dict, years: int = 7, until: str | None = LEARN_UNTIL, download=None) -> tuple[algos.Panel, dict, list[str]]:
    """(prices, sector of each share, shares without prices). Adjusted for dividends and splits, so holding a share and
    trading it are compared fairly. Pass until=None to include the year after the learning date."""
    from .jobs import UNIVERSE
    from .sources import _clean, finish_splits
    if download is None:
        import yfinance
        download = yfinance.download
    u = pd.read_csv(UNIVERSE)
    u = u[(u["market"] == "IN") & (u["asset_class"] == "equity")].set_index("ticker")
    start = (dt.date.today() - dt.timedelta(days=int(365.25 * years))).isoformat()
    raw = download([*u.index, INDEX], start=start, auto_adjust=True, actions=True, group_by="ticker", progress=False, threads=True)
    got = {}
    for t in (*u.index, INDEX):
        df = _clean(raw[t]) if t in raw.columns.get_level_values(0) else pd.DataFrame()
        if len(df):
            if "Stock Splits" in raw[t]:
                df = finish_splits(df, raw[t]["Stock Splits"].dropna())
            got[t] = df.loc[:until]
    index = got.pop(INDEX)
    # Yahoo repeats the last price on a market holiday, and on 18 March 2025 it has no trades for 48 of the 49 shares
    idle = pd.DataFrame({t: df["volume"] for t, df in got.items()})
    shut = idle.index[(idle == 0).sum(axis=1) > idle.notna().sum(axis=1) / 2]
    got = {t: df.drop(shut, errors="ignore") for t, df in got.items()}
    index = index.drop(shut, errors="ignore")
    return algos.Panel.of(got, index), u["sector"].to_dict(), [t for t in u.index if t not in got]


def main(argv: list[str] | None = None) -> int:
    from .jobs import load_cfg
    ap = argparse.ArgumentParser(prog="swingt.algo_sim", description="Simulate and judge an algo. Paper only.")
    sub = ap.add_subparsers(dest="do", required=True)
    a = sub.add_parser("prices", help="save daily prices, up to the learning date unless --all")
    a.add_argument("out")
    a.add_argument("--all", action="store_true", help="include the year after the learning date")
    a = sub.add_parser("judge", help="judge one algo over at most one year")
    a.add_argument("algo")
    a.add_argument("--prices", required=True)
    a.add_argument("--start", required=True)
    a.add_argument("--end", required=True)
    a.add_argument("--tries", type=int, default=TRIES)
    a = ap.parse_args(argv)
    cfg = load_cfg()
    if a.do == "prices":
        p, sectors, missing = load_prices(cfg, until=None if a.all else LEARN_UNTIL)
        pd.to_pickle((p, sectors), a.out)
        print(f"{p.close.shape[1]} shares, {p.close.index[0].date()} to {p.close.index[-1].date()}. No prices: {', '.join(missing) or 'none'}")
        return 0
    with open(a.algo, encoding="utf-8") as f:
        algo = json.load(f)
    bad = algos.problems(algo)
    if bad:
        print("\n".join(bad))
        return 1
    p, sectors = pd.read_pickle(a.prices)          # a file this command wrote; never open one from elsewhere
    j = judge(algo, p, cfg, sectors, a.start, a.end, a.tries)
    print(f"{algo['name']}: {j['result']:.1f}% after costs and tax. Same shares held: {j['held']:.1f}%. Index: {j['index']:.1f}%.")
    for c in j["checks"]:
        print(f"  {'ok  ' if c['ok'] else 'FAIL'} {c['name']}: {round(c['value'], 4)} (mark {round(c['needs'], 4)})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
