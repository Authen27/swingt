"""Live price bridge: broker / exchange feeds -> throttled last-price rows in quotes_live -> Supabase Realtime.

Runs on your own machine (or a free always-on VM), never on Vercel or GitHub Actions:

  python -m swingt.live --feeds binance --dry-run --max-ticks 10     # smoke test, no keys, no writes
  python -m swingt.live --feeds upstox,finnhub,binance               # real run, writes quotes_live
  python -m swingt.live --feeds upstox --dry-run --any-hours --max-ticks 3   # check the Upstox token after hours

Env: worker/.env (uncommitted; see worker/.env.example), or the shell. Shell values win over the file.
  SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   writes to quotes_live (not needed with --dry-run)
  UPSTOX_ANALYTICS_TOKEN                     India (NSE). Read-only Analytics Token from the Upstox Developer
                                             Apps page: valid 1 year, cannot place orders, no static IP needed.
  UPSTOX_ACCESS_TOKEN                        Fallback: a daily OAuth token (expires 03:30 IST).
  FINNHUB_API_KEY                            US trades (free WebSocket)
  Binance (crypto) needs no key.

Tokens are read from the environment and never logged or written anywhere (guardrail 8). Writes are throttled so the
table stays one row per symbol and Realtime messages stay inside the free tier (guardrail 5).
Requires the optional extra: pip install -e "worker[live]".
"""
from __future__ import annotations

import argparse
import contextlib
import dataclasses
import datetime as dt
import gzip
import json
import os
import queue
import sys
import threading
import time
from typing import Callable, Iterable

import pandas as pd

UTC = dt.timezone.utc
IST = dt.timezone(dt.timedelta(hours=5, minutes=30))
HERE = os.path.dirname(__file__)
UNIVERSE = os.path.join(HERE, "universe.csv")

FEED_MARKETS = {"upstox": {"IN"}, "finnhub": {"US"}, "binance": {"CRYPTO"}}
# Index tickers with a live key of their own (Upstox instrument keys).
UPSTOX_INDEX = {"^NSEI": "NSE_INDEX|Nifty 50", "^NSEBANK": "NSE_INDEX|Nifty Bank"}
UPSTOX_INSTRUMENTS = "https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz"
UPSTOX_LTP = "https://api.upstox.com/v3/market-quote/ltp"


@dataclasses.dataclass(frozen=True)
class Tick:
    ticker: str
    market: str
    ltp: float
    ts: dt.datetime
    source: str
    prev_close: float | None = None
    volume: float | None = None


def to_row(t: Tick, prev_close: dict[str, float] | None = None) -> dict:
    """quotes_live row. A known prior close (from prices_daily) beats the feed's own reference price."""
    pc = (prev_close or {}).get(t.ticker) or t.prev_close
    chg = round((t.ltp / pc - 1) * 100, 4) if pc else None
    return {"ticker": t.ticker, "market": t.market, "ltp": t.ltp, "prev_close": pc, "chg_pct": chg,
            "volume": t.volume, "source": t.source, "ts": t.ts.astimezone(UTC).isoformat(),
            "updated_at": dt.datetime.now(UTC).isoformat()}


class Throttle:
    """Keeps the latest tick per symbol and releases it when it is worth a write:
    first sight; a changed price at least `min_interval` s after the last write; or a heartbeat
    every `heartbeat` s so the web can tell a quiet symbol from a dead feed."""

    def __init__(self, min_interval: float = 30, heartbeat: float = 120):
        self.min_interval, self.heartbeat = min_interval, heartbeat
        self.pending: dict[str, Tick] = {}
        self.written: dict[str, tuple[float, float]] = {}  # ticker -> (ltp, monotonic time)

    def offer(self, t: Tick) -> None:
        self.pending[t.ticker] = t

    def due(self, now: float) -> list[Tick]:
        out = []
        for k, t in list(self.pending.items()):
            last = self.written.get(k)
            if last is None or now - last[1] >= self.heartbeat or (t.ltp != last[0] and now - last[1] >= self.min_interval):
                out.append(t)
                self.written[k] = (t.ltp, now)
                del self.pending[k]
        return out


# ---------------------------------------------------------------- symbol maps (pure)
def binance_symbol(ticker: str) -> str | None:
    return ticker[:-4] + "USDT" if ticker.endswith("-USD") else None


def finnhub_symbol(ticker: str) -> str:
    return ticker.replace("-", ".")  # BRK-B -> BRK.B


