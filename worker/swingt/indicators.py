"""Technical indicators on daily OHLCV DataFrames (columns: open, high, low, close, volume)."""
import numpy as np
import pandas as pd


def sma(s: pd.Series, n: int) -> pd.Series:
    return s.rolling(n, min_periods=n).mean()


def ema(s: pd.Series, n: int) -> pd.Series:
    return s.ewm(span=n, adjust=False, min_periods=n).mean()


def rsi(close: pd.Series, n: int = 14) -> pd.Series:
    """Wilder's RSI."""
    delta = close.diff()
    gain = delta.clip(lower=0).ewm(alpha=1 / n, adjust=False, min_periods=n).mean()
    loss = (-delta.clip(upper=0)).ewm(alpha=1 / n, adjust=False, min_periods=n).mean()
    rs = gain / loss.replace(0, np.nan)
    out = 100 - 100 / (1 + rs)
    return out.fillna(100.0).where(loss.notna())


def atr(df: pd.DataFrame, n: int = 14) -> pd.Series:
    prev_close = df["close"].shift(1)
    tr = pd.concat(
        [df["high"] - df["low"], (df["high"] - prev_close).abs(), (df["low"] - prev_close).abs()],
        axis=1,
    ).max(axis=1)
    return tr.ewm(alpha=1 / n, adjust=False, min_periods=n).mean()


def relative_strength(close: pd.Series, bench_close: pd.Series, n: int = 63) -> pd.Series:
    """n-day return of stock minus n-day return of benchmark (≈ one quarter by default)."""
    b = bench_close.reindex(close.index).ffill()
    return close.pct_change(n) - b.pct_change(n)


def enrich(df: pd.DataFrame, cfg: dict, bench_close: pd.Series | None = None) -> pd.DataFrame:
    """Add every column the setups and exits need."""
    s = cfg["setups"]
    out = df.copy()
    out["sma_trend"] = sma(out["close"], s["pullback"]["trend_sma"])
    out["ema_fast"] = ema(out["close"], s["pullback"]["fast_ema"])
    out["ema_slow"] = ema(out["close"], s["pullback"]["slow_ema"])
    out["rsi"] = rsi(out["close"], s["pullback"]["rsi_period"])
    out["atr"] = atr(out, cfg["exits"]["atr_period"])
    out["trail_ema"] = ema(out["close"], cfg["exits"]["trail_ema"])
    out["hh"] = out["high"].rolling(s["breakout"]["lookback_high"]).max().shift(1)
    out["vol_avg20"] = out["volume"].rolling(20).mean()
    out["turnover_cr"] = (out["close"] * out["volume"]).rolling(20).mean() / 1e7
    if bench_close is not None:
        out["rs"] = relative_strength(out["close"], bench_close)
    else:
        out["rs"] = np.nan
    return out
