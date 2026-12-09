"""Anti-theft "both cameras" capture: the native engine now sends a front AND a
back photo. These exercise the backend directly over a mongomock db (no live
server), the way the other offline tests do."""
import asyncio

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient

from app.routers import devices as dv
from app.schemas import IntruderIn
from app.utils import now_utc

JPG = "data:image/jpeg;base64,AAAAfront"
JPG_B = "data:image/jpeg;base64,BBBBback"


def _db(monkeypatch):
    db = AsyncMongoMockClient()["test"]
    monkeypatch.setattr(dv, "db", db)

    async def _noop(*a, **k):
        return None

    # report_intruder fans out alerts + may push the device siren — stub both out.
    monkeypatch.setattr(dv, "_theft_fanout", _noop)
    monkeypatch.setattr(dv, "send_push", _noop)
    return db


# report_intruder / public_intruder are rate-limited; __wrapped__ is the raw fn.
_report = dv.report_intruder.__wrapped__
_public = dv.public_intruder.__wrapped__


def test_both_cameras_stored_and_exposed(monkeypatch):
    db = _db(monkeypatch)

    async def run():
        await db.devices.insert_one({"id": "D1", "user_id": "U1", "name": "P",
                                     "lock_threshold": 3, "created_at": now_utc()})
        out = await _report(None, "D1", IntruderIn(photo_base64=JPG, photo_back_base64=JPG_B,
                                                   attempt_count=1, latitude=1.0, longitude=2.0), user={"id": "U1"})
        lst = await dv.list_intruder_events(user={"id": "U1"})
        front = await dv.get_intruder_photo(out.id, user={"id": "U1"})
        back = await dv.get_intruder_photo_back(out.id, user={"id": "U1"})
        pub = await _public(None, out.view_token)
        return out, lst, front, back, pub

    out, lst, front, back, pub = asyncio.run(run())
    assert out.has_photo is True and out.has_photo_back is True
    row = lst[0]
    assert row.has_photo is True and row.has_photo_back is True
    assert front["photo_base64"] == JPG
    assert back["photo_base64"] == JPG_B
    assert pub["photo_base64"] == JPG and pub["photo_back_base64"] == JPG_B


def test_front_only_is_backward_compatible(monkeypatch):
    db = _db(monkeypatch)

    async def run():
        await db.devices.insert_one({"id": "D1", "user_id": "U1", "name": "P",
                                     "lock_threshold": 3, "created_at": now_utc()})
        out = await _report(None, "D1", IntruderIn(photo_base64=JPG, attempt_count=1), user={"id": "U1"})
        return out

    out = asyncio.run(run())
    assert out.has_photo is True and out.has_photo_back is False
    with pytest.raises(HTTPException) as ei:
        asyncio.run(dv.get_intruder_photo_back(out.id, user={"id": "U1"}))
    assert ei.value.status_code == 404


def test_siren_on_intruder_flag_controls_phone_siren(monkeypatch):
    db = _db(monkeypatch)

    async def run():
        await db.devices.insert_one({"id": "OFF", "user_id": "U1", "name": "P", "lock_threshold": 2,
                                     "siren_on_intruder": False, "created_at": now_utc()})
        await db.devices.insert_one({"id": "ON", "user_id": "U1", "name": "Q", "lock_threshold": 2,
                                     "siren_on_intruder": True, "created_at": now_utc()})
        await _report(None, "OFF", IntruderIn(photo_base64=JPG, attempt_count=2), user={"id": "U1"})
        await _report(None, "ON", IntruderIn(photo_base64=JPG, attempt_count=2), user={"id": "U1"})
        return await db.devices.find_one({"id": "OFF"}), await db.devices.find_one({"id": "ON"})

    off, on = asyncio.run(run())
    # Both lock on a confirmed intruder; only the "siren on" phone flags its siren.
    assert off["locked"] is True and not off.get("siren_active")
    assert on["locked"] is True and on.get("siren_active") is True


def test_trail_capture_does_not_retrigger_siren(monkeypatch):
    # The live-trail service re-reports every 5 min. Its capture is started with
    # attempt 0, which the native payload clamps to 1 (schema floor is 1), so a
    # trail photo carries attempt_count 1 and must never re-trigger the lock/siren
    # (threshold is >= 2).
    db = _db(monkeypatch)

    async def run():
        await db.devices.insert_one({"id": "D1", "user_id": "U1", "name": "P", "lock_threshold": 2,
                                     "siren_on_intruder": True, "created_at": now_utc()})
        out = await _report(None, "D1", IntruderIn(photo_base64=JPG, photo_back_base64=JPG_B, attempt_count=1), user={"id": "U1"})
        return out, await db.devices.find_one({"id": "D1"})

    out, dev = asyncio.run(run())
    assert out.triggered_lock is False
    assert not dev.get("locked") and not dev.get("siren_active")
