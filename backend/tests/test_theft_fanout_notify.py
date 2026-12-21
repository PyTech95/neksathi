"""Intruder fan-out notifications: the owner is always alerted on their own phone
(not gated on a push preference), and the family get a VISIBLE notification, not
only the silent siren data-push. The fan-out now runs through the Common Alert
Engine, so we patch `alert_engine.send_push`. Offline (mongomock)."""
import asyncio

from mongomock_motor import AsyncMongoMockClient

from app.routers import devices as dv
from app.services import alert_engine as ae


def _setup(monkeypatch):
    db = AsyncMongoMockClient()["test"]
    monkeypatch.setattr(dv, "db", db)
    monkeypatch.setattr(ae, "db", db)
    pushes = []

    async def fake_push(recipients=None, data=None, **k):
        pushes.append((list(recipients or []), (data or {}).get("type"), bool(k.get("data_only"))))

    async def noop(*a, **k):
        return None

    # The engine does the owner/family pushes + phone fallback now.
    monkeypatch.setattr(ae, "send_push", fake_push)
    monkeypatch.setattr(ae, "notify_whatsapp", noop)
    monkeypatch.setattr(ae, "send_sms", noop)
    # devices.py still sends the admin push + email directly.
    monkeypatch.setattr(dv, "send_push", fake_push)
    monkeypatch.setattr(dv, "notify_whatsapp", noop)
    monkeypatch.setattr(dv, "send_sms", noop)
    monkeypatch.setattr(dv, "send_email", noop)
    return db, pushes


def test_owner_and_family_get_visible_theft_push(monkeypatch):
    db, pushes = _setup(monkeypatch)

    async def run():
        # Owner has NO notify_prefs.push set — must still be alerted.
        await db.users.insert_many([{"id": "OWN", "name": "Ravi"}, {"id": "FAM", "name": "Sita"}])
        await db.family_members.insert_many([
            {"id": "m1", "user_id": "OWN", "family_id": "F1"},
            {"id": "m2", "user_id": "FAM", "family_id": "F1"}])
        user = {"id": "OWN", "name": "Ravi"}
        device = {"id": "D1", "name": "Ravi phone", "super_admin_alerts": False}
        event = {"id": "E1", "attempt_count": 3, "triggered_lock": True, "latitude": 28.6, "longitude": 77.2}
        await dv._theft_fanout(user, device, event, "https://x/intruder/t")
        return pushes

    pushes = asyncio.run(run())
    # Owner: a visible (not data_only) theft push, with no push-pref required.
    assert any(r == ["OWN"] and typ == "theft" and not d_only for r, typ, d_only in pushes)
    # Family: a visible theft push...
    assert any("FAM" in r and typ == "theft" and not d_only for r, typ, d_only in pushes)
    # ...plus the silent siren data-push still goes out.
    assert any("FAM" in r and typ == "theft_siren" and d_only for r, typ, d_only in pushes)


def test_theft_fanout_returns_device_sms_targets(monkeypatch):
    # So the owner's phone can device-SMS the family from the owner's own number.
    db, pushes = _setup(monkeypatch)

    async def run():
        await db.users.insert_many([{"id": "OWN", "name": "Ravi"}, {"id": "FAM", "name": "Sita", "phone": "+9199111"}])
        await db.family_members.insert_many([
            {"id": "m1", "user_id": "OWN", "family_id": "F1"},
            {"id": "m2", "user_id": "FAM", "family_id": "F1", "phone": "+9199111"}])
        user = {"id": "OWN", "name": "Ravi"}
        device = {"id": "D1", "name": "Ravi phone", "super_admin_alerts": False}
        event = {"id": "E5", "attempt_count": 3, "triggered_lock": True, "latitude": 28.6, "longitude": 77.2}
        return await dv._theft_fanout(user, device, event, "https://x/intruder/t")

    res = asyncio.run(run())
    assert res and [t["phone"] for t in res["sms_targets"]] == ["+9199111"]
    assert res["sms_text"] and "FAMILY ALERT" in res["sms_text"]


def test_theft_records_unified_alert_event(monkeypatch):
    db, pushes = _setup(monkeypatch)

    async def run():
        await db.users.insert_many([{"id": "OWN", "name": "Ravi"}, {"id": "FAM", "name": "Sita"}])
        await db.family_members.insert_many([
            {"id": "m1", "user_id": "OWN", "family_id": "F1"},
            {"id": "m2", "user_id": "FAM", "family_id": "F1"}])
        user = {"id": "OWN", "name": "Ravi"}
        device = {"id": "D1", "name": "Ravi phone", "super_admin_alerts": False}
        event = {"id": "E9", "attempt_count": 3, "triggered_lock": True, "latitude": 28.6, "longitude": 77.2}
        await dv._theft_fanout(user, device, event, "https://x/intruder/t")
        # idempotent: a retry of the same event must not duplicate the row.
        await dv._theft_fanout(user, device, event, "https://x/intruder/t")
        return await db.alert_events.find({"id": "E9"}).to_list(length=10)

    rows = asyncio.run(run())
    assert len(rows) == 1
    assert rows[0]["kind"] == "theft" and rows[0]["user_id"] == "OWN"
