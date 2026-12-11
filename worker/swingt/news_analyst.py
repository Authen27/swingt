"""The news analyst (plan step 18.4; CLAUDE.md guardrail 10, owner decision 2026-12-11).

One Claude call per linked headline. For each linked stock, sector or theme the analyst gives a direction (up, down,
flat), a horizon (1 or 5 sessions), a confidence (low, medium, high) and a one-line reason that cites the headline.
It never produces a number: reasons containing digits are dropped, and every number shown beside a view is measured by
the worker (18.2) and scored after the horizon (18.5). Views are stored once and never edited.

Cost is capped per calendar month (news.analyst_monthly_cap_usd); a call is made only if even its worst case fits.
"""
from __future__ import annotations

import json
import re
from dataclasses import dataclass, field

PROMPT_VERSION = "v1"
EVENT_TYPES = ["results", "order", "rating", "regulation", "management", "macro", "other"]

# USD per million tokens: input, output, cache read, cache write (5-minute). List prices, November 2026.
PRICES = {"claude-opus-5-5": (4.0, 20.0, 0.20, 5.0), "claude-opus-5": (5.0, 25.0, 0.50, 6.25),
          "claude-opus-4-8": (5.0, 25.0, 0.50, 6.25), "claude-sonnet-5-5": (2.0, 10.0, 0.10, 2.5),
          "claude-haiku-5-5": (0.10, 0.50, 0.01, 0.125)}
_DEAREST = max(PRICES.values(), key=lambda p: p[1])


@dataclass
class Settings:
    model: str = "claude-opus-5-5"
    effort: str = "low"
    max_tokens: int = 4000
    monthly_cap_usd: float = 10.0
    max_per_run: int = 20


@dataclass
class Analysis:
    status: str                      # ok | refused | invalid | error
    model: str
    event_type: str | None = None
    views: list[dict] = field(default_factory=list)
    input_tokens: int = 0
    output_tokens: int = 0
    cost_usd: float = 0.0
    note: str = ""


SYSTEM = """You are the news analyst inside swingT, a personal investing dashboard. For one news headline or exchange \
filing you give a directional view on how it could move each linked stock, sector or theme over the next 1 or 5 \
trading sessions. Your views are shown labelled "Analyst view, a forecast, not advice", and each one is scored \
automatically against the measured move, relative to the stock's index and its usual range.

Rules:
- Give views only for the targets listed under "Linked". Skip a target when the headline gives no real reason to expect \
a move beyond the market; it is fine to return few views or none.
- direction: "up", "down" or "flat" relative to the stock's index (for a sector or theme: relative to the market).
- horizon: "1" for an effect you expect to show in the next session, "5" for one that takes about a week.
- confidence: "low", "medium" or "high". Use high only for a direct, material event (results, a large order, a \
regulatory decision) about that company. Indirect effects (peers, sectors, themes) are low or medium.
- reason: one plain sentence that cites what the headline says. No digits, prices, percentages, targets or ratings of \
your own. Never suggest buying, selling or placing an order.
- event_type: results, order (orders and contracts), rating (analyst or credit ratings), regulation, management, \
macro, or other.
- Consider whether the news may already be priced in (filings often follow earlier reports) and say so in the reason \
when it lowers your confidence.
- Your past accuracy is given under "Track record". Lower your confidence where you have been wrong."""

SCHEMA = {
    "type": "object",
    "properties": {
        "event_type": {"type": "string", "enum": EVENT_TYPES},
        "views": {"type": "array", "items": {
            "type": "object",
            "properties": {
                "kind": {"type": "string", "enum": ["symbol", "sector", "theme"]},
                "target": {"type": "string"},
                "direction": {"type": "string", "enum": ["up", "down", "flat"]},
                "horizon": {"type": "string", "enum": ["1", "5"]},
                "confidence": {"type": "string", "enum": ["low", "medium", "high"]},
                "reason": {"type": "string"},
            },
            "required": ["kind", "target", "direction", "horizon", "confidence", "reason"],
            "additionalProperties": False,
        }},
    },
    "required": ["event_type", "views"],
    "additionalProperties": False,
}


