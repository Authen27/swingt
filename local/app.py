"""SwingT dashboard.   streamlit run app.py      (data comes from `python -m swingt.refresh`)"""
import os
import sys
import datetime as dt

import altair as alt
import numpy as np
import pandas as pd
import streamlit as st
import yaml

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from swingt import analytics, desk, mf  # noqa: E402
from swingt.store import Store  # noqa: E402
from swingt.journal import Journal  # noqa: E402

CONFIG = os.environ.get("SWINGT_CONFIG", "config.yaml")
st.set_page_config(page_title="SwingT", layout="wide", page_icon="📈")

SEV_ICON = {"ACTION": "🟠", "BLOCK": "⛔", "WATCH": "🟡", "OK": "🟢"}
_PCT_LABELS = {
    "chg_1d_pct": "1D %", "chg_1w_pct": "1W %", "chg_1m_pct": "1M %", "pct_from_52w_high": "From 52W high %",
    "rs_vs_nifty_3m_pct": "vs benchmark 3M %", "needs_pct": "Move needed %", "ret_1m_pct": "1M %",
    "ret_3m_pct": "3M %", "ret_1y_pct": "1Y %", "cagr_3y_pct": "3Y CAGR %", "cagr_5y_pct": "5Y CAGR %",
    "vol_3y_pct": "3Y volatility %", "max_dd_3y_pct": "3Y worst fall %", "weight_pct": "Weight %",
    "target_pct": "Target %", "drift_pts": "Drift (pts)", "pnl_pct": "P&L %"}
_NUM_LABELS = {"close": ("Close", "%.2f"), "vol_x_avg": ("Volume × avg", "%.1f×"), "rsi": ("RSI", "%.0f"),
               "nav": ("NAV", "%.2f"), "ret_per_risk_3y": ("Return per risk (3Y)", "%.2f"),
               "rank_in_category": ("Rank in category", "%d"), "category_size": ("Funds in category", "%d"),
               "trigger": ("Trigger", "%.2f"), "stop": ("Stop", "%.2f"), "target": ("Target", "%.2f")}
PCT = {c: st.column_config.NumberColumn(lbl, format="%.2f%%") for c, lbl in _PCT_LABELS.items()}
PCT.update({c: st.column_config.NumberColumn(lbl, format=f) for c, (lbl, f) in _NUM_LABELS.items()})
PCT.update({c: st.column_config.TextColumn(c.replace("_", " ").capitalize()) for c in
            ["symbol", "name", "market", "amc", "category", "setup", "status", "note", "direction", "regime", "sleeve"]})
LABELS = {"chg_1d_pct": "1D", "chg_1w_pct": "1W", "chg_1m_pct": "1M"}


@st.cache_resource
def load_cfg():
    with open(CONFIG) as f:
        return yaml.safe_load(f)


cfg = load_cfg()


@st.cache_resource
def get_store():
    return Store(cfg["data"]["store"])


@st.cache_data(ttl=600)
def load_all():
    store = get_store()
    wl = pd.read_csv(cfg["data"]["watchlist"])
    prep = analytics.prepare(store, cfg, wl)
    sectors = dict(zip(wl["ticker"], wl["sector"]))
    names = dict(zip(wl["ticker"], wl["name"]))
    snaps = []
    for m, p in prep.items():
        s = analytics.snapshot(p["data"], sectors, market=m)
        if not s.empty:
            snaps.append(s)
    snap = pd.concat(snaps, ignore_index=True) if snaps else pd.DataFrame()
    if not snap.empty:
        snap.insert(1, "name", snap["symbol"].map(names))
    holdings = pd.read_csv(cfg["data"]["holdings"]) if os.path.exists(cfg["data"]["holdings"]) else pd.DataFrame()
    trades = pd.DataFrame(Journal(cfg["journal_db"]).trades()) if os.path.exists(cfg["journal_db"]) else pd.DataFrame()
    if trades.empty:
        trades = pd.DataFrame(columns=["exit_date", "pnl"])
    lines, ctx = desk.brief(store, cfg, wl, holdings, trades, prep)
    return wl, prep, snap, lines, ctx, trades


@st.cache_data(ttl=600)
def load_mf():
    store = get_store()
    sch = store.schemes(matched_only=True)
    navs = store.nav_history(sch["code"].tolist())
    met = mf.fund_metrics(navs, sch) if not navs.empty else pd.DataFrame()
    return sch, navs, met, store.open_nfos()


