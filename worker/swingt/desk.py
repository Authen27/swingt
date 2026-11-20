"""The Desk: a rules engine that writes the daily brief.

It plays the role of a disciplined professional: it states what the rules permit, what they forbid,
and what is out of tolerance. It has no opinions, no forecasts and no adjectives. Every line traces to
a rule in config.yaml (`policy`, `setups`, `exits`, `regime`) so you can audit why it said it.

Severity levels:
  ACTION  something is out of tolerance and the rule says do X
  BLOCK   the rule forbids an action you might be tempted to take
  WATCH   inside tolerance, but close to a limit or a trigger
  OK      in tolerance; nothing to do
"""
from dataclasses import dataclass
import datetime as dt
import numpy as np
import pandas as pd

from . import analytics, risk


@dataclass
class Line:
    severity: str
    section: str
    text: str
    rule: str


STANDING_ORDERS = [
    "Trade only what appears in this brief. Anything else is not a trade, it is an impulse.",
    "Decide in the evening on closed bars. Never act on an intraday move.",
    "Size comes from the stop distance, never from conviction.",
    "Stops move up or stay. They never move down.",
    "No averaging down. A losing position gets no new money.",
    "No derivatives, no margin, no leverage in any market.",
    "A missed trade costs nothing. A broken rule costs the system.",
]


def fx_rate(store, cfg, ccy: str) -> float:
    if ccy == cfg.get("base_currency", "INR"):
        return 1.0
    t = cfg.get("fx", {}).get(ccy)
    if not t:
        return np.nan
    df = store.ohlcv(t)
    return float(df["close"].iloc[-1]) if not df.empty else np.nan


def value_holdings(store, cfg, holdings: pd.DataFrame) -> pd.DataFrame:
    h = holdings.copy()
    px, rate = [], []
    for _, r in h.iterrows():
        if r["ticker"] == "CASH":
            px.append(float(r["avg_cost"]))
        else:
            df = store.ohlcv(r["ticker"])
            px.append(float(df["close"].iloc[-1]) if not df.empty else np.nan)
        rate.append(fx_rate(store, cfg, r["currency"]))
    h["last_price"] = px
    h["fx_to_inr"] = rate
    h["value_inr"] = h["qty"] * h["last_price"] * h["fx_to_inr"]
    h["pnl_pct"] = np.where(h["avg_cost"] > 0, (h["last_price"] / h["avg_cost"] - 1) * 100, np.nan)
    return h


def allocation(h: pd.DataFrame, cfg: dict) -> pd.DataFrame:
    t = cfg["policy"]["targets_pct"]
    total = h["value_inr"].sum()
    cur = h.groupby("sleeve")["value_inr"].sum()
    rows = []
    for sleeve, tgt in t.items():
        v = float(cur.get(sleeve, 0.0))
        w = 100 * v / total if total > 0 else 0.0
        rows.append({"sleeve": sleeve, "value_inr": v, "weight_pct": w, "target_pct": tgt,
                     "drift_pts": w - tgt, "to_target_inr": (tgt / 100 * total - v) if total > 0 else 0.0})
    return pd.DataFrame(rows)


def circuit_state(trades: pd.DataFrame, cfg: dict) -> dict:
    cb = cfg["policy"]["circuit_breakers"]
    start = cfg["capital"]["starting_inr"]
    out = {"paused_until": None, "size_mult": 1.0, "drawdown_pct": 0.0, "streak": 0, "halt": False}
    if trades.empty:
        return out
    t = trades.sort_values("exit_date")
    streak = 0
    for p in reversed(t["pnl"].tolist()):
        if p < 0:
            streak += 1
        else:
            break
    out["streak"] = streak
    if streak >= cb["consecutive_losses_pause"]:
        last = pd.Timestamp(t["exit_date"].iloc[-1])
        until = (last + pd.offsets.BDay(cb["pause_sessions"])).date()
        if until >= dt.date.today():
            out["paused_until"] = until
    eq = start + t["pnl"].cumsum()
    dd = float((eq.iloc[-1] / max(eq.max(), start) - 1) * 100)
    out["drawdown_pct"] = dd
    if dd <= -cb["drawdown_stop_pct"]:
        out["halt"] = True
    elif dd <= -cb["drawdown_half_size_pct"]:
        out["size_mult"] = 0.5
    return out


