"""Mutual funds: AMFI daily NAVs, mfapi.in history, AMFI open NFOs, and matching to your interests.

Sources (all free, no key):
  AMFI NAVAll.txt              every scheme's latest NAV, with AMC and SEBI category headings
  api.mfapi.in/mf/{code}       full NAV history for one scheme (used once per scheme to backfill)
  amfiindia.com/api/new-fund-offer   currently open NFOs (scheme + AMC; no dates in this feed)
"""
import json
import re
import time
import datetime as dt
import numpy as np
import pandas as pd

from .sources import http_get

NAVALL_URLS = ["https://www.amfiindia.com/spages/NAVAll.txt",
               "https://portal.amfiindia.com/spages/NAVAll.txt"]
MFAPI_URL = "https://api.mfapi.in/mf/{code}"
NFO_URL = "https://www.amfiindia.com/api/new-fund-offer"

CAT_RE = re.compile(r"^(Open Ended|Close Ended|Interval Fund)[^()]*\((.+)\)\s*$", re.I)


def parse_navall(text: str) -> tuple[list[dict], list[tuple]]:
    """Returns (schemes, navs). schemes: code,name,amc,category,structure,isin. navs: (code, iso_date, nav)."""
    schemes, navs = [], []
    structure = category = amc = None
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("Scheme Code"):
            continue
        if ";" not in line:
            m = CAT_RE.match(line)
            if m:
                structure, category = m.group(1).title(), m.group(2).strip()
            else:
                amc = line
            continue
        parts = line.split(";")
        if len(parts) < 6 or not parts[0].strip().isdigit():
            continue
        code = int(parts[0])
        name = parts[3].strip()
        isin = parts[1].strip() if parts[1].strip() not in ("-", "") else parts[2].strip()
        schemes.append({"code": code, "name": name, "amc": amc, "category": category,
                        "structure": structure, "isin": isin})
        try:
            nav = float(parts[4])
            d = dt.datetime.strptime(parts[5].strip(), "%d-%b-%Y").date().isoformat()
            navs.append((code, d, nav))
        except ValueError:
            pass  # N.A. NAVs
    return schemes, navs


def fetch_navall() -> str:
    last = None
    for u in NAVALL_URLS:
        try:
            return http_get(u, timeout=60).decode("utf-8", errors="replace")
        except Exception as e:
            last = e
    raise RuntimeError(f"AMFI NAVAll unreachable: {last}")


def parse_mfapi(payload: dict) -> list[tuple]:
    code = int(payload["meta"]["scheme_code"])
    out = []
    for r in payload.get("data", []):
        try:
            d = dt.datetime.strptime(r["date"], "%d-%m-%Y").date().isoformat()
            out.append((code, d, float(r["nav"])))
        except (ValueError, KeyError):
            continue
    return out


def fetch_history(code: int) -> list[tuple]:
    return parse_mfapi(json.loads(http_get(MFAPI_URL.format(code=code), timeout=30)))


def parse_nfo(payload: dict) -> list[dict]:
    rows = []
    for g in payload.get("NewFundOffer", []):
        for it in g.get("items", []):
            rows.append({"scheme_id": int(it.get("Scheme_Id", 0)), "amc": it.get("MutualFund", g.get("MutualFund")),
                         "name": it.get("SchemeName", "").strip()})
    return rows


def fetch_nfos() -> list[dict]:
    raw = http_get(NFO_URL, headers={"Referer": "https://www.amfiindia.com/new-fund-offer",
                                     "Accept": "application/json"})
    return parse_nfo(json.loads(raw))


# ------------------------------------------------------------------ interest matching
def _has_any(text: str, words: list[str]) -> bool:
    t = text.lower()
    return any(w.lower() in t for w in words)


def match_schemes(schemes: pd.DataFrame, cfg: dict) -> pd.DataFrame:
    i = cfg["interests"]
    df = schemes.copy()
    m = df["structure"].fillna("").str.startswith("Open")
    if i.get("mf_categories"):
        m &= df["category"].fillna("").apply(lambda c: _has_any(c, i["mf_categories"]))
    if i.get("direct_growth_only", True):
        n = df["name"].str.lower()
        m &= n.str.contains("direct") & n.str.contains("growth")
    if i.get("mf_include_keywords"):
        m &= df["name"].apply(lambda n: _has_any(n, i["mf_include_keywords"]))
    if i.get("mf_exclude_keywords"):
        m &= ~df["name"].apply(lambda n: _has_any(n, i["mf_exclude_keywords"]))
    if i.get("mf_exclude_amcs"):
        m &= ~df["amc"].fillna("").apply(lambda a: _has_any(a, i["mf_exclude_amcs"]))
    m |= df["code"].isin(i.get("mf_watchlist_codes") or [])
    return df[m]


