"""Wrong parking / blocking alert flow: 2 minutes to reply, "I'm coming in N
minutes", "Take more time", owner messages, "Alert again" (mobile number needed,
3 times, a minute apart), "Problem solved" from either side, and the scanner's
rating that reaches the admin Feedback page."""
import asyncio
from datetime import timedelta

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from mongomock_motor import AsyncMongoMockClient

from app import utils as U
from app.ratelimit import limiter
from app.routers import incidents as I
from app.routers.admin import content as ct
from app.security import admin_can_call, current_user, require_admin
from app.services import calls as C

OWNER = {"id": "U1", "name": "Ravi Owner", "phone": "+919811111111",
         "notification_prefs": {"whatsapp": True, "push": True, "incident_alerts": True}}
WIFE = {"id": "U2", "name": "Sita Family", "phone": "+919822222222"}
STRANGER = {"id": "U9", "name": "Not Family", "phone": "+919899999999"}


def _env(monkeypatch):
    db = AsyncMongoMockClient()["test"]
    for mod in (I, ct, U, C):
        monkeypatch.setattr(mod, "db", db)
    sent = {"whatsapp": [], "push": []}

    async def fake_wa(to, text, meta=None):
        sent["whatsapp"].append({"to": to, "text": text, "meta": meta or {}})
        return {"status": "sent"}

    async def fake_push(recipients, data, idempotency_key=None, **kw):
        sent["push"].append({"to": list(recipients), "data": data, "key": idempotency_key})

    monkeypatch.setattr(I, "notify_whatsapp", fake_wa)
    monkeypatch.setattr(I, "send_push", fake_push)
    monkeypatch.setattr(limiter, "enabled", False)
    monkeypatch.setenv("FRONTEND_URL", "https://neksathi.in")

    async def seed():
        await db.users.insert_many([
            dict(OWNER), dict(WIFE), dict(STRANGER),
            {"id": "S1", "is_admin": True},                                              # super admin (no role)
            {"id": "A2", "is_admin": True, "admin_role": "staff", "admin_perms": ["support"]},
            {"id": "A3", "is_admin": True, "admin_role": "staff", "admin_perms": ["orders"]},
        ])
        await db.vehicles.insert_one({"id": "V1", "qr_id": "Q1", "owner_id": "U1", "number_plate": "MY56FU4545",
                                      "plan_status": "active"})
        await db.family_members.insert_many([{"user_id": "U1", "family_id": "F1"}, {"user_id": "U2", "family_id": "F1"}])
    asyncio.run(seed())

    app = FastAPI()
    app.state.limiter = limiter
    app.include_router(I.router, prefix="/api")
    app.include_router(ct.router, prefix="/api")
    who = {"user": OWNER}
    app.dependency_overrides[current_user] = lambda: who["user"]
    app.dependency_overrides[require_admin] = lambda: {"id": "S1", "is_admin": True}
    return db, sent, TestClient(app), who


def _set(db, inc_id, **fields):
    asyncio.run(db.incidents.update_one({"id": inc_id}, {"$set": fields}))


def _past(seconds=1):
    return I.now_utc() - timedelta(seconds=seconds)


def _alert(client, **kw):
    body = {"type": "wrong_parking", "scanner_note": "Blocking my gate", **kw}
    r = client.post("/api/public/qr/Q1/incident", json=body)
    assert r.status_code == 200, r.text
    return r.json()


def test_new_alert_gives_the_owner_two_minutes_and_the_scanner_a_private_token(monkeypatch):
    db, sent, client, _ = _env(monkeypatch)
    inc = _alert(client)
    assert inc["phase"] == "waiting" and inc["window_seconds"] == 120 and 110 <= inc["seconds_left"] <= 120
    assert len(inc["feedback_token"]) >= 12 and inc["realerts_left"] == 3
    assert "within 2 minutes" in sent["whatsapp"][0]["text"]
    assert {p for x in sent["push"] for p in x["to"]} == {"U1", "U2"}
    # The status page never shows the token or the family's names / numbers.
    pub = client.get(f"/api/public/incident/{inc['id']}").json()
    assert "feedback_token" not in pub and "+9198" not in str(pub) and "Sita" not in str(pub)