def upstox_keys(tickers: Iterable[str], instruments: list[dict]) -> dict[str, str]:
    """{instrument_key: ticker} for NSE equities/ETFs (RELIANCE.NS -> NSE_EQ|INE002A01018) and known indices."""
    by_symbol = {i.get("trading_symbol"): i["instrument_key"] for i in instruments
                 if i.get("segment") == "NSE_EQ" and i.get("instrument_key")}
    out = {}
    for t in tickers:
        if t in UPSTOX_INDEX:
            out[UPSTOX_INDEX[t]] = t
        elif t.endswith(".NS") and t[:-3] in by_symbol:
            out[by_symbol[t[:-3]]] = t
    return out


# ---------------------------------------------------------------- message parsers (pure)
def _ms(v) -> dt.datetime:
    return dt.datetime.fromtimestamp(int(v) / 1000, UTC)


def parse_binance(msg: dict, by_symbol: dict[str, str]) -> Tick | None:
    """Combined-stream 24h mini ticker: {"stream": ..., "data": {"s": "BTCUSDT", "c": "...", "o": "...", "v": "...", "E": ms}}."""
    d = msg.get("data", msg)
    t = by_symbol.get(str(d.get("s", "")).upper())
    if not t or d.get("c") is None:
        return None
    return Tick(t, "CRYPTO", float(d["c"]), _ms(d.get("E", time.time() * 1000)), "binance",
                prev_close=float(d["o"]) if d.get("o") else None, volume=float(d["v"]) if d.get("v") else None)


def parse_finnhub(msg: dict, by_symbol: dict[str, str]) -> list[Tick]:
    """{"type": "trade", "data": [{"s": "AAPL", "p": 1.0, "t": ms, "v": 10}, ...]} -> last trade per symbol."""
    if msg.get("type") != "trade":
        return []
    last: dict[str, Tick] = {}
    for d in msg.get("data") or []:
        t = by_symbol.get(d.get("s", ""))
        if t and d.get("p"):
            last[t] = Tick(t, "US", float(d["p"]), _ms(d["t"]), "finnhub", volume=None)
    return list(last.values())


def parse_upstox_ltp(payload: dict, key_to_ticker: dict[str, str], market: str = "IN") -> list[Tick]:
    """v3 LTP: {"data": {"NSE_EQ:RELIANCE": {"instrument_token": "NSE_EQ|INE...", "last_price": .., "cp": .., "volume": ..}}}."""
    out, now = [], dt.datetime.now(UTC)
    for v in (payload.get("data") or {}).values():
        t = key_to_ticker.get(v.get("instrument_token", ""))
        if t and v.get("last_price"):
            out.append(Tick(t, market, float(v["last_price"]), now, "upstox",
                            prev_close=float(v["cp"]) if v.get("cp") else None,
                            volume=float(v["volume"]) if v.get("volume") else None))
    return out


def india_session_open(now: dt.datetime | None = None) -> bool:
    n = (now or dt.datetime.now(UTC)).astimezone(IST)
    mins = n.hour * 60 + n.minute
    return n.weekday() < 5 and 9 * 60 + 15 <= mins <= 15 * 60 + 30


# ---------------------------------------------------------------- feeds (network; each runs in a thread)
Emit = Callable[[Tick], None]


def _backoff(stop: threading.Event, attempt: int) -> None:
    stop.wait(min(60, 2 ** attempt))


def binance_feed(tickers: list[str], emit: Emit, stop: threading.Event, log=print) -> None:
    from websockets.sync.client import connect
    by_symbol = {s: t for t in tickers if (s := binance_symbol(t))}
    if not by_symbol:
        return
    url = "wss://stream.binance.com:9443/stream?streams=" + "/".join(f"{s.lower()}@miniTicker" for s in by_symbol)
    attempt = 0
    while not stop.is_set():
        try:
            with connect(url, open_timeout=15) as ws:
                attempt = 0
                log(f"binance: subscribed {len(by_symbol)} symbols")
                while not stop.is_set():
                    try:
                        raw = ws.recv(timeout=30)
                    except TimeoutError:
                        continue
                    if (tk := parse_binance(json.loads(raw), by_symbol)):
                        emit(tk)
        except Exception as e:  # reconnect on any network error
            attempt += 1
            log(f"binance: {e!r}; reconnecting")
            _backoff(stop, attempt)


def finnhub_feed(tickers: list[str], emit: Emit, stop: threading.Event, log=print) -> None:
    from websockets.sync.client import connect
    key = os.environ.get("FINNHUB_API_KEY")
    if not key:
        log("finnhub: FINNHUB_API_KEY not set; US feed off")
        return
    by_symbol = {finnhub_symbol(t): t for t in tickers if not t.startswith("^")}
    attempt = 0
    while not stop.is_set():
        try:
            with connect(f"wss://ws.finnhub.io?token={key}", open_timeout=15) as ws:
                attempt = 0
                for s in by_symbol:
                    ws.send(json.dumps({"type": "subscribe", "symbol": s}))
                log(f"finnhub: subscribed {len(by_symbol)} symbols")
                while not stop.is_set():
                    try:
                        raw = ws.recv(timeout=30)
                    except TimeoutError:
                        continue
                    for tk in parse_finnhub(json.loads(raw), by_symbol):
                        emit(tk)
        except Exception as e:
            attempt += 1
            log(f"finnhub: {type(e).__name__}; reconnecting")  # never print the URL: it carries the key
            _backoff(stop, attempt)


