import os
import sys
import math
import pandas as pd
import yaml
import pytest

ROOT = os.path.dirname(os.path.dirname(__file__))
sys.path.insert(0, ROOT)

from swingt import indicators, strategy, risk, costs, backtest, fundamentals  # noqa: E402
from swingt.data import synthetic  # noqa: E402
from swingt.journal import Journal  # noqa: E402


@pytest.fixture
def cfg():
    with open(os.path.join(ROOT, "..", "local", "config.yaml")) as f:
        return yaml.safe_load(f)


def test_rsi_bounds():
    df = synthetic(400, seed=1)
    r = indicators.rsi(df["close"]).dropna()
    assert r.between(0, 100).all()


def test_rsi_monotonic_up_is_high():
    s = pd.Series(range(1, 100), dtype=float)
    assert indicators.rsi(s).iloc[-1] > 99


def test_atr_positive():
    df = synthetic(300, seed=2)
    assert (indicators.atr(df).dropna() > 0).all()


def test_flags_have_no_lookahead(cfg):
    df = indicators.enrich(synthetic(600, seed=3), cfg)
    full = strategy.flags(df, cfg)
    for cut in (300, 400, 599):
        part = strategy.flags(indicators.enrich(synthetic(600, seed=3).iloc[: cut + 1], cfg), cfg)
        assert full.iloc[cut].equals(part.iloc[-1]), f"lookahead at {cut}"


def test_evaluate_matches_flags(cfg):
    raw = synthetic(800, seed=4, drift=0.001)
    df = indicators.enrich(raw, cfg)
    f = strategy.flags(df, cfg)
    hits = f.index[(f.pullback | f.breakout)]
    assert len(hits) > 0
    d = hits[-1]
    sub = df.loc[:d]
    sig = strategy.evaluate("X", sub, cfg)
    assert sig is not None and sig.stop < sig.ref_close < sig.target


def test_position_size_respects_risk_and_cap(cfg):
    qty = risk.position_size(500000, entry=1000, stop=950, cfg=cfg)
    assert qty * 50 <= 5000 + 1e-9           # 1% risk
    assert qty * 1000 <= 500000 * 0.20       # 20% cap
    assert risk.position_size(500000, 1000, 1001, cfg) == 0
    assert risk.position_size(500000, 1000, 950, cfg, size_mult=0) == 0


def test_can_add_limits(cfg):
    book = [{"sector": "IT", "qty": 10, "entry": 100, "stop": 90}] * 2
    ok, why = risk.can_add(book, "IT", 100, 500000, cfg)
    assert not ok and "sector" in why
    ok, _ = risk.can_add(book, "BANK", 100, 500000, cfg)
    assert ok
    book6 = [{"sector": f"S{i}", "qty": 1, "entry": 10, "stop": 9} for i in range(6)]
    assert not risk.can_add(book6, "NEW", 1, 500000, cfg)[0]


def test_costs_round_trip_reasonable(cfg):
    c = costs.round_trip(100000, 100000, cfg)
    # STT 0.2% + slippage 0.2% + stamp + DP etc => roughly 0.4â€“0.45% of one side
    assert 380 < c < 470


def test_stcg_tax(cfg):
    assert costs.stcg_tax(-5000, cfg) == 0
    assert math.isclose(costs.stcg_tax(100000, cfg), 20800)


def test_backtest_runs_and_accounts(cfg):
    prices = {f"S{i}": synthetic(700, seed=10 + i, drift=0.0006) for i in range(8)}
    bench = synthetic(700, seed=99, drift=0.0004, vol=0.01)
    res = backtest.run(prices, bench, cfg, {s: f"G{i % 3}" for i, s in enumerate(prices)})
    s = res.summary()
    assert s["trades"] > 0
    for t in res.trades:
        assert t.exit_date >= t.entry_date
        assert t.qty > 0
        assert t.cost > 0
    # final equity equals start + sum of trade pnl âˆ’ tax (accounting closes)
    expected = cfg["capital"]["starting_inr"] + sum(t.pnl for t in res.trades) - res.tax_paid
    assert math.isclose(res.equity.iloc[-1], expected, rel_tol=1e-6)


def test_fundamentals_filter(cfg, tmp_path):
    p = tmp_path / "f.csv"
    pd.DataFrame({
        "symbol": ["good", "levered", "small"],
        "mcap_cr": [20000, 20000, 1000], "roce_pct": [25, 25, 25], "debt_to_equity": [0.1, 2.0, 0.1],
        "sales_growth_3y_pct": [15, 15, 15], "promoter_pledge_pct": [0, 0, 0],
    }).to_csv(p, index=False)
    out = fundamentals.quality_filter(fundamentals.load(str(p)), cfg)
    assert list(out["symbol"]) == ["GOOD"]


def test_journal_roundtrip(tmp_path):
    j = Journal(str(tmp_path / "j.sqlite"))
    j.add_position(symbol="ABC", sector="IT", setup="pullback", entry_date="2026-11-01", entry=100.0, qty=10,
                   stop=95.0, initial_stop=95.0, target=112.5, order_id="o", gtt_id="g", mode="paper")
    j.close_position("ABC", 110.0, "target", 5.0)
    t = j.trades()[0]
    assert t["pnl"] == 95.0 and math.isclose(t["r_multiple"], 1.9)
    assert j.open_positions() == []
