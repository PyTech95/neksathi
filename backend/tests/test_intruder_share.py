"""Share an intruder capture with the customer on WhatsApp: verification is
required, the private photo link expires after 72 hours and can be revoked,
every share is logged with a masked number, and at most 5 shares per capture."""
import asyncio
from datetime import datetime, timedelta, timezone

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient

from app.routers import devices as dv
from app.routers.admin import content as ct
from app.routers.admin import intruder_share as sh
from app.security import admin_can_call, require_super_admin
from app.utils import now_utc

SUPER = {"id": "S1", "name": "Owner", "is_admin": True}
STAFF = {"id": "A1", "name": "Safety Desk", "is_admin": True, "admin_role": "staff", "admin_perms": ["safety"]}
AT = datetime(2026, 12, 1, 13, 15, tzinfo=timezone.utc)          # 6:45 pm in India


def _db(monkeypatch, live=False, photo="QUJD", lat=28.61, lng=77.21):
    db = AsyncMongoMockClient()["test"]
    for mod in (sh, dv, ct):
        monkeypatch.setattr(mod, "db", db)
    monkeypatch.setenv("FRONTEND_URL", "https://neksathi.in")
    sent = []

    async def fake_send(to, text):
        sent.append((to, text))
        return {"status": "sent"}
    monkeypatch.setattr(sh.comms, "whatsapp_live", lambda: live)
    monkeypatch.setattr(sh.comms, "send_whatsapp", fake_send)

    async def seed():
        await db.users.insert_one({"id": "U1", "name": "Sunil Kumar", "phone": "+919812342500"})
        await db.intruder_events.insert_one({"id": "E1", "user_id": "U1", "device_name": "Redmi Note 12", "attempt_count": 3,
                                             "photo_base64": photo, "latitude": lat, "longitude": lng, "view_token": "ownertoken",
                                             "triggered_lock": True, "created_at": AT})
    asyncio.run(seed())
    return db, sent


def test_share_needs_verification_and_a_valid_number(monkeypatch):
    _db(monkeypatch)

    async def codes():
        out = []
        for body in (sh.ShareIn(verified=False, number="9812342500"), sh.ShareIn(verified=True, number="1234567890"),
                     sh.ShareIn(verified=True, number="98123425001")):
            try:
                await sh.share_capture("E1", body, admin=SUPER)
                out.append(None)
            except HTTPException as e:
                out.append(e.status_code)
        try:
            await sh.share_capture("NOPE", sh.ShareIn(verified=True, number="9812342500"), admin=SUPER)
        except HTTPException as e:
            out.append(e.status_code)
        return out

    assert asyncio.run(codes()) == [400, 400, 400, 404]
    with pytest.raises(HTTPException):                       # only a Super Admin can share
        asyncio.run(require_super_admin(user=STAFF))
    assert admin_can_call(STAFF, "/api/admin/intruder-shares", "GET")


def test_mock_mode_opens_whatsapp_and_the_link_shows_the_photo(monkeypatch):
    db, sent = _db(monkeypatch, live=False)

    async def go():
        pre = await sh.share_preview("E1", _=SUPER)
        res = await sh.share_capture("E1", sh.ShareIn(verified=True, how_verified="id_checked", note="Aadhaar seen on video call",
                                                      number="+91 98123 42500"), admin=SUPER)
        token = (await db.intruder_shares.find_one({}))["token"]
        view = await dv.public_intruder.__wrapped__(None, token) if hasattr(dv.public_intruder, "__wrapped__") else None
        log = await sh.share_log(event_id="E1", _=SUPER)
        cards = await ct.admin_intruder_events(_=SUPER, limit=10)
        return pre, res, token, view, log, cards

    pre, res, token, view, log, cards = asyncio.run(go())
    assert pre["owner_number"] == "9812342500" and pre["whatsapp_live"] is False and pre["shares_left"] == 5
    assert res["result"] == "opened" and sent == []
    assert res["wa_url"].startswith("https://wa.me/919812342500?text=Nek%20Sathi%20theft-protection%20alert")
    msg = res["message"]
    assert "Device: Redmi Note 12" in msg and "Failed unlock attempts: 3" in msg
    assert "Date and time: 1 Dec 2026, 6:45 pm" in msg
    assert "https://maps.google.com/?q=28.61,77.21" in msg
    assert f"https://neksathi.in/intruder/{token}" in msg and "72 hours" in msg
    assert "QUJD" not in msg                                 # the photo itself is never in the message
    if view is not None:
        assert view["photo_base64"] == "QUJD" and view["attempt_count"] == 3
    row = log["items"][0]
    assert row["to_masked"] == "••••••2500" and "9812342500" not in str(row)
    assert row["how_verified"] == "ID checked" and row["admin_name"] == "Owner" and row["result"] == "opened"
    card = cards["items"][0]
    assert card["shares_count"] == 1 and card["last_share"]["to_masked"] == "••••••2500" and "view_token" not in card


