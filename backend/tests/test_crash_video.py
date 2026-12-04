"""A detected crash records two short clips (back camera, then front). They go
on the SOS they were recorded for: the sender's family circle can watch them,
and so can a Super Admin (every viewing is logged). Nobody else can.
"""
import asyncio

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient

from app.routers import family as fam
from app.routers import safety as saf
from app.routers import vehicles as veh
from app.routers.admin import dashboard as dash
from app.schemas.vehicles import SOSChunkIn, SOSCompleteIn, SOSInitIn, UserSOSVideoIn
from app.services import audit as audit_mod
from app.utils import now_utc

SUNIL = {"id": "U1", "name": "Sunil Kumar", "phone": "+919811100001"}
DHEERAJ = {"id": "U2", "name": "Dheeraj", "phone": "+919811100002"}          # same family
STRANGER = {"id": "U9", "name": "Someone Else", "phone": "+919811100009"}    # another family
SUPER = {"id": "A1", "name": "Rajeev", "is_admin": True}
STAFF = {"id": "A2", "name": "Support Staff", "is_admin": True, "admin_role": "staff", "admin_perms": ["safety"]}
CLIP = "data:video/webm;base64," + "QUJD" * 600
run = asyncio.run


@pytest.fixture
def db(monkeypatch):
    d = AsyncMongoMockClient()["test"]
    for mod in (veh, fam, saf, dash, audit_mod):
        monkeypatch.setattr(mod, "db", d)
    from app.services import calls as calls_mod
    monkeypatch.setattr(calls_mod, "db", d)
    sent = []

    async def fake_push(recipients, data, idempotency_key=None, **kw):
        sent.append({"to": sorted(recipients or []), "title": data.get("title"), "url": data.get("action_url")})
    monkeypatch.setattr(veh, "send_push", fake_push)
    d.sent = sent

    async def seed():
        await d.users.insert_many([dict(SUNIL), dict(DHEERAJ), dict(STRANGER), dict(SUPER), dict(STAFF)])
        await d.families.insert_many([{"id": "F1", "name": "Kumar", "guardian_id": "U1"}, {"id": "F9", "name": "Other", "guardian_id": "U9"}])
        await d.family_members.insert_many([
            {"id": "m1", "family_id": "F1", "user_id": "U1", "name": "Sunil Kumar", "role": "guardian"},
            {"id": "m2", "family_id": "F1", "user_id": "U2", "name": "Dheeraj", "role": "member"},
            {"id": "m9", "family_id": "F9", "user_id": "U9", "name": "Someone Else", "role": "guardian"}])
        await d.sos_events.insert_one({"id": "S1", "user_id": "U1", "source": "crash", "latitude": 28.46, "longitude": 77.03,
                                       "notified": 1, "channels": ["push"], "acknowledged": False, "created_at": now_utc()})
    run(seed())
    return d


def _send(camera, user=SUNIL, sos="S1", seconds=8):
    return run(veh.upload_user_sos_video(UserSOSVideoIn(video_base64=CLIP, duration_ms=seconds * 1000, latitude=28.46, longitude=77.03,
                                                        sos_event_id=sos, camera=camera, source="crash"), user=user))


