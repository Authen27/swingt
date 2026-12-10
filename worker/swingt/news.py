"""News and exchange filings linked to stocks, sectors and themes (plan step 18.1).

Parsers are pure functions over bytes; the network lives in fetch_* wrappers. The linker matches named companies
(case-sensitive names and aliases, upper-case symbols), keeps symbols the source itself gives, and adds themes from
news_themes.yaml with the sectors each theme touches. Nothing here forecasts: the analyst's views come in 18.4.
"""
from __future__ import annotations

import datetime as dt
import email.utils
import hashlib
import html
import json
import os
import re
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import yaml

UTC = dt.timezone.utc
THEMES_PATH = os.path.join(os.path.dirname(__file__), "news_themes.yaml")
MATERIAL_SEC_FORMS = {"8-K", "6-K", "10-Q", "10-K", "20-F", "S-1", "SC 13D", "DEF 14A"}
# Symbols that are also ordinary words or too short to match safely on their own.
SYMBOL_STOPWORDS = {"A", "ALL", "ARE", "IT", "ON", "ONE", "NOW", "BIG", "CAN", "LOW", "KEY", "SO", "GO", "AI", "US", "UK"}
NAME_SUFFIXES = re.compile(r"\b(Ltd\.?|Limited|Inc\.?|Corp\.?|Corporation|Company|Co\.?|plc|PLC|Holdings|Group)$")


@dataclass
class Item:
    source: str
    kind: str  # "filing" | "news"
    url: str
    headline: str
    summary: str
    published_at: dt.datetime
    hints: list[str] = field(default_factory=list)  # symbols the source itself attaches


@dataclass
class Link:
    symbols: list[str]
    sectors: list[str]
    themes: list[str]


# ----------------------------------------------------------------------------------------------- helpers
def url_hash(url: str) -> str:
    """sha1 of the URL with tracking parameters, fragment and host case removed."""
    p = urlsplit(url.strip())
    q = sorted((k, v) for k, v in parse_qsl(p.query) if not k.lower().startswith(("utm_", "fbclid", "gclid")))
    norm = urlunsplit((p.scheme.lower(), p.netloc.lower(), p.path, urlencode(q), ""))
    return hashlib.sha1(norm.encode()).hexdigest()


def _text(s: str | None, limit: int) -> str:
    s = html.unescape(re.sub(r"<[^>]+>", " ", s or ""))
    return re.sub(r"\s+", " ", s).strip()[:limit]


def base_symbol(ticker: str) -> str:
    return re.sub(r"\.(NS|BO)$", "", ticker.strip().upper())


def load_themes(path: str = THEMES_PATH) -> dict:
    with open(path, encoding="utf-8") as f:
        return yaml.safe_load(f) or {}


# ----------------------------------------------------------------------------------------------- linker
def _word(pat: str) -> str:
    # Boundaries that treat & and . as part of a name (M&M, L&T) without needing \b on both sides.
    return r"(?<![A-Za-z0-9&])" + pat + r"(?![A-Za-z0-9&])"


def build_index(instruments: list[dict], themes: dict) -> dict:
    """Patterns per ticker, and each ticker's sector."""
    aliases = {k.upper(): v for k, v in (themes.get("aliases") or {}).items()}
    pats, sector, by_base = {}, {}, {}
    for r in instruments:
        t = r["ticker"]
        b = base_symbol(t)
        by_base[b] = t
        sector[t] = r.get("sector")
        names = set(aliases.get(b, []))
        nm = NAME_SUFFIXES.sub("", (r.get("name") or "").strip()).strip(" ,.&")
        if len(nm) >= 4:
            names.add(nm)
        alts = [re.escape(n) for n in sorted(names, key=len, reverse=True)]
        if len(b) >= 2 and b not in SYMBOL_STOPWORDS:
            alts.append(re.escape(b))
        if alts:
            pats[t] = re.compile(_word("(?:" + "|".join(alts) + ")"))
    tpats = {name: re.compile(_word("(?:" + "|".join(re.escape(k) for k in spec.get("keywords", [])) + ")"), re.I)
             for name, spec in (themes.get("themes") or {}).items()}
    return {"pats": pats, "sector": sector, "by_base": by_base, "themes": tpats}


def link(headline: str, summary: str, hints: list[str], index: dict, themes: dict) -> Link:
    text = f"{headline} {summary}"
    syms = {t for t, p in index["pats"].items() if p.search(text)}
    syms |= {index["by_base"][base_symbol(h)] for h in hints if base_symbol(h) in index["by_base"]}
    th = sorted(n for n, p in index["themes"].items() if p.search(text))
    secs = {index["sector"][s] for s in syms if index["sector"].get(s)}
    for n in th:
        secs |= set((themes.get("themes") or {}).get(n, {}).get("sectors", []))
    return Link(sorted(syms)[:20], sorted(secs)[:10], th[:10])