wl, prep, snap, lines, ctx, trades = load_all()
store = get_store()
log = store.last_refresh()
is_demo = "demo" in set(log["kind"]) if not log.empty else False

# ------------------------------------------------------------------ header
st.title("SwingT")
c1, c2 = st.columns([3, 2])
with c1:
    st.caption("Rules decide. The dashboard reports. Nothing here is a forecast or advice.")
with c2:
    if not log.empty:
        st.caption(" · ".join(f"{r.kind}: {r.last_ok}" for r in log.itertuples()))
if is_demo:
    st.warning("DEMO DATA — synthetic prices and funds. Run `python -m swingt.refresh` for real data.")
if snap.empty:
    st.error("No price data yet. Run `python -m swingt.refresh` (or `--demo`) and reload.")
    st.stop()

tabs = st.tabs(["Desk brief", "Markets", "Movers", "Setups forming", "Portfolio", "Mutual funds & NFOs"])

# ------------------------------------------------------------------ 1. Desk brief
with tabs[0]:
    counts = pd.Series([l.severity for l in lines]).value_counts()
    k = st.columns(4)
    for i, sev in enumerate(["ACTION", "BLOCK", "WATCH", "OK"]):
        k[i].metric(f"{SEV_ICON[sev]} {sev}", int(counts.get(sev, 0)))
    for sec in ["Regime", "Circuit breakers", "Allocation", "Compliance", "Setups"]:
        sl = [l for l in lines if l.section == sec]
        if not sl:
            continue
        st.subheader(sec)
        for l in sl:
            st.markdown(f"{SEV_ICON[l.severity]} **{l.severity}** — {l.text}  \n<span style='color:gray;font-size:0.8em'>rule: `{l.rule}`</span>",
                        unsafe_allow_html=True)
    with st.expander("Standing orders", expanded=True):
        for i, s in enumerate(desk.STANDING_ORDERS, 1):
            st.markdown(f"{i}. {s}")
    st.download_button("Download brief (.txt)", desk.render_text(lines), file_name=f"desk-brief-{dt.date.today()}.txt")

# ------------------------------------------------------------------ 2. Markets
with tabs[1]:
    cols = st.columns(3)
    for i, (m, r) in enumerate(ctx["regimes"].items()):
        with cols[i % 3]:
            name = cfg["markets"][m]["name"]
            if r["state"] == "unknown":
                st.metric(name, "n/a")
                continue
            st.metric(f"{name} · {cfg['markets'][m]['benchmark']}", f"{r['close']:,.2f}", f"{r['chg_1d_pct']:+.2f}% today")
            st.caption(f"{'🟢 risk-on' if r['state'] == 'risk-on' else '⛔ risk-off'} · {r['dist_pct']:+.1f}% vs 200-day average")
            b = analytics.breadth(snap[snap["market"] == m])
            if b:
                st.caption(f"Watchlist breadth: {b['advancers']}↑ {b['decliners']}↓ · {b['pct_above_200dma']}% above 200-DMA · "
                           f"{b['new_highs']} new highs / {b['new_lows']} new lows")
    st.divider()
    m_sel = st.selectbox("Benchmark chart", list(cfg["markets"]), format_func=lambda m: cfg["markets"][m]["name"])
    bench = prep[m_sel]["bench"]
    if bench is not None:
        bdf = bench[["close"]].copy()
        bdf["200-day avg"] = bdf["close"].rolling(cfg["regime"]["sma_days"]).mean()
        bdf = bdf.iloc[-260:].reset_index().melt("date", var_name="series", value_name="value")
        st.altair_chart(alt.Chart(bdf).mark_line().encode(x="date:T", y=alt.Y("value:Q", scale=alt.Scale(zero=False)),
                                                          color="series:N").properties(height=320), width="stretch")

