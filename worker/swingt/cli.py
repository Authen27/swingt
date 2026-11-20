"""SwingT daily workflow.

  python -m swingt.cli scan              # ~16:00 IST: EOD scan -> proposals to Telegram
  python -m swingt.cli approve TCS INFY  # you: approve the ones you want (or `approve --all`)
  python -m swingt.cli place             # ~09:10 IST next day: limit buys (+ GTT in paper mode)
  python -m swingt.cli reconcile         # ~09:30 IST (live): attach GTT OCO to filled buys
  python -m swingt.cli manage            # ~15:45 IST: detect exits, trail stops, time stops
  python -m swingt.cli report            # journal stats
  python -m swingt.cli backtest --synthetic | --csv-dir data/eod
"""
import argparse
import datetime as dt
import os
import sys
import yaml
import pandas as pd

from . import indicators, strategy, risk, costs, fundamentals, alerts, backtest
from .journal import Journal
from .broker import PaperBroker, KiteBroker
from .data import CsvData, KiteData, synthetic


def load_cfg(path="config.yaml") -> dict:
    with open(path) as f:
        return yaml.safe_load(f)


def kite_client(cfg):
    from kiteconnect import KiteConnect  # pip install kiteconnect
    b = cfg["broker"]
    k = KiteConnect(api_key=os.environ[b["api_key_env"]])
    k.set_access_token(os.environ[b["access_token_env"]])
    return k


def data_source(cfg, args):
    if getattr(args, "csv_dir", None):
        return CsvData(args.csv_dir)
    return KiteData(kite_client(cfg))


def equity_now(cfg, j: Journal) -> float:
    realised = sum(t["pnl"] for t in j.trades())
    return cfg["capital"]["starting_inr"] + realised


# ---------------------------------------------------------------- scan
def cmd_scan(cfg, args):
    j = Journal(cfg["journal_db"])
    src = data_source(cfg, args)
    uni = pd.read_csv(cfg["universe"]["file"])
    sectors = dict(zip(uni["symbol"], uni.get("sector", "")))
    allowed = set(uni["symbol"])
    qrank = {}
    if os.path.exists(cfg["fundamentals"]["file"]):
        q = fundamentals.quality_filter(fundamentals.load(cfg["fundamentals"]["file"]), cfg)
        allowed &= set(q["symbol"])
        qrank = dict(zip(q["symbol"], q["quality_score"]))
    bench = src.daily(cfg["universe"]["benchmark"])
    mult = strategy.regime_multiplier(bench, cfg)
    if mult == 0:
        alerts.send("*SwingT*: Nifty below 200-DMA — no new longs today. Manage exits only.", cfg)
        return

    equity = equity_now(cfg, j)
    book = j.open_positions()
    held = {p["symbol"] for p in book}
    sigs = []
    for s in sorted(allowed - held):
        try:
            df = indicators.enrich(src.daily(s), cfg, bench["close"])
        except Exception as e:
            print(f"skip {s}: {e}", file=sys.stderr)
            continue
        t = df.iloc[-1]
        if t.close < cfg["universe"]["min_price_inr"] or t.turnover_cr < cfg["universe"]["min_avg_turnover_cr"]:
            continue
        sig = strategy.evaluate(s, df, cfg)
        if sig:
            sigs.append(sig)
    sigs.sort(key=lambda x: (x.rs if x.rs == x.rs else 0, qrank.get(x.symbol, 0)), reverse=True)

    lines = [f"*SwingT scan {dt.date.today()}* — equity ₹{equity:,.0f}, regime x{mult}"]
    for sig in sigs:
        qty = risk.position_size(equity, sig.ref_close, sig.stop, cfg, mult)
        ok, why = risk.can_add(book, sectors.get(sig.symbol, ""), qty * sig.risk_per_share, equity, cfg)
        decision = "proposed" if ok and qty > 0 else "rejected"
        j.log_signal(sig.to_dict(), qty, decision, why)
        if decision == "proposed":
            book.append({"sector": sectors.get(sig.symbol, ""), "qty": qty, "entry": sig.ref_close, "stop": sig.stop})
            lines.append(f"• {sig.symbol} [{sig.setup}] close {sig.ref_close:.1f} stop {sig.stop:.1f} "
                         f"tgt {sig.target:.1f} qty {qty} risk ₹{qty * sig.risk_per_share:,.0f}")
    if len(lines) == 1:
        lines.append("No setups today.")
    else:
        lines.append("Approve with: `approve SYMBOL ...` before 09:00.")
    alerts.send("\n".join(lines), cfg)