def test_live_mode_sends_from_the_server(monkeypatch):
    db, sent = _db(monkeypatch, live=True)
    res = asyncio.run(sh.share_capture("E1", sh.ShareIn(verified=True, number="9812342500"), admin=SUPER))
    assert res["result"] == "sent" and res["wa_url"] is None
    assert sent[0][0] == "919812342500" and "theft-protection alert" in sent[0][1]


def test_lines_are_left_out_when_there_is_no_photo_or_location(monkeypatch):
    _db(monkeypatch, photo=None, lat=None, lng=None)
    res = asyncio.run(sh.share_capture("E1", sh.ShareIn(verified=True, number="9812342500"), admin=SUPER))
    assert "Location:" not in res["message"] and "Photo" not in res["message"] and "intruder/" not in res["message"]
    assert res["message"].count("\n") == 3


def test_link_expires_after_72_hours_and_can_be_revoked(monkeypatch):
    db, _ = _db(monkeypatch)

    async def go():
        a = await sh.share_capture("E1", sh.ShareIn(verified=True, number="9812342500"), admin=SUPER)
        b = await sh.share_capture("E1", sh.ShareIn(verified=True, number="9812342500"), admin=SUPER)
        docs = [d async for d in db.intruder_shares.find({}).sort("created_at", 1)]
        ok_before = await sh.event_for_share_token(docs[0]["token"])
        await db.intruder_shares.update_one({"id": docs[0]["id"]}, {"$set": {"expires_at": now_utc() - timedelta(minutes=1)}})
        expired = await sh.event_for_share_token(docs[0]["token"])
        await sh.share_revoke(docs[1]["id"], admin=SUPER)
        revoked = await sh.event_for_share_token(docs[1]["token"])
        unknown = await sh.event_for_share_token("deadbeef")
        log = await sh.share_log(event_id="E1", _=SUPER)
        hours = (docs[0]["expires_at"] - docs[0]["created_at"]).total_seconds() / 3600
        return ok_before, expired, revoked, unknown, log, hours, a, b

    ok_before, expired, revoked, unknown, log, hours, a, b = asyncio.run(go())
    assert ok_before["id"] == "E1" and expired is None and revoked is None and unknown is None
    assert round(hours) == 72 and a["share"]["active"] is True
    assert [x["active"] for x in log["items"]] == [False, False]


def test_at_most_five_shares_per_capture(monkeypatch):
    _db(monkeypatch)

    async def go():
        for _ in range(5):
            await sh.share_capture("E1", sh.ShareIn(verified=True, number="9812342500"), admin=SUPER)
        try:
            await sh.share_capture("E1", sh.ShareIn(verified=True, number="9812342500"), admin=SUPER)
            return None
        except HTTPException as e:
            return e.status_code, e.detail, (await sh.share_preview("E1", _=SUPER))["shares_left"]

    code, detail, left = asyncio.run(go())
    assert code == 400 and "5 times" in detail and left == 0
