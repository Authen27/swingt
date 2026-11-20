"""Local SQLite cache. `refresh` writes here once a day; the dashboard only reads, so it opens instantly."""
import sqlite3
import datetime as dt
import pandas as pd

SCHEMA = """
CREATE TABLE IF NOT EXISTS ohlcv (
  symbol TEXT, date TEXT, open REAL, high REAL, low REAL, close REAL, volume REAL,
  PRIMARY KEY (symbol, date)
);
CREATE TABLE IF NOT EXISTS mf_scheme (
  code INTEGER PRIMARY KEY, name TEXT, amc TEXT, category TEXT, structure TEXT,
  isin TEXT, matched INTEGER DEFAULT 0, backfilled INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS mf_nav (code INTEGER, date TEXT, nav REAL, PRIMARY KEY (code, date));
CREATE TABLE IF NOT EXISTS nfo (
  scheme_id INTEGER PRIMARY KEY, amc TEXT, name TEXT, seen_first TEXT, seen_last TEXT, matched INTEGER
);
CREATE TABLE IF NOT EXISTS refresh_log (ts TEXT, kind TEXT, status TEXT, detail TEXT);
"""


class Store:
    def __init__(self, path: str):
        self.path = path
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.db.executescript(SCHEMA)

    # ---------- stocks
    def upsert_ohlcv(self, symbol: str, df: pd.DataFrame):
        if df is None or df.empty:
            return 0
        rows = [(symbol, d.strftime("%Y-%m-%d"), float(r.open), float(r.high), float(r.low),
                 float(r.close), float(r.volume)) for d, r in df.iterrows()]
        self.db.executemany("INSERT OR REPLACE INTO ohlcv VALUES (?,?,?,?,?,?,?)", rows)
        self.db.commit()
        return len(rows)

    def ohlcv(self, symbol: str) -> pd.DataFrame:
        df = pd.read_sql("SELECT date,open,high,low,close,volume FROM ohlcv WHERE symbol=? ORDER BY date",
                         self.db, params=(symbol,), parse_dates=["date"])
        return df.set_index("date")

    def all_ohlcv(self) -> dict[str, pd.DataFrame]:
        df = pd.read_sql("SELECT * FROM ohlcv ORDER BY symbol,date", self.db, parse_dates=["date"])
        return {s: g.drop(columns="symbol").set_index("date") for s, g in df.groupby("symbol")}

    def last_date(self, symbol: str | None = None):
        q = "SELECT MAX(date) FROM ohlcv" + (" WHERE symbol=?" if symbol else "")
        v = self.db.execute(q, (symbol,) if symbol else ()).fetchone()[0]
        return pd.Timestamp(v) if v else None

    # ---------- mutual funds
    def upsert_schemes(self, rows: list[dict]):
        self.db.executemany(
            "INSERT INTO mf_scheme(code,name,amc,category,structure,isin) VALUES (:code,:name,:amc,:category,:structure,:isin)"
            " ON CONFLICT(code) DO UPDATE SET name=excluded.name, amc=excluded.amc, category=excluded.category,"
            " structure=excluded.structure", rows)
        self.db.commit()

    def set_matched(self, codes: set[int]):
        self.db.execute("UPDATE mf_scheme SET matched=0")
        self.db.executemany("UPDATE mf_scheme SET matched=1 WHERE code=?", [(c,) for c in codes])
        self.db.commit()

    def upsert_navs(self, rows: list[tuple]):
        self.db.executemany("INSERT OR REPLACE INTO mf_nav VALUES (?,?,?)", rows)
        self.db.commit()

    def schemes(self, matched_only=False) -> pd.DataFrame:
        q = "SELECT * FROM mf_scheme" + (" WHERE matched=1" if matched_only else "")
        return pd.read_sql(q, self.db)

    def nav_history(self, codes: list[int]) -> pd.DataFrame:
        if not codes:
            return pd.DataFrame(columns=["code", "date", "nav"])
        q = f"SELECT * FROM mf_nav WHERE code IN ({','.join('?' * len(codes))}) ORDER BY date"
        return pd.read_sql(q, self.db, params=codes, parse_dates=["date"])

    def mark_backfilled(self, code: int):
        self.db.execute("UPDATE mf_scheme SET backfilled=1 WHERE code=?", (code,))
        self.db.commit()

    def upsert_nfos(self, rows: list[dict]):
        today = dt.date.today().isoformat()
        for r in rows:
            self.db.execute(
                "INSERT INTO nfo(scheme_id,amc,name,seen_first,seen_last,matched) VALUES (?,?,?,?,?,?)"
                " ON CONFLICT(scheme_id) DO UPDATE SET seen_last=excluded.seen_last, matched=excluded.matched",
                (r["scheme_id"], r["amc"], r["name"], today, today, int(r.get("matched", 0))))
        self.db.commit()

    def open_nfos(self) -> pd.DataFrame:
        last = self.db.execute("SELECT MAX(seen_last) FROM nfo").fetchone()[0]
        return pd.read_sql("SELECT * FROM nfo WHERE seen_last=? ORDER BY matched DESC, amc", self.db, params=(last,))

    # ---------- log
    def log(self, kind: str, status: str, detail: str = ""):
        self.db.execute("INSERT INTO refresh_log VALUES (?,?,?,?)",
                        (dt.datetime.now().isoformat(timespec="seconds"), kind, status, detail[:500]))
        self.db.commit()

    def last_refresh(self) -> pd.DataFrame:
        return pd.read_sql("SELECT kind, MAX(ts) AS last_ok FROM refresh_log WHERE status='ok' GROUP BY kind", self.db)
