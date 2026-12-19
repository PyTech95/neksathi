"""P2 — presence, offline SMS fallback, offline queue + heartbeat drain,
power-off alert, and the A6 offline-watch scan. Offline (mongomock)."""
import asyncio
from datetime import timedelta

from mongomock_motor import AsyncMongoMockClient

from app.services import alert_engine as ae
from app.services import background as bg
from app.utils import _aware, now_utc


def _setup(monkeypatch):
    db = AsyncMongoMockClient()["test"]
    monkeypatch.setattr(ae, "db", db)
    pushes, smss = [], []

    async def fake_push(recipients=None, data=None, idempotency_key=None, **k):
        pushes.append({"to": list(recipients or []), "type": (data or {}).get("type")})

    async def fake_wa(to, text, meta=None):
        return {"status": "skipped"}

    async def fake_sms(to, text, meta=None):
        smss.append(to)
        return {"status": "sent"}

    monkeypatch.setattr(ae, "send_push", fake_push)
    monkeypatch.setattr(ae, "notify_whatsapp", fake_wa)
    monkeypatch.setattr(ae, "send_sms", fake_sms)
    return db, pushes, smss


def test_presence_online_offline_unknown(monkeypatch):
    db, *_ = _setup(monkeypatch)

    async def run():
        await db.users.insert_many([
            {"id": "A"}, {"id": "B", "last_seen_at": _aware(now_utc()) - timedelta(minutes=30)}])
        await ae.touch_presence("A")                       # just now → online
        return await ae.is_online("A"), await ae.is_online("B"), await ae.is_online("C")

    a, b, c = asyncio.run(run())
    assert a is True      # fresh heartbeat
    assert b is False     # stale (30 min ago)
    assert c is False     # never seen


def test_sms_only_to_offline_member_and_queued(monkeypatch):
    db, pushes, smss = _setup(monkeypatch)

    async def run():
        await db.users.insert_many([
            {"id": "OWN", "name": "Ravi"},
            {"id": "ON", "name": "Online", "phone": "+91ON"},
            {"id": "OFF", "name": "Offline", "phone": "+91OFF"}])
        await db.family_members.insert_many([
            {"id": "m0", "user_id": "OWN", "family_id": "F1"},
            {"id": "m1", "user_id": "ON", "family_id": "F1", "phone": "+91ON"},
            {"id": "m2", "user_id": "OFF", "family_id": "F1", "phone": "+91OFF"}])
        await ae.touch_presence("ON")   # ON is online; OFF never seen
        await ae.dispatch_alert(
            user_id="OWN", kind="theft", event_id="E1",
            family_push={"type": "theft_siren", "title": "t", "message": "m"},
            family_visible_push={"type": "theft", "title": "t", "message": "m"},
            sms_text="help",
        )
        queued_off = await db.offline_queue.find({"recipient_id": "OFF"}).to_list(length=5)
        queued_on = await db.offline_queue.find({"recipient_id": "ON"}).to_list(length=5)
        return smss, queued_off, queued_on

    smss, q_off, q_on = asyncio.run(run())
    assert smss == ["+91OFF"]        # online member got no SMS (saves cost)
    assert len(q_off) == 1 and not q_on   # replay queued only for the offline member


def test_drain_offline_returns_and_clears(monkeypatch):
    db, *_ = _setup(monkeypatch)

    async def run():
        await ae.enqueue_offline("U", "E1", {"type": "theft", "title": "x"})
        first = await ae.drain_offline("U")
        second = await ae.drain_offline("U")
        return first, second

    first, second = asyncio.run(run())
    assert len(first) == 1 and first[0]["payload"]["title"] == "x"
    assert second == []     # drained once, then empty


def test_power_off_alert_fires_family(monkeypatch):
    db, pushes, smss = _setup(monkeypatch)
    import app.routers.safety as sf
    monkeypatch.setattr(sf, "db", db)

    async def run():
        await db.users.insert_many([{"id": "OWN", "name": "Ravi"}, {"id": "FAM", "name": "Sita"}])
        await db.family_members.insert_many([
            {"id": "m0", "user_id": "OWN", "family_id": "F1"},
            {"id": "m1", "user_id": "FAM", "family_id": "F1", "phone": "+91FAM"}])
        out = await sf.power_off_alert(sf.PowerOffIn(latitude=28.6, longitude=77.2, reason="shutdown"),
                                      {"id": "OWN", "name": "Ravi"})
        ev = await db.alert_events.find_one({"id": out["event_id"]})
        return pushes, ev

    pushes, ev = asyncio.run(run())
    assert any("FAM" in p["to"] for p in pushes)
    assert ev and ev["kind"] == "power_off"


def test_offline_watch_fires_once_for_active_event(monkeypatch):
    db, pushes, smss = _setup(monkeypatch)
    monkeypatch.setattr(bg, "db", db)

    async def run():
        # OWN has a pending SOS and went offline 10 min ago; FAM is family.
        await db.users.insert_many([
            {"id": "OWN", "name": "Ravi", "last_seen_at": _aware(now_utc()) - timedelta(minutes=10)},
            {"id": "FAM", "name": "Sita", "phone": "+91FAM"}])
        await db.family_members.insert_many([
            {"id": "m0", "user_id": "OWN", "family_id": "F1"},
            {"id": "m1", "user_id": "FAM", "family_id": "F1", "phone": "+91FAM"}])
        await db.alert_events.insert_one({"id": "S1", "user_id": "OWN", "kind": "sos",
                                          "status": "pending", "created_at": now_utc()})
        await db.user_locations.update_one({"user_id": "OWN"},
                                           {"$set": {"latitude": 28.6, "longitude": 77.2}}, upsert=True)
        n1 = await bg.offline_watch_scan()
        n2 = await bg.offline_watch_scan()   # already alerted → no repeat
        u = await db.users.find_one({"id": "OWN"})
        return n1, n2, u.get("offline_alerted")

    n1, n2, flagged = asyncio.run(run())
    assert n1 == 1 and n2 == 0 and flagged is True
    assert any("FAM" in p["to"] for p in pushes)