def allowed_targets(item: dict) -> set[tuple[str, str]]:
    return ({("symbol", s) for s in item["symbols"]} | {("sector", s) for s in item["sectors"]}
            | {("theme", t) for t in item["themes"]})


def user_message(item: dict, names: dict[str, tuple[str, str]], track_record: str) -> str:
    """Only what was known at publication: the headline, its source and the linked names. No prices after it."""
    linked = [f"{s} ({names[s][0]}, {names[s][1]})" if s in names else s for s in item["symbols"]]
    return "\n".join([
        f"Headline: {item['headline']}",
        f"Summary: {item.get('summary') or '(none)'}",
        f"Source: {item['source']} ({item['kind']}), published {item['published_at']}",
        "Linked:",
        f"- Stocks: {', '.join(linked) or '(none)'}",
        f"- Sectors: {', '.join(item['sectors']) or '(none)'}",
        f"- Themes: {', '.join(item['themes']) or '(none)'}",
        f"Track record: {track_record or 'No track record yet.'}",
    ])


def cost(usage, model: str) -> float:
    pin, pout, pread, pwrite = PRICES.get(model, _DEAREST)
    g = lambda k: getattr(usage, k, 0) or 0  # noqa: E731
    return (g("input_tokens") * pin + g("output_tokens") * pout + g("cache_read_input_tokens") * pread
            + g("cache_creation_input_tokens") * pwrite) / 1e6


def worst_case_cost(s: Settings, input_tokens: int = 4000) -> float:
    """An upper bound for one call: generous input and every output token used, at the dearest known price."""
    return (input_tokens * max(p[0] for p in PRICES.values()) + s.max_tokens * _DEAREST[1]) / 1e6


def within_cap(month_spend_usd: float, s: Settings) -> bool:
    return month_spend_usd + worst_case_cost(s) <= s.monthly_cap_usd


_DIGIT = re.compile(r"[0-9]")


def _views(data: dict, item: dict) -> tuple[list[dict], int]:
    ok, dropped, allowed = [], 0, allowed_targets(item)
    for v in data.get("views", []):
        reason = " ".join(str(v.get("reason", "")).split())
        if (v.get("kind"), v.get("target")) not in allowed or not reason or len(reason) > 200 or _DIGIT.search(reason):
            dropped += 1
            continue
        ok.append({"kind": v["kind"], "target": v["target"], "direction": v["direction"], "horizon": int(v["horizon"]),
                   "confidence": v["confidence"], "reason": reason})
    return ok, dropped


def analyse(client, item: dict, names: dict[str, tuple[str, str]], track_record: str, s: Settings) -> Analysis:
    """One call; never raises for a refusal or a bad answer (they are recorded, with their cost)."""
    resp = client.beta.messages.create(
        model=s.model, max_tokens=s.max_tokens,
        betas=["server-side-fallback-2026-07-01"], fallbacks="default",
        system=[{"type": "text", "text": SYSTEM, "cache_control": {"type": "ephemeral"}}],
        output_config={"effort": s.effort, "format": {"type": "json_schema", "schema": SCHEMA}},
        messages=[{"role": "user", "content": user_message(item, names, track_record)}],
    )
    model = getattr(resp, "model", s.model) or s.model
    base = dict(model=model, input_tokens=getattr(resp.usage, "input_tokens", 0) or 0,
                output_tokens=getattr(resp.usage, "output_tokens", 0) or 0, cost_usd=round(cost(resp.usage, model), 6))
    if resp.stop_reason == "refusal":
        return Analysis(status="refused", note="The model declined this headline.", **base)
    if resp.stop_reason != "end_turn":
        return Analysis(status="invalid", note=f"Stopped early: {resp.stop_reason}.", **base)
    try:
        data = json.loads(next(b.text for b in resp.content if b.type == "text"))
    except (StopIteration, json.JSONDecodeError):
        return Analysis(status="invalid", note="The answer was not valid JSON.", **base)
    views, dropped = _views(data, item)
    et = data.get("event_type") if data.get("event_type") in EVENT_TYPES else "other"
    return Analysis(status="ok", event_type=et, views=views, note=f"{dropped} views dropped" if dropped else "", **base)
