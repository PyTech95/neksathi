"""The photo and the clips of an SOS can be opened from the lists people look at:
the customer's Alerts, the customer's own SOS history, the admin's Alerts and the
admin's SOS list. A list never carries a photo or a recording itself, only what
can be opened. The Super Admin opens them (each viewing is logged); other admins
do not.
"""
import asyncio
from datetime import timedelta

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient

from app import utils as U
from app.routers import alerts as al
from app.routers import family as fam
from app.routers import safety as saf
from app.routers import vehicles as veh
from app.routers.admin import content as adm
from app.routers.admin import dashboard as dash
from app.schemas.vehicles import SOSChunkIn, SOSCompleteIn, SOSInitIn, UserSOSVideoIn
from app.services import audit as audit_mod
from app.services import sosmedia
from app.utils import now_utc

SUNIL = {"id": "U1", "name": "Sunil Kumar", "phone": "+919811100001"}
DHEERAJ = {"id": "U2", "name": "Dheeraj", "phone": "+919811100002"}          # same family
STRANGER = {"id": "U9", "name": "Someone Else", "phone": "+919811100009"}
SUPER = {"id": "A1", "name": "Rajeev", "is_admin": True}
STAFF = {"id": "A2", "name": "Support Staff", "is_admin": True, "admin_role": "staff", "admin_perms": ["safety", "dashboard"]}
PHOTO = "data:image/jpeg;base64," + "A" * 4000
CLIP = "data:video/webm;base64," + "QUJD" * 600
run = asyncio.run


@pytest.fixture
def db(monkeypatch):
    d = AsyncMongoMockClient()["test"]
    for mod in (veh, fam, saf, dash, adm, al, U, audit_mod):
        monkeypatch.setattr(mod, "db", d)
    from app.services import calls as calls_mod
    monkeypatch.setattr(calls_mod, "db", d)

    async def no_push(*a, **kw):
        return None
    monkeypatch.setattr(veh, "send_push", no_push)

    async def seed():
        now = now_utc()
        await d.users.insert_many([dict(SUNIL), dict(DHEERAJ), dict(STRANGER), dict(SUPER), dict(STAFF)])
        await d.families.insert_one({"id": "F1", "name": "Kumar", "guardian_id": "U1"})
        await d.family_members.insert_many([
            {"id": "m1", "family_id": "F1", "user_id": "U1", "name": "Sunil Kumar", "role": "guardian"},
            {"id": "m2", "family_id": "F1", "user_id": "U2", "name": "Dheeraj", "role": "member"}])
        # one SOS with a photo, as /me/sos writes it: the event, and a feed row for the sender and for each family member told
        await d.sos_events.insert_one({"id": "S1", "user_id": "U1", "source": "crash", "latitude": 28.46, "longitude": 77.03, "notified": 1,
                                       "channels": ["app"], "acknowledged": True, "photo_base64": PHOTO, "has_photo": True,
                                       "created_at": now - timedelta(hours=5)})
        await d.alerts.insert_many([{"id": f"AS{n}", "user_id": uid, "type": "sos", "number_plate": "", "scanner_note": "Sunil Kumar — crash detected, auto SOS sent.",
                                     "sos_id": "S1", "has_photo": True, "actor_id": "U1", "created_at": now - timedelta(hours=5)}
                                    for n, uid in enumerate(["U1", "U2"])])
        # another SOS with no photo and no clip
        await d.sos_events.insert_one({"id": "S2", "user_id": "U1", "source": "app", "notified": 1, "channels": ["app"], "acknowledged": True,
                                       "photo_base64": None, "has_photo": False, "created_at": now - timedelta(hours=2)})
        await d.alerts.insert_one({"id": "AS9", "user_id": "U1", "type": "sos", "number_plate": "", "scanner_note": "Sunil Kumar raised an SOS.",
                                   "sos_id": "S2", "has_photo": False, "actor_id": "U1", "created_at": now - timedelta(hours=2)})
    run(seed())
    return d


def _clip(camera, sos="S1", seconds=8, user=SUNIL):
    return run(veh.upload_user_sos_video(UserSOSVideoIn(video_base64=CLIP, duration_ms=seconds * 1000, sos_event_id=sos, camera=camera, source="crash"), user=user))