def nfo_matches(name: str, cfg: dict) -> bool:
    i = cfg["interests"]
    if i.get("nfo_exclude_keywords") and _has_any(name, i["nfo_exclude_keywords"]):
        return False
    words = (i.get("mf_categories") or []) + (i.get("mf_include_keywords") or []) + (i.get("nfo_keywords") or [])
    return _has_any(name, words) if words else True


# ------------------------------------------------------------------ fund metrics
def _ret(s: pd.Series, days: int) -> float:
    s = s.dropna()
    if s.empty:
        return np.nan
    t = s.index[-1] - pd.Timedelta(days=days)
    past = s[s.index <= t]
    if past.empty:
        return np.nan
    yrs = days / 365.25
    r = s.iloc[-1] / past.iloc[-1]
    return (r ** (1 / yrs) - 1) * 100 if yrs > 1 else (r - 1) * 100


def fund_metrics(navs: pd.DataFrame, schemes: pd.DataFrame) -> pd.DataFrame:
    """One row per scheme: returns (1D,1M,3M,1Y abs; 3Y,5Y CAGR), 3Y vol, 3Y max drawdown, rank in category."""
    rows = []
    for code, g in navs.groupby("code"):
        s = g.set_index("date")["nav"].sort_index()
        s = s[~s.index.duplicated(keep="last")]
        w3 = s[s.index >= s.index[-1] - pd.Timedelta(days=3 * 365)]
        dr = w3.pct_change().dropna()
        rows.append({
            "code": code, "nav": s.iloc[-1], "nav_date": s.index[-1].date(),
            "chg_1d_pct": (s.iloc[-1] / s.iloc[-2] - 1) * 100 if len(s) > 1 else np.nan,
            "ret_1m_pct": _ret(s, 30), "ret_3m_pct": _ret(s, 91), "ret_1y_pct": _ret(s, 365),
            "cagr_3y_pct": _ret(s, 3 * 365), "cagr_5y_pct": _ret(s, 5 * 365),
            "vol_3y_pct": dr.std() * np.sqrt(252) * 100 if len(dr) > 60 else np.nan,
            "max_dd_3y_pct": ((w3 / w3.cummax()) - 1).min() * 100 if len(w3) > 60 else np.nan,
        })
    m = pd.DataFrame(rows)
    if m.empty:
        return m
    m = m.merge(schemes[["code", "name", "amc", "category"]], on="code", how="left")
    m["ret_per_risk_3y"] = m["cagr_3y_pct"] / m["vol_3y_pct"]
    m["rank_in_category"] = m.groupby("category")["ret_per_risk_3y"].rank(ascending=False, method="min")
    m["category_size"] = m.groupby("category")["code"].transform("count")
    return m


def refresh_mf(store, cfg: dict, backfill_limit: int = 400, pause_s: float = 0.25) -> str:
    """Daily: NAVAll -> schemes + today's NAVs; match interests; backfill history for newly matched; NFOs."""
    schemes, navs = parse_navall(fetch_navall())
    store.upsert_schemes(schemes)
    matched = match_schemes(pd.DataFrame(schemes), cfg)
    codes = set(matched["code"])
    store.set_matched(codes)
    store.upsert_navs([n for n in navs if n[0] in codes])
    todo = store.schemes(matched_only=True)
    todo = todo[todo["backfilled"] == 0]["code"].tolist()[:backfill_limit]
    for c in todo:
        try:
            store.upsert_navs(fetch_history(int(c)))
            store.mark_backfilled(int(c))
        except Exception:
            pass
        time.sleep(pause_s)
    nfo_note = ""
    try:
        nf = fetch_nfos()
        for r in nf:
            r["matched"] = nfo_matches(r["name"], cfg)
        store.upsert_nfos(nf)
        nfo_note = f", {len(nf)} open NFOs"
    except Exception as e:
        nfo_note = f", NFO feed failed ({e})"
    return f"{len(schemes)} schemes, {len(codes)} matched, {len(todo)} backfilled{nfo_note}"
