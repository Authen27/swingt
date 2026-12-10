import datetime as dt
import json

from swingt import news

UTC = dt.timezone.utc

INST = [
    {"ticker": "TCS.NS", "name": "Tata Consultancy Services", "sector": "IT", "market": "IN"},
    {"ticker": "INFY.NS", "name": "Infosys", "sector": "IT", "market": "IN"},
    {"ticker": "RELIANCE.NS", "name": "Reliance Industries", "sector": "Energy", "market": "IN"},
    {"ticker": "BPCL.NS", "name": "Bharat Petroleum Corporation", "sector": "Energy", "market": "IN"},
    {"ticker": "ASIANPAINT.NS", "name": "Asian Paints", "sector": "Consumer", "market": "IN"},
    {"ticker": "AAPL", "name": "Apple", "sector": "Technology", "market": "US"},
    {"ticker": "M&M.NS", "name": "Mahindra & Mahindra", "sector": "Auto", "market": "IN"},
]
THEMES = news.load_themes()
IDX = news.build_index(INST, THEMES)


def test_url_hash_ignores_tracking_and_case():
    a = news.url_hash("https://Example.com/a/b?utm_source=x&id=7#top")
    assert a == news.url_hash("https://example.com/a/b?id=7")
    assert a != news.url_hash("https://example.com/a/b?id=8")


def test_links_named_companies_by_name_symbol_and_alias():
    r = news.link("Tata Consultancy Services wins $2 bn deal; Infosys shares slip", "", [], IDX, THEMES)
    assert r.symbols == ["INFY.NS", "TCS.NS"]
    assert "IT" in r.sectors
    r2 = news.link("TCS and M&M announce results date", "", [], IDX, THEMES)
    assert r2.symbols == ["M&M.NS", "TCS.NS"]


def test_does_not_link_common_words_or_lowercase_symbols():
    r = news.link("All eyes on the apple harvest; it was a quiet day", "", [], IDX, THEMES)
    assert r.symbols == []


def test_themes_bring_their_sectors_and_hint_symbols_are_kept():
    r = news.link("Brent crude jumps 4% after supply cut", "", [], IDX, THEMES)
    assert "crude-oil" in r.themes
    assert "Energy" in r.sectors
    r2 = news.link("Company files quarterly report", "", ["AAPL"], IDX, THEMES)
    assert r2.symbols == ["AAPL"]


def test_parse_finnhub():
    payload = json.dumps([{"datetime": 1796900000, "headline": "Apple unveils new chip", "summary": "s" * 900,
                           "url": "https://news.example.com/x", "related": "AAPL", "source": "Reuters"}]).encode()
    items = news.parse_finnhub(payload)
    assert items[0].headline == "Apple unveils new chip"
    assert items[0].hints == ["AAPL"]
    assert len(items[0].summary) <= 600
    assert items[0].published_at.tzinfo is not None


def test_parse_rss():
    xml = b"""<?xml version="1.0"?><rss><channel>
      <item><title>Infosys raises guidance</title><link>https://feeds.example.in/a</link>
      <pubDate>Thu, 10 Dec 2026 09:30:00 +0530</pubDate><description>&lt;p&gt;Infosys said&lt;/p&gt;</description></item>
      <item><title>No link here</title></item>
    </channel></rss>"""
    items = news.parse_rss(xml, "rss:et-markets")
    assert len(items) == 1
    assert items[0].published_at == dt.datetime(2026, 12, 10, 4, 0, tzinfo=UTC)
    assert items[0].summary == "Infosys said"


def test_parse_sec_submissions_keeps_material_forms():
    data = {"cik": "320193", "name": "Apple Inc.", "tickers": ["AAPL"], "filings": {"recent": {
        "accessionNumber": ["0000320193-26-000101", "0000320193-26-000102"], "form": ["8-K", "4"],
        "acceptanceDateTime": ["2026-12-10T16:30:12.000Z", "2026-12-10T17:00:00.000Z"],
        "primaryDocument": ["a8k.htm", "f4.xml"], "primaryDocDescription": ["Results of operations", "Form 4"]}}}
    items = news.parse_sec_submissions(json.dumps(data).encode(), since=dt.datetime(2026, 12, 9, tzinfo=UTC))
    assert len(items) == 1
    assert items[0].kind == "filing"
    assert items[0].url == "https://www.sec.gov/Archives/edgar/data/320193/000032019326000101/a8k.htm"
    assert items[0].headline.startswith("Apple Inc.: 8-K")
    assert items[0].hints == ["AAPL"]


def test_price_marks_only_near_publication():
    pub = dt.datetime(2026, 12, 10, 5, 0, tzinfo=UTC)
    quotes = {"TCS.NS": (3450.0, pub + dt.timedelta(minutes=5)), "INFY.NS": (1600.0, pub - dt.timedelta(hours=2)),
              "^NSEI": (24000.0, pub + dt.timedelta(minutes=3))}
    rows = news.price_marks(7, pub, ["TCS.NS", "INFY.NS"], quotes, {"TCS.NS": "^NSEI", "INFY.NS": "^NSEI"})
    assert rows == [{"news_id": 7, "symbol": "TCS.NS", "ltp": 3450.0, "index_symbol": "^NSEI", "index_ltp": 24000.0,
                     "quote_ts": (pub + dt.timedelta(minutes=5)).isoformat()}]


def test_rows_are_valid_for_the_table():
    it = news.Item(source="rss:x", kind="news", url="https://a.example/b", headline="H" * 400, summary="",
                   published_at=dt.datetime(2026, 12, 10, tzinfo=UTC), hints=[])
    row = news.to_row(it, news.Link(["TCS.NS"], ["IT"], []))
    assert len(row["headline"]) == 300
    assert row["url_hash"] == news.url_hash("https://a.example/b")
