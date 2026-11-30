"""Unit tests for the membership-based Safe Zone groups overhaul:
create (service-gated) + join-by-code + per-member geofencing that notifies
only the zone admin (never the admin about their own movement)."""
import asyncio

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient

from app.routers import safezones as sz
from app.services import geo
from app.schemas import SafeZoneIn, SafeZoneJoinIn
from app.utils import now_utc


def _setup(monkeypatch, *, can_create=True):
    db = AsyncMongoMockClient()["test"]
    monkeypatch.setattr(sz, "db", db)
    monkeypatch.setattr(geo, "db", db)

    async def _svc(uid):
        return can_create
    monkeypatch.setattr(sz, "has_active_service", _svc)

    pushes = []

    async def _push(recipients, data, idempotency_key=None, **kw):
        pushes.append({"recipients": list(recipients), "data": data})
        return {"ok": True}
    monkeypatch.setattr(geo, "send_push", _push)
    return db, pushes


ADMIN = {"id": "ADM", "name": "Owner"}
FRIEND = {"id": "FRN", "name": "Rahul"}

# A zone centred on (0,0) r=300m; (0,0) is inside, (1,1) deg away is far outside.
ZONE_IN = SafeZoneIn(name="Home", zone_type="home", latitude=0.0, longitude=0.0, radius_m=300, notify=True)


def test_create_requires_service(monkeypatch):
    _setup(monkeypatch, can_create=False)

    async def run():
        with pytest.raises(HTTPException) as ei:
            await sz.add_safe_zone(ZONE_IN, ADMIN)
        return ei.value.status_code

    assert asyncio.run(run()) == 403


def test_create_generates_code_and_auto_member(monkeypatch):
    db, _ = _setup(monkeypatch)

    async def run():
        out = await sz.add_safe_zone(ZONE_IN, ADMIN)
        members = [m async for m in db.zone_members.find({"zone_id": out.id})]
        return out, members

    out, members = asyncio.run(run())
    assert out.is_admin is True
    assert out.join_code and len(out.join_code) == 6
    assert out.member_count == 1
    assert len(members) == 1 and members[0]["user_id"] == "ADM"


def test_eligibility_endpoint(monkeypatch):
    _setup(monkeypatch, can_create=False)
    assert asyncio.run(sz.safe_zone_eligibility(FRIEND)) == {"can_create": False}


def test_join_by_code_adds_member(monkeypatch):
    db, _ = _setup(monkeypatch)

    async def run():
        out = await sz.add_safe_zone(ZONE_IN, ADMIN)
        res = await sz.join_safe_zone(SafeZoneJoinIn(code=out.join_code.lower()), FRIEND)  # case-insensitive
        mem = await db.zone_members.find_one({"zone_id": out.id, "user_id": "FRN"})
        # joining twice must not duplicate
        await sz.join_safe_zone(SafeZoneJoinIn(code=out.join_code), FRIEND)
        count = await db.zone_members.count_documents({"zone_id": out.id, "user_id": "FRN"})
        return res, mem, count

    res, mem, count = asyncio.run(run())
    assert res["ok"] is True and res["zone_name"] == "Home"
    assert mem is not None
    assert count == 1


def test_join_bad_code(monkeypatch):
    _setup(monkeypatch)

    async def run():
        with pytest.raises(HTTPException) as ei:
            await sz.join_safe_zone(SafeZoneJoinIn(code="ZZZZZZ"), FRIEND)
        return ei.value.status_code

    assert asyncio.run(run()) == 404


def test_member_transition_notifies_admin_only(monkeypatch):
    db, pushes = _setup(monkeypatch)

    async def run():
        out = await sz.add_safe_zone(ZONE_IN, ADMIN)
        await sz.join_safe_zone(SafeZoneJoinIn(code=out.join_code), FRIEND)
        # Friend ENTERS (at centre) -> admin gets a push + a timeline event.
        tr = await geo._evaluate_geofences(FRIEND, 0.0, 0.0)
        ev = await db.geofence_events.find_one({"zone_id": out.id, "user_id": "FRN"})
        alert = await db.alerts.find_one({"user_id": "ADM", "type": "geofence"})
        return out, tr, ev, alert

    out, tr, ev, alert = asyncio.run(run())
    assert len(tr) == 1 and tr[0]["type"] == "enter"
    assert ev["type"] == "enter" and ev["member_name"] == "Rahul"
    assert alert is not None and "Rahul" in alert["scanner_note"]
    # exactly one push, to the admin only
    assert len(pushes) == 1
    assert pushes[0]["recipients"] == ["ADM"]
    assert pushes[0]["data"]["type"] == "geofence"