def test_owner_picks_minutes_and_can_take_more_time(monkeypatch):
    db, sent, client, who = _env(monkeypatch)
    inc = _alert(client, scanner_phone="+919876543210")
    assert client.post(f"/api/incidents/{inc['id']}/respond", json={"response": "coming", "minutes": 7}).status_code == 422
    r = client.post(f"/api/incidents/{inc['id']}/respond", json={"response": "coming", "minutes": 5})
    assert r.status_code == 200 and r.json()["eta_minutes"] == 5
    pub = client.get(f"/api/public/incident/{inc['id']}").json()
    assert pub["phase"] == "coming" and pub["eta_minutes"] == 5 and pub["window_seconds"] == 300
    assert 290 <= pub["seconds_left"] <= 300
    assert "coming in 5 minutes" in sent["whatsapp"][-1]["text"] and sent["whatsapp"][-1]["to"] == "+919876543210"

    r = client.post(f"/api/incidents/{inc['id']}/extend", json={"minutes": 10})
    assert r.status_code == 200 and 890 <= r.json()["seconds_left"] <= 900
    pub = client.get(f"/api/public/incident/{inc['id']}").json()
    assert pub["eta_minutes"] == 15 and pub["window_seconds"] >= 890
    assert "10 more minutes" in sent["whatsapp"][-1]["text"]
    # Older app: no body → +10.
    r = client.post(f"/api/incidents/{inc['id']}/extend")
    assert r.status_code == 200 and r.json()["seconds_left"] >= 1490
    # A family member may answer too; someone outside the family may not.
    who["user"] = STRANGER
    assert client.post(f"/api/incidents/{inc['id']}/extend", json={"minutes": 2}).status_code == 403
    who["user"] = WIFE
    assert client.post(f"/api/incidents/{inc['id']}/extend", json={"minutes": 2}).status_code == 200
    # The scanner's page lists what happened, without the family member's name.
    kinds = [e["kind"] for e in client.get(f"/api/public/incident/{inc['id']}").json()["events"]]
    assert kinds == ["alert", "coming", "more_time", "more_time", "more_time"]


def test_older_app_im_coming_counts_as_ten_minutes(monkeypatch):
    db, sent, client, _ = _env(monkeypatch)
    inc = _alert(client)
    r = client.post(f"/api/incidents/{inc['id']}/respond", json={"response": "coming"})
    assert r.json()["eta_minutes"] == 10
    r = client.post(f"/api/incidents/{inc['id']}/respond", json={"response": "cant"})
    assert client.get(f"/api/public/incident/{inc['id']}").json()["phase"] == "cant"


def test_owner_messages_show_on_the_scanner_page_and_the_first_three_go_to_whatsapp(monkeypatch):
    db, sent, client, _ = _env(monkeypatch)
    inc = _alert(client, scanner_phone="+919876543210")
    before = len(sent["whatsapp"])
    for i in range(4):
        assert client.post(f"/api/incidents/{inc['id']}/message", json={"text": f"  Coming   in {i} min "}).status_code == 200
    assert client.post(f"/api/incidents/{inc['id']}/message", json={"text": ""}).status_code == 422
    msgs = client.get(f"/api/public/incident/{inc['id']}").json()["messages"]
    assert [m["text"] for m in msgs] == [f"Coming in {i} min" for i in range(4)] and msgs[0]["from"] == "owner"
    assert len(sent["whatsapp"]) - before == 3


