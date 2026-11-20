"""SQLite journal: every signal, decision, order and exit. Your audit trail and your tax workpaper."""
import sqlite3
import datetime as dt

SCHEMA = """
CREATE TABLE IF NOT EXISTS signals (
  id INTEGER PRIMARY KEY, scan_date TEXT, symbol TEXT, setup TEXT, ref_close REAL,
  stop REAL, target REAL, qty INTEGER, rs REAL, decision TEXT, note TEXT
);
CREATE TABLE IF NOT EXISTS positions (
  id INTEGER PRIMARY KEY, symbol TEXT UNIQUE, sector TEXT, setup TEXT, entry_date TEXT,
  entry REAL, qty INTEGER, stop REAL, initial_stop REAL, target REAL,
  order_id TEXT, gtt_id TEXT, mode TEXT
);
CREATE TABLE IF NOT EXISTS trades (
  id INTEGER PRIMARY KEY, symbol TEXT, setup TEXT, entry_date TEXT, entry REAL, qty INTEGER,
  initial_stop REAL, exit_date TEXT, exit REAL, reason TEXT, costs REAL, pnl REAL, r_multiple REAL, mode TEXT
);
"""


class Journal:
    def __init__(self, path: str):
        self.db = sqlite3.connect(path)
        self.db.row_factory = sqlite3.Row
        self.db.executescript(SCHEMA)

    def log_signal(self, sig: dict, qty: int, decision: str, note: str = ""):
        self.db.execute(
            "INSERT INTO signals(scan_date,symbol,setup,ref_close,stop,target,qty,rs,decision,note)"
            " VALUES (?,?,?,?,?,?,?,?,?,?)",
            (sig["date"], sig["symbol"], sig["setup"], sig["ref_close"], sig["stop"], sig["target"],
             qty, sig.get("rs"), decision, note),
        )
        self.db.commit()

    def pending_signals(self, scan_date: str) -> list[dict]:
        cur = self.db.execute("SELECT * FROM signals WHERE scan_date=? AND decision='approved'", (scan_date,))
        return [dict(r) for r in cur]

    def open_positions(self) -> list[dict]:
        return [dict(r) for r in self.db.execute("SELECT * FROM positions")]

    def add_position(self, **p):
        cols = ",".join(p)
        self.db.execute(f"INSERT OR REPLACE INTO positions({cols}) VALUES ({','.join('?' * len(p))})",
                        tuple(p.values()))
        self.db.commit()

    def update_stop(self, symbol: str, stop: float, gtt_id: str | None = None):
        self.db.execute("UPDATE positions SET stop=?, gtt_id=COALESCE(?, gtt_id) WHERE symbol=?",
                        (stop, gtt_id, symbol))
        self.db.commit()

    def close_position(self, symbol: str, exit_px: float, reason: str, costs: float):
        p = self.db.execute("SELECT * FROM positions WHERE symbol=?", (symbol,)).fetchone()
        if not p:
            return
        pnl = (exit_px - p["entry"]) * p["qty"] - costs
        r = (p["entry"] - p["initial_stop"]) * p["qty"]
        self.db.execute(
            "INSERT INTO trades(symbol,setup,entry_date,entry,qty,initial_stop,exit_date,exit,reason,costs,pnl,r_multiple,mode)"
            " VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (symbol, p["setup"], p["entry_date"], p["entry"], p["qty"], p["initial_stop"],
             dt.date.today().isoformat(), exit_px, reason, costs, pnl, pnl / r if r else 0, p["mode"]),
        )
        self.db.execute("DELETE FROM positions WHERE symbol=?", (symbol,))
        self.db.commit()

    def trades(self) -> list[dict]:
        return [dict(r) for r in self.db.execute("SELECT * FROM trades ORDER BY exit_date")]
