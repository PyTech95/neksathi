"""Safe-trip timer, where I parked, the owner's note and blood group on a scan,
the lost alert to the community, and the weekly over-speed numbers."""
import asyncio
from datetime import timedelta

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient

from app.routers import extras as X
from app.routers import safety as SF
from app.routers import scan_public as SP
from app.services import background as BG
from app.utils import now_utc

ME = {"id": "U1", "name": "Asha Verma", "phone": "+919811111111", "sos_recipient_ids": ["U2"]}
MUM = {"id": "U2", "name": "Mum", "phone": "+919822222222"}
OTHER = {"id": "U9", "name": "Someone else", "phone": "+919899999999"}


def _db(monkeypatch):
    db = AsyncMongoMockClient()["test"]
    for mod in (X, SF, SP, BG):
        monkeypatch.setattr(mod, "db", db, raising=False)
    pushes = []

    async def fake_push(recipients=None, data=None, **kw):
        pushes.append((list(recipients or []), dict(data or {})))
    monkeypatch.setattr(X, "send_push", fake_push)
    monkeypatch.setattr(SF, "send_push", fake_push)

    async def no_send(*a, **kw):
        return {"status": "skipped"}
    monkeypatch.setattr(SF, "notify_whatsapp", no_send)
    monkeypatch.setattr(SF, "send_sms", no_send)

    async def seed():
        await db.users.insert_many([dict(ME), dict(MUM), dict(OTHER)])
        await db.family_members.insert_many([{"family_id": "F1", "user_id": "U1", "name": "Asha"},
                                             {"family_id": "F1", "user_id": "U2", "name": "Mum"}])
        await db.vehicles.insert_one({"id": "V1", "owner_id": "U1", "qr_id": "QV1", "number_plate": "HR26DK8337",
                                      "vehicle_type": "car", "brand": "Maruti", "model": "Swift", "color": "White", "photo_base64": "abc"})
        await db.tags.insert_one({"id": "G1", "owner_id": "U1", "qr_id": "QG1", "name": "Bruno", "tag_type": "pet", "description": "Brown labrador"})
        await db.community_members.insert_many([{"user_id": "U1"}, {"user_id": "U2"}, {"user_id": "U9"}])
    asyncio.run(seed())
    return db, pushes


async def _status(coro):
    try:
        await coro
        return 200
    except HTTPException as e:
        return e.status_code


def test_safe_timer_alerts_the_family_only_when_not_answered(monkeypatch):
    db, pushes = _db(monkeypatch)

    async def go():
        nobody = await _status(X.safe_timer_start(X.SafeTimerIn(minutes=30), user=OTHER))      # no SOS family chosen
        t = await X.safe_timer_start(X.SafeTimerIn(minutes=30, note="Auto to home", latitude=28.45, longitude=77.02), user=ME)
        early = await X.safe_timer_scan(now_utc() + timedelta(minutes=29))
        more = await X.safe_timer_more(X.SafeTimerMoreIn(minutes=15), user=ME)                 # now 45 minutes
        still = await X.safe_timer_scan(now_utc() + timedelta(minutes=40))
        up = await X.safe_timer_scan(now_utc() + timedelta(minutes=45, seconds=30))             # time is up: remind the person
        again = await X.safe_timer_scan(now_utc() + timedelta(minutes=46))                      # reminded once only
        late = await X.safe_timer_scan(now_utc() + timedelta(minutes=48))                       # grace over: the family
        twice = await X.safe_timer_scan(now_utc() + timedelta(minutes=50))
        sos = [e async for e in db.sos_events.find({})]
        feed = [a async for a in db.alerts.find({"type": "sos"})]
        after = await X.safe_timer_get(user=ME)
        return nobody, t, early, more, still, up, again, late, twice, sos, feed, after

    nobody, t, early, more, still, up, again, late, twice, sos, feed, after = asyncio.run(go())
    assert nobody == 400 and t["active"] and 29 * 60 < t["seconds_left"] <= 30 * 60
    assert early == {"warned": 0, "alerted": 0} and still == {"warned": 0, "alerted": 0}
    assert more["seconds_left"] > 44 * 60
    assert up == {"warned": 1, "alerted": 0} and again == {"warned": 0, "alerted": 0}
    assert late == {"warned": 0, "alerted": 1} and twice == {"warned": 0, "alerted": 0}
    assert len(sos) == 1 and sos[0]["source"] == "timer" and sos[0]["latitude"] == 28.45 and "Auto to home" in sos[0]["message"]
    assert sorted(a["user_id"] for a in feed) == ["U1", "U2"]
    assert pushes[0][0] == ["U1"] and "I am safe" in pushes[0][1]["message"]                    # the reminder, to the person
    assert pushes[1][0] == ["U2"] and pushes[1][1]["type"] == "sos" and "did not check in" in pushes[1][1]["title"]
    assert after["active"] is False and after["last_alerted_at"]


def test_i_am_safe_ends_the_timer_quietly(monkeypatch):
    db, pushes = _db(monkeypatch)

    async def go():
        await X.safe_timer_start(X.SafeTimerIn(minutes=10), user=ME)
        done = await X.safe_timer_safe(user=ME)
        scan = await X.safe_timer_scan(now_utc() + timedelta(hours=1))
        return done, scan, await db.sos_events.count_documents({}), await X.safe_timer_get(user=ME)

    done, scan, sos, now = asyncio.run(go())
    assert done["closed"] == 1 and scan == {"warned": 0, "alerted": 0} and sos == 0 and pushes == []
    assert now == {"active": False}


