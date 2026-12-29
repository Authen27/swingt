"""The first twelve algos (plan step 20.2), as data in swingt/algo_set.json."""
import json
from pathlib import Path

import pytest

from swingt import algos
from swingt.data import synthetic

SET = json.loads((Path(algos.__file__).parent / "algo_set.json").read_text(encoding="utf-8"))
KEYS = {
    "Trend": ["crossover", "leaders", "uptrend_pullback"],
    "Breakout": ["breakout_55", "squeeze", "retest"],
    "Reversal": ["oversold_dip", "range_low", "rsi_divergence"],
    "Volume": ["volume_level", "volume_spike", "false_break"],
}


def test_the_set_is_the_twelve_agreed_algos():
    got = {f: [a["key"] for a in SET if a["family"] == f] for f in KEYS}
    assert got == KEYS and len(SET) == 12


@pytest.mark.parametrize("algo", SET, ids=lambda a: a["key"])
def test_every_algo_is_valid_and_explains_itself(algo):
    assert algos.problems(algo) == []
    assert 30 <= len(algo["why"]) <= 400
    assert len(algo["buy"]) <= 6 and len(algo.get("tune") or {}) <= 3


@pytest.mark.parametrize("algo", SET, ids=lambda a: a["key"])
def test_no_algo_can_see_a_later_price(algo):
    p = algos.Panel.of({s: synthetic(500, i) for i, s in enumerate("ABCDEF")}, synthetic(500, 99))
    cut = p.close.index[380]
    whole, short = algos.signals(algo, p), algos.signals(algo, p.until(cut))
    for part in ("buy", "rank", "atr", "trail", "sell"):
        a, b = getattr(whole, part), getattr(short, part)
        if a is not None:
            assert a.loc[:cut].equals(b), part
