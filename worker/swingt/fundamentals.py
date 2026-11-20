"""Fundamentals gate: decides WHICH stocks are tradeable. Technicals only decide WHEN.

Refresh weekly (fundamentals change quarterly). Input is a CSV you export from your screener
(Screener.in, Trendlyne, Tickertape …). Expected columns (rename in your export if needed):
symbol, sector, mcap_cr, roce_pct, debt_to_equity, sales_growth_3y_pct, promoter_pledge_pct
"""
import pandas as pd

REQUIRED = [
    "symbol", "mcap_cr", "roce_pct", "debt_to_equity",
    "sales_growth_3y_pct", "promoter_pledge_pct",
]


def load(path: str) -> pd.DataFrame:
    df = pd.read_csv(path)
    missing = [c for c in REQUIRED if c not in df.columns]
    if missing:
        raise ValueError(f"fundamentals file missing columns: {missing}")
    df["symbol"] = df["symbol"].str.strip().str.upper()
    return df


def quality_filter(df: pd.DataFrame, cfg: dict) -> pd.DataFrame:
    f = cfg["fundamentals"]
    mask = (
        (df["mcap_cr"] >= f["min_mcap_cr"])
        & (df["roce_pct"] >= f["min_roce_pct"])
        & (df["debt_to_equity"] <= f["max_debt_to_equity"])
        & (df["sales_growth_3y_pct"] >= f["min_sales_growth_3y_pct"])
        & (df["promoter_pledge_pct"] <= f["max_promoter_pledge_pct"])
    )
    out = df[mask].copy()
    # simple composite rank to break ties when more signals than slots
    out["quality_score"] = (
        out["roce_pct"].rank(pct=True)
        + out["sales_growth_3y_pct"].rank(pct=True)
        + (1 - out["debt_to_equity"].rank(pct=True))
    ) / 3
    return out.sort_values("quality_score", ascending=False)
