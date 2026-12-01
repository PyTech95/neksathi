"""Super-admin dashboard (Part E): the presence heartbeat, the one-call
/admin/dashboard aggregation, the clickable-card list endpoints, the new
All-users filters, and the fix for the admin alerts table that 500'd on
non-vehicle alerts."""
import asyncio
from datetime import timedelta

from mongomock_motor import AsyncMongoMockClient

from app.routers.admin import dashboard as dash
from app.routers.admin import users as au
from app.routers.admin import content as ac
from app.utils import now_utc


def _db(monkeypatch, *mods):
    db = AsyncMongoMockClient()["test"]
    for m in mods:
        monkeypatch.setattr(m, "db", db)
    dash._cache["at"] = None
    dash._cache["data"] = None
    return db


# ---- heartbeat ----
def test_heartbeat_sets_last_seen_and_is_idempotent_per_day(monkeypatch):
    db = _db(monkeypatch, dash)

    async def run():
        await db.users.insert_one({"id": "U1", "name": "A", "created_at": now_utc()})
        r = await dash.heartbeat(user={"id": "U1"})
        u = await db.users.find_one({"id": "U1"})
        acts1 = [a async for a in db.user_activity.find({"user_id": "U1"})]
        await dash.heartbeat(user={"id": "U1"})          # same day again
        acts2 = [a async for a in db.user_activity.find({"user_id": "U1"})]
        return r, u, acts1, acts2

    r, u, acts1, acts2 = asyncio.run(run())
    assert r["ok"] is True
    assert u.get("last_seen") is not None
    assert len(acts1) == 1 and len(acts2) == 1          # one daily-active row, not two


# ---- dashboard user numbers ----
def test_dashboard_user_numbers(monkeypatch):
    db = _db(monkeypatch, dash)

    async def run():
        now = now_utc()
        await db.users.insert_one({"id": "live", "name": "L", "created_at": now, "last_seen": now})
        await db.users.insert_one({"id": "old", "name": "O", "created_at": now - timedelta(days=100), "last_seen": now - timedelta(days=60)})
        await db.users.insert_one({"id": "adm", "name": "AD", "is_admin": True, "created_at": now, "last_seen": now})
        await db.users.insert_one({"id": "sus", "name": "S", "created_at": now, "last_seen": now, "suspended": True})
        await db.vehicles.insert_one({"id": "V1", "owner_id": "live", "plan_expires_at": now + timedelta(days=200)})
        await db.vehicles.insert_one({"id": "V2", "owner_id": "old", "plan_expires_at": now + timedelta(days=10)})
        await db.sos_events.insert_one({"id": "SOS1", "user_id": "live", "created_at": now, "acknowledged": False, "latitude": 1.0, "longitude": 2.0})
        return await dash.admin_dashboard(_={})

    d = asyncio.run(run())
    un = d["user_numbers"]
    assert un["total"] == 3            # the admin is excluded
    assert un["live"] == 2             # live + suspended (both seen now); admin excluded
    assert un["suspended"] == 1
    assert un["paid"] == 2             # both vehicles' plans are still valid
    assert un["expiring"] == 1         # only "old" expires within 30 days
    assert un["sos"]["active"] == 1 and un["sos"]["all"] == 1
    assert len(d["active_sos"]) == 1 and d["active_sos"][0]["user_name"] == "L"


def test_dashboard_business_and_safety(monkeypatch):
    db = _db(monkeypatch, dash)

    async def run():
        now = now_utc()
        await db.vehicles.insert_one({"id": "V", "owner_id": "u", "plan_expires_at": now + timedelta(days=30)})
        await db.tags.insert_one({"id": "T", "owner_id": "u"})
        await db.qr_orders.insert_one({"id": "O1", "status": "paid", "paid": True, "paid_at": now, "amount_paise": 99900})
        await db.qr_inventory.insert_one({"id": "Q1", "status": "available"})
        await db.qr_inventory.insert_one({"id": "Q2", "status": "sold"})
        await db.users.insert_one({"id": "D", "is_dealer": True})
        await db.alerts.insert_one({"id": "AL", "type": "emergency", "created_at": now})
        await db.incidents.insert_one({"id": "I", "resolved": False, "created_at": now})
        await db.support_tickets.insert_one({"id": "TK", "status": "new", "created_at": now})
        return await dash.admin_dashboard(_={})

    d = asyncio.run(run())
    b, s = d["business"], d["safety"]
    assert b["vehicles"] == 1 and b["tags"] == 1 and b["active_plans"] == 1
    assert b["revenue"]["today_paise"] == 99900
    assert b["orders"]["paid"] == 1
    assert b["qr_stock"]["available"] == 1 and b["qr_stock"]["with_dealers"] == 1
    assert b["active_dealers"] == 1
    assert s["alerts_24h_total"] == 1 and s["alerts_24h_by_type"]["emergency"] == 1
    assert s["open_incidents"] == 1 and s["open_tickets"] == 1
    # charts are always lists even when the mock store can't run $dateToString
    for k in ("new_users", "active_users", "alerts", "orders", "revenue"):
        assert isinstance(d["charts"][k], list)