def cmd_approve(cfg, args):
    j = Journal(cfg["journal_db"])
    last = j.db.execute("SELECT MAX(scan_date) FROM signals").fetchone()[0]
    if args.all:
        j.db.execute("UPDATE signals SET decision='approved' WHERE scan_date=? AND decision='proposed'", (last,))
    else:
        for s in args.symbols:
            j.db.execute("UPDATE signals SET decision='approved' WHERE scan_date=? AND symbol=? AND decision='proposed'",
                         (last, s.upper()))
    j.db.commit()
    print(f"approved for {last}: {[r['symbol'] for r in j.pending_signals(last)]}")


# ---------------------------------------------------------------- place / reconcile
def cmd_place(cfg, args):
    j = Journal(cfg["journal_db"])
    live = cfg["mode"] == "live"
    br = KiteBroker(kite_client(cfg)) if live else PaperBroker()
    uni = pd.read_csv(cfg["universe"]["file"])
    sectors = dict(zip(uni["symbol"], uni.get("sector", "")))
    last = j.db.execute("SELECT MAX(scan_date) FROM signals").fetchone()[0]
    for s in j.pending_signals(last):
        limit = s["ref_close"] * 1.005  # chase at most 0.5%
        oid = br.buy_limit(s["symbol"], s["qty"], limit)
        gid = None if live else br.place_oco(s["symbol"], s["qty"], limit, s["stop"], s["target"])
        j.add_position(symbol=s["symbol"], sector=sectors.get(s["symbol"], ""), setup=s["setup"],
                       entry_date=dt.date.today().isoformat(), entry=limit, qty=s["qty"], stop=s["stop"],
                       initial_stop=s["stop"], target=s["target"], order_id=oid, gtt_id=gid, mode=br.mode)
        j.db.execute("UPDATE signals SET decision='placed' WHERE id=?", (s["id"],))
        j.db.commit()
        alerts.send(f"{br.mode.upper()} BUY {s['symbol']} x{s['qty']} @≤{limit:.1f}", cfg)


def cmd_reconcile(cfg, args):
    if cfg["mode"] != "live":
        print("paper mode: nothing to reconcile")
        return
    j = Journal(cfg["journal_db"])
    kite = kite_client(cfg)
    br = KiteBroker(kite)
    orders = {o["order_id"]: o for o in kite.orders()}
    for p in j.open_positions():
        if p["gtt_id"]:
            continue
        o = orders.get(p["order_id"])
        if not o:
            continue
        if o["status"] == "COMPLETE":
            fill = float(o["average_price"])
            gid = br.place_oco(p["symbol"], p["qty"], fill, p["stop"], p["target"])
            j.add_position(**{**p, "entry": fill, "gtt_id": gid, "id": p["id"]})
            alerts.send(f"FILLED {p['symbol']} @ {fill:.1f}; GTT OCO {gid} set", cfg)
        elif o["status"] in ("CANCELLED", "REJECTED"):
            j.db.execute("DELETE FROM positions WHERE symbol=?", (p["symbol"],)); j.db.commit()
            alerts.send(f"{p['symbol']} buy {o['status']} — dropped", cfg)


# ---------------------------------------------------------------- manage (EOD)
def cmd_manage(cfg, args):
    j = Journal(cfg["journal_db"])
    src = data_source(cfg, args)
    live = cfg["mode"] == "live"
    br = KiteBroker(kite_client(cfg)) if live else PaperBroker()
    holdings = {h["tradingsymbol"]: h for h in br.kite.holdings()} if live else {}
    msgs = []
    for p in j.open_positions():
        df = indicators.enrich(src.daily(p["symbol"]), cfg)
        today = df.iloc[-1]
        exit_px, reason = None, None
        # paper realism: on entry day, a limit buy only fills if price traded at/below it
        if not live and str(df.index[-1].date()) == p["entry_date"] and today.low > p["entry"]:
            j.db.execute("DELETE FROM positions WHERE symbol=?", (p["symbol"],)); j.db.commit()
            msgs.append(f"✗ {p['symbol']}: paper limit not filled — dropped")
            continue
        if live:
            if p["gtt_id"] and p["symbol"] not in holdings:  # GTT fired and position is gone
                exit_px, reason = float(today.close), "gtt-fired (check contract note)"
        else:
            if today.low <= p["stop"]:
                exit_px, reason = min(p["stop"], today.open), "stop"
            elif today.high >= p["target"]:
                exit_px, reason = max(p["target"], today.open), "target"
        held_days = (df.index > pd.Timestamp(p["entry_date"])).sum()
        if exit_px is None and held_days >= cfg["exits"]["time_stop_days"]:
            msgs.append(f"⏱ {p['symbol']}: time stop hit ({held_days}d) — sell at open tomorrow")
        if exit_px is not None:
            c = costs.round_trip(p["entry"] * p["qty"], exit_px * p["qty"], cfg)
            j.close_position(p["symbol"], exit_px, reason, c)
            msgs.append(f"EXIT {p['symbol']} {reason} @ {exit_px:.1f}")
            continue
        # trail after +1R
        r = p["entry"] - p["initial_stop"]
        if today.close >= p["entry"] + r and today.trail_ema > p["stop"]:
            new_stop = round(float(today.trail_ema), 1)
            gid = br.modify_oco(p["gtt_id"], p["symbol"], p["qty"], float(today.close), new_stop, p["target"]) \
                if p["gtt_id"] else None
            j.update_stop(p["symbol"], new_stop, gid)
            msgs.append(f"↑ {p['symbol']} stop trailed to {new_stop}")
    alerts.send("*SwingT manage*\n" + ("\n".join(msgs) if msgs else "No changes."), cfg)


