"""P6 — family timeline: combined alert_events for the whole circle. Offline."""
import asyncio

from mongomock_motor import AsyncMongoMockClient

import app.routers.safety as sf
from app.utils import now_utc


def test_timeline_merges_circle_newest_first(monkeypatch):
    db = AsyncMongoMockClient()["test"]
    monkeypatch.setattr(sf, "db", db)

    async def run():
        await db.users.insert_many([{"id": "OWN", "name": "Ravi"}, {"id": "FAM", "name": "Sita"}])
        await db.family_members.insert_many([
            {"id": "m0", "user_id": "OWN", "family_id": "F1"},
            {"id": "m1", "user_id": "FAM", "family_id": "F1"}])
        await db.alert_events.insert_many([
            {"id": "e1", "user_id": "OWN", "kind": "theft", "status": "pending", "created_at": now_utc()},
            {"id": "e2", "user_id": "FAM", "kind": "sos", "status": "safe", "created_at": now_utc()},
            {"id": "e3", "user_id": "X", "kind": "sos", "status": "pending", "created_at": now_utc()},  # outside circle
        ])
        return await sf.family_timeline({"id": "OWN", "name": "Ravi"})

    rows = asyncio.run(run())
    ids = {r["id"] for r in rows}
    assert ids == {"e1", "e2"}            # outside-circle e3 excluded
    me = next(r for r in rows if r["id"] == "e1")
    assert me["is_me"] is True and me["owner_name"] == "You"
    other = next(r for r in rows if r["id"] == "e2")
    assert other["owner_name"] == "Sita" and other["kind"] == "sos"
