"""P4 — crash list for family + admin (source='crash' sos_events), with status
and telemetry. Offline (mongomock)."""
import asyncio

from mongomock_motor import AsyncMongoMockClient

import app.routers.safety as sf
from app.utils import now_utc


def _seed(monkeypatch):
    db = AsyncMongoMockClient()["test"]
    monkeypatch.setattr(sf, "db", db)
    return db


async def _circle_with_crashes(db):
    await db.users.insert_many([
        {"id": "OWN", "name": "Ravi", "phone": "+91OWN"},
        {"id": "FAM", "name": "Sita"}])
    await db.family_members.insert_many([
        {"id": "m0", "user_id": "OWN", "family_id": "F1"},
        {"id": "m1", "user_id": "FAM", "family_id": "F1"}])
    # A crash by OWN (pending, with telemetry) + a normal SOS (should NOT appear).
    await db.sos_events.insert_many([
        {"id": "C1", "user_id": "OWN", "source": "crash", "latitude": 28.6, "longitude": 77.2,
         "telemetry": {"speed_kmh": 72, "impact_g": 4.1, "vehicle_no": "UP32AB1234", "battery": 55},
         "created_at": now_utc(), "responders": []},
        {"id": "S1", "user_id": "OWN", "source": "app", "created_at": now_utc()},
        {"id": "C2", "user_id": "FAM", "source": "crash", "latitude": 28.7, "longitude": 77.3,
         "telemetry": {"speed_kmh": 30}, "status": "safe", "created_at": now_utc(), "responders": []},
    ])


def test_family_crash_list_includes_circle_and_telemetry(monkeypatch):
    db = _seed(monkeypatch)

    async def run():
        await _circle_with_crashes(db)
        return await sf.list_crash_events({"id": "OWN", "name": "Ravi"})

    rows = asyncio.run(run())
    ids = {r["id"] for r in rows}
    assert ids == {"C1", "C2"}          # both crashes, not the plain SOS S1
    c1 = next(r for r in rows if r["id"] == "C1")
    assert c1["telemetry"]["vehicle_no"] == "UP32AB1234"
    assert c1["status"] == "pending"
    c2 = next(r for r in rows if r["id"] == "C2")
    assert c2["status"] == "safe" and c2["owner_name"] == "Sita"


def test_admin_crash_list_status_filter(monkeypatch):
    db = _seed(monkeypatch)

    async def run():
        await _circle_with_crashes(db)
        allc = await sf.admin_crash_events({"id": "A", "is_admin": True})
        safe = await sf.admin_crash_events({"id": "A", "is_admin": True}, status="safe")
        return allc, safe

    allc, safe = asyncio.run(run())
    assert {r["id"] for r in allc} == {"C1", "C2"}
    assert {r["id"] for r in safe} == {"C2"}      # only the safe one
    # admin rows carry the owner phone for a quick call
    assert any(r.get("owner_phone") == "+91OWN" for r in allc)