def test_alert_again_needs_a_mobile_number_waits_for_the_timer_and_stops_after_three(monkeypatch):
    db, sent, client, _ = _env(monkeypatch)
    inc = _alert(client)
    url = f"/api/public/incident/{inc['id']}/realert"
    assert client.post(url, json={"scanner_phone": "9876543210"}).status_code == 409     # 2 minutes not over
    _set(db, inc["id"], expires_at=_past())
    assert client.get(f"/api/public/incident/{inc['id']}").json()["phase"] == "no_reply"
    assert client.post(url, json={"scanner_phone": "12345"}).status_code == 422
    assert client.post(url, json={"scanner_phone": "5876543210"}).status_code == 422
    pushes = len(sent["push"])
    r = client.post(url, json={"scanner_phone": "+91 98765 43210"})
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["phase"] == "waiting" and out["realerts_left"] == 2 and out["seconds_left"] >= 110
    assert out["realert_wait_seconds"] > 0
    assert any("Reminder 1 of 3" in w["text"] for w in sent["whatsapp"])
    assert len(sent["push"]) == pushes + 1 and set(sent["push"][-1]["to"]) == {"U1", "U2"}
    assert asyncio.run(db.incidents.find_one({"id": inc["id"]}))["scanner_phone"] == "+919876543210"
    # Too soon: the new 2 minutes are running, then the 1-minute gap.
    assert client.post(url, json={"scanner_phone": "9876543210"}).status_code == 409
    _set(db, inc["id"], expires_at=_past())
    r = client.post(url, json={"scanner_phone": "9876543210"})
    assert r.status_code == 429 and "seconds" in r.json()["detail"]
    for n in (2, 3):
        _set(db, inc["id"], expires_at=_past(), last_realert_at=_past(61))
        assert client.post(url, json={"scanner_phone": "9876543210"}).json()["realerts_used"] == n
    _set(db, inc["id"], expires_at=_past(), last_realert_at=_past(61))
    r = client.post(url, json={"scanner_phone": "9876543210"})
    assert r.status_code == 429 and "3 times" in r.json()["detail"]


def test_alert_again_after_the_owner_is_late_resets_to_a_new_reply_window(monkeypatch):
    db, sent, client, _ = _env(monkeypatch)
    inc = _alert(client)
    client.post(f"/api/incidents/{inc['id']}/respond", json={"response": "coming", "minutes": 2})
    url = f"/api/public/incident/{inc['id']}/realert"
    assert client.post(url, json={"scanner_phone": "9876543210"}).status_code == 409    # owner's 2 minutes running
    _set(db, inc["id"], expires_at=_past())
    assert client.get(f"/api/public/incident/{inc['id']}").json()["phase"] == "late"
    out = client.post(url, json={"scanner_phone": "9876543210"}).json()
    assert out["phase"] == "waiting" and out["owner_response"] is None and out["eta_minutes"] is None


def test_other_reasons_cannot_be_sent_again(monkeypatch):
    db, sent, client, _ = _env(monkeypatch)
    inc = _alert(client, type="headlight_on")
    assert inc["phase"] == "sent"
    _set(db, inc["id"], expires_at=_past())
    assert client.post(f"/api/public/incident/{inc['id']}/realert", json={"scanner_phone": "9876543210"}).status_code == 409


def test_scanner_marks_solved_and_rates_us_the_admins_are_told(monkeypatch):
    db, sent, client, _ = _env(monkeypatch)
    inc = _alert(client, scanner_phone="+919876543210")
    ft = inc["feedback_token"]
    fb = f"/api/public/incident/{inc['id']}/feedback"
    assert client.post(fb, json={"ft": ft, "satisfied": True, "stars": 5}).status_code == 409        # not solved yet
    assert client.post(f"/api/public/incident/{inc['id']}/resolve", json={"ft": "wrong-token-123"}).status_code == 403
    r = client.post(f"/api/public/incident/{inc['id']}/resolve", json={"ft": ft})
    assert r.status_code == 200 and r.json()["phase"] == "resolved" and r.json()["resolved_by"] == "scanner"
    solved = sent["push"][-1]
    assert set(solved["to"]) == {"U1", "U2"} and solved["data"]["type"] == "incident_resolved"
    # Owner's app shows who solved it.
    row = client.get("/api/incidents/status").json()["results"][0]
    assert row["phase"] == "resolved" and row["resolved_by"] == "scanner"

    assert client.post(fb, json={"ft": ft, "satisfied": True}).status_code == 422                     # stars needed
    assert client.post(fb, json={"ft": ft, "satisfied": True, "stars": 6}).status_code == 422
    assert client.post(fb, json={"ft": "wrong-token-123", "satisfied": True, "stars": 4}).status_code == 403
    assert client.post(fb, json={"ft": ft, "satisfied": True, "stars": 4, "comment": " Quick  help "}).status_code == 200
    admin_push = sent["push"][-1]
    assert set(admin_push["to"]) == {"S1", "A2"} and "4 out of 5" in admin_push["data"]["title"]
    assert admin_push["data"]["action_url"] == "/admin/feedback"
    # Changing the answer updates the same row and does not ping the admins again.
    n = len(sent["push"])
    assert client.post(fb, json={"ft": ft, "satisfied": False, "comment": "Owner was rude"}).status_code == 200
    assert len(sent["push"]) == n
    rows = asyncio.run(db.scan_feedback.find({}).to_list(10))
    assert len(rows) == 1 and rows[0]["satisfied"] is False and rows[0]["comment"] == "Owner was rude"
    assert client.get(f"/api/public/incident/{inc['id']}").json()["feedback_done"] is True