# ------------------------------------------------------------------ 3. Movers
with tabs[2]:
    f1, f2, f3 = st.columns([3, 1, 1])
    markets = f1.multiselect("Markets", list(cfg["markets"]), default=list(cfg["markets"]),
                             format_func=lambda m: cfg["markets"][m]["name"])
    hz = f2.selectbox("Horizon", list(LABELS), format_func=LABELS.get)
    n = f3.number_input("Top N", 3, 50, cfg["dashboard"]["top_n"])
    sub = snap[snap["market"].isin(markets)]
    show = ["symbol", "name", "market", "close", "chg_1d_pct", "chg_1w_pct", "chg_1m_pct", "vol_x_avg", "rsi", "pct_from_52w_high"]
    up, down = analytics.movers(sub, hz, int(n))
    a, b = st.columns(2)
    a.markdown(f"**Top gainers · {LABELS[hz]}**")
    a.dataframe(up[show], hide_index=True, column_config=PCT, width="stretch")
    b.markdown(f"**Top losers · {LABELS[hz]}**")
    b.dataframe(down[show], hide_index=True, column_config=PCT, width="stretch")
    st.markdown(f"**Unusual volume** (≥ {cfg['dashboard']['volume_spike_mult']}× 20-day average)")
    vs = analytics.volume_spikes(sub, cfg["dashboard"]["volume_spike_mult"])
    st.dataframe(vs[["symbol", "name", "market", "direction", "vol_x_avg", "chg_1d_pct", "close"]], hide_index=True,
                 column_config=PCT, width="stretch")
    h1, h2 = st.columns(2)
    h1.markdown("**New 52-week highs**")
    h1.dataframe(sub[sub["new_52w_high"]][["symbol", "name", "market", "close", "chg_1d_pct"]], hide_index=True, column_config=PCT)
    h2.markdown("**New 52-week lows**")
    h2.dataframe(sub[sub["new_52w_low"]][["symbol", "name", "market", "close", "chg_1d_pct"]], hide_index=True, column_config=PCT)
    if not sub.empty:
        heat = sub.dropna(subset=[hz])
        st.altair_chart(alt.Chart(heat).mark_bar().encode(
            x=alt.X(f"{hz}:Q", title=f"{LABELS[hz]} change %"), y=alt.Y("symbol:N", sort="-x", title=None),
            color=alt.condition(f"datum.{hz} > 0", alt.value("#2e7d32"), alt.value("#c62828")),
            tooltip=["name", "market", alt.Tooltip(f"{hz}:Q", format=".2f")]).properties(height=max(300, 16 * len(heat))),
            width="stretch")

# ------------------------------------------------------------------ 4. Setups forming
with tabs[3]:
    st.info("These are not predictions. A setup is a rule your backtester tests. 'Near' means one small move from "
            "triggering. The edge table shows what happened historically after each setup on this data — compare it to "
            "the base rate. If the setup isn't clearly better than 'any day', it isn't an edge.")
    trig, near = ctx["triggered"], ctx["near"]
    st.markdown("**Triggered on the last close**")
    if trig.empty:
        st.write("None.")
    else:
        trig = trig.assign(regime=trig["market"].map(lambda m: ctx["regimes"][m]["state"]))
        st.dataframe(trig, hide_index=True, column_config=PCT, width="stretch")
    st.markdown(f"**Within {cfg['dashboard']['near_trigger_pct']}% of a trigger** (closing above `trigger` fires it)")
    if near.empty:
        st.write("None.")
    else:
        near = near.assign(regime=near["market"].map(lambda m: ctx["regimes"][m]["state"]))
        st.dataframe(near, hide_index=True, column_config=PCT, width="stretch")
    st.divider()
    hzn = st.slider("Edge horizon (sessions)", 2, 20, cfg["dashboard"]["edge_horizon_days"])
    em = st.selectbox("Market for edge stats", list(cfg["markets"]), format_func=lambda m: cfg["markets"][m]["name"])
    st.dataframe(analytics.setup_edge(prep[em]["data"], cfg, hzn), hide_index=True, width="stretch")
    st.caption("Sample sizes on a small watchlist are tiny; widen the watchlist before trusting any of these numbers.")
    st.divider()
    pick = st.selectbox("Chart", sorted(snap["symbol"]))
    mk = snap.loc[snap["symbol"] == pick, "market"].iloc[0]
    df = prep[mk]["data"][pick].iloc[-200:].reset_index()
    base = alt.Chart(df).encode(x="date:T")
    lines_c = base.transform_fold(["close", "ema_fast", "ema_slow", "sma_trend"], as_=["series", "value"]).mark_line().encode(
        y=alt.Y("value:Q", scale=alt.Scale(zero=False)), color=alt.Color("series:N", legend=alt.Legend(orient="bottom")))
    rsi_c = base.mark_line(color="#7b1fa2").encode(y=alt.Y("rsi:Q", scale=alt.Scale(domain=[0, 100]))).properties(height=120)
    st.altair_chart(alt.vconcat(lines_c.properties(height=320), rsi_c), width="stretch")

