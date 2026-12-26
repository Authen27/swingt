"""Price data sources. Every instrument is identified by a Yahoo-style ticker in the local store:
  India  RELIANCE.NS, ^NSEI          US  AAPL, ^GSPC          UK  HSBA.L, ^FTSE
  Crypto BTC-USD, ETH-USD            Metals  GC=F (gold), SI=F (silver), HG=F (copper), GOLDBEES.NS
  FX     USDINR=X

Per market you choose the source in config.yaml (`markets.<M>.source`):
  yfinance   free, global, one call for many tickers. Unofficial; occasional gaps. Default.
  bhavcopy   India only. NSE's official daily UDiFF bhavcopy + index close file. Free.
  kite       India only. Zerodha Kite Connect (₹500/month plan for data).
"""
import datetime as dt
import io
import time
import urllib.request
import zipfile
from zoneinfo import ZoneInfo

import pandas as pd

UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                    "(KHTML, like Gecko) Chrome/124.0 Safari/537.36",
      "Accept": "*/*"}
COLS = ["open", "high", "low", "close", "volume"]
NSE_INDEX_NAMES = {"^NSEI": "NIFTY 50", "^NSEBANK": "NIFTY BANK", "^CRSLDX": "NIFTY 500"}


def http_get(url: str, timeout: int = 30, headers: dict | None = None) -> bytes:
    req = urllib.request.Request(url, headers={**UA, **(headers or {})})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def _clean(df: pd.DataFrame) -> pd.DataFrame:
    df = df.rename(columns=str.lower)
    for c in COLS:
        if c not in df:
            df[c] = 0.0
    df = df[COLS].dropna(subset=["close"])
    df["volume"] = df["volume"].fillna(0)
    df.index = pd.to_datetime(df.index).tz_localize(None)
    return df.astype(float)


def blank_close(df: pd.DataFrame):
    """The newest day Yahoo returned with an open, high and low but no close, or None (raw yfinance columns)."""
    gap = df["Close"].isna() & df[["Open", "High", "Low"]].notna().all(axis=1)
    return df.index[gap][-1] if gap.any() else None


MIN_SPLIT = 1.2  # a smaller split or stock dividend can't be told apart from a normal day


def finish_splits(df: pd.DataFrame, splits: pd.Series) -> pd.DataFrame:
    """Yahoo sometimes adjusts for a split or bonus issue only part of the way back, which leaves a false fall in the
    year before it (Trent, 2026). Corrected only when a split is recorded and one day moved by exactly its size."""
    df = df.copy()
    for day, ratio in splits[splits > 0].items():
        if max(ratio, 1 / ratio) < MIN_SPLIT:
            continue
        left = (df["close"] / df["close"].shift(1) * ratio).loc[day - pd.Timedelta(days=365):day]
        gap = left.index[(left - 1).abs() < 0.05]
        if len(gap):
            early = df.index < gap[-1]
            df.loc[early, ["open", "high", "low", "close"]] /= ratio
            df.loc[early, "volume"] *= ratio
    return df


MAX_WICK = 0.10  # a high or low further than this beyond both the open and the close is not believed


def fill_last_close(df: pd.DataFrame, price: float | None, at: dt.datetime | None, tz: str) -> pd.DataFrame:
    """Give the bar without a close the last regular-session price from the same source, if that price was made on
    the bar's own day. After midnight in the exchange's timezone Yahoo blanks the last daily close for some hours
    (seen on NSE funds and London stocks), but still reports the price. Anything else stays blank: never invented."""
    day = blank_close(df)
    if day is None or not price or at is None or at.astimezone(ZoneInfo(tz)).date() != day.date():
        return df
    o, h, l = df.loc[day, ["Open", "High", "Low"]]
    if h > max(o, price) * (1 + MAX_WICK) or l < min(o, price) * (1 - MAX_WICK):
        return df  # a bad tick in an unfinished bar (AZN.L, 21 Dec 2026): wait for Yahoo's corrected one
    df = df.copy()
    df.loc[day, "Close"] = price
    df.loc[day, "High"] = max(df.loc[day, "High"], price)
    df.loc[day, "Low"] = min(df.loc[day, "Low"], price)
    return df


# ------------------------------------------------------------------ yfinance (global)
class YFinanceSource:
    name = "yfinance"

    def _quote_meta(self, ticker: str) -> dict:
        import yfinance as yf
        return yf.Ticker(ticker).get_history_metadata() or {}

    def _with_last_close(self, ticker: str, df: pd.DataFrame) -> pd.DataFrame:
        if blank_close(df) is None:
            return df
        try:
            m = self._quote_meta(ticker)
            at = m["regularMarketTime"]  # epoch seconds, or a Timestamp once yfinance has formatted it
            at = at if isinstance(at, dt.datetime) else dt.datetime.fromtimestamp(at, dt.timezone.utc)
            return fill_last_close(df, m["regularMarketPrice"], at, m["exchangeTimezoneName"])
        except Exception as e:  # the bar stays out and the job reports the gap
            print(f"{ticker}: no close for the last bar ({type(e).__name__})")
            return df

    def fetch(self, tickers: list[str], start: dt.date) -> dict[str, pd.DataFrame]:
        import yfinance as yf
        tickers = sorted(set(tickers))
        out = {}
        for i in range(0, len(tickers), 100):  # batch to stay polite
            chunk = tickers[i:i + 100]
            raw = yf.download(chunk, start=start.isoformat(), group_by="ticker", auto_adjust=False,
                              actions=True, progress=False, threads=True)
            for t in chunk:
                try:
                    df = raw[t] if len(chunk) > 1 else raw
                    if isinstance(df.columns, pd.MultiIndex):
                        df.columns = df.columns.get_level_values(-1)
                    splits = df["Stock Splits"].fillna(0.0) if "Stock Splits" in df else pd.Series(dtype=float)
                    splits.index = pd.to_datetime(splits.index).tz_localize(None)
                    df = finish_splits(_clean(self._with_last_close(t, df)), splits)
                    if t.endswith(".NS"):  # on a market holiday Yahoo repeats the last price, without volume
                        df = df[(df["volume"] > 0) | (df["high"] > df["low"])]
                    if (splits > 0).any():
                        df.attrs["split"] = True
                    if not df.empty:
                        out[t] = df
                except KeyError:
                    continue
        return out