def test_admin_own_movement_does_not_notify(monkeypatch):
    db, pushes = _setup(monkeypatch)

    async def run():
        out = await sz.add_safe_zone(ZONE_IN, ADMIN)
        # Admin is auto-member; their own enter must be logged but NOT pushed.
        tr = await geo._evaluate_geofences(ADMIN, 0.0, 0.0)
        ev = await db.geofence_events.find_one({"zone_id": out.id, "user_id": "ADM"})
        return tr, ev

    tr, ev = asyncio.run(run())
    assert len(tr) == 1 and ev is not None  # transition recorded
    assert pushes == []                     # but the admin is not pinged about themselves


def test_no_duplicate_transition_when_state_unchanged(monkeypatch):
    db, pushes = _setup(monkeypatch)

    async def run():
        out = await sz.add_safe_zone(ZONE_IN, ADMIN)
        await sz.join_safe_zone(SafeZoneJoinIn(code=out.join_code), FRIEND)
        await geo._evaluate_geofences(FRIEND, 0.0, 0.0)      # enter
        again = await geo._evaluate_geofences(FRIEND, 0.0, 0.0)  # still inside -> no event
        count = await db.geofence_events.count_documents({"user_id": "FRN"})
        return again, count

    again, count = asyncio.run(run())
    assert again == []
    assert count == 1
    assert len(pushes) == 1


def test_members_and_leave(monkeypatch):
    db, _ = _setup(monkeypatch)

    async def run():
        out = await sz.add_safe_zone(ZONE_IN, ADMIN)
        await sz.join_safe_zone(SafeZoneJoinIn(code=out.join_code), FRIEND)
        members = await sz.zone_members(out.id, ADMIN)
        await sz.leave_safe_zone(out.id, FRIEND)
        after = await db.zone_members.count_documents({"zone_id": out.id})
        return out, members, after

    out, members, after = asyncio.run(run())
    assert {m.user_id for m in members} == {"ADM", "FRN"}
    assert after == 1  # only the admin remains


def test_legacy_zone_migration(monkeypatch):
    """A pre-overhaul personal zone (user_id only, no owner_id / members) must be
    healed into the new model so it keeps showing up and keeps evaluating."""
    from app import startup
    db = AsyncMongoMockClient()["test"]
    monkeypatch.setattr(startup, "db", db)
    monkeypatch.setattr(sz, "db", db)

    async def run():
        await db.users.insert_one({"id": "U9", "name": "Old User"})
        await db.safe_zones.insert_one({
            "id": "oldz", "user_id": "U9", "name": "Legacy Home",
            "latitude": 0.0, "longitude": 0.0, "radius_m": 300,
            "notify": True, "last_inside": True, "created_at": now_utc()})
        n1 = await startup._migrate_legacy_safe_zones()
        n2 = await startup._migrate_legacy_safe_zones()  # idempotent -> 0 the 2nd time
        z = await db.safe_zones.find_one({"id": "oldz"})
        mem = await db.zone_members.find_one({"zone_id": "oldz", "user_id": "U9"})
        listed = await sz.list_safe_zones({"id": "U9", "name": "Old User"})
        return n1, n2, z, mem, listed

    n1, n2, z, mem, listed = asyncio.run(run())
    assert n1 == 1 and n2 == 0
    assert z["owner_id"] == "U9" and z["zone_type"] == "home" and len(z["join_code"]) == 6
    assert mem is not None and mem["last_inside"] is True
    assert len(listed) == 1 and listed[0].is_admin is True and listed[0].member_count == 1


def test_list_shows_owned_and_joined(monkeypatch):
    db, _ = _setup(monkeypatch)

    async def run():
        own = await sz.add_safe_zone(ZONE_IN, ADMIN)
        # Friend joins admin's zone, and the friend is not an admin of it.
        await sz.join_safe_zone(SafeZoneJoinIn(code=own.join_code), FRIEND)
        friend_list = await sz.list_safe_zones(FRIEND)
        admin_list = await sz.list_safe_zones(ADMIN)
        return friend_list, admin_list

    friend_list, admin_list = asyncio.run(run())
    assert len(friend_list) == 1 and friend_list[0].is_admin is False
    assert friend_list[0].join_code is None          # members never see the code
    assert len(admin_list) == 1 and admin_list[0].is_admin is True
    assert admin_list[0].member_count == 2