def _chunked(camera, sos="S1", seconds=7):
    up = run(veh.sos_video_init(SOSInitIn(total_chunks=2, duration_ms=seconds * 1000, sos_event_id=sos, camera=camera, source="crash"), user=SUNIL))
    half = len(CLIP) // 2
    for i, part in enumerate((CLIP[:half], CLIP[half:])):
        run(veh.sos_video_chunk(SOSChunkIn(upload_id=up["upload_id"], index=i, data_base64=part), user=SUNIL))
    return run(veh.sos_video_complete(SOSCompleteIn(upload_id=up["upload_id"]), user=SUNIL))


def _mine(user=SUNIL):
    return {a.id: a for a in run(al.list_alerts(user=user))}


def test_the_customers_alerts_say_what_can_be_opened_with_each_sos(db):
    back, front = _clip("back"), _chunked("front")
    rows = _mine()
    sos = rows["AS0"]
    assert sos.has_photo is True and sos.sos_id == "S1"
    assert sos.videos == [{"id": back.id, "camera": "back", "duration_ms": 8000}, {"id": front.id, "camera": "front", "duration_ms": 7000}]
    assert rows["AS9"].has_photo is False and rows["AS9"].videos == []          # an SOS with nothing to open
    clips = sorted((a.video_camera, a.video_id, a.video_ms, a.sos_id) for a in rows.values() if a.type == "sos_video")
    assert clips == [("back", back.id, 8000, "S1"), ("front", front.id, 7000, "S1")]   # each "SOS video" row knows its recording
    # the family member who was told sees the same on their row, and can open both
    theirs = _mine(DHEERAJ)["AS1"]
    assert theirs.has_photo is True and [v["camera"] for v in theirs.videos] == ["back", "front"]
    assert run(fam.family_sos_photo("S1", user=DHEERAJ))["photo_base64"] == PHOTO
    assert run(fam.family_sos_video("S1", front.id, user=DHEERAJ))["video_base64"] == CLIP
    # nothing in a list carries the media itself
    dump = "".join(a.model_dump_json() for a in list(rows.values()) + [theirs])
    assert PHOTO not in dump and CLIP not in dump


def test_rows_written_before_the_feed_kept_the_recording_are_matched_by_person_and_moment(db):
    at = now_utc() - timedelta(days=1)
    run(db.sos_videos.insert_many([
        {"id": "old-1", "user_id": "U1", "video_base64": CLIP, "duration_ms": 8000, "camera": "back", "sos_event_id": "S1", "created_at": at},
        {"id": "old-2", "user_id": "U1", "video_base64": CLIP, "duration_ms": 7000, "camera": "front", "sos_event_id": "S1", "created_at": at + timedelta(seconds=9)},
        {"id": "other", "user_id": "U9", "video_base64": CLIP, "duration_ms": 5000, "created_at": at},
        {"id": "veh-1", "vehicle_id": "V1", "video_base64": CLIP, "duration_ms": 4000, "created_at": at + timedelta(milliseconds=700)}]))
    run(db.alerts.insert_many([
        {"id": "R1", "user_id": "U1", "type": "sos_video", "number_plate": "Sunil Kumar", "scanner_note": "Auto SOS recording (8.0s, 190 KB, chunked)", "created_at": at},
        {"id": "R2", "user_id": "U1", "type": "sos_video", "number_plate": "Sunil Kumar", "scanner_note": "Auto SOS recording (7.0s, 204 KB, chunked)", "created_at": at + timedelta(seconds=9)},
        {"id": "R3", "vehicle_id": "V1", "type": "sos_video", "number_plate": "HR26DK8337", "scanner_note": "SOS video recorded (4.0s, 90 KB)", "created_at": at},
        {"id": "R4", "user_id": "U1", "type": "sos_video", "number_plate": "Sunil Kumar", "scanner_note": "Auto SOS recording", "created_at": at - timedelta(hours=3)}]))
    rows = {a["id"]: a for a in run(sosmedia.fill(db, [dict(a) for a in run(db.alerts.find({"type": "sos_video"}).to_list(10))]))}
    assert (rows["R1"]["video_id"], rows["R1"]["video_camera"], rows["R1"]["sos_id"]) == ("old-1", "back", "S1")
    assert (rows["R2"]["video_id"], rows["R2"]["video_ms"]) == ("old-2", 7000)
    assert rows["R3"]["video_id"] == "veh-1" and "sos_id" not in rows["R3"]      # saved a moment apart, for a vehicle, not sent with an SOS
    assert "video_id" not in rows["R4"]                                          # its recording is gone: nothing to open