# ------------------------------------------------------------------ 5. Portfolio
with tabs[4]:
    h = ctx.get("holdings")
    al = ctx.get("allocation")
    if h is None or h.empty or h["value_inr"].sum() <= 0:
        st.write("Add your holdings to `data/holdings.csv` (sleeve, ticker, qty, avg_cost, currency, account).")
    else:
        st.metric("Total investable assets", f"₹{h['value_inr'].sum():,.0f}")
        bars = al.melt("sleeve", ["weight_pct", "target_pct"], var_name="kind", value_name="pct")
        st.altair_chart(alt.Chart(bars).mark_bar().encode(
            x=alt.X("pct:Q", title="% of assets"), y=alt.Y("kind:N", title=None), row=alt.Row("sleeve:N", title=None),
            color="kind:N").properties(height=40), width="stretch")
        st.dataframe(al, hide_index=True, column_config={**PCT, "value_inr": st.column_config.NumberColumn(format="₹%.0f"),
                                                         "to_target_inr": st.column_config.NumberColumn(format="₹%.0f")})
        st.dataframe(h, hide_index=True, column_config={**PCT, "value_inr": st.column_config.NumberColumn(format="₹%.0f")})
    st.markdown("**Swing book (journal)**")
    if os.path.exists(cfg["journal_db"]):
        j = Journal(cfg["journal_db"])
        st.dataframe(pd.DataFrame(j.open_positions()), hide_index=True)
        if not trades.empty and "symbol" in trades:
            st.dataframe(trades, hide_index=True)
    else:
        st.write("No journal yet — the swing system writes it once you run scan/place.")

# ------------------------------------------------------------------ 6. Mutual funds & NFOs
with tabs[5]:
    sch, navs, met, nfos = load_mf()
    if met.empty:
        st.write("No fund data yet. Run `python -m swingt.refresh --mf`.")
    else:
        cats = sorted(met["category"].dropna().unique())
        f1, f2 = st.columns([3, 1])
        csel = f1.multiselect("Categories (from your interests)", cats, default=cats)
        sort = f2.selectbox("Rank by", ["ret_per_risk_3y", "cagr_3y_pct", "ret_1y_pct", "max_dd_3y_pct", "chg_1d_pct"])
        # max drawdown is negative: "best" is the value closest to zero, i.e. the largest — so descending works for all
        mm = met[met["category"].isin(csel)].sort_values(sort, ascending=False)
        st.caption("Ranked within the funds matching your interest filters. Return per unit of volatility over 3 years "
                   "is the default because raw return rewards whoever took the most risk.")
        cols = ["name", "amc", "category", "nav", "nav_date", "chg_1d_pct", "ret_1m_pct", "ret_3m_pct", "ret_1y_pct",
                "cagr_3y_pct", "cagr_5y_pct", "vol_3y_pct", "max_dd_3y_pct", "ret_per_risk_3y", "rank_in_category", "category_size"]
        st.dataframe(mm[cols], hide_index=True, column_config=PCT, width="stretch")
        a, b = st.columns(2)
        a.markdown("**NAV movers today — up**")
        a.dataframe(mm.nlargest(8, "chg_1d_pct")[["name", "category", "chg_1d_pct"]], hide_index=True, column_config=PCT)
        b.markdown("**NAV movers today — down**")
        b.dataframe(mm.nsmallest(8, "chg_1d_pct")[["name", "category", "chg_1d_pct"]], hide_index=True, column_config=PCT)
        comp = st.multiselect("Compare NAV growth (rebased to 100)", mm["name"].tolist(), default=mm["name"].head(3).tolist())
        if comp:
            codes = mm.loc[mm["name"].isin(comp), ["code", "name"]]
            nv = navs.merge(codes, on="code")
            nv = nv[nv["date"] >= nv["date"].max() - pd.Timedelta(days=3 * 365)]
            nv["rebased"] = nv.groupby("name")["nav"].transform(lambda s: 100 * s / s.iloc[0])
            st.altair_chart(alt.Chart(nv).mark_line().encode(x="date:T", y="rebased:Q", color=alt.Color("name:N", legend=alt.Legend(orient="bottom"))),
                            width="stretch")
    st.subheader("Open NFOs")
    st.caption("Desk rule: an NFO has no track record. It earns money only if it offers exposure your portfolio cannot "
               "already get from an existing fund with history — e.g. a new index or asset class.")
    if nfos.empty:
        st.write("No NFO data.")
    else:
        st.dataframe(nfos.assign(matches_interests=nfos["matched"].astype(bool))[["name", "amc", "matches_interests", "seen_first"]],
                     hide_index=True, width="stretch")