def brief(store, cfg: dict, watchlist: pd.DataFrame, holdings: pd.DataFrame,
          trades: pd.DataFrame, prepared: dict | None = None) -> tuple[list[Line], dict]:
    L: list[Line] = []
    pol = cfg["policy"]
    prepared = prepared or analytics.prepare(store, cfg, watchlist)
    ctx = {}

    # 1. regimes
    regimes = {}
    for m, p in prepared.items():
        r = analytics.regime(p["bench"], cfg)
        regimes[m] = r
        name = cfg["markets"][m]["name"]
        if r["state"] == "risk-on":
            L.append(Line("OK", "Regime", f"{name}: benchmark {r['dist_pct']:+.1f}% vs 200-day average. New longs permitted.",
                          "regime.sma_days"))
        elif r["state"] == "risk-off":
            L.append(Line("BLOCK", "Regime", f"{name}: benchmark {r['dist_pct']:+.1f}% below its 200-day average. "
                          "No new longs. Manage exits only.", "regime.below_trend_size_multiplier"))
        else:
            L.append(Line("WATCH", "Regime", f"{name}: not enough history to judge. No new longs.", "regime"))
    ctx["regimes"] = regimes

    # 2. circuit breakers
    cs = circuit_state(trades, cfg)
    ctx["circuit"] = cs
    if cs["halt"]:
        L.append(Line("BLOCK", "Circuit breakers", f"Swing book drawdown {cs['drawdown_pct']:.1f}%. "
                      "All new entries stopped until a written review is done.", "policy.circuit_breakers.drawdown_stop_pct"))
    elif cs["paused_until"]:
        L.append(Line("BLOCK", "Circuit breakers", f"{cs['streak']} consecutive losses. No new entries until "
                      f"{cs['paused_until']}.", "policy.circuit_breakers.consecutive_losses_pause"))
    elif cs["size_mult"] < 1:
        L.append(Line("ACTION", "Circuit breakers", f"Swing book drawdown {cs['drawdown_pct']:.1f}%. "
                      "Position size halved.", "policy.circuit_breakers.drawdown_half_size_pct"))
    else:
        L.append(Line("OK", "Circuit breakers", f"Loss streak {cs['streak']}, drawdown {cs['drawdown_pct']:.1f}%. "
                      "Full size permitted.", "policy.circuit_breakers"))

    # 3. allocation
    h = value_holdings(store, cfg, holdings) if not holdings.empty else holdings
    ctx["holdings"] = h
    total = float(h["value_inr"].sum()) if not h.empty else 0.0
    if total <= 0:
        L.append(Line("WATCH", "Allocation", "No holdings recorded. Fill data/holdings.csv to enable allocation rules.",
                      "data.holdings"))
        ctx["allocation"] = pd.DataFrame()
    else:
        al = allocation(h, cfg)
        ctx["allocation"] = al
        band = pol["rebalance_band_pct"]
        for _, r in al.iterrows():
            if abs(r.drift_pts) > band:
                verb = "Add" if r.to_target_inr > 0 else "Trim"
                L.append(Line("ACTION", "Allocation", f"{r.sleeve}: {r.weight_pct:.1f}% vs target {r.target_pct}% "
                              f"(band ±{band}). {verb} ₹{abs(r.to_target_inr):,.0f}.", "policy.targets_pct"))
            elif abs(r.drift_pts) > band * 0.7:
                L.append(Line("WATCH", "Allocation", f"{r.sleeve}: {r.weight_pct:.1f}% vs target {r.target_pct}%. "
                              "Inside band, near the edge.", "policy.rebalance_band_pct"))
        for sleeve, cap in pol["max_pct"].items():
            if sleeve == "single_stock":
                continue
            w = float(al.loc[al["sleeve"] == sleeve, "weight_pct"].sum())
            if w >= cap:
                L.append(Line("BLOCK", "Allocation", f"{sleeve} at {w:.1f}% ≥ hard cap {cap}%. No new buys in this sleeve.",
                              f"policy.max_pct.{sleeve}"))
        pos = h[h["ticker"] != "CASH"]
        for _, r in pos.iterrows():
            w = 100 * r.value_inr / total
            if w > pol["max_pct"]["single_stock"] and r.sleeve not in ("debt_cash",) and \
                    not str(r.ticker).startswith(("NIFTYBEES", "VOO", "QQQ", "GOLDBEES", "SILVERBEES")):
                L.append(Line("ACTION", "Allocation", f"{r.ticker} is {w:.1f}% of assets > single-position cap "
                              f"{pol['max_pct']['single_stock']}%. Trim to cap.", "policy.max_pct.single_stock"))

    # 4. compliance
    comp = pol["compliance"]
    usd = fx_rate(store, cfg, "USD")
    if not h.empty and total > 0:
        us_mask = h["ticker"].isin(watchlist.loc[watchlist["market"] == "US", "ticker"])
        us_val_usd = float(h.loc[us_mask, "value_inr"].sum() / usd) if usd == usd and usd > 0 else np.nan
        if us_val_usd == us_val_usd:
            sev = "ACTION" if us_val_usd > comp["us_estate_threshold_usd"] else (
                "WATCH" if us_val_usd > 0.8 * comp["us_estate_threshold_usd"] else "OK")
            L.append(Line(sev, "Compliance", f"US-situs holdings ${us_val_usd:,.0f} vs ${comp['us_estate_threshold_usd']:,} "
                          "US estate-tax exemption for non-residents."
                          + (" Consider Ireland-domiciled UCITS ETFs or GIFT City funds for new money." if sev != "OK" else ""),
                          "policy.compliance.us_estate_threshold_usd"))
        crypto_val = float(h.loc[h["sleeve"] == "crypto", "value_inr"].sum())
        if crypto_val > 0:
            L.append(Line("WATCH", "Compliance", "Crypto gains taxed at 30% flat with 1% TDS; losses cannot be set off. "
                          "Every crypto trade needs a larger edge than an equity trade.", "tax"))
    rem = comp["lrs_remitted_this_fy_inr"]
    if rem:
        if rem > comp["tcs_free_threshold_inr"]:
            L.append(Line("WATCH", "Compliance", f"LRS remitted this FY ₹{rem:,.0f}: above the ₹10 lakh TCS-free threshold. "
                          "20% TCS on the excess; claim it back in your return.", "policy.compliance.tcs_free_threshold_inr"))
        if usd == usd and rem / usd > 0.9 * comp["lrs_limit_usd"]:
            L.append(Line("BLOCK", "Compliance", "LRS usage above 90% of the annual USD 250,000 limit. No further remittances this FY.",
                          "policy.compliance.lrs_limit_usd"))

    # 5. setups — the only new trades the desk will discuss
    blocked_all = cs["halt"] or cs["paused_until"] is not None
    cap = cfg["capital"]["starting_inr"] + (float(trades["pnl"].sum()) if not trades.empty else 0.0)
    trig_rows, near_rows = [], []
    for m, p in prepared.items():
        trig = analytics.setups_today(p["data"], cfg)
        if not trig.empty:
            trig["market"] = m
            trig_rows.append(trig)
        nr = analytics.setups_near(p["data"], cfg)
        if not nr.empty:
            nr["market"] = m
            near_rows.append(nr)
    trig = pd.concat(trig_rows) if trig_rows else pd.DataFrame()
    near = pd.concat(near_rows) if near_rows else pd.DataFrame()
    ctx["triggered"], ctx["near"] = trig, near
    if trig.empty:
        L.append(Line("OK", "Setups", "No setup triggered on the last close. No new trade today.", "setups"))
    for _, r in trig.iterrows():
        reg = regimes.get(r.market, {}).get("state")
        ccy = cfg["markets"][r.market]["currency"]
        rate = fx_rate(store, cfg, ccy)
        if blocked_all:
            L.append(Line("BLOCK", "Setups", f"{r.symbol} [{r.setup}] triggered. Not taken: circuit breaker active.", "policy.circuit_breakers"))
        elif reg != "risk-on":
            L.append(Line("BLOCK", "Setups", f"{r.symbol} [{r.setup}] triggered. Not taken: {cfg['markets'][r.market]['name']} regime is {reg}.",
                          "regime"))
        elif r.market in ("US", "UK", "JP") and rate == rate:
            qty = risk.position_size_fractional(cap, r.close * rate, r.stop * rate, cfg, cs["size_mult"], 2)
            L.append(Line("ACTION", "Setups", f"{r.symbol} [{r.setup}] close {r.close:.2f} {ccy}, stop {r.stop:.2f}, target {r.target:.2f}. "
                          f"Size {qty} units (₹{qty * (r.close - r.stop) * rate:,.0f} at risk). Buy only via an LRS-compliant route, cash, no margin.",
                          "setups + capital.risk_per_trade_pct"))
        else:
            px_rate = rate if rate == rate else 1.0
            if r.market == "IN":
                qty = risk.position_size(cap, r.close * px_rate, r.stop * px_rate, cfg, cs["size_mult"])
            else:  # crypto and global metals trade in fractions
                qty = risk.position_size_fractional(cap, r.close * px_rate, r.stop * px_rate, cfg, cs["size_mult"])
            unit = "shares" if r.market == "IN" else "units (fractional)"
            if r.market == "METALS" and str(r.symbol).endswith("=F"):
                L.append(Line("BLOCK", "Setups", f"{r.symbol} [{r.setup}] triggered on the futures reference price. "
                              "Futures are not traded here: express it through GOLDBEES/SILVERBEES or a metals ETF.",
                              "standing order: no derivatives"))
                continue
            L.append(Line("ACTION", "Setups", f"{r.symbol} [{r.setup}] close {r.close:,.2f}, stop {r.stop:,.2f}, target {r.target:,.2f}. "
                          f"Size {qty} {unit} (₹{qty * (r.close - r.stop) * px_rate:,.0f} at risk).", "setups + capital.risk_per_trade_pct"))
    if not near.empty:
        L.append(Line("WATCH", "Setups", f"{len(near)} instruments within {cfg['dashboard']['near_trigger_pct']}% of a trigger. "
                      "They are not trades until they close above the trigger.", "dashboard.near_trigger_pct"))
    return L, ctx


def render_text(lines: list[Line]) -> str:
    order = ["Regime", "Circuit breakers", "Allocation", "Compliance", "Setups"]
    out = [f"DESK BRIEF — {dt.date.today():%d %b %Y}", ""]
    for sec in order:
        sl = [l for l in lines if l.section == sec]
        if not sl:
            continue
        out.append(sec.upper())
        for l in sl:
            out.append(f"  [{l.severity}] {l.text}")
        out.append("")
    out.append("STANDING ORDERS")
    out += [f"  {i + 1}. {s}" for i, s in enumerate(STANDING_ORDERS)]
    return "\n".join(out)
