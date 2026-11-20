"""Dashboard analytics on cached EOD data.

Nothing here predicts prices. "Setups forming" lists stocks that are a small move away from a rule the
backtester already tests, and attaches the EMPIRICAL record of that rule on your own data:
how often price was higher N sessions later, median N-day return, sample size — next to the
unconditional base rate for any day. If the setup's hit rate isn't clearly above the base rate,
it isn't an edge.
"""
import numpy as np
import pandas as pd

from . import indicators, strategy


def enrich_all(prices: dict[str, pd.DataFrame], cfg: dict, bench: pd.DataFrame | None) -> dict:
    bclose = bench["close"] if bench is not None else None
    return {s: indicators.enrich(df, cfg, bclose) for s, df in prices.items() if len(df) >= 30}


def prepare(store, cfg: dict, watchlist: pd.DataFrame) -> dict:
    """{market: {"data": {ticker: enriched df}, "bench": df|None}} from the local store."""
    allp = store.all_ohlcv()
    out = {}
    for m, mcfg in cfg["markets"].items():
        tick = watchlist.loc[watchlist["market"] == m, "ticker"].tolist()
        bench = allp.get(mcfg["benchmark"])
        prices = {t: allp[t] for t in tick if t in allp}
        out[m] = {"data": enrich_all(prices, cfg, bench), "bench": bench}
    return out


def snapshot(data: dict[str, pd.DataFrame], sectors: dict[str, str] | None = None,
             market: str = "") -> pd.DataFrame:
    """One row per symbol on its last bar."""
    sectors = sectors or {}
    rows = []
    for s, df in data.items():
        if len(df) < 2:
            continue
        c = df["close"]
        t = df.iloc[-1]
        hi252 = df["high"].iloc[-252:].max()
        lo252 = df["low"].iloc[-252:].min()
        rows.append({
            "symbol": s, "market": market, "sector": sectors.get(s, ""), "date": df.index[-1].date(),
            "close": t.close,
            "chg_1d_pct": (c.iloc[-1] / c.iloc[-2] - 1) * 100 if len(c) > 1 else np.nan,
            "chg_1w_pct": (c.iloc[-1] / c.iloc[-6] - 1) * 100 if len(c) > 5 else np.nan,
            "chg_1m_pct": (c.iloc[-1] / c.iloc[-22] - 1) * 100 if len(c) > 21 else np.nan,
            "vol_x_avg": t.volume / t.vol_avg20 if t.vol_avg20 and t.vol_avg20 > 0 else np.nan,
            "rsi": t.rsi, "above_200dma": bool(t.close > t.sma_trend) if pd.notna(t.sma_trend) else None,
            "above_50ema": bool(t.close > t.ema_slow) if pd.notna(t.ema_slow) else None,
            "pct_from_52w_high": (t.close / hi252 - 1) * 100,
            "new_52w_high": bool(t.high >= hi252), "new_52w_low": bool(t.low <= lo252),
            "rs_vs_nifty_3m_pct": t.rs * 100 if pd.notna(t.rs) else np.nan,
        })
    return pd.DataFrame(rows)


def movers(snap: pd.DataFrame, col: str, n: int) -> tuple[pd.DataFrame, pd.DataFrame]:
    s = snap.dropna(subset=[col])
    return s.nlargest(n, col), s.nsmallest(n, col)


def volume_spikes(snap: pd.DataFrame, mult: float) -> pd.DataFrame:
    v = snap[snap["vol_x_avg"] >= mult].copy()
    v["direction"] = np.where(v["chg_1d_pct"] >= 0, "up on volume", "down on volume")
    return v.sort_values("vol_x_avg", ascending=False)


def breadth(snap: pd.DataFrame) -> dict:
    if snap.empty:
        return {}
    return {
        "advancers": int((snap["chg_1d_pct"] > 0).sum()),
        "decliners": int((snap["chg_1d_pct"] < 0).sum()),
        "pct_above_200dma": round(100 * snap["above_200dma"].fillna(False).mean(), 1),
        "pct_above_50ema": round(100 * snap["above_50ema"].fillna(False).mean(), 1),
        "new_highs": int(snap["new_52w_high"].sum()),
        "new_lows": int(snap["new_52w_low"].sum()),
    }


