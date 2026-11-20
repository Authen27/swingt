"""Indian delivery (CNC) round-trip cost model. Approximate — reconcile against contract notes monthly."""


def leg_cost(value: float, side: str, cfg: dict) -> float:
    k = cfg["costs"]
    brokerage = k["brokerage_per_order"]
    stt = value * k["stt_pct_each_side"] / 100
    txn = value * k["exchange_txn_pct"] / 100
    sebi = value * k["sebi_per_crore"] / 1e7
    gst = (brokerage + txn + sebi) * k["gst_pct"] / 100
    stamp = value * k["stamp_duty_buy_pct"] / 100 if side == "buy" else 0.0
    dp = k["dp_charge_per_sell_scrip"] if side == "sell" else 0.0
    slippage = value * k["slippage_pct"] / 100
    return brokerage + stt + txn + sebi + gst + stamp + dp + slippage


def round_trip(buy_value: float, sell_value: float, cfg: dict) -> float:
    return leg_cost(buy_value, "buy", cfg) + leg_cost(sell_value, "sell", cfg)


def stcg_tax(net_gain_fy: float, cfg: dict) -> float:
    """STCG on listed equity (STT paid). Losses within the FY offset gains; carry-forward ignored here."""
    if net_gain_fy <= 0:
        return 0.0
    t = cfg["tax"]
    return net_gain_fy * t["stcg_pct"] / 100 * (1 + t["cess_pct"] / 100)
