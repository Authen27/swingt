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


# ------------------------------------------------------------------ yfinance (global)
class YFinanceSource:
    name = "yfinance"

    def fetch(self, tickers: list[str], start: dt.date) -> dict[str, pd.DataFrame]:
        import yfinance as yf
        tickers = sorted(set(tickers))
        out = {}
        for i in range(0, len(tickers), 100):  # batch to stay polite
            chunk = tickers[i:i + 100]
            raw = yf.download(chunk, start=start.isoformat(), group_by="ticker", auto_adjust=False,
                              progress=False, threads=True)
            for t in chunk:
                try:
                    df = raw[t] if len(chunk) > 1 else raw
                    if isinstance(df.columns, pd.MultiIndex):
                        df.columns = df.columns.get_level_values(-1)
                    df = _clean(df)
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
