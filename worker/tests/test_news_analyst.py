import json
from types import SimpleNamespace as NS

import pytest

from swingt import news_analyst as na

ITEM = {"id": 7, "headline": "Rupee weakens against the US dollar", "summary": "", "source": "finnhub", "kind": "news",
        "published_at": "2026-12-11T04:00:00+00:00", "symbols": ["TCS.NS", "INFY.NS"], "sectors": ["IT"], "themes": ["rupee"]}
NAMES = {"TCS.NS": ("Tata Consultancy Services", "IT"), "INFY.NS": ("Infosys", "IT")}


def _resp(payload, stop="end_turn", model="claude-opus-5-5", inp=1500, out=600):
    text = payload if isinstance(payload, str) else json.dumps(payload)
    return NS(stop_reason=stop, model=model, content=[NS(type="text", text=text)],
              usage=NS(input_tokens=inp, output_tokens=out, cache_read_input_tokens=0, cache_creation_input_tokens=0))


class FakeClient:
    def __init__(self, resp):
        self.resp, self.calls = resp, []
        self.beta = NS(messages=NS(create=self._create))

    def _create(self, **kw):
        self.calls.append(kw)
        return self.resp


GOOD = {"event_type": "macro", "views": [
    {"kind": "symbol", "target": "TCS.NS", "direction": "up", "horizon": "5", "confidence": "medium",
     "reason": "A weaker rupee lifts export earnings when converted, as the headline reports."},
    {"kind": "theme", "target": "rupee", "direction": "down", "horizon": "1", "confidence": "low",
     "reason": "The headline reports the rupee weakening."}]}


def test_prompt_lists_only_the_linked_targets():
    msg = na.user_message(ITEM, NAMES, "No track record yet.")
    assert "TCS.NS (Tata Consultancy Services, IT)" in msg and "Sectors: IT" in msg and "Themes: rupee" in msg
    assert na.allowed_targets(ITEM) == {("symbol", "TCS.NS"), ("symbol", "INFY.NS"), ("sector", "IT"), ("theme", "rupee")}


def test_a_valid_answer_becomes_an_analysis_and_views():
    c = FakeClient(_resp(GOOD))
    a = na.analyse(c, ITEM, NAMES, "No track record yet.", na.Settings())
    assert a.status == "ok" and a.event_type == "macro" and len(a.views) == 2
    assert a.views[0] == {"kind": "symbol", "target": "TCS.NS", "direction": "up", "horizon": 5, "confidence": "medium",
                          "reason": GOOD["views"][0]["reason"]}
    kw = c.calls[0]
    assert kw["model"] == "claude-opus-5-5" and kw["fallbacks"] == "default" and "server-side-fallback-2026-07-01" in kw["betas"]
    assert kw["output_config"]["effort"] == "low" and kw["output_config"]["format"]["type"] == "json_schema"
    assert a.cost_usd == pytest.approx(1500 * 4e-6 + 600 * 20e-6)


def test_numbers_in_a_reason_or_unlinked_targets_are_dropped():
    bad = {"event_type": "results", "views": [
        {"kind": "symbol", "target": "TCS.NS", "direction": "up", "horizon": "1", "confidence": "high", "reason": "Could rise 5% on this."},
        {"kind": "symbol", "target": "WIPRO.NS", "direction": "down", "horizon": "1", "confidence": "low", "reason": "Peer read-across."},
        {"kind": "sector", "target": "IT", "direction": "flat", "horizon": "5", "confidence": "low", "reason": "Mixed effect across the sector."}]}
    a = na.analyse(FakeClient(_resp(bad)), ITEM, NAMES, "", na.Settings())
    assert a.status == "ok" and [v["target"] for v in a.views] == ["IT"]
    assert "2 views dropped" in a.note


def test_refusal_and_bad_json_are_recorded_without_views():
    r = na.analyse(FakeClient(_resp("", stop="refusal")), ITEM, NAMES, "", na.Settings())
    assert r.status == "refused" and r.views == [] and r.cost_usd > 0
    j = na.analyse(FakeClient(_resp("not json")), ITEM, NAMES, "", na.Settings())
    assert j.status == "invalid" and j.views == []
    m = na.analyse(FakeClient(_resp(GOOD, stop="max_tokens")), ITEM, NAMES, "", na.Settings())
    assert m.status == "invalid"


def test_the_monthly_cap_stops_calls_before_they_can_overshoot():
    s = na.Settings(monthly_cap_usd=10.0, max_tokens=4000)
    assert na.within_cap(9.0, s) is True
    assert na.within_cap(10.0 - na.worst_case_cost(s) + 0.001, s) is False
    assert na.within_cap(10.5, s) is False


def test_cost_uses_cache_prices_and_unknown_models_cost_the_most():
    u = NS(input_tokens=100, output_tokens=200, cache_read_input_tokens=1000, cache_creation_input_tokens=500)
    assert na.cost(u, "claude-opus-5-5") == pytest.approx(100 * 4e-6 + 1000 * 0.2e-6 + 500 * 5e-6 + 200 * 20e-6)
    assert na.cost(u, "some-future-model") >= na.cost(u, "claude-opus-5-5")