# ---------------------------------------------------------------- report / backtest
def cmd_report(cfg, args):
    j = Journal(cfg["journal_db"])
    t = pd.DataFrame(j.trades())
    if t.empty:
        print("no closed trades yet"); return
    print(f"trades {len(t)} | win% {100 * (t.pnl > 0).mean():.1f} | avg R {t.r_multiple.mean():.2f} | "
          f"net P&L ₹{t.pnl.sum():,.0f} | costs ₹{t.costs.sum():,.0f}")
    print(t.groupby("setup")[["pnl", "r_multiple"]].agg(["count", "mean", "sum"]).round(2))


def cmd_backtest(cfg, args):
    if args.synthetic:
        prices = {f"SYN{i:02d}": synthetic(seed=i, drift=0.0003 + 0.0001 * (i % 5)) for i in range(25)}
        bench = synthetic(seed=999, drift=0.0004, vol=0.010)
        sectors = {s: f"S{i % 6}" for i, s in enumerate(prices)}
    else:
        src = CsvData(args.csv_dir)
        uni = pd.read_csv(cfg["universe"]["file"])
        prices = {s: src.daily(s) for s in uni["symbol"] if os.path.exists(os.path.join(args.csv_dir, f"{s}.csv"))}
        bench = src.daily(cfg["universe"]["benchmark"])
        sectors = dict(zip(uni["symbol"], uni.get("sector", "")))
    res = backtest.run(prices, bench, cfg, sectors)
    for k, v in res.summary().items():
        print(f"{k:>24}: {v}")
    if args.out:
        pd.DataFrame([t.__dict__ | {"pnl": t.pnl, "r_multiple": t.r_multiple} for t in res.trades]).to_csv(args.out, index=False)
        print(f"trades written to {args.out}")


def cmd_brief(cfg, args):
    """Desk Brief across all markets -> Telegram (or stdout)."""
    from .store import Store
    from . import desk
    store = Store(cfg["data"]["store"])
    wl = pd.read_csv(cfg["data"]["watchlist"])
    h = pd.read_csv(cfg["data"]["holdings"]) if os.path.exists(cfg["data"]["holdings"]) else pd.DataFrame()
    t = pd.DataFrame(Journal(cfg["journal_db"]).trades()) if os.path.exists(cfg["journal_db"]) else pd.DataFrame()
    if t.empty:
        t = pd.DataFrame(columns=["exit_date", "pnl"])
    lines, _ = desk.brief(store, cfg, wl, h, t)
    alerts.send(desk.render_text(lines), cfg)


def main(argv=None):
    ap = argparse.ArgumentParser(prog="swingt")
    ap.add_argument("--config", default="config.yaml")
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name in ("scan", "manage"):
        p = sub.add_parser(name); p.add_argument("--csv-dir")
    p = sub.add_parser("approve"); p.add_argument("symbols", nargs="*"); p.add_argument("--all", action="store_true")
    sub.add_parser("place"); sub.add_parser("reconcile"); sub.add_parser("report"); sub.add_parser("brief")
    p = sub.add_parser("backtest"); p.add_argument("--csv-dir"); p.add_argument("--synthetic", action="store_true")
    p.add_argument("--out")
    args = ap.parse_args(argv)
    cfg = load_cfg(args.config)
    {"scan": cmd_scan, "approve": cmd_approve, "place": cmd_place, "reconcile": cmd_reconcile,
     "manage": cmd_manage, "report": cmd_report, "backtest": cmd_backtest, "brief": cmd_brief}[args.cmd](cfg, args)


if __name__ == "__main__":
    main()