def load_env(path) -> list[str]:
    """Load KEY=VALUE lines into os.environ without overriding what the shell already set.
    Returns the names loaded (never the values, which may be secrets)."""
    try:
        text = open(path, encoding="utf-8").read()
    except FileNotFoundError:
        return []
    loaded = []
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.removeprefix("export ").split("=", 1)
        k, v = k.strip(), v.strip()
        if len(v) >= 2 and v[0] == v[-1] and v[0] in "'\"":
            v = v[1:-1]
        if k and v and k not in os.environ:  # empty KEY= lines are unfilled, not loaded
            os.environ[k] = v
            loaded.append(k)
    return loaded


def upstox_token() -> str | None:
    """The read-only Analytics Token if set, else a daily OAuth access token."""
    return os.environ.get("UPSTOX_ANALYTICS_TOKEN") or os.environ.get("UPSTOX_ACCESS_TOKEN") or None


def upstox_feed(tickers: list[str], emit: Emit, stop: threading.Event, log=print, interval: float = 5,
                any_hours: bool = False) -> None:
    """Polls the v3 LTP endpoint (JSON, up to 500 keys per call) during NSE hours, or always with any_hours.
    The throttle decides what is written."""
    import httpx
    token = upstox_token()
    if not token:
        log("upstox: UPSTOX_ANALYTICS_TOKEN not set; India feed off")
        return
    with httpx.Client(timeout=20) as http:
        r = http.get(UPSTOX_INSTRUMENTS)
        r.raise_for_status()
        keys = upstox_keys(tickers, json.loads(gzip.decompress(r.content)))
        log(f"upstox: mapped {len(keys)}/{len(tickers)} symbols")
        headers = {"Authorization": f"Bearer {token}", "Accept": "application/json"}
        batches = [list(keys)[i:i + 500] for i in range(0, len(keys), 500)]
        attempt = 0
        while not stop.is_set():
            if not any_hours and not india_session_open():
                stop.wait(60)
                continue
            try:
                for b in batches:
                    resp = http.get(UPSTOX_LTP, params={"instrument_key": ",".join(b)}, headers=headers)
                    if resp.status_code in (401, 403):
                        log(f"upstox: HTTP {resp.status_code}, token invalid, expired or revoked; "
                            "generate a new one on the Upstox Developer Apps page and restart the bridge")
                        return
                    resp.raise_for_status()
                    for tk in parse_upstox_ltp(resp.json(), keys):
                        emit(tk)
                attempt = 0
                stop.wait(interval)
            except Exception as e:
                attempt += 1
                log(f"upstox: {type(e).__name__}; retrying")
                _backoff(stop, attempt)


FEEDS = {"upstox": upstox_feed, "finnhub": finnhub_feed, "binance": binance_feed}


# ---------------------------------------------------------------- wiring
def pick_tickers(universe: pd.DataFrame, feeds: list[str], explicit: list[str] | None, cap: int) -> dict[str, list[str]]:
    """Tickers per feed: explicit list or the universe for that feed's markets, plus Nifty for Upstox. Capped per feed."""
    out = {}
    for f in feeds:
        mk = FEED_MARKETS[f]
        rows = universe[universe["market"].isin(mk)]["ticker"].tolist()
        if explicit:
            rows = [t for t in explicit if t in set(rows) or (f == "upstox" and t in UPSTOX_INDEX)]
        elif f == "upstox":
            rows = ["^NSEI", *rows]
        out[f] = rows[:cap]
    return out


def _news_loop(minutes: float, stop: threading.Event, log, any_hours: bool = False) -> None:
    """Run the news job on a timer while the market is open, so prices are stamped near publication (18.1)."""
    from . import jobs
    while not stop.is_set():
        if any_hours or india_session_open():
            try:
                jobs.main(["news"])
                jobs.main(["news_measure"])
                jobs.main(["news_score"])
                jobs.main(["news_analyst"])
            except Exception as e:  # a failed fetch must not stop the price feeds
                log(f"news: {type(e).__name__}")
        stop.wait(minutes * 60)


