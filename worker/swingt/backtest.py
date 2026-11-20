"""Daily-bar portfolio backtester with Indian delivery costs and STCG tax.

Rules (identical to live):
  * signals computed at close of day D; entry at OPEN of D+1, skipped if it gaps > max_gap above signal close
  * stop/target re-anchored to the actual fill, keeping the ATR distance
  * exits checked on D+1 onward: gap below stop -> exit at open; else low <= stop -> stop;
    high >= target -> target; after +1R the stop trails the 20-EMA; time stop at close after N sessions
  * same-day stop & target both touched -> assume STOP (pessimistic)
"""
from dataclasses import dataclass, field
import math
import pandas as pd

from . import indicators, strategy, risk, costs

MAX_GAP_PCT = 2.0


@dataclass
class Trade:
    symbol: str
    sector: str
    setup: str
    entry_date: pd.Timestamp
    entry: float
    qty: int
    stop: float
    initial_stop: float
    target: float
    days: int = 0
    exit_date: pd.Timestamp | None = None
    exit: float | None = None
    reason: str = ""
    cost: float = 0.0

    @property
    def r(self) -> float:
        return self.entry - self.initial_stop

    @property
    def pnl(self) -> float:
        return (self.exit - self.entry) * self.qty - self.cost

    @property
    def r_multiple(self) -> float:
        return self.pnl / (self.r * self.qty) if self.r > 0 and self.qty else 0.0


@dataclass
class Result:
    trades: list = field(default_factory=list)
    equity: pd.Series = None
    benchmark: pd.Series = None
    tax_paid: float = 0.0

    def summary(self) -> dict:
        t = self.trades
        eq = self.equity
        if eq is None or eq.empty:
            return {}
        years = max((eq.index[-1] - eq.index[0]).days / 365.25, 1e-9)
        cagr = (eq.iloc[-1] / eq.iloc[0]) ** (1 / years) - 1
        dd = (eq / eq.cummax() - 1).min()
        wins = [x for x in t if x.pnl > 0]
        losses = [x for x in t if x.pnl <= 0]
        gross_win = sum(x.pnl for x in wins)
        gross_loss = -sum(x.pnl for x in losses)
        b = self.benchmark
        bcagr = (b.iloc[-1] / b.iloc[0]) ** (1 / years) - 1 if b is not None and len(b) > 1 else float("nan")
        bdd = (b / b.cummax() - 1).min() if b is not None and len(b) > 1 else float("nan")
        return {
            "trades": len(t),
            "win_rate_pct": round(100 * len(wins) / len(t), 1) if t else 0,
            "avg_r": round(sum(x.r_multiple for x in t) / len(t), 2) if t else 0,
            "profit_factor": round(gross_win / gross_loss, 2) if gross_loss > 0 else float("inf"),
            "total_costs_inr": round(sum(x.cost for x in t)),
            "tax_paid_inr": round(self.tax_paid),
            "cagr_after_tax_pct": round(100 * cagr, 2),
            "max_drawdown_pct": round(100 * dd, 2),
            "benchmark_cagr_pct": round(100 * bcagr, 2),
            "benchmark_max_dd_pct": round(100 * bdd, 2),
            "avg_days_held": round(sum(x.days for x in t) / len(t), 1) if t else 0,
        }


def _fy(d: pd.Timestamp) -> int:
    return d.year if d.month >= 4 else d.year - 1


