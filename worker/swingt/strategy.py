"""Entry setups and exit levels. Evaluated on the LAST COMPLETED daily bar only (no lookahead).

Two long-only setups:
  pullback  — uptrend (close > 200SMA, 50EMA > 200SMA), RSI dipped below threshold recently,
              today's close reclaims the 20EMA and closes above yesterday's high.
  breakout  — close above prior 55-day high on >= 1.5x average volume, above 200SMA.
Entry is the NEXT session (limit near prior close / next open). Stop = entry − k·ATR.
"""
from dataclasses import dataclass, asdict
import math
import pandas as pd


@dataclass
class Signal:
    symbol: str
    date: pd.Timestamp
    setup: str
    ref_close: float
    stop: float
    target: float
    atr: float
    rs: float

    @property
    def risk_per_share(self) -> float:
        return self.ref_close - self.stop

    def to_dict(self):
        d = asdict(self)
        d["date"] = str(self.date.date())
        return d


def _ok(x) -> bool:
    return x is not None and not (isinstance(x, float) and math.isnan(x))


def pullback(df: pd.DataFrame, cfg: dict) -> bool:
    p = cfg["setups"]["pullback"]
    if len(df) < p["trend_sma"] + 5:
        return False
    t, y = df.iloc[-1], df.iloc[-2]
    if not all(_ok(v) for v in (t.sma_trend, t.ema_slow, t.ema_fast, t.rsi)):
        return False
    uptrend = t.close > t.sma_trend and t.ema_slow > t.sma_trend
    dipped = (df["rsi"].iloc[-p["rsi_lookback"] - 1:-1] < p["rsi_dip"]).any()
    reclaim = t.close > t.ema_fast and t.close > y.high
    return bool(uptrend and dipped and reclaim)


def breakout(df: pd.DataFrame, cfg: dict) -> bool:
    b = cfg["setups"]["breakout"]
    if len(df) < max(b["lookback_high"], b["trend_sma"]) + 5:
        return False
    t = df.iloc[-1]
    if not all(_ok(v) for v in (t.hh, t.sma_trend, t.vol_avg20)):
        return False
    return bool(
        t.close > t.hh
        and t.volume >= b["volume_mult"] * t.vol_avg20
        and t.close > t.sma_trend
    )


def flags(df: pd.DataFrame, cfg: dict) -> pd.DataFrame:
    """Vectorised version of the setups for every bar (causal: uses only data up to each bar)."""
    p, b = cfg["setups"]["pullback"], cfg["setups"]["breakout"]
    dipped = (df["rsi"] < p["rsi_dip"]).shift(1).rolling(p["rsi_lookback"]).max().fillna(0).astype(bool)
    pb = (
        (df["close"] > df["sma_trend"]) & (df["ema_slow"] > df["sma_trend"]) & dipped
        & (df["close"] > df["ema_fast"]) & (df["close"] > df["high"].shift(1))
    )
    bo = (
        (df["close"] > df["hh"]) & (df["volume"] >= b["volume_mult"] * df["vol_avg20"])
        & (df["close"] > df["sma_trend"])
    )
    out = pd.DataFrame(index=df.index)
    out["pullback"] = pb.fillna(False) & p["enabled"]
    out["breakout"] = bo.fillna(False) & b["enabled"]
    return out


def make_signal(symbol: str, df: pd.DataFrame, i: int, setup: str, cfg: dict) -> Signal | None:
    t = df.iloc[i]
    if not _ok(t.atr) or t.atr <= 0:
        return None
    ex = cfg["exits"]
    stop = t.close - ex["stop_atr_mult"] * t.atr
    target = t.close + ex["target_r_multiple"] * (t.close - stop)
    return Signal(symbol, df.index[i], setup, float(t.close), round(float(stop), 2),
                  round(float(target), 2), float(t.atr), float(t.rs) if _ok(t.rs) else float("nan"))


def evaluate(symbol: str, df: pd.DataFrame, cfg: dict) -> Signal | None:
    """df must already be enriched. Returns a Signal for the last bar or None."""
    setup = None
    if cfg["setups"]["breakout"]["enabled"] and breakout(df, cfg):
        setup = "breakout"
    elif cfg["setups"]["pullback"]["enabled"] and pullback(df, cfg):
        setup = "pullback"
    if setup is None:
        return None
    return make_signal(symbol, df, len(df) - 1, setup, cfg)


def regime_multiplier(bench: pd.DataFrame, cfg: dict) -> float:
    """1.0 when benchmark is above its trend SMA, else configured multiplier (default 0 = no new longs)."""
    n = cfg["regime"]["sma_days"]
    if len(bench) < n:
        return 1.0
    above = bench["close"].iloc[-1] > bench["close"].rolling(n).mean().iloc[-1]
    return 1.0 if above else cfg["regime"]["below_trend_size_multiplier"]
