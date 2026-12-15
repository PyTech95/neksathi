"""SOS / crash lifecycle: a family member taps "I'm coming" (responder), the SOS
moves pending -> help_coming -> safe / resolved / false_alarm, and only the right
people may act. Offline (mongomock)."""
import asyncio

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient

from app.routers import safety

OWNER = {"id": "OWN", "name": "Ravi"}
FAM = {"id": "FAM", "name": "Sita"}
OUT = {"id": "OUT", "name": "Stranger"}


def _setup(monkeypatch):
    db = AsyncMongoMockClient()["test"]
    monkeypatch.setattr(safety, "db", db)
    pushes = []

    async def fake_push(recipients=None, data=None, **k):
        pushes.append((list(recipients or []), (data or {}).get("type"), (data or {}).get("title")))

    monkeypatch.setattr(safety, "send_push", fake_push)
    return db, pushes


async def _seed(db, status="pending"):
    await db.users.insert_many([{"id": "OWN", "name": "Ravi"}, {"id": "FAM", "name": "Sita"}, {"id": "OUT", "name": "Stranger"}])
    await db.family_members.insert_many([
        {"id": "m1", "user_id": "OWN", "family_id": "F1"},
        {"id": "m2", "user_id": "FAM", "family_id": "F1"},
    ])
    await db.sos_events.insert_one({"id": "S1", "user_id": "OWN", "status": status, "created_at": safety.now_utc()})


def test_family_respond_sets_help_coming(monkeypatch):
    db, pushes = _setup(monkeypatch)

    async def run():
        await _seed(db)
        r = await safety.respond_sos("S1", user=FAM)
        return r, await db.sos_events.find_one({"id": "S1"})

    r, e = asyncio.run(run())
    assert r["status"] == "help_coming" and r["responder_count"] == 1
    assert r["responders"][0]["name"] == "Sita"
    assert e["status"] == "help_coming" and e["responders"][0]["user_id"] == "FAM"
    assert any(t == "sos" for _, t, _ in pushes)      # owner + circle told help is coming


def test_respond_is_idempotent(monkeypatch):
    db, _ = _setup(monkeypatch)

    async def run():
        await _seed(db)
        await safety.respond_sos("S1", user=FAM)
        await safety.respond_sos("S1", user=FAM)
        return await db.sos_events.find_one({"id": "S1"})

    assert len(asyncio.run(run())["responders"]) == 1


def test_owner_cannot_respond_to_own(monkeypatch):
    db, _ = _setup(monkeypatch)

    async def run():
        await _seed(db)
        await safety.respond_sos("S1", user=OWNER)

    with pytest.raises(HTTPException) as ei:
        asyncio.run(run())
    assert ei.value.status_code == 400


def test_outsider_cannot_respond(monkeypatch):
    db, _ = _setup(monkeypatch)

    async def run():
        await _seed(db)
        await safety.respond_sos("S1", user=OUT)

    with pytest.raises(HTTPException) as ei:
        asyncio.run(run())
    assert ei.value.status_code == 403


def test_ack_marks_safe(monkeypatch):
    db, _ = _setup(monkeypatch)

    async def run():
        await _seed(db)
        await safety.acknowledge_sos("S1", user=OWNER)
        return await db.sos_events.find_one({"id": "S1"})

    e = asyncio.run(run())
    assert e["status"] == "safe" and e["acknowledged"] is True


def test_false_alarm_owner_only(monkeypatch):
    db, pushes = _setup(monkeypatch)

    async def run():
        await _seed(db)
        r = await safety.false_alarm_sos("S1", user=OWNER)
        return r, await db.sos_events.find_one({"id": "S1"})

    r, e = asyncio.run(run())
    assert r["status"] == "false_alarm" and e["status"] == "false_alarm"
    assert any("False alarm" in (title or "") for _, _, title in pushes)


def test_false_alarm_rejects_non_owner(monkeypatch):
    db, _ = _setup(monkeypatch)

    async def run():
        await _seed(db)
        await safety.false_alarm_sos("S1", user=FAM)      # family is not the owner

    with pytest.raises(HTTPException) as ei:
        asyncio.run(run())
    assert ei.value.status_code == 404


def test_resolve_by_family_member(monkeypatch):
    db, _ = _setup(monkeypatch)

    async def run():
        await _seed(db)
        r = await safety.resolve_sos("S1", user=FAM)
        return r, await db.sos_events.find_one({"id": "S1"})

    r, e = asyncio.run(run())
    assert r["status"] == "resolved" and e["status"] == "resolved"


def test_status_get_owner_and_family(monkeypatch):
    db, _ = _setup(monkeypatch)

    async def run():
        await _seed(db)
        await safety.respond_sos("S1", user=FAM)
        return await safety.sos_status("S1", user=OWNER), await safety.sos_status("S1", user=FAM)

    ov, fv = asyncio.run(run())
    assert ov["is_owner"] is True and ov["responder_count"] == 1
    assert fv["i_responded"] is True and fv["is_owner"] is False


def test_status_get_blocks_outsider(monkeypatch):
    db, _ = _setup(monkeypatch)

    async def run():
        await _seed(db)
        await safety.sos_status("S1", user=OUT)

    with pytest.raises(HTTPException) as ei:
        asyncio.run(run())
    assert ei.value.status_code == 403


def test_status_fallback_for_old_event(monkeypatch):
    db, _ = _setup(monkeypatch)

    async def run():
        await db.sos_events.insert_one({"id": "OLD", "user_id": "OWN", "acknowledged": True, "created_at": safety.now_utc()})
        return safety._sos_status(await db.sos_events.find_one({"id": "OLD"}))

    assert asyncio.run(run()) == "safe"