def run(prices: dict[str, pd.DataFrame], bench: pd.DataFrame, cfg: dict,
        sectors: dict[str, str] | None = None, quality_rank: dict[str, float] | None = None) -> Result:
    sectors = sectors or {}
    quality_rank = quality_rank or {}
    ex = cfg["exits"]
    data = {s: indicators.enrich(df, cfg, bench["close"]) for s, df in prices.items()}
    sig = {s: strategy.flags(df, cfg) for s, df in data.items()}
    bench_sma = bench["close"].rolling(cfg["regime"]["sma_days"]).mean()
    dates = sorted(set().union(*[df.index for df in data.values()]))

    cash = float(cfg["capital"]["starting_inr"])
    open_pos: list[Trade] = []
    closed: list[Trade] = []
    pending: list[strategy.Signal] = []
    equity_curve = {}
    fy_gains: dict[int, float] = {}
    tax_paid = 0.0
    last_fy = None

    def mark(d):
        v = cash
        for p in open_pos:
            df = data[p.symbol]
            px = df["close"].loc[:d].iloc[-1]
            v += px * p.qty
        return v

    def close_trade(p: Trade, d, px, reason):
        nonlocal cash
        p.exit_date, p.exit, p.reason = d, float(px), reason
        p.cost += costs.leg_cost(px * p.qty, "sell", cfg)
        cash += px * p.qty - costs.leg_cost(px * p.qty, "sell", cfg)
        fy_gains[_fy(d)] = fy_gains.get(_fy(d), 0.0) + p.pnl
        closed.append(p)

    for d in dates:
        # --- financial-year tax settlement (paid from cash on the first day of the new FY)
        fy = _fy(d)
        if last_fy is not None and fy != last_fy:
            tax = costs.stcg_tax(fy_gains.get(last_fy, 0.0), cfg)
            cash -= tax
            tax_paid += tax
        last_fy = fy

        # --- 1. fills for yesterday's signals
        equity = mark(d)
        for s in pending:
            df = data[s.symbol]
            if d not in df.index:
                continue
            o = df.at[d, "open"]
            if o > s.ref_close * (1 + MAX_GAP_PCT / 100) or o <= s.stop:
                continue
            stop = o - ex["stop_atr_mult"] * s.atr
            target = o + ex["target_r_multiple"] * (o - stop)
            mult = 1.0 if bench["close"].loc[:d].iloc[-1] > (bench_sma.loc[:d].iloc[-1] if not math.isnan(bench_sma.loc[:d].iloc[-1]) else 0) \
                else cfg["regime"]["below_trend_size_multiplier"]
            qty = risk.position_size(equity, o, stop, cfg, mult)
            if qty <= 0:
                continue
            book = [{"sector": p.sector, "qty": p.qty, "entry": p.entry, "stop": p.stop} for p in open_pos]
            ok, _ = risk.can_add(book, sectors.get(s.symbol, ""), qty * (o - stop), equity, cfg)
            buy_cost = costs.leg_cost(o * qty, "buy", cfg)
            if not ok or o * qty + buy_cost > cash:
                continue
            cash -= o * qty + buy_cost
            open_pos.append(Trade(s.symbol, sectors.get(s.symbol, ""), s.setup, d, float(o), qty,
                                  float(stop), float(stop), float(target), cost=buy_cost))
        pending = []

        # --- 2. manage open positions on today's bar
        still = []
        for p in open_pos:
            df = data[p.symbol]
            if d not in df.index:
                still.append(p)
                continue
            bar = df.loc[d]
            if d != p.entry_date:
                p.days += 1
                if bar.open <= p.stop:
                    close_trade(p, d, bar.open, "gap-stop"); continue
                if bar.low <= p.stop:
                    close_trade(p, d, p.stop, "stop" if p.stop <= p.initial_stop else "trail"); continue
                if bar.high >= p.target:
                    close_trade(p, d, max(p.target, bar.open), "target"); continue
                if p.days >= ex["time_stop_days"]:
                    close_trade(p, d, bar.close, "time"); continue
            # trail after +1R (applies from next bar)
            if bar.close >= p.entry + p.r and not math.isnan(bar.trail_ema):
                p.stop = max(p.stop, float(bar.trail_ema))
            still.append(p)
        open_pos = still

        # --- 3. new signals at today's close
        held = {p.symbol for p in open_pos}
        cands = []
        for s, f in sig.items():
            if s in held or d not in f.index:
                continue
            row = f.loc[d]
            setup = "breakout" if row.breakout else ("pullback" if row.pullback else None)
            if not setup:
                continue
            df = data[s]
            i = df.index.get_loc(d)
            if df["close"].iloc[i] < cfg["universe"]["min_price_inr"]:
                continue
            if df["turnover_cr"].iloc[i] < cfg["universe"]["min_avg_turnover_cr"]:
                continue
            x = strategy.make_signal(s, df, i, setup, cfg)
            if x:
                cands.append(x)
        cands.sort(key=lambda x: ((0 if math.isnan(x.rs) else x.rs), quality_rank.get(x.symbol, 0)), reverse=True)
        pending = cands

        equity_curve[d] = mark(d)

    # liquidate at end for reporting
    last = dates[-1]
    for p in open_pos:
        close_trade(p, last, data[p.symbol]["close"].loc[:last].iloc[-1], "end")
    tax = costs.stcg_tax(fy_gains.get(_fy(last), 0.0), cfg)
    tax_paid += tax
    cash -= tax
    equity_curve[last] = cash

    eq = pd.Series(equity_curve).sort_index()
    b = bench["close"].reindex(eq.index).ffill()
    b = b / b.iloc[0] * eq.iloc[0]
    return Result(closed, eq, b, tax_paid)
