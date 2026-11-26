import datetime as dt

import pandas as pd

from swingt import live

T0 = dt.datetime(2026, 11, 23, 5, 0, tzinfo=dt.timezone.utc)


def tick(t="TCS.NS", p=100.0, pc=None):
    return live.Tick(t, "IN", p, T0, "test", prev_close=pc)


def test_throttle_writes_first_tick_then_waits():
    th = live.Throttle(min_interval=15, heartbeat=120)
    th.offer(tick(p=100))
    assert [t.ltp for t in th.due(0)] == [100]
    th.offer(tick(p=101))
    assert th.due(5) == []                      # changed, but too soon
    assert [t.ltp for t in th.due(15)] == [101]  # interval passed


def test_throttle_skips_unchanged_until_heartbeat():
    th = live.Throttle(min_interval=15, heartbeat=120)
    th.offer(tick(p=100)); th.due(0)
    th.offer(tick(p=100))
    assert th.due(60) == []
    assert len(th.due(120)) == 1


def test_throttle_keeps_only_latest_pending_tick():
    th = live.Throttle()
    for p in (100, 101, 102):
        th.offer(tick(p=p))
    assert [t.ltp for t in th.due(0)] == [102]


def test_row_prefers_known_prior_close():
    r = live.to_row(tick(p=110, pc=105), {"TCS.NS": 100})
    assert r["prev_close"] == 100 and r["chg_pct"] == 10
    assert live.to_row(tick(p=110, pc=100))["chg_pct"] == 10
    assert live.to_row(tick(p=110))["chg_pct"] is None
    assert r["ts"].startswith("2026-11-23T05:00")


def test_symbol_maps():
    assert live.binance_symbol("BTC-USD") == "BTCUSDT"
    assert live.binance_symbol("AAPL") is None
    assert live.finnhub_symbol("BRK-B") == "BRK.B"
    inst = [{"segment": "NSE_EQ", "trading_symbol": "RELIANCE", "instrument_key": "NSE_EQ|INE002A01018"},
            {"segment": "NSE_FO", "trading_symbol": "RELIANCE", "instrument_key": "NSE_FO|1"}]
    assert live.upstox_keys(["RELIANCE.NS", "^NSEI", "AAPL", "NOPE.NS"], inst) == {
        "NSE_EQ|INE002A01018": "RELIANCE.NS", "NSE_INDEX|Nifty 50": "^NSEI"}


def test_parse_binance():
    msg = {"stream": "btcusdt@miniTicker", "data": {"e": "24hrMiniTicker", "E": 1763874000000, "s": "BTCUSDT",
                                                   "c": "91000.5", "o": "90000", "v": "1200"}}
    t = live.parse_binance(msg, {"BTCUSDT": "BTC-USD"})
    assert (t.ticker, t.ltp, t.prev_close, t.market) == ("BTC-USD", 91000.5, 90000.0, "CRYPTO")
    assert live.parse_binance({"data": {"s": "XYZUSDT", "c": "1"}}, {"BTCUSDT": "BTC-USD"}) is None


def test_parse_finnhub_keeps_last_trade_per_symbol():
    msg = {"type": "trade", "data": [{"s": "AAPL", "p": 190.0, "t": 1763874000000, "v": 5},
                                     {"s": "AAPL", "p": 191.0, "t": 1763874001000, "v": 5},
                                     {"s": "BRK.B", "p": 480.0, "t": 1763874000000, "v": 1}]}
    ticks = {t.ticker: t.ltp for t in live.parse_finnhub(msg, {"AAPL": "AAPL", "BRK.B": "BRK-B"})}
    assert ticks == {"AAPL": 191.0, "BRK-B": 480.0}
    assert live.parse_finnhub({"type": "ping"}, {}) == []


def test_parse_upstox_ltp():
    payload = {"status": "success", "data": {
        "NSE_EQ:RELIANCE": {"instrument_token": "NSE_EQ|INE002A01018", "last_price": 1450.5, "cp": 1440.0, "volume": 1e6},
        "NSE_EQ:OTHER": {"instrument_token": "NSE_EQ|X", "last_price": 1.0}}}
    [t] = live.parse_upstox_ltp(payload, {"NSE_EQ|INE002A01018": "RELIANCE.NS"})
    assert (t.ticker, t.ltp, t.prev_close, t.source) == ("RELIANCE.NS", 1450.5, 1440.0, "upstox")


def test_india_session_hours():
    ist = live.IST
    assert live.india_session_open(dt.datetime(2026, 11, 23, 10, 0, tzinfo=ist))      # Monday
    assert not live.india_session_open(dt.datetime(2026, 11, 23, 9, 0, tzinfo=ist))
    assert not live.india_session_open(dt.datetime(2026, 11, 22, 11, 0, tzinfo=ist))  # Sunday


def test_load_env_sets_missing_names_only(tmp_path, monkeypatch):
    f = tmp_path / ".env"
    f.write_text('# comment\n\nA_ONE=1\nexport A_TWO="two words"\nA_THREE=\'x=y\'\nA_KEEP=from-file\nbroken line\n')
    monkeypatch.delenv("A_ONE", raising=False)
    monkeypatch.delenv("A_TWO", raising=False)
    monkeypatch.delenv("A_THREE", raising=False)
    monkeypatch.setenv("A_KEEP", "from-shell")
    assert live.load_env(f) == ["A_ONE", "A_TWO", "A_THREE"]   # names only, never values
    assert live.os.environ["A_TWO"] == "two words" and live.os.environ["A_THREE"] == "x=y"
    assert live.os.environ["A_KEEP"] == "from-shell"
    assert live.load_env(tmp_path / "missing.env") == []


def test_load_env_skips_empty_values(tmp_path, monkeypatch):
    # An empty KEY= (unfilled template line) must not be reported as loaded.
    f = tmp_path / ".env"
    f.write_text("B_EMPTY=\nB_QUOTED=''\nB_SET=x\n")
    for k in ("B_EMPTY", "B_QUOTED", "B_SET"):
        monkeypatch.delenv(k, raising=False)
    assert live.load_env(f) == ["B_SET"]
    assert "B_EMPTY" not in live.os.environ


def test_upstox_token_prefers_read_only_analytics_token(monkeypatch):
    monkeypatch.delenv("UPSTOX_ANALYTICS_TOKEN", raising=False)
    monkeypatch.delenv("UPSTOX_ACCESS_TOKEN", raising=False)
    assert live.upstox_token() is None
    monkeypatch.setenv("UPSTOX_ACCESS_TOKEN", "daily")
    assert live.upstox_token() == "daily"
    monkeypatch.setenv("UPSTOX_ANALYTICS_TOKEN", "analytics")
    assert live.upstox_token() == "analytics"


def test_pick_tickers_per_feed_with_cap():
    u = pd.DataFrame({"ticker": ["TCS.NS", "INFY.NS", "AAPL", "BTC-USD"], "market": ["IN", "IN", "US", "CRYPTO"]})
    got = live.pick_tickers(u, ["upstox", "binance"], None, cap=2)
    assert got == {"upstox": ["^NSEI", "TCS.NS"], "binance": ["BTC-USD"]}
    assert live.pick_tickers(u, ["upstox"], ["INFY.NS", "AAPL"], cap=10) == {"upstox": ["INFY.NS"]}