# ---- clickable-card lists ----
def test_live_users_and_sos_list(monkeypatch):
    db = _db(monkeypatch, dash)

    async def run():
        now = now_utc()
        await db.users.insert_one({"id": "on", "name": "On", "phone": "9", "last_seen": now})
        await db.users.insert_one({"id": "off", "name": "Off", "phone": "8", "last_seen": now - timedelta(minutes=30)})
        await db.users.insert_one({"id": "adm", "name": "Adm", "is_admin": True, "last_seen": now})
        await db.sos_events.insert_one({"id": "S1", "user_id": "on", "created_at": now, "acknowledged": False, "latitude": 1, "longitude": 2})
        return await dash.live_users(_={}), await dash.sos_events_list(_={})

    live, sos = asyncio.run(run())
    assert [x["id"] for x in live["results"]] == ["on"]       # only the recently-seen non-admin
    assert sos["count"] == 1 and sos["results"][0]["active"] is True
    assert sos["results"][0]["user_name"] == "On"


# ---- new All-users filters ----
def test_admin_users_dashboard_filters(monkeypatch):
    db = _db(monkeypatch, au)

    async def run():
        now = now_utc()
        await db.users.insert_one({"id": "N", "name": "N", "created_at": now, "phone": "1"})                    # new
        await db.users.insert_one({"id": "OLD", "name": "O", "created_at": now - timedelta(days=60), "phone": "2"})
        await db.vehicles.insert_one({"id": "V", "owner_id": "PAID", "plan_expires_at": now + timedelta(days=100)})
        await db.users.insert_one({"id": "PAID", "name": "P", "created_at": now - timedelta(days=60), "phone": "3"})
        await db.users.insert_one({"id": "LIVE", "name": "L", "created_at": now - timedelta(days=60), "phone": "4", "last_seen": now})
        return (
            await au.admin_users(_={}, status="new"),
            await au.admin_users(_={}, status="paid"),
            await au.admin_users(_={}, status="live"),
        )

    new, paid, live = asyncio.run(run())
    assert {u["id"] for u in new["results"]} == {"N"}
    assert {u["id"] for u in paid["results"]} == {"PAID"}
    assert {u["id"] for u in live["results"]} == {"LIVE"}


# ---- alerts table fix (content.py) ----
def test_admin_alerts_tolerates_non_vehicle_alerts(monkeypatch):
    # Regression: SOS / tag-found / card-message alerts have no vehicle_id or
    # number_plate; a hard index 500'd the list and the table showed empty.
    db = _db(monkeypatch, ac)

    async def run():
        now = now_utc()
        await db.alerts.insert_one({"id": "A1", "vehicle_id": "V", "number_plate": "HR26AB1234", "type": "emergency", "created_at": now})
        await db.alerts.insert_one({"id": "A2", "type": "found", "tag_name": "School bag", "created_at": now})   # no vehicle_id/plate
        await db.alerts.insert_one({"id": "A3", "type": "card_message", "created_at": now})                       # bare
        return await ac.admin_alerts(_={}, type=None, q=None, days=30, limit=500)

    res = asyncio.run(run())
    assert res["count"] == 3
    by_id = {r["id"]: r for r in res["results"]}
    assert by_id["A2"]["number_plate"] == "School bag"   # falls back to tag_name
    assert by_id["A3"]["number_plate"] == "—"            # never crashes on a bare alert
