"""Market-data providers. All return daily OHLCV DataFrames indexed by date.

  KiteData   — Zerodha Kite Connect historical API (needs the paid ₹500/month Connect plan;
               the free Personal plan has orders/GTT but NO market data).
  CsvData    — one CSV per symbol in a folder (date,open,high,low,close,volume). Use this for
               backtests from NSE bhavcopy archives or any vendor export.
  synthetic  — random-walk generator for tests only. Never draw conclusions from it.
"""
import os
import datetime as dt
import numpy as np
import pandas as pd

COLS = ["open", "high", "low", "close", "volume"]


class CsvData:
    def __init__(self, folder: str):
        self.folder = folder

    def daily(self, symbol: str) -> pd.DataFrame:
        path = os.path.join(self.folder, f"{symbol}.csv")
        df = pd.read_csv(path, parse_dates=["date"]).set_index("date").sort_index()
        df.columns = [c.lower() for c in df.columns]
        return df[COLS].astype(float)


class KiteData:
    """Thin wrapper. Instrument tokens are resolved once per day from kite.instruments('NSE')."""

    def __init__(self, kite):
        self.kite = kite
        self._tokens = None

    def _token(self, symbol: str) -> int:
        if self._tokens is None:
            ins = self.kite.instruments("NSE")
            self._tokens = {i["tradingsymbol"]: i["instrument_token"] for i in ins}
        return self._tokens[symbol]

    def daily(self, symbol: str, days: int = 450) -> pd.DataFrame:
        to = dt.date.today()
        frm = to - dt.timedelta(days=days)
        rows = self.kite.historical_data(self._token(symbol), frm, to, "day")
        df = pd.DataFrame(rows).set_index("date")
        df.index = pd.to_datetime(df.index).tz_localize(None)
        return df[COLS].astype(float)


def synthetic(n: int = 900, seed: int = 0, drift: float = 0.0004, vol: float = 0.018,
              start: str = "2022-01-03") -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    idx = pd.bdate_range(start, periods=n)
    r = rng.normal(drift, vol, n)
    close = 100 * np.exp(np.cumsum(r))
    open_ = close * np.exp(rng.normal(0, vol / 3, n))
    high = np.maximum(open_, close) * np.exp(np.abs(rng.normal(0, vol / 2, n)))
    low = np.minimum(open_, close) * np.exp(-np.abs(rng.normal(0, vol / 2, n)))
    volume = rng.lognormal(13, 0.5, n)
    return pd.DataFrame({"open": open_, "high": high, "low": low, "close": close, "volume": volume}, index=idx)