# ----------------------------------------------------------------------------------------------- parsers
def parse_finnhub(payload: bytes, source: str = "finnhub") -> list[Item]:
    out = []
    for d in json.loads(payload or b"[]"):
        url = d.get("url") or ""
        if not url.startswith("https://") or not d.get("headline") or not d.get("datetime"):
            continue
        hints = [s for s in (d.get("related") or "").split(",") if s]
        out.append(Item(source, "news", url[:600], _text(d["headline"], 300), _text(d.get("summary"), 600),
                        dt.datetime.fromtimestamp(int(d["datetime"]), UTC), hints))
    return out


def parse_rss(xml: bytes, source: str) -> list[Item]:
    out = []
    root = ET.fromstring(xml)
    for it in root.iter("item"):
        title, url, pub = it.findtext("title"), (it.findtext("link") or "").strip(), it.findtext("pubDate")
        if not title or not url.startswith("https://") or not pub:
            continue
        try:
            when = email.utils.parsedate_to_datetime(pub).astimezone(UTC)
        except (TypeError, ValueError):
            continue
        out.append(Item(source, "news", url[:600], _text(title, 300), _text(it.findtext("description"), 600), when))
    return out


def parse_sec_submissions(payload: bytes, since: dt.datetime) -> list[Item]:
    d = json.loads(payload)
    rec = d.get("filings", {}).get("recent", {})
    cik = str(int(d.get("cik", "0")))
    out = []
    for i, form in enumerate(rec.get("form", [])):
        if form not in MATERIAL_SEC_FORMS:
            continue
        when = dt.datetime.fromisoformat(rec["acceptanceDateTime"][i].replace("Z", "+00:00"))
        if when < since:
            continue
        acc = rec["accessionNumber"][i].replace("-", "")
        desc = rec.get("primaryDocDescription", [""] * (i + 1))[i] or form
        url = f"https://www.sec.gov/Archives/edgar/data/{cik}/{acc}/{rec['primaryDocument'][i]}"
        out.append(Item("sec", "filing", url, _text(f"{d.get('name', '')}: {form} — {desc}", 300), "", when,
                        list(d.get("tickers") or [])))
    return out


# ----------------------------------------------------------------------------------------------- rows
def to_row(it: Item, ln: Link) -> dict:
    return {"url_hash": url_hash(it.url), "source": it.source[:40], "kind": it.kind, "url": it.url[:600],
            "headline": it.headline[:300], "summary": it.summary[:600], "published_at": it.published_at.isoformat(),
            "symbols": ln.symbols, "sectors": ln.sectors, "themes": ln.themes}


def price_marks(news_id: int, published: dt.datetime, symbols: list[str], quotes: dict, index_of: dict,
                window: dt.timedelta = dt.timedelta(minutes=15)) -> list[dict]:
    """Each linked symbol's last price at publication, only from a quote within `window` of it."""
    rows = []
    for s in symbols:
        q = quotes.get(s)
        if not q or abs(q[1] - published) > window:
            continue
        ix = index_of.get(s)
        iq = quotes.get(ix) if ix else None
        ok_ix = iq is not None and abs(iq[1] - published) <= window
        rows.append({"news_id": news_id, "symbol": s, "ltp": q[0], "index_symbol": ix if ok_ix else None,
                     "index_ltp": iq[0] if ok_ix else None, "quote_ts": q[1].isoformat()})
    return rows


# ----------------------------------------------------------------------------------------------- network
def _get(url: str, headers: dict | None = None, timeout: float = 20) -> bytes:
    import httpx
    r = httpx.get(url, headers=headers or {}, timeout=timeout, follow_redirects=True)
    r.raise_for_status()
    return r.content


def fetch_finnhub(symbols: list[str], since: dt.date, key: str) -> list[Item]:
    """Company news for US symbols plus general market news (Finnhub free tier: 60 calls/min)."""
    import time
    items = parse_finnhub(_get(f"https://finnhub.io/api/v1/news?category=general&token={key}"), "finnhub")
    today = dt.date.today().isoformat()
    for s in symbols:
        items += parse_finnhub(_get(f"https://finnhub.io/api/v1/company-news?symbol={s}&from={since}&to={today}&token={key}"))
        time.sleep(1.1)
    return items


def fetch_sec(symbols: list[str], since: dt.datetime, user_agent: str) -> list[Item]:
    """Recent material filings for US symbols. SEC asks for a descriptive User-Agent and at most 10 requests/s."""
    import time
    h = {"User-Agent": user_agent}
    ciks = {v["ticker"]: v["cik_str"] for v in json.loads(_get("https://www.sec.gov/files/company_tickers.json", h)).values()}
    items = []
    for s in symbols:
        if s in ciks:
            items += parse_sec_submissions(_get(f"https://data.sec.gov/submissions/CIK{int(ciks[s]):010d}.json", h), since)
            time.sleep(0.2)
    return items


def fetch_rss(feeds: dict[str, str]) -> list[Item]:
    items = []
    for name, url in feeds.items():
        try:
            items += parse_rss(_get(url), f"rss:{name}")
        except Exception as e:  # one bad feed must not stop the rest
            print(f"rss {name}: {type(e).__name__}")
    return items