# ------------------------------------------------------------------ NSE bhavcopy (India)
BHAV_URL = "https://nsearchives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_{d:%Y%m%d}_F_0000.csv.zip"
INDEX_URL = "https://nsearchives.nseindia.com/content/indices/ind_close_all_{d:%d%m%Y}.csv"


def parse_bhavcopy(csv_bytes: bytes) -> pd.DataFrame:
    """UDiFF CM bhavcopy -> equity rows (series EQ/BE): symbol,date,open,high,low,close,volume."""
    df = pd.read_csv(io.BytesIO(csv_bytes))
    df.columns = [c.strip() for c in df.columns]
    df = df[df["SctySrs"].astype(str).str.strip().isin(["EQ", "BE"])]
    return pd.DataFrame({
        "symbol": df["TckrSymb"].astype(str).str.strip(),
        "date": pd.to_datetime(df["TradDt"]),
        "open": df["OpnPric"], "high": df["HghPric"], "low": df["LwPric"],
        "close": df["ClsPric"], "volume": df["TtlTradgVol"],
    })


def parse_index_close(csv_bytes: bytes, index_name: str) -> pd.DataFrame:
    df = pd.read_csv(io.BytesIO(csv_bytes))
    df.columns = [c.strip() for c in df.columns]
    row = df[df["Index Name"].str.strip().str.upper() == index_name.upper()]
    if row.empty:
        return pd.DataFrame()
    r = row.iloc[0]
    vol = pd.to_numeric(r.get("Volume", 0), errors="coerce")
    return pd.DataFrame({
        "open": [float(r["Open Index Value"])], "high": [float(r["High Index Value"])],
        "low": [float(r["Low Index Value"])], "close": [float(r["Closing Index Value"])],
        "volume": [0.0 if pd.isna(vol) else float(vol)],
    }, index=[pd.to_datetime(r["Index Date"], dayfirst=True)])


class BhavcopySource:
    name = "bhavcopy"

    def __init__(self, pause_s: float = 0.4):
        self.pause = pause_s

    def fetch(self, tickers: list[str], start: dt.date) -> dict[str, pd.DataFrame]:
        want = {t[:-3] for t in tickers if t.endswith(".NS")}
        indices = {t: NSE_INDEX_NAMES[t] for t in tickers if t in NSE_INDEX_NAMES}
        frames, idx = [], {t: [] for t in indices}
        d = start
        while d <= dt.date.today():
            if d.weekday() < 5:
                try:
                    z = zipfile.ZipFile(io.BytesIO(http_get(BHAV_URL.format(d=d))))
                    b = parse_bhavcopy(z.read(z.namelist()[0]))
                    frames.append(b[b["symbol"].isin(want)])
                    if indices:
                        raw = http_get(INDEX_URL.format(d=d))
                        for t, name in indices.items():
                            idx[t].append(parse_index_close(raw, name))
                except Exception:
                    pass  # holiday / not yet published
                time.sleep(self.pause)
            d += dt.timedelta(days=1)
        out = {}
        if frames:
            for s, g in pd.concat(frames).groupby("symbol"):
                out[f"{s}.NS"] = g.set_index("date")[COLS].astype(float).sort_index()
        for t, parts in idx.items():
            parts = [p for p in parts if not p.empty]
            if parts:
                out[t] = pd.concat(parts).sort_index()
        return out


# ------------------------------------------------------------------ Kite (India)
class KiteSource:
    name = "kite"

    def __init__(self, kite):
        from .data import KiteData
        self.kd = KiteData(kite)

    def fetch(self, tickers: list[str], start: dt.date) -> dict[str, pd.DataFrame]:
        days = (dt.date.today() - start).days + 1
        out = {}
        for t in tickers:
            sym = NSE_INDEX_NAMES.get(t, t[:-3] if t.endswith(".NS") else None)
            if not sym:
                continue
            try:
                out[t] = self.kd.daily(sym, days=days)
                time.sleep(0.35)  # ~3 historical req/s
            except Exception:
                continue
        return out


def make_source(kind: str, cfg: dict):
    if kind == "yfinance":
        return YFinanceSource()
    if kind == "bhavcopy":
        return BhavcopySource()
    if kind == "kite":
        from .cli import kite_client
        return KiteSource(kite_client(cfg))
    raise ValueError(f"unknown source {kind}")