def test_two_clips_go_on_the_sos_and_people_are_told_once(db):
    # Dheeraj was told about this SOS when it was raised (his row in the alert feed)
    run(db.alerts.insert_many([{"id": "AL1", "type": "sos", "sos_id": "S1", "user_id": "U1", "actor_id": "U1", "created_at": now_utc()},
                               {"id": "AL2", "type": "sos", "sos_id": "S1", "user_id": "U2", "actor_id": "U1", "created_at": now_utc()}]))
    back, front = _send("back"), _send("front", seconds=7)
    assert back.sos_event_id == "S1" and back.camera == "back" and front.camera == "front"
    ev = run(db.sos_events.find_one({"id": "S1"}))
    assert [(v["camera"], v["duration_ms"]) for v in ev["videos"]] == [("back", 8000), ("front", 7000)]
    # for the first clip only: one message to the family, one to the sender, one to the Super Admin (not to other staff)
    assert len(db.sent) == 3
    assert db.sent[0]["to"] == ["U2"] and "Sunil Kumar" in db.sent[0]["title"] and "crash" in db.sent[0]["title"] and db.sent[0]["url"] == "/alerts"
    assert db.sent[1]["to"] == ["U1"] and db.sent[1]["title"] == "🎥 Your SOS video is saved" and db.sent[1]["url"] == "/alerts"
    assert db.sent[2]["to"] == ["A1"] and db.sent[2]["url"] == "/admin"
    assert run(db.alerts.count_documents({"type": "sos_video", "user_id": "U1"})) == 2      # the sender's own feed
    # every clip is also in the feed (the bell) of the family member who was told, and he can play it from there
    mine = run(db.alerts.find({"type": "sos_video", "user_id": "U2"}).to_list(None))
    assert len(mine) == 2 and {m["video_camera"] for m in mine} == {"back", "front"} and all(m["actor_id"] == "U1" and m["sos_id"] == "S1" for m in mine)
    assert mine[0]["scanner_note"] == "Sunil Kumar: SOS video (back camera, 8s)" and mine[0]["video_id"] == back.id
    assert run(db.alerts.count_documents({"type": "sos_video", "user_id": "U9"})) == 0      # nobody outside the family
    assert run(fam.family_sos_video("S1", back.id, user=DHEERAJ))["video_base64"] == CLIP


def test_family_sees_the_clips_on_the_active_sos_and_can_watch(db):
    back = _send("back")
    items = run(fam.family_active_sos(user=DHEERAJ))["items"]
    assert len(items) == 1 and items[0]["source"] == "crash"
    assert items[0]["videos"] == [{"id": back.id, "camera": "back", "duration_ms": 8000}]
    got = run(fam.family_sos_video("S1", back.id, user=DHEERAJ))
    assert got["video_base64"] == CLIP and got["camera"] == "back"
    assert run(fam.family_sos_video("S1", back.id, user=SUNIL))["video_base64"] == CLIP      # the sender too


def test_someone_outside_the_family_cannot_watch(db):
    back = _send("back")
    with pytest.raises(HTTPException) as e:
        run(fam.family_sos_video("S1", back.id, user=STRANGER))
    assert e.value.status_code == 403
    assert run(fam.family_active_sos(user=STRANGER))["items"] == []
    with pytest.raises(HTTPException) as e:
        run(fam.family_sos_video("S1", "no-such-video", user=DHEERAJ))
    assert e.value.status_code == 404


def test_a_clip_cannot_be_put_on_someone_elses_sos(db):
    out = _send("back", user=STRANGER)                       # says S1, which is Sunil's
    assert out.sos_event_id is None
    assert "videos" not in run(db.sos_events.find_one({"id": "S1"}))
    assert run(fam.family_active_sos(user=DHEERAJ))["items"][0]["videos"] == []


def test_the_senders_own_list_shows_the_clips(db):
    back = _send("back")
    mine = run(saf.list_sos_events(user=SUNIL))
    assert mine[0].videos == [{"id": back.id, "camera": "back", "duration_ms": 8000}]
    assert run(veh.get_sos_video(back.id, user=SUNIL))["video_base64"] == CLIP


def test_super_admin_sees_and_watches_and_it_is_logged(db):
    back = _send("back")
    rows = run(dash.sos_events_list(_=SUPER))["results"]
    assert rows[0]["source"] == "crash" and rows[0]["videos"] == [{"id": back.id, "camera": "back", "duration_ms": 8000}]
    got = run(dash.sos_video_for_admin(back.id, admin=SUPER))
    assert got["video_base64"] == CLIP and got["user_name"] == "Sunil Kumar" and got["camera"] == "back"
    log = run(db.admin_audit.find_one({"action": "sos_video.view"}))
    assert log and log["actor_id"] == "A1" and log["target_id"] == "U1" and log["detail"]["video_id"] == back.id