def test_parked_spot_note_and_blood_group(monkeypatch):
    db, _ = _db(monkeypatch)

    async def go():
        not_mine = await _status(X.vehicle_extras("V1", user=OTHER))
        p = await X.vehicle_parked("V1", X.ParkedIn(latitude=28.4595, longitude=77.0266, note=" Level 2, B4 "), user=ME)
        info = await X.vehicle_scan_info("V1", X.ScanInfoIn(note="Back in 10 minutes", hours=1, blood_group="o+"), user=ME)
        pub = await SP.public_qr_lookup("QV1")
        bad = await _status(X.vehicle_scan_info("V1", X.ScanInfoIn(blood_group="Z+"), user=ME))
        await db.vehicles.update_one({"id": "V1"}, {"$set": {"scan_note_until": now_utc() - timedelta(minutes=1)}})   # the hour is over
        old = await SP.public_qr_lookup("QV1")
        kept = await X.vehicle_scan_info("V1", X.ScanInfoIn(note="Call the guard at the gate"), user=ME)   # no end time; blood group untouched
        cleared = await X.vehicle_parked_clear("V1", user=ME)
        gone = await X.vehicle_scan_info("V1", X.ScanInfoIn(note="", blood_group=""), user=ME)
        return not_mine, p, info, pub, bad, old, kept, cleared, gone, await SP.public_qr_lookup("QV1")

    not_mine, p, info, pub, bad, old, kept, cleared, gone, last = asyncio.run(go())
    assert not_mine == 404 and p["parked"]["note"] == "Level 2, B4" and p["parked"]["latitude"] == 28.4595
    assert info["scan_note"] == "Back in 10 minutes" and info["scan_note_until"] and info["blood_group"] == "O+"
    assert pub.owner_note == "Back in 10 minutes" and pub.blood_group == "O+"
    assert bad == 422 and old.owner_note is None and old.blood_group == "O+"
    assert kept["scan_note"] == "Call the guard at the gate" and kept["scan_note_until"] is None and kept["blood_group"] == "O+"
    assert cleared["parked"] is None and gone["scan_note"] is None and gone["blood_group"] is None
    assert last.owner_note is None and last.blood_group is None


def test_lost_alert_goes_to_the_community_once(monkeypatch):
    db, pushes = _db(monkeypatch)

    async def go():
        a = await X.lost_alert(X.LostAlertIn(kind="vehicle", id="V1", text="Taken from Sector 14 market at 6 pm"), user=ME)
        again = await _status(X.lost_alert(X.LostAlertIn(kind="vehicle", id="V1"), user=ME))
        pet = await X.lost_alert(X.LostAlertIn(kind="tag", id="G1"), user=ME)
        theirs = await _status(X.lost_alert(X.LostAlertIn(kind="vehicle", id="V1"), user=OTHER))
        posts = [p async for p in db.community_posts.find({}).sort("created_at", 1)]
        return a, again, pet, theirs, posts, await db.vehicles.find_one({"id": "V1"})

    a, again, pet, theirs, posts, v = asyncio.run(go())
    assert a["told"] == 2 and again == 429 and theirs == 404
    assert "HR26DK8337 (White Maruti Swift)" in posts[0]["text"] and "Sector 14" in posts[0]["text"] and "/scan/QV1" in posts[0]["text"]
    assert posts[0]["kind"] == "lost" and posts[0]["photo_base64"] == "abc" and v["lost_mode"] is True
    assert "MISSING: Bruno (Brown labrador)" in pet["text"] and "/t/QG1" in pet["text"]
    assert sorted(pushes[0][0]) == ["U2", "U9"] and pushes[0][1]["action_url"] == "/community"


def test_over_speed_week_and_the_weekly_recap(monkeypatch):
    db, _ = _db(monkeypatch)

    async def go():
        now = now_utc()
        await db.speed_events.insert_many([
            {"id": "1", "user_id": "U1", "speed_kmh": 96.4, "created_at": now - timedelta(days=1)},
            {"id": "2", "user_id": "U1", "speed_kmh": 104.0, "created_at": now - timedelta(days=2)},
            {"id": "3", "user_id": "U2", "speed_kmh": 88.0, "created_at": now - timedelta(days=3)},
            {"id": "4", "user_id": "U1", "speed_kmh": 150.0, "created_at": now - timedelta(days=9)}])     # older than a week
        week = await X.driving_week(user=ME)
        alone = await X.driving_week(user=OTHER)
        d = await BG._build_family_digest({"id": "F1", "name": "Verma family"})
        return week, alone, d, BG._digest_text(d), BG._digest_html(d)

    week, alone, d, text, html = asyncio.run(go())
    assert week["total"] == 3 and [(m["name"], m["count"], m["top_kmh"]) for m in week["members"]] == [("Asha Verma", 2, 104), ("Mum", 1, 88)]
    assert alone["total"] == 0 and alone["members"][0]["name"] == "Someone else"
    assert d["speeding"] == {"count": 3, "top_kmh": 104, "top_name": "Asha Verma"}
    assert "Over-speed alerts: 3 (fastest 104 km/h, Asha Verma)" in text and "Over-speed alerts" in html