def regime(bench: pd.DataFrame | None, cfg: dict) -> dict:
    if bench is None or len(bench) < cfg["regime"]["sma_days"]:
        return {"state": "unknown", "close": None, "sma": None}
    sma = bench["close"].rolling(cfg["regime"]["sma_days"]).mean().iloc[-1]
    c = bench["close"].iloc[-1]
    return {"state": "risk-on" if c > sma else "risk-off", "close": float(c), "sma": float(sma),
            "chg_1d_pct": float((c / bench["close"].iloc[-2] - 1) * 100),
            "dist_pct": float((c / sma - 1) * 100)}


# ------------------------------------------------------------------ setups forming
def setups_today(data: dict[str, pd.DataFrame], cfg: dict) -> pd.DataFrame:
    rows = []
    for s, df in data.items():
        f = strategy.flags(df, cfg).iloc[-1]
        setup = "breakout" if f.breakout else ("pullback" if f.pullback else None)
        if setup:
            sig = strategy.make_signal(s, df, len(df) - 1, setup, cfg)
            if sig:
                rows.append({"symbol": s, "setup": setup, "status": "TRIGGERED today",
                             "close": sig.ref_close, "trigger": sig.ref_close, "needs_pct": 0.0,
                             "stop": sig.stop, "target": sig.target})
    return pd.DataFrame(rows)


def setups_near(data: dict[str, pd.DataFrame], cfg: dict) -> pd.DataFrame:
    """Stocks that would trigger with a move of <= near_trigger_pct at tomorrow's close."""
    near = cfg["dashboard"]["near_trigger_pct"]
    p, b = cfg["setups"]["pullback"], cfg["setups"]["breakout"]
    rows = []
    for s, df in data.items():
        if len(df) < b["trend_sma"] + 5:
            continue
        t = df.iloc[-1]
        if pd.isna(t.sma_trend) or t.close <= t.sma_trend:
            continue
        f = strategy.flags(df, cfg).iloc[-1]
        if f.breakout or f.pullback:
            continue
        # breakout: tomorrow's close must exceed the 55-day high (which today's high may raise)
        lvl = max(t.hh, t.high) if pd.notna(t.hh) else np.nan
        if pd.notna(lvl):
            need = (lvl / t.close - 1) * 100
            vol_build = df["volume"].iloc[-5:].mean() / t.vol_avg20 if t.vol_avg20 else np.nan
            if 0 < need <= near:
                rows.append({"symbol": s, "setup": "breakout", "status": "near", "close": t.close,
                             "trigger": round(float(lvl), 2), "needs_pct": round(need, 2),
                             "note": f"needs ≥{b['volume_mult']}× avg volume; 5d vol {vol_build:.1f}× avg"})
        # pullback: RSI dip already in window (counting today) + close > max(20EMA, today's high)
        dipped = (df["rsi"].iloc[-p["rsi_lookback"]:] < p["rsi_dip"]).any()
        if dipped and t.ema_slow > t.sma_trend:
            lvl = max(t.ema_fast, t.high)
            need = (lvl / t.close - 1) * 100
            if 0 < need <= near:
                rows.append({"symbol": s, "setup": "pullback", "status": "near", "close": t.close,
                             "trigger": round(float(lvl), 2), "needs_pct": round(need, 2),
                             "note": f"RSI {t.rsi:.0f}, in uptrend"})
    return pd.DataFrame(rows).sort_values("needs_pct") if rows else pd.DataFrame()


def setup_edge(data: dict[str, pd.DataFrame], cfg: dict, horizon: int) -> pd.DataFrame:
    """Empirical forward returns after each setup fired, pooled across all symbols' history, vs base rate."""
    recs = {"breakout": [], "pullback": [], "any day (base rate)": []}
    for df in data.values():
        if len(df) <= horizon + 5:
            continue
        fwd = (df["close"].shift(-horizon) / df["close"] - 1).iloc[:-horizon]
        f = strategy.flags(df, cfg).iloc[:-horizon]
        recs["any day (base rate)"].append(fwd.dropna())
        for k in ("breakout", "pullback"):
            recs[k].append(fwd[f[k]].dropna())
    rows = []
    for k, parts in recs.items():
        x = pd.concat(parts) if parts else pd.Series(dtype=float)
        rows.append({"Setup": k, "Times seen": int(len(x)),
                     f"% higher after {horizon} sessions": round(100 * (x > 0).mean(), 1) if len(x) else np.nan,
                     f"Median {horizon}-session return %": round(100 * x.median(), 2) if len(x) else np.nan,
                     f"Worst 10% of outcomes %": round(100 * x.quantile(0.1), 2) if len(x) else np.nan})
    return pd.DataFrame(rows)
