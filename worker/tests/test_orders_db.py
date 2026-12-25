"""The order service's SQL against the real migrations. Runs when SWINGT_TEST_DB_URL names an EMPTY throwaway database (CI does)."""
import datetime as dt
import glob
import os

import pytest

from swingt import live, orders
from test_orders import LIMITS, ME, Broker, Market, Phone, Rig

URL = os.environ.get("SWINGT_TEST_DB_URL")
pytestmark = pytest.mark.skipif(not URL, reason="SWINGT_TEST_DB_URL not set")
ROOT = os.path.join(os.path.dirname(__file__), "..", "..")
SHARE = "insert into order_requests (ticker, side, qty, price, stop) values ('NIFTYBEES.NS', 'LONG', 10, 290, 280) returning id"


def read(path):
    return open(path, encoding="utf-8").read()


@pytest.fixture(scope="module")
def db():
    import psycopg
    from psycopg.rows import dict_row
    conn = psycopg.connect(URL, autocommit=True, row_factory=dict_row, prepare_threshold=None)
    assert not conn.execute("select 1 from pg_tables where schemaname = 'public'").fetchone(), "use an empty database"
    for path in [os.path.join(ROOT, "web", "scripts", "db", "platform.sql"), *sorted(glob.glob(os.path.join(ROOT, "supabase", "migrations", "*.sql")))]:
        conn.execute(read(path))
    yield conn
    conn.close()


class DbRig(Rig):
    """The same stand-ins for Upstox and the phone, with the real store acting as the service's own role."""

    def __init__(self, db):
        super().__init__()
        self.db, self.store = db, orders.Store(db)
        clock = lambda: dt.datetime.now(dt.timezone.utc)  # noqa: E731
        self.market.clock = clock
        limits = orders.dataclasses.replace(LIMITS, first_time="00:00", last_time="23:59", orders_per_day=99)
        self.service = orders.Service(self.store, self.market, self.broker, self.phone, ME, limits, self.service.cfg, log=self.lines.append, clock=clock)
        self.service.problems = lambda o, i, stopped: ([], 2900.0)  # the limits have their own tests, and today may be a holiday

    def owner(self, sql, args=()):
        self.db.execute("reset role")
        got = self.db.execute(sql, args)
        got = got.fetchone() if got.description else None
        self.db.execute("set role swingt_orders")
        return got


@pytest.fixture
def rig(db):
    r = DbRig(db)
    r.owner("update order_service set stopped = false")
    yield r
    db.execute("reset role")
    db.execute("update order_requests set status = 'refused' where status in ('waiting', 'asked')")


def test_a_whole_order(rig):
    i = rig.owner(SHARE)["id"]
    rig.service.tick()
    assert rig.store.get(i)["status"] == "asked" and rig.store.get(i)["loss"] > 100
    assert rig.press("approve", i) == "sent" and rig.store.get(i)["broker_order_id"] == "T-1"
    rig.press("approve", i)
    assert len(rig.broker.sent) == 1
    assert [r["what"] for r in [rig.owner("select string_agg(what, ',' order by id) as what from order_events where request_id = %s", (i,))]] == ["waiting,asked,sending,sent"]
    assert i in [r["id"] for r in rig.store.orders_since(dt.datetime.now(live.IST) - dt.timedelta(hours=1))]
    seen = rig.owner("select last_seen, limits ->> 'max_loss' as max_loss from order_service")
    assert seen["last_seen"] and float(seen["max_loss"]) == 10000


def test_a_claim_works_once_and_never_after_a_stop(rig):
    i = rig.owner(SHARE)["id"]
    assert rig.store.step(i, "waiting", "asked", message_id=1)
    rig.owner("update order_service set stopped = true")
    assert not rig.store.step(i, "asked", "sending")
    rig.store.set_stopped(False)
    assert rig.store.step(i, "asked", "sending") and not rig.store.step(i, "asked", "sending")
    assert rig.store.step(i, "sending", "unclear", reason="x")
    assert not rig.store.step(i, "unclear", "sending")


def test_a_late_claim_is_refused_by_the_database(rig):
    i = rig.owner("insert into order_requests (ticker, side, qty, price, stop, created_at) values ('OLDCO.NS', 'LONG', 1, 290, 280, now() - interval '3 minutes') returning id")["id"]
    assert rig.store.step(i, "waiting", "asked") and not rig.store.step(i, "asked", "sending")


def test_stop_cancels_and_a_restart_never_resends(rig):
    i = rig.owner("insert into order_requests (ticker, side, qty, price, stop) values ('STOPCO.NS', 'LONG', 10, 290, 280) returning id")["id"]
    assert rig.store.step(i, "waiting", "asked") and rig.store.step(i, "asked", "sending")
    rig.service.start()
    assert rig.store.get(i)["status"] == "unclear" and rig.broker.sent == []
    j = rig.owner(SHARE)["id"]
    rig.service.tick()
    rig.press("approve", j)
    rig.owner("update order_service set stopped = true")
    rig.service.tick()
    assert rig.store.get(j)["status"] == "cancelled" and "T-1" in rig.broker.cancels


def test_positions(rig):
    rig.owner("insert into swing_positions (ticker, market, setup, entry_date, entry, qty, stop, initial_stop) values ('HELDCO.NS', 'IN', 't', current_date, 100, 5, 90, 90), ('AAPL', 'US', 't', current_date, 100, 5, 90, 90)")
    assert [(p["ticker"], p["status"]) for p in rig.store.positions(dt.date.today())] == [("HELDCO.NS", "open")]


def test_a_wider_login_is_refused(db):
    db.execute("reset role")
    if "emcc" in db.execute("select version() as v").fetchone()["v"]:
        pytest.skip("this database takes one connection at a time")
    with pytest.raises(orders.SetupError, match="swingt_orders"):
        orders.Store.connect(URL)
    db.execute("alter role swingt_orders login password 'test-only'")
    import psycopg
    own = psycopg.conninfo.make_conninfo(URL, user="swingt_orders", password="test-only", sslmode="disable")
    first = orders.Store.connect(own)
    assert first.state() in (True, False)
    with pytest.raises(orders.SetupError, match="already running"):
        orders.Store.connect(own)
    first.db.close()
