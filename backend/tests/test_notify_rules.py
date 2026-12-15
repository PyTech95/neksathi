"""Admin -> Notification settings: one list of every message, with a tick for
the app and a tick for WhatsApp, and the business messages sent from it
(payment received, welcome, "your customer activated")."""
import asyncio

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient

from app.routers.admin import notify_rules as api
from app.services import comms, fcm, notify, notify_rules as R
from app.utils import now_utc

run = asyncio.run
ADMIN = {"id": "A1", "name": "Asha Admin", "is_admin": True}


@pytest.fixture
def db(monkeypatch):
    d = AsyncMongoMockClient()["test"]
    for mod in (R, api, notify, fcm):
        monkeypatch.setattr(mod, "db", d)
    R.clear_cache()
    for k in ("MSG91_AUTHKEY", "MSG91_WHATSAPP_NUMBER", "MSG91_WHATSAPP_TEMPLATE", "MSG91_WHATSAPP_NAMESPACE", "MSG91_WHATSAPP_LANG"):
        monkeypatch.delenv(k, raising=False)
    pushes, was = [], []

    async def fake_fcm(owner_id, title, body, data=None, **kw):
        pushes.append((owner_id, title, body, (data or {}).get("type")))

    async def fake_wa(to, text):
        was.append((to, text))
        return {"status": "sent"}
    monkeypatch.setattr(fcm, "fcm_send_to_user", fake_fcm)
    monkeypatch.setattr(comms, "send_whatsapp", fake_wa)
    run(d.users.insert_many([
        {"id": "C1", "name": "Rakesh", "phone": "+919811100001", "lang": "en"},
        {"id": "C2", "name": "Meena", "phone": "+919811100002", "lang": "hi", "notify_prefs": {"whatsapp": False}},
        {"id": "DU1", "name": "Ajit", "phone": "+919811100003", "is_dealer": True, "vendor_id": "V1"},
        {"id": "A1", "name": "Asha Admin", "phone": "+919811100009", "is_admin": True},
        {"id": "A2", "name": "Desk", "is_admin": True, "admin_role": "staff", "admin_perms": ["support"]}]))
    d.pushes, d.was = pushes, was
    return d


def _set(**rules):
    return run(api.notify_rules_put(api.RulesIn(rules={k: api.RuleIn(**v) for k, v in rules.items()}), admin=ADMIN))


def test_the_list_covers_every_kind_of_message_once(db):
    keys = [e["key"] for e in R.CATALOG]
    assert len(keys) == len(set(keys)) and len(keys) >= 24
    types = [t for e in R.CATALOG for t in e.get("types", [])]
    kinds = [k for e in R.CATALOG for k in e.get("kinds", [])]
    assert len(types) == len(set(types)) and len(kinds) == len(set(kinds))            # a message belongs to one event
    assert all(e["to"] and e["name"] and e["about"] and e["group"] for e in R.CATALOG)
    view = run(api.notify_rules_get(_=ADMIN))
    assert [g["title"] for g in view["groups"]] == ["Payments and plans", "Account", "Distributors", "Admins", "Safety"]
    row = {i["key"]: i for g in view["groups"] for i in g["items"]}
    assert row["payment_received"]["app"] and row["payment_received"]["whatsapp"] and row["welcome"]["whatsapp"]
    assert row["sos"]["locked"] and row["speed"]["whatsapp_possible"] is False and view["whatsapp_live"] is False
    assert view["gateway"] == {"authkey_set": False, "authkey": None, "number": None, "template": None, "namespace": None, "lang": "en", "live": False}


