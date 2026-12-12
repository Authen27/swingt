"""Scoring the news analyst's views and building its track record (plan step 18.5).

A view is judged after its horizon closes, against the measured move of that stock beyond its index in units of the
stock's usual move (news_impacts.z from 18.2):
  realised  flat when |z| < FLAT_Z, else up or down
  outcome   hit when the realised direction matches the view; miss when it is the opposite (or the view said flat
            and the stock moved); unclear when the view called a move and the stock did not move enough to judge
  error     0 for a hit; otherwise how far z was from the nearest value consistent with the view, in usual moves

The track record counts outcomes by group and is written back into the analyst's instructions: groups with at least
MIN_CASES judged views and a hit rate below DOWNWEIGHT_BELOW get a rule to use low confidence.
"""
from __future__ import annotations

from collections import defaultdict

FLAT_Z = 0.5
MIN_CASES = 10
DOWNWEIGHT_BELOW = 0.4
GROUPS = ("confidence", "event_type", "source", "sector", "theme", "horizon")


def score(direction: str, z: float) -> dict:
    realised = "flat" if abs(z) < FLAT_Z else ("up" if z > 0 else "down")
    if direction == "flat":
        outcome = "hit" if realised == "flat" else "miss"
        error = max(0.0, abs(z) - FLAT_Z)
    else:
        outcome = "hit" if realised == direction else ("unclear" if realised == "flat" else "miss")
        error = max(0.0, FLAT_Z - z) if direction == "up" else max(0.0, z + FLAT_Z)
    return {"realised": realised, "outcome": outcome, "error": round(error, 4)}


def track_record(rows: list[dict]) -> list[dict]:
    """rows: one per scored view with outcome, confidence, event_type, source, sector, themes, horizon."""
    agg: dict[tuple[str, str], dict] = defaultdict(lambda: {"views": 0, "hits": 0, "misses": 0, "unclear": 0})
    key = {"hit": "hits", "miss": "misses", "unclear": "unclear"}
    for r in rows:
        keys = [("all", "all")] + [(g, str(r[g])) for g in GROUPS if g != "theme" and r.get(g) not in (None, "")]
        keys += [("theme", t) for t in r.get("themes") or [] if t]
        for k in keys:
            agg[k]["views"] += 1
            agg[k][key[r["outcome"]]] += 1
    return [{"grp": g, "value": v[:60], **c} for (g, v), c in sorted(agg.items())]


def _judged(r: dict) -> int:
    return r["hits"] + r["misses"]


def track_record_text(record: list[dict]) -> str:
    """The analyst's own record, for its instructions. Inputs to the model may hold numbers; its outputs may not."""
    by = {(r["grp"], r["value"]): r for r in record}
    total = by.get(("all", "all"))
    if not total or _judged(total) < MIN_CASES:
        return "Fewer than ten views have been scored, so there is no track record yet."
    lines = [f"Overall: {total['hits']} right of {_judged(total)} judged ({total['unclear']} too small to judge)."]
    for conf in ("high", "medium", "low"):
        r = by.get(("confidence", conf))
        if r and _judged(r) >= 5:
            lines.append(f"Your {conf}-confidence views were right {r['hits']} of {_judged(r)}.")
    for r in record:
        if r["grp"] in ("all", "confidence") or _judged(r) < MIN_CASES:
            continue
        if r["hits"] / _judged(r) < DOWNWEIGHT_BELOW:
            lines.append(f"Use low confidence for {r['grp'].replace('_', ' ')} {r['value']}: right only {r['hits']} of {_judged(r)}.")
    return " ".join(lines)