def run(argv=None) -> int:
    ap = argparse.ArgumentParser(prog="swingt.live", description="Live price bridge -> quotes_live")
    ap.add_argument("--feeds", default="upstox,finnhub,binance")
    ap.add_argument("--tickers", help="comma-separated tickers (default: the universe for each feed)")
    ap.add_argument("--max-symbols", type=int, default=60, help="cap per feed")
    ap.add_argument("--min-interval", type=float, default=30, help="seconds between writes of a changed price")
    ap.add_argument("--heartbeat", type=float, default=120, help="seconds between writes of an unchanged price")
    ap.add_argument("--dry-run", action="store_true", help="print rows instead of writing")
    ap.add_argument("--max-ticks", type=int, default=0, help="stop after this many written rows (0 = run until Ctrl+C)")
    ap.add_argument("--any-hours", action="store_true", help="poll Upstox outside NSE hours (to check the token)")
    ap.add_argument("--news-every", type=float, default=0,
                    help="also fetch and link news every N minutes in market hours (plan 18.1; 0 = off)")
    ap.add_argument("--fno-every", type=float, default=5,
                    help="with the Upstox feed, refresh futures and options prices every N minutes (plan 19.2; 0 = off)")
    ap.add_argument("--env-file", default=os.path.join(os.path.dirname(__file__), "..", ".env"),
                    help="KEY=VALUE file loaded first; shell values win (default: worker/.env)")
    a = ap.parse_args(argv)
    names = load_env(a.env_file)
    if names:
        print(f"loaded from {os.path.basename(a.env_file)}: {', '.join(sorted(names))}", flush=True)

    feeds = [f.strip() for f in a.feeds.split(",") if f.strip()]
    if bad := [f for f in feeds if f not in FEEDS]:
        ap.error(f"unknown feed(s): {bad}; choose from {list(FEEDS)}")
    explicit = [t.strip() for t in a.tickers.split(",")] if a.tickers else None
    per_feed = pick_tickers(pd.read_csv(UNIVERSE), feeds, explicit, a.max_symbols)

    db, prev_close = None, {}
    if not a.dry_run:
        from .cloud import CloudDB
        db = CloudDB()
        prev_close = {r["ticker"]: r["close"] for r in db.select("v_snapshots", {"select": "ticker,close"}) if r.get("close")}

    q: queue.Queue[Tick] = queue.Queue(maxsize=10_000)
    stop = threading.Event()
    log = lambda m: print(f"{dt.datetime.now(IST):%H:%M:%S} {m}", flush=True)  # noqa: E731

    def emit(t: Tick) -> None:
        try:
            q.put_nowait(t)
        except queue.Full:
            pass  # the throttle only needs the latest price; dropping is safe

    extra = {"upstox": {"any_hours": a.any_hours}}
    threads = [threading.Thread(target=FEEDS[f], args=(per_feed[f], emit, stop, log), kwargs=extra.get(f, {}),
                                daemon=True, name=f) for f in feeds]
    for th in threads:
        th.start()
    if a.news_every > 0 and not a.dry_run:
        threading.Thread(target=_news_loop, args=(a.news_every, stop, log, a.any_hours), daemon=True, name="news").start()
    if a.fno_every > 0 and "upstox" in feeds and not a.dry_run:
        from . import fno
        threading.Thread(target=fno.loop, args=(a.fno_every, stop, log, a.any_hours), daemon=True, name="fno").start()

    throttle, written = Throttle(a.min_interval, a.heartbeat), 0
    # The session shows as one job_runs row on the System page; a crash marks it failed.
    session = db.job_run("live_bridge") if db else contextlib.nullcontext({})
    try:
        with session as detail:
            detail["feeds"] = ",".join(feeds)
            written = _loop(threads, q, throttle, prev_close, db, log, a.max_ticks, detail)
    except KeyboardInterrupt:
        pass
    finally:
        stop.set()
    log(f"stopped after {written} rows")
    return 0


def _loop(threads, q, throttle: Throttle, prev_close, db, log, max_ticks: int, detail: dict) -> int:
    written = 0
    try:
        while any(th.is_alive() for th in threads):
            deadline = time.monotonic() + 1
            while (left := deadline - time.monotonic()) > 0:
                try:
                    throttle.offer(q.get(timeout=left))
                except queue.Empty:
                    break
            rows = [to_row(t, prev_close) for t in throttle.due(time.monotonic())]
            if rows:
                if db:
                    db.upsert("quotes_live", rows, on_conflict="ticker")
                else:
                    for r in rows:
                        chg = "" if r["chg_pct"] is None else "%+.2f%%" % r["chg_pct"]
                        log(f"{r['source']:8} {r['ticker']:14} {r['ltp']:>12} {chg}")
                written += len(rows)
                detail["rows"] = written
                if max_ticks and written >= max_ticks:
                    break
    except KeyboardInterrupt:  # Ctrl+C ends the session cleanly (job row = ok)
        pass
    return written


if __name__ == "__main__":
    sys.exit(run())