def test_a_payment_tells_the_customer_the_admin_and_the_distributor(db):
    run(db.vehicles.insert_one({"id": "VH1", "owner_id": "C1", "number_plate": "HR26DK8337", "vendor_id": "V1",
                                "plan_expires_at": now_utc().replace(year=2027, month=12, day=4)}))
    rec = {"id": "R1", "user_id": "C1", "amount_paise": 59900}
    run(R.payment_received(rec, "recharge", {"id": "VH1", "number_plate": "HR26DK8337"}, "Renewal · Car 1 year"))
    by = {p[0]: p for p in db.pushes}
    assert by["C1"][1:] == ("Payment received", "We received ₹599 for Car 1 year (HR26DK8337). Your plan is active till 4 Dec 2027.", "payment_received")
    assert by["A1"][3] == "admin_payment" and "₹599 from Rakesh (+919811100001) for Car 1 year (HR26DK8337)." == by["A1"][2]
    assert "A2" not in by                                              # an admin without the money or orders right
    assert by["DU1"][3] == "dealer_customer" and by["DU1"][2] == "Rakesh paid ₹599 in the app for Car 1 year (HR26DK8337)."
    # WhatsApp: the customer and the distributor (ticked by default), not the admin
    assert [w[0] for w in db.was] == ["+919811100001", "+919811100003"]
    assert db.was[0][1] == "Nek Sathi: Payment received. We received ₹599 for Car 1 year (HR26DK8337). Your plan is active till 4 Dec 2027."
    kept = run(db.notifications.find({}).to_list(None))
    assert len(kept) == 2 and kept[0]["meta"]["event"] == "payment_received" and kept[0]["status"] == "sent"


def test_ticks_switch_the_app_and_whatsapp_for_one_event(db):
    out = _set(payment_received={"app": False}, admin_payment={"whatsapp": True}, dealer_customer={"whatsapp": False, "app": False})
    row = {i["key"]: i for g in out["groups"] for i in g["items"]}
    assert row["payment_received"] == {**row["payment_received"], "app": False, "whatsapp": True} and out["updated_by"] == "Asha Admin"
    run(R.payment_received({"id": "R2", "user_id": "C1", "amount_paise": 9900}, "order", None, "Basic"))
    assert [p[0] for p in db.pushes] == ["A1"]                         # no app message to the customer; the admin still gets one
    assert [w[0] for w in db.was] == ["+919811100001", "+919811100009"]            # WhatsApp to the customer, and now to the admin
    saved = run(db.system_config.find_one({"id": "notify_rules"}))["rules"]
    assert saved["payment_received"] == {"app": False, "whatsapp": True, "email": True}
    assert _err(lambda: _set(nope={"app": True}))[0] == 422


def _err(fn):
    with pytest.raises(HTTPException) as e:
        fn()
    return e.value.status_code, str(e.value.detail)


def test_a_customer_who_switched_whatsapp_off_gets_none_and_hindi_users_get_hindi(db):
    run(R.payment_received({"id": "R3", "user_id": "C2", "amount_paise": 29900}, "recharge", None, "Bike 1 year"))
    assert db.pushes[0][0] == "C2" and db.pushes[0][1] == "भुगतान मिल गया" and "₹299" in db.pushes[0][2]
    assert db.was == []


def test_safety_messages_cannot_be_switched_off_in_the_app_but_whatsapp_can(db):
    out = _set(sos={"app": False, "whatsapp": False}, speed={"app": False, "whatsapp": True})
    row = {i["key"]: i for g in out["groups"] for i in g["items"]}
    assert row["sos"]["app"] is True and row["sos"]["whatsapp"] is False and row["speed"] == {**row["speed"], "app": False, "whatsapp": False}
    run(fcm.send_push(["C1"], {"type": "sos", "title": "SOS", "message": "Rakesh needs help"}))
    run(fcm.send_push(["C1"], {"type": "overspeed", "title": "Overspeed", "message": "92 km/h"}))
    run(fcm.send_push(["C1"], {"type": "something_new", "title": "Hello", "message": "not in the list"}))
    assert [p[3] for p in db.pushes] == ["sos", "something_new"]      # a message that is not in the list goes as before
    # the screens' own WhatsApp messages are stopped or allowed by the same tick
    assert run(notify.notify_whatsapp("+919811100001", "SOS!", meta={"kind": "sos"}))["status"] == "off"
    assert run(notify.notify_whatsapp("+919811100001", "Wrong parking", meta={"incident_id": "I1", "role": "owner"}))["status"] == "sent"
    assert run(notify.notify_whatsapp("+919811100001", "anything else", meta={"kind": "unknown"}))["status"] == "sent"
    assert run(notify.notify_whatsapp(None, "x"))["status"] == "skipped"