def test_only_the_super_admin_can_watch(db):
    from app.security import require_super_admin
    back = _send("back")
    for who in (STAFF, DHEERAJ):
        with pytest.raises(HTTPException) as e:
            run(require_super_admin(user=who))
        assert e.value.status_code == 403
    assert run(require_super_admin(user=SUPER))["id"] == "A1"
    # a video that is not part of an SOS (an older personal recording) is not opened through the admin door
    run(db.sos_videos.insert_one({"id": "old", "user_id": "U1", "video_base64": CLIP, "created_at": now_utc()}))
    with pytest.raises(HTTPException) as e:
        run(dash.sos_video_for_admin("old", admin=SUPER))
    assert e.value.status_code == 404
    assert back.id


def test_a_clip_sent_in_small_pieces_arrives_the_same(db):
    parts = [CLIP[i:i + 500] for i in range(0, len(CLIP), 500)]
    up = run(veh.sos_video_init(SOSInitIn(total_chunks=len(parts), duration_ms=7000, latitude=28.46, longitude=77.03,
                                          sos_event_id="S1", camera="front", source="crash"), user=SUNIL))
    for i, part in enumerate(parts):
        run(veh.sos_video_chunk(SOSChunkIn(upload_id=up["upload_id"], index=i, data_base64=part), user=SUNIL))
    done = run(veh.sos_video_complete(SOSCompleteIn(upload_id=up["upload_id"]), user=SUNIL))
    assert done.sos_event_id == "S1" and done.camera == "front"
    assert run(fam.family_sos_video("S1", done.id, user=DHEERAJ))["video_base64"] == CLIP
    assert len(db.sent) == 3 and db.sent[0]["to"] == ["U2"]


def test_at_most_six_clips_on_one_sos(db):
    for _ in range(6):
        _send("back")
    extra = _send("front")
    assert extra.sos_event_id is None
    assert len(run(db.sos_events.find_one({"id": "S1"}))["videos"]) == 6


def test_a_recording_without_an_sos_works_as_before(db):
    out = run(veh.upload_user_sos_video(UserSOSVideoIn(video_base64=CLIP, duration_ms=5000), user=SUNIL))
    assert out.sos_event_id is None and out.camera is None
    assert db.sent and db.sent[0]["url"] == "/alerts"         # the older "video captured" message


def test_the_place_is_added_to_an_sos_that_went_out_before_gps_was_ready(db):
    run(db.sos_events.insert_one({"id": "S2", "user_id": "U1", "source": "crash", "latitude": None, "longitude": None, "created_at": now_utc()}))
    run(db.alerts.insert_many([{"id": "AL5", "type": "sos", "sos_id": "S2", "user_id": "U2", "scanner_lat": None, "scanner_lng": None, "created_at": now_utc()}]))
    assert run(saf.sos_add_place("S2", saf.SosPlaceIn(latitude=28.5, longitude=77.1), user=SUNIL)) == {"ok": True, "added": True}
    assert run(db.sos_events.find_one({"id": "S2"}))["latitude"] == 28.5 and run(db.alerts.find_one({"id": "AL5"}))["scanner_lng"] == 77.1
    # a place that is already there is never changed, and nobody else can set it
    assert run(saf.sos_add_place("S2", saf.SosPlaceIn(latitude=1, longitude=1), user=SUNIL)) == {"ok": True, "added": False}
    assert run(saf.sos_add_place("S1", saf.SosPlaceIn(latitude=1, longitude=1), user=SUNIL))["added"] is False
    with pytest.raises(HTTPException) as e:
        run(saf.sos_add_place("S2", saf.SosPlaceIn(latitude=1, longitude=1), user=DHEERAJ))
    assert e.value.status_code == 404 and run(db.sos_events.find_one({"id": "S2"}))["latitude"] == 28.5