def test_owner_solves_and_the_scanner_gets_a_rating_link_on_whatsapp(monkeypatch):
    db, sent, client, who = _env(monkeypatch)
    inc = _alert(client, scanner_phone="+919876543210")
    who["user"] = WIFE
    assert client.post(f"/api/incidents/{inc['id']}/resolve").status_code == 200
    wa = sent["whatsapp"][-1]
    assert wa["to"] == "+919876543210" and "problem is solved" in wa["text"]
    assert f"https://neksathi.in/scan/Q1?incident={inc['id']}&ft={inc['feedback_token']}" in wa["text"]
    push = sent["push"][-1]
    assert push["to"] == ["U1"] and "Sita Family" in push["data"]["message"]          # not the one who tapped it
    pub = client.get(f"/api/public/incident/{inc['id']}").json()
    assert pub["resolved_by"] == "owner" and pub["phase"] == "resolved"
    # A solved alert can't be answered or re-sent.
    who["user"] = OWNER
    assert client.post(f"/api/incidents/{inc['id']}/respond", json={"response": "coming", "minutes": 5}).status_code == 409
    assert client.post(f"/api/public/incident/{inc['id']}/realert", json={"scanner_phone": "9876543210"}).status_code == 409


def test_admin_feedback_page_lists_filters_and_clears_the_badge(monkeypatch):
    db, sent, client, _ = _env(monkeypatch)
    for stars, ok in ((5, True), (2, True), (None, False)):
        inc = _alert(client)
        client.post(f"/api/public/incident/{inc['id']}/resolve", json={"ft": inc["feedback_token"]})
        body = {"ft": inc["feedback_token"], "satisfied": ok, **({"stars": stars} if stars else {"comment": "Slow"})}
        assert client.post(f"/api/public/incident/{inc['id']}/feedback", json=body).status_code == 200
    out = client.get("/api/admin/feedback").json()
    assert out["total"] == 3 and out["summary"]["new"] == 3
    today = out["summary"]["today"]
    assert today["count"] == 3 and today["rated"] == 2 and today["average"] == 3.5 and today["not_satisfied"] == 1
    assert out["items"][0]["number_plate"] == "MY56FU4545" and "_id" not in out["items"][0]
    assert client.get("/api/admin/feedback?rating=5").json()["total"] == 1
    assert client.get("/api/admin/feedback?rating=low").json()["total"] == 2
    assert client.get("/api/admin/feedback?rating=unhappy").json()["total"] == 1
    assert client.get("/api/admin/inbox/summary").json()["new_feedback"] == 3
    assert client.post("/api/admin/feedback/seen").json()["marked"] == 3
    assert client.get("/api/admin/inbox/summary").json()["new_feedback"] == 0


def test_feedback_page_is_for_support_and_safety_admins():
    staff = lambda perms: {"id": "X", "is_admin": True, "admin_role": "staff", "admin_perms": perms}
    assert admin_can_call(staff(["support"]), "/api/admin/feedback")
    assert admin_can_call(staff(["safety"]), "/api/admin/feedback/seen", "POST")
    assert not admin_can_call(staff(["orders"]), "/api/admin/feedback")