def test_paper_and_plan_reminders_follow_their_ticks(db):
    data = {"type": "doc_reminder", "title": "⏳ A paper ends soon", "message": "PUC (HR26DK8337) ends on 12 Mar 2027, in 10 days."}
    run(fcm.send_push(["C1"], data))
    assert len(db.pushes) == 1 and db.was == []                        # WhatsApp is not ticked for papers by default
    _set(paper_reminder={"whatsapp": True})
    run(fcm.send_push(["C1"], data))
    assert db.was == [("+919811100001", "Nek Sathi: ⏳ A paper ends soon. PUC (HR26DK8337) ends on 12 Mar 2027, in 10 days.")]
    # the plan reminder has its own WhatsApp message in the code: the tick allows or stops it, and no second copy is made
    run(fcm.send_push(["C1"], {"type": "plan_reminder", "title": "Plan", "message": "ends in 3 days"}))
    assert len(db.was) == 1
    assert run(notify.notify_whatsapp("+919811100001", "ends in 3 days", meta={"kind": "renew_reminder"}))["status"] == "sent"
    _set(plan_reminder={"whatsapp": False})
    assert run(notify.notify_whatsapp("+919811100001", "ends in 3 days", meta={"kind": "renew_reminder"}))["status"] == "off"


def test_a_new_user_is_welcomed_and_the_admin_is_told(db):
    run(db.users.insert_one({"id": "C9", "name": "Nek Sathi User", "phone": "+919811100099"}))
    run(R.user_registered({"id": "C9", "name": "Nek Sathi User", "phone": "+919811100099"}))
    assert [(p[0], p[3]) for p in db.pushes] == [("C9", "welcome"), ("A1", "admin_new_user")]
    assert db.pushes[0][2] == "Your account is ready. Add your vehicle in the app and activate your QR."
    assert "A new user" not in db.pushes[1][2] and "(+919811100099) joined in the app or on the website." in db.pushes[1][2]
    assert [w[0] for w in db.was] == ["+919811100099"]


def test_a_distributors_sale_tells_the_distributor_and_the_customer(db):
    ar = {"id": "AR1", "kind": "vehicle", "vendor_id": "V1", "number_plate": "DL01AB1234", "payment_mode": "cash"}
    run(R.dealer_sale_done(ar, {"customer_id": "C1", "wallet_balance_paise": 40100}, "Car 1 year", 59900))
    assert db.pushes[0] == ("DU1", "Activated", "DL01AB1234 is activated for Rakesh: Car 1 year. ₹599 was taken from your wallet.", "dealer_customer")
    assert db.pushes[1] == ("C1", "Your QR is active", "DL01AB1234 is now protected by Nek Sathi: Car 1 year.", "activation")
    db.pushes.clear()
    run(R.dealer_sale_done({**ar, "source": "customer_request"}, {"customer_id": "C1", "wallet_balance_paise": None}, "Car 1 year", 59900))
    assert [p[0] for p in db.pushes] == ["DU1"] and "wallet" not in db.pushes[0][2]      # the request has its own message to the customer


def test_whatsapp_gateway_is_saved_from_the_page_and_a_test_message_goes(db, monkeypatch):
    assert run(api.notify_rules_test(api.TestIn(phone="98111 00001"), admin=ADMIN)) == {"status": "sent", "live": False}
    assert _err(lambda: run(api.notify_rules_whatsapp(api.WhatsAppIn(number="12345"), admin=ADMIN)))[0] == 422
    g = run(api.notify_rules_whatsapp(api.WhatsAppIn(authkey="TESTAUTHKEY0000001", number="+91 98765 43210", template="nek_alert", lang="en"), admin=ADMIN))
    assert g["live"] is True and g["number"] == "919876543210" and g["template"] == "nek_alert" and g["authkey"].startswith("TEST") and "0000" not in g["authkey"]
    kept = run(api.notify_rules_whatsapp(api.WhatsAppIn(template="nek_alert_2"), admin=ADMIN))      # empty boxes keep what is saved
    assert kept["template"] == "nek_alert_2" and kept["number"] == "919876543210" and kept["authkey_set"] is True
    t = run(db.system_config.find_one({"id": "telco"}))
    assert t["provider"] == "msg91" and t["sms_enabled"] is False and t["msg91_whatsapp_lang"] == "en"
    log = run(api.notify_rules_log(_=ADMIN))
    assert log["items"][0]["to"].endswith("0001") and "9811" not in log["items"][0]["to"] and log["items"][0]["status"] == "sent"
