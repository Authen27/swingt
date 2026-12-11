import pytest

from swingt import news_score as ns


@pytest.mark.parametrize("view,z,realised,outcome,error", [
    ("up", 1.4, "up", "hit", 0.0),
    ("up", -0.9, "down", "miss", 1.4),
    ("up", 0.2, "flat", "unclear", 0.3),
    ("down", -0.6, "down", "hit", 0.0),
    ("down", 0.7, "up", "miss", 1.2),
    ("flat", 0.3, "flat", "hit", 0.0),
    ("flat", -1.5, "down", "miss", 1.0),
])
def test_score_against_the_measured_move(view, z, realised, outcome, error):
    s = ns.score(view, z)
    assert (s["realised"], s["outcome"]) == (realised, outcome)
    assert s["error"] == pytest.approx(error)


def _row(outcome, conf="medium", event="results", source="finnhub", sector="IT", themes=(), horizon=1):
    return {"outcome": outcome, "confidence": conf, "event_type": event, "source": source, "sector": sector,
            "themes": list(themes), "horizon": horizon}


def test_track_record_counts_by_group():
    rows = [_row("hit", themes=["rupee"]), _row("miss", conf="high", themes=["rupee"]), _row("unclear", event="macro")]
    rec = {(r["grp"], r["value"]): r for r in ns.track_record(rows)}
    assert rec[("all", "all")] == {"grp": "all", "value": "all", "views": 3, "hits": 1, "misses": 1, "unclear": 1}
    assert rec[("confidence", "high")]["misses"] == 1
    assert rec[("theme", "rupee")]["views"] == 2
    assert rec[("horizon", "1")]["views"] == 3
    assert ("theme", "") not in rec


def test_feedback_text_needs_history_and_down_weights_what_keeps_misleading():
    assert "no track record yet" in ns.track_record_text(ns.track_record([_row("hit")] * 9)).lower()
    rows = [_row("hit", conf="medium")] * 8 + [_row("miss", conf="high", event="rating")] * 8 + [_row("hit", conf="high", event="rating")] * 3
    text = ns.track_record_text(ns.track_record(rows))
    assert "Overall: 11 right of 19 judged" in text
    assert "Use low confidence for event type rating" in text
    assert "Use low confidence for confidence high" not in text  # the rule names groups, not the confidence level itself
    assert "Your high-confidence views were right 3 of 11" in text


def test_hit_rate_text_for_the_ui_threshold():
    assert ns.MIN_CASES == 10


class FakeDB:
    """Just enough of CloudDB for the scoring job: select by table, insert, upsert."""
    def __init__(self, tables):
        self.t, self.inserted, self.upserted = tables, {}, {}

    def select(self, table, params=None):
        rows = list(self.t.get(table, []))
        if table == "news_view_scores":
            rows += self.inserted.get(table, [])
        return rows

    def insert(self, table, rows, returning=False):
        self.inserted.setdefault(table, []).extend(rows)
        return rows

    def upsert(self, table, rows, on_conflict):
        self.upserted[table] = rows
        return len(rows)


def test_the_job_scores_closed_horizons_and_rebuilds_the_record():
    from types import SimpleNamespace as NS
    from swingt import jobs
    db = FakeDB({
        "news_views": [{"id": 1, "news_id": 9, "target": "TCS.NS", "direction": "up", "horizon": 1, "confidence": "medium"},
                       {"id": 2, "news_id": 9, "target": "INFY.NS", "direction": "down", "horizon": 5, "confidence": "low"}],
        "news_impacts": [{"news_id": 9, "symbol": "TCS.NS", "horizon": "1d", "z": 1.2, "excess_pct": 1.8}],
        "news_items": [{"id": 9, "source": "finnhub", "themes": ["rupee"]}],
        "news_analyses": [{"news_id": 9, "event_type": "macro"}],
        "instruments": [{"ticker": "TCS.NS", "market": "IN", "asset_class": "equity", "sector": "IT", "name": "TCS"}],
    })
    detail = {}
    jobs.job_news_score(db, {}, NS(dry_run=False), detail)
    assert detail["scored"] == 1  # INFY's 5-session horizon has not closed
    s = db.inserted["news_view_scores"][0]
    assert (s["view_id"], s["outcome"], s["realised"]) == (1, "hit", "up")
    rec = {(r["grp"], r["value"]): r for r in db.upserted["news_track_record"]}
    assert rec[("sector", "IT")]["hits"] == 1 and rec[("theme", "rupee")]["views"] == 1 and rec[("event_type", "macro")]["views"] == 1