def test_the_admins_alerts_show_an_sos_once_with_the_name_and_what_can_be_opened(db):
    back = _clip("back")
    got = run(adm.admin_alerts(_=SUPER))["results"]
    sos = [a for a in got if a["type"] == "sos"]
    assert [a["id"] for a in sos] == ["AS9", "AS0"]                              # the family member's copy (AS1) is not a second SOS
    first = next(a for a in sos if a["id"] == "AS0")
    assert first["user_name"] == "Sunil Kumar" and first["has_photo"] is True and first["sos_id"] == "S1"
    assert first["videos"] == [{"id": back.id, "camera": "back", "duration_ms": 8000}]
    video = next(a for a in got if a["type"] == "sos_video")
    assert (video["video_id"], video["video_camera"], video["sos_id"], video["user_name"]) == (back.id, "back", "S1", "Sunil Kumar")
    assert PHOTO not in str(got) and CLIP not in str(got)
    scan = {"id": "X1", "vehicle_id": "V1", "number_plate": "HR26DK8337", "type": "wrong_parking", "scanner_note": "Blocking the gate", "created_at": now_utc()}
    run(db.alerts.insert_one(dict(scan)))
    other = next(a for a in run(adm.admin_alerts(_=SUPER))["results"] if a["id"] == "X1")
    assert "has_photo" not in other and other["number_plate"] == "HR26DK8337"    # other alerts are as before


def test_the_super_admin_opens_the_photo_and_it_is_logged(db):
    got = run(dash.sos_photo_for_admin("S1", admin=SUPER))
    assert got["photo_base64"] == PHOTO and got["user_name"] == "Sunil Kumar"
    log = run(db.admin_audit.find_one({"action": "sos_photo.view"}))
    assert log and log["actor_id"] == "A1" and log["target_id"] == "U1" and log["detail"] == {"sos_event_id": "S1"}
    for missing in ("S2", "nope"):                                               # no photo was taken, or no such SOS
        with pytest.raises(HTTPException) as e:
            run(dash.sos_photo_for_admin(missing, admin=SUPER))
        assert e.value.status_code == 404
    assert run(db.admin_audit.count_documents({"action": "sos_photo.view"})) == 1
    from app.security import require_super_admin
    photo_route = next(r for r in dash.router.routes if r.path == "/admin/sos-events/{event_id}/photo")
    assert require_super_admin in [d.call for d in photo_route.dependant.dependencies]
    for who in (STAFF, DHEERAJ):
        with pytest.raises(HTTPException) as e:
            run(require_super_admin(user=who))
        assert e.value.status_code == 403


def test_sos_lists_know_which_have_a_photo_without_reading_the_photos(db):
    run(db.sos_events.insert_one({"id": "S3", "user_id": "U1", "source": "app", "notified": 1, "channels": ["app"], "acknowledged": True,
                                  "photo_base64": PHOTO, "created_at": now_utc() - timedelta(days=3)}))      # an old row: no has_photo flag
    mine = {e.id: e for e in run(saf.list_sos_events(user=SUNIL))}
    assert (mine["S1"].has_photo, mine["S2"].has_photo, mine["S3"].has_photo) == (True, False, True)
    admin = {e["id"]: e for e in run(dash.sos_events_list(_=STAFF))["results"]}
    assert (admin["S1"]["has_photo"], admin["S2"]["has_photo"], admin["S3"]["has_photo"]) == (True, False, True)
    story = {i["id"]: i for i in run(saf.my_story(user=SUNIL))["items"]}
    assert story["S1"]["media_url"] == "/me/sos-events/S1/photo" and story["S2"]["media_url"] is None
    assert PHOTO not in str(admin) and PHOTO not in "".join(e.model_dump_json() for e in mine.values()) and PHOTO not in str(story)
    assert run(saf.get_sos_photo("S3", user=SUNIL))["photo_base64"] == PHOTO      # the photo itself comes when it is opened
