"""An SOS photo must reach the family: sent together with the SOS (app button),
attached later (volume button / native camera), or on an older alert row that
was saved before its photo arrived. The sender sees how many family members got
the alert (not "0 contacts")."""
import asyncio

from fastapi import FastAPI
from fastapi.testclient import TestClient
from mongomock_motor import AsyncMongoMockClient

from app import utils as U
from app.ratelimit import limiter
from app.routers import alerts as AL
from app.routers import safety as saf
from app.services import alert_engine as ae
from app.security import current_user

PHOTO = "data:image/jpeg;base64," + "A" * 400
SENDER = {"id": "U1", "name": "Akhilesh kumar", "phone": "+919811111111", "sos_recipient_ids": ["U2", "U3"]}
MOM = {"id": "U2", "name": "Mom", "phone": "+919822222222"}


def _env(monkeypatch):
    db = AsyncMongoMockClient()["test"]
    for mod in (saf, AL, U):
        monkeypatch.setattr(mod, "db", db)
    sent = {"push": [], "wa": [], "sms": []}

    async def fake_push(recipients, data, idempotency_key=None, **kw):
        sent["push"].append({"to": list(recipients), "data": data})

    async def fake_wa(to, text, meta=None):
        sent["wa"].append(to)
        return {"status": "mock"}           # WhatsApp not set up on this server

    async def fake_sms(to, text, meta=None):
        sent["sms"].append(to)
        return {"status": "sent"}

    monkeypatch.setattr(saf, "send_push", fake_push)
    monkeypatch.setattr(saf, "notify_whatsapp", fake_wa)
    monkeypatch.setattr(saf, "send_sms", fake_sms)
    monkeypatch.setattr(limiter, "enabled", False)

    async def seed():
        await db.users.insert_many([dict(SENDER), dict(MOM), {"id": "U3", "name": "Dad", "phone": "+919833333333"}])
        # Joined with an invite code: no phone on the circle entry.
        await db.family_members.insert_many([
            {"id": "m1", "family_id": "F1", "user_id": "U1", "name": "Akhilesh kumar"},
            {"id": "m2", "family_id": "F1", "user_id": "U2", "name": "Mom"},
            {"id": "m3", "family_id": "F1", "user_id": "U3", "name": "Dad"},
        ])
    asyncio.run(seed())

    app = FastAPI()
    app.state.limiter = limiter
    app.include_router(saf.router, prefix="/api")
    app.include_router(AL.router, prefix="/api")
    who = {"user": SENDER}
    app.dependency_overrides[current_user] = lambda: who["user"]
    return db, sent, TestClient(app), who


def _feed(client):
    r = client.get("/api/alerts")
    assert r.status_code == 200, r.text
    return [a for a in r.json() if a["type"] == "sos"]


def test_sos_sent_with_photo_shows_it_to_the_family_at_once(monkeypatch):
    db, sent, client, who = _env(monkeypatch)
    r = client.post("/api/me/sos", json={"latitude": 28.4, "longitude": 77.0, "photo_base64": PHOTO})
    assert r.status_code == 200, r.text
    ev = r.json()
    assert ev["has_photo"] is True
    assert ev["notified"] == 2 and "app" in ev["channels"]            # 2 family members, not "0 contacts"
    assert "sms" in ev["channels"] and "whatsapp" not in ev["channels"]  # only what really went out
    assert sorted(sent["sms"]) == ["+919822222222", "+919833333333"]  # phones taken from the accounts
    push = sent["push"][0]
    assert sorted(push["to"]) == ["U2", "U3"] and push["data"]["has_photo"] == "1"
    who["user"] = MOM
    rows = _feed(client)
    assert len(rows) == 1 and rows[0]["has_photo"] is True and rows[0]["sos_id"] == ev["id"]


def test_sos_response_carries_device_sms_targets_and_text(monkeypatch):
    # The app uses these to send a device-SMS from the user's own SIM.
    db, sent, client, who = _env(monkeypatch)
    monkeypatch.setattr(ae, "db", db)   # record_event path
    r = client.post("/api/me/sos", json={"latitude": 28.4, "longitude": 77.0})
    assert r.status_code == 200, r.text
    ev = r.json()
    nums = sorted(t["phone"] for t in ev["sms_targets"])
    assert nums == ["+919822222222", "+919833333333"]   # the chosen family numbers
    assert ev["sms_text"] and "SOS" in ev["sms_text"]


def test_crash_fills_vehicle_number_from_user_vehicle(monkeypatch):
    # Crash alert must show the गाड़ी number even if the app didn't send it.
    db, sent, client, who = _env(monkeypatch)
    monkeypatch.setattr(ae, "db", db)

    async def seed():
        await db.vehicles.insert_one({"id": "v1", "owner_id": "U1",
                                      "number_plate": "HR16AA0569", "speed_limit_kmh": 60})
    asyncio.run(seed())
    r = client.post("/api/me/sos", json={"latitude": 28.4, "longitude": 77.0, "source": "crash"})
    assert r.status_code == 200, r.text
    tele = r.json().get("telemetry") or {}
    assert tele.get("vehicle_no") == "HR16AA0569"
    assert tele.get("limit_kmh") == 60


def test_photo_attached_after_the_sos_updates_the_feed(monkeypatch):
    db, sent, client, who = _env(monkeypatch)
    ev = client.post("/api/me/sos", json={"source": "volume_button"}).json()
    assert ev["has_photo"] is False
    assert client.post(f"/api/me/sos-events/{ev['id']}/photo", json={"photo_base64": PHOTO}).status_code == 200
    rows = asyncio.run(db.alerts.find({"sos_id": ev["id"]}).to_list(10))
    assert len(rows) == 3 and all(a["has_photo"] for a in rows)       # sender + 2 family members
    who["user"] = MOM
    assert _feed(client)[0]["has_photo"] is True


def test_old_feed_rows_find_their_photo(monkeypatch):
    db, sent, client, who = _env(monkeypatch)

    async def seed():
        # Saved by the old server: the photo reached the SOS but not the feed row.
        await db.sos_events.insert_one({"id": "S9", "user_id": "U1", "photo_base64": PHOTO, "has_photo": True})
        await db.sos_events.insert_one({"id": "S8", "user_id": "U1", "has_photo": False})
        for sid in ("S9", "S8"):
            await db.alerts.insert_one({"id": "A" + sid, "user_id": "U2", "type": "sos", "number_plate": "",
                                        "sos_id": sid, "has_photo": False, "created_at": saf.now_utc()})
    asyncio.run(seed())
    who["user"] = MOM
    got = {a["sos_id"]: a["has_photo"] for a in _feed(client)}
    assert got == {"S9": True, "S8": False}


def test_too_large_photo_is_refused(monkeypatch):
    db, sent, client, who = _env(monkeypatch)
    r = client.post("/api/me/sos", json={"photo_base64": "A" * 5_000_001})
    assert r.status_code == 413
    assert asyncio.run(db.sos_events.count_documents({})) == 0
