"""Own alert sound ("custom ringtone") per vehicle, tag and safe zone: stored
with the Android channel the app made on the owner's phone, and alerts for that
item use that channel on the owner's phone only."""
import asyncio

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient

from app.routers import safezones as sz
from app.routers import tags as tg
from app.routers import vehicles as vh
from app.schemas import AlertSoundIn, SafeZoneIn, SafeZoneJoinIn, TagIn
from app.services import alert_sound as S
from app.services import geo
from app.utils import now_utc

OWNER = {"id": "U1", "name": "Rajeev"}
FRIEND = {"id": "U2", "name": "Rahul"}
CH = "nek_cus_3fa9c1e077"


def test_fields_keep_presets_and_a_valid_own_sound_only():
    assert S.sound_fields("siren") == {"ringtone": "siren", "ringtone_channel": None, "ringtone_name": None}
    assert S.sound_fields("loud-horn")["ringtone"] == "default"
    assert S.sound_fields("custom", CH, "Tum Hi Ho.mp3") == {"ringtone": "custom", "ringtone_channel": CH, "ringtone_name": "Tum Hi Ho.mp3"}
    assert S.sound_fields("custom", "nek_alerts_v2")["ringtone"] == "default"      # not one of ours
    assert S.sound_fields("custom", None)["ringtone"] == "default"
    assert S.sound_fields("custom", CH, "")["ringtone_name"] == "My sound"


def test_own_sound_plays_on_the_owner_phone_only():
    data = {"title": "x", **S.push_sound({"ringtone": "custom", "ringtone_channel": CH}, "U1")}
    assert S.channel_for(data, "U1", "nek_alerts_v2") == (CH, None)
    assert S.channel_for(data, "U2", "nek_alerts_v2") == ("nek_alerts_v2", "default")   # family: normal sound
    assert S.channel_for({"ringtone": "bell"}, "U2", "nek_alerts_v2") == ("nek_ring_bell", "bell")
    assert S.channel_for({}, "U1", "nek_alerts_v2") == ("nek_alerts_v2", "default")
    # a custom sound with its channel missing falls back to the normal sound
    assert S.push_sound({"ringtone": "custom"}, "U1") == {"ringtone": "default"}


def test_vehicle_sound_can_be_set_and_is_returned(monkeypatch):
    db = AsyncMongoMockClient()["test"]
    monkeypatch.setattr(vh, "db", db)

    async def go():
        await db.vehicles.insert_one({"id": "V1", "owner_id": "U1", "number_plate": "MH12AB1234", "vehicle_type": "car",
                                      "qr_id": "Q1", "speed_limit_kmh": 80, "lost_mode": False, "created_at": now_utc()})
        own = await vh.set_vehicle_alert_sound("V1", AlertSoundIn(ringtone="custom", ringtone_channel=CH, ringtone_name="Horn.mp3"), user=OWNER)
        listed = await vh.list_vehicles(user=OWNER)
        preset = await vh.set_vehicle_alert_sound("V1", AlertSoundIn(ringtone="chime"), user=OWNER)
        errs = []
        for body, user in ((AlertSoundIn(ringtone="custom", ringtone_channel="bad"), OWNER), (AlertSoundIn(ringtone="siren"), FRIEND)):
            try:
                await vh.set_vehicle_alert_sound("V1", body, user=user)
            except HTTPException as e:
                errs.append(e.status_code)
        return own, listed, preset, errs, await db.vehicles.find_one({"id": "V1"})

    own, listed, preset, errs, doc = asyncio.run(go())
    assert own.ringtone == "custom" and own.ringtone_channel == CH and own.ringtone_name == "Horn.mp3"
    assert listed[0].ringtone == "custom"
    assert preset.ringtone == "chime" and preset.ringtone_channel is None and doc["ringtone"] == "chime"
    assert errs == [422, 404]


def test_tag_sound_saved_on_edit_and_sent_with_the_alert(monkeypatch):
    db = AsyncMongoMockClient()["test"]
    monkeypatch.setattr(tg, "db", db)

    async def go():
        made = await tg.create_tag(TagIn(name="School bag", tag_type="bag"), user=OWNER)
        edited = await tg.update_tag(made.id, TagIn(name="School bag", tag_type="bag", ringtone="custom", ringtone_channel=CH, ringtone_name="Bell.m4a"), user=OWNER)
        return made, edited, await db.tags.find_one({"id": made.id})

    made, edited, doc = asyncio.run(go())
    assert made.ringtone == "default" and made.ringtone_channel is None
    assert edited.ringtone == "custom" and edited.ringtone_channel == CH and edited.ringtone_name == "Bell.m4a"
    assert S.push_sound(doc, "U1") == {"ringtone": "custom", "ringtone_channel": CH, "ringtone_user": "U1"}


def test_zone_sound_goes_to_the_zone_admin(monkeypatch):
    db = AsyncMongoMockClient()["test"]
    monkeypatch.setattr(sz, "db", db)
    monkeypatch.setattr(geo, "db", db)

    async def svc(uid):
        return True
    monkeypatch.setattr(sz, "has_active_service", svc)
    pushes = []

    async def push(recipients, data, idempotency_key=None, **kw):
        pushes.append({"recipients": list(recipients), "data": data})
    monkeypatch.setattr(geo, "send_push", push)

    async def go():
        z = await sz.add_safe_zone(SafeZoneIn(name="Home", zone_type="home", latitude=0.0, longitude=0.0, radius_m=300,
                                              ringtone="custom", ringtone_channel=CH, ringtone_name="Ghar.mp3"), OWNER)
        await sz.join_safe_zone(SafeZoneJoinIn(code=z.join_code), FRIEND)
        await geo._evaluate_geofences(FRIEND, 0.0, 0.0)
        return z

    z = asyncio.run(go())
    assert z.ringtone == "custom" and z.ringtone_channel == CH and z.ringtone_name == "Ghar.mp3"
    assert pushes and pushes[0]["data"]["ringtone_channel"] == CH and pushes[0]["data"]["ringtone_user"] == "U1"
