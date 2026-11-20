"""Position sizing and portfolio constraints. This module is where accounts survive or die."""
import math


def position_size(equity: float, entry: float, stop: float, cfg: dict, size_mult: float = 1.0) -> int:
    c = cfg["capital"]
    risk_ps = entry - stop
    if risk_ps <= 0 or entry <= 0 or size_mult <= 0:
        return 0
    risk_budget = equity * c["risk_per_trade_pct"] / 100 * size_mult
    qty_by_risk = math.floor(risk_budget / risk_ps)
    qty_by_cap = math.floor(equity * c["max_position_pct"] / 100 / entry)
    return max(0, min(qty_by_risk, qty_by_cap))


def position_size_fractional(equity: float, entry: float, stop: float, cfg: dict,
                             size_mult: float = 1.0, decimals: int = 4) -> float:
    """Same rules as position_size, for instruments that trade in fractions (crypto, some US brokers)."""
    c = cfg["capital"]
    risk_ps = entry - stop
    if risk_ps <= 0 or entry <= 0 or size_mult <= 0:
        return 0.0
    q = min(equity * c["risk_per_trade_pct"] / 100 * size_mult / risk_ps,
            equity * c["max_position_pct"] / 100 / entry)
    return math.floor(q * 10 ** decimals) / 10 ** decimals


def can_add(open_positions: list[dict], candidate_sector: str, candidate_risk: float,
            equity: float, cfg: dict) -> tuple[bool, str]:
    c = cfg["capital"]
    if len(open_positions) >= c["max_positions"]:
        return False, "max positions reached"
    same_sector = sum(1 for p in open_positions if p.get("sector") == candidate_sector)
    if candidate_sector and same_sector >= c["max_per_sector"]:
        return False, f"sector cap ({candidate_sector})"
    heat = sum(p["qty"] * max(p["entry"] - p["stop"], 0) for p in open_positions) + candidate_risk
    if heat > equity * c["max_portfolio_heat_pct"] / 100:
        return False, "portfolio heat cap"
    return True, "ok"
