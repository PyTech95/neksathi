"""Courier partner: settings, booking a pickup, tracking updates (webhook and
refresh), the order moving with the parcel, one message per stage, problems
flagged for the desk, cancel, and the desk being told about a new paid order."""
import asyncio
from datetime import timedelta

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient

from app import security
from app.routers import commerce as cm
from app.routers import shipping as sh
from app.routers.admin import content as content_mod
from app.services import fcm
from app.services import payments as PAY
from app.services import shipping as S
from app.services import wallet as W
from app.utils import now_utc

# The courier scans in the webhook test happen after the booking (which is stamped "now"),
# so their days are tomorrow and the day after, never fixed dates that one day become the past.
from datetime import datetime as _dt, timedelta as _td
_D1 = (_dt.utcnow() + _td(days=1)).strftime("%Y-%m-%d")
_D2 = (_dt.utcnow() + _td(days=2)).strftime("%Y-%m-%d")

SUPER = {"id": "S1", "name": "Owner", "is_admin": True}
DESK = {"id": "A1", "name": "Print desk", "is_admin": True, "admin_role": "staff", "admin_perms": ["orders"]}
OTHER = {"id": "A2", "name": "Content", "is_admin": True, "admin_role": "staff", "admin_perms": ["content"]}


class Hook:
    """A stand-in for the incoming webhook request."""
    def __init__(self, body, token):
        self._body, self.headers = body, {"x-api-key": token}

    async def json(self):
        return self._body


@pytest.fixture
def db(monkeypatch):
    d = AsyncMongoMockClient()["test"]
    for mod in (sh, S, cm, W, PAY, content_mod, security):
        monkeypatch.setattr(mod, "db", d)
    sent, calls = [], []

    async def fake_push(recipients, data, **kw):
        sent.append((list(recipients), data))
    monkeypatch.setattr(fcm, "send_push", fake_push)

    state = {"pickup_fail": False, "track": None, "login_ok": True}

    async def fake_http(method, url, *, json=None, params=None, headers=None):
        path = url.replace(S.SHIPROCKET_BASE, "")
        calls.append((method, path, json))
        if path == "/auth/login":
            return (200, {"token": "tok-1"}) if state["login_ok"] else (401, {"message": "Invalid email and password combination"})
        assert headers["Authorization"] == "Bearer tok-1"
        if path == "/orders/create/adhoc":
            return 200, {"order_id": 9001, "shipment_id": 7001, "status": "NEW"}
        if path == "/courier/assign/awb":
            return 200, {"awb_assign_status": 1, "response": {"data": {"awb_code": "AWB123", "courier_name": "Delhivery Surface"}}}
        if path == "/courier/generate/pickup":
            if state["pickup_fail"]:
                return 400, {"message": "Pickup could not be scheduled"}
            return 200, {"pickup_status": 1, "response": {"pickup_scheduled_date": "2026-12-03 10:00:00", "data": "Pickup is confirmed by Delhivery For AWB :- AWB123"}}
        if path == "/courier/generate/label":
            return 200, {"label_created": 1, "label_url": "https://labels.example/AWB123.pdf"}
        if path == "/settings/company/pickup":
            return 200, {"data": {"shipping_address": [{"pickup_location": "Office", "city": "Delhi", "pin_code": 110001}]}}
        if path.startswith("/courier/track/awb/"):
            return 200, (state["track"] or {})
        if path == "/orders/cancel":
            return 200, {"message": "Order cancelled successfully."}
        return 404, {}
    monkeypatch.setattr(S, "_http", fake_http)
    d.sent, d.calls, d.state = sent, calls, state
    return d


async def _seed(db, connect=True):
    now = now_utc()
    await db.users.insert_many([dict(SUPER), dict(DESK), dict(OTHER),
                                {"id": "C1", "name": "Asha Verma", "phone": "+919812345678", "email": "asha@example.com"}])
    await db.plans.insert_one({"id": "P1", "code": "yearly", "name": "1 Year", "validity_days": 365, "price_cents": 49900})
    await db.vehicles.insert_one({"id": "VH1", "owner_id": "C1", "number_plate": "DL01AB1234"})
    await db.qr_orders.insert_one({
        "id": "O1", "user_id": "C1", "status": "printed", "paid": True, "number_plate": "DL01AB1234", "plan_id": "P1",
        "plan_name": "1 Year", "amount_paise": 49900, "vehicle_id": "VH1", "product_type": "vehicle", "created_at": now,
        "timeline": [{"status": "paid", "at": now}, {"status": "printed", "at": now}],
        "address": {"name": "Asha Verma", "phone": "9812345678", "line1": "12 MG Road", "city": "Pune", "pincode": "411001"}})
    if connect:
        await db.app_settings.insert_one({"_id": "courier", "provider": "shiprocket", "email": "api@neksathi.in",
                                          "password": "s3cret-pass", "pickup_location": "Office", "webhook_token": "hook-token"})


def test_state_from_pin_and_stage_names():
    assert S.state_from_pin("411001") == "Maharashtra" and S.state_from_pin("110001") == "Delhi"
    assert S.state_from_pin("403001") == "Goa" and S.state_from_pin("834001") == "Jharkhand" and S.state_from_pin("x") == ""
    assert S.stage_of("PICKED UP", 42) == "picked_up" and S.stage_of("Out For Delivery") == "out_for_delivery"
    assert S.stage_of("Delivered", "7") == "delivered" and S.stage_of("Undelivered") == "failed_attempt"
    assert S.stage_of("RTO Initiated") == "rto" and S.stage_of("RTO Delivered") == "rto_delivered"
    assert S.stage_of("Something new") == "unknown" and S.stage_of("In Transit", 999) == "in_transit"


def test_settings_never_return_the_password_and_test_reads_pickup_addresses(db):
    async def go():
        await _seed(db, connect=False)
        first = await sh.courier_settings_save(sh.CourierSettingsIn(provider="shiprocket", email=" API@Neksathi.in ", password="s3cret-pass",
                                                                    pickup_location="Office", weight_g=60), None, SUPER)
        again = await sh.courier_settings_save(sh.CourierSettingsIn(password="", auto_book=True), None, SUPER)   # empty keeps the saved one
        test = await sh.courier_settings_test(SUPER)
        db.state["login_ok"] = False
        await db.app_settings.delete_one({"_id": "courier_token"})
        try:
            await sh.courier_settings_test(SUPER)
            bad = "ok"
        except HTTPException as e:
            bad = (e.status_code, e.detail)
        return first, again, test, bad
    first, again, test, bad = asyncio.run(go())
    assert first["ready"] and first["email"] == "api@neksathi.in" and first["weight_g"] == 60
    assert "s3cret-pass" not in str(first) and first["password_masked"] == "••••ss" and first["webhook_token"]
    assert again["has_password"] and again["auto_book"] is True
    assert test["pickup_ok"] and test["pickup_locations"][0]["name"] == "Office"
    assert bad[0] == 400 and "Invalid email" in bad[1]
    assert first["webhook_url"].endswith("/api/courier/updates") and first["webhook_url_ok"]


def test_book_pickup_saves_awb_label_and_tells_the_customer_once(db):
    async def go():
        await _seed(db)
        info = await sh.order_shipment("O1", DESK)
        r = await sh.order_shipment_book("O1", sh.BookIn(), DESK)
        try:
            await sh.order_shipment_book("O1", sh.BookIn(), DESK)
            twice = "ok"
        except HTTPException as e:
            twice = e.status_code
        return info, r, twice, await db.qr_orders.find_one({"id": "O1"})
    info, r, twice, o = asyncio.run(go())
    assert info["courier_ready"] and info["suggest"]["state"] == "Maharashtra" and info["suggest"]["weight_g"] == 50
    s = r["shipment"]
    assert s["awb"] == "AWB123" and s["courier"] == "Delhivery Surface" and s["label_url"].endswith(".pdf")
    assert s["stage"] == "pickup_scheduled" and s["pickup_requested"] and s["booked_by_name"] == "Print desk"
    assert o["tracking_no"] == "AWB123" and o["courier"] == "Delhivery Surface" and o["status"] == "printed"   # not shipped until collected
    assert twice == 400
    created = [c for c in db.calls if c[1] == "/orders/create/adhoc"][0][2]
    assert created["pickup_location"] == "Office" and created["billing_state"] == "Maharashtra" and created["billing_pincode"] == "411001"
    assert created["billing_phone"] == "9812345678" and created["payment_method"] == "Prepaid" and created["weight"] == 0.05
    assert created["sub_total"] == 499 and created["billing_customer_name"] == "Asha" and created["billing_last_name"] == "Verma"
    assert len([c for c in db.calls if c[1] == "/auth/login"]) == 1                     # the token is reused
    msgs = [m for m in db.sent if m[0] == ["C1"]]
    assert len(msgs) == 1 and msgs[0][1]["title"] == "Courier pickup is booked" and "AWB123" in msgs[0][1]["message"]


def test_a_failed_pickup_keeps_the_awb_and_the_second_try_only_books_the_pickup(db):
    async def go():
        await _seed(db)
        db.state["pickup_fail"] = True
        r1 = await sh.order_shipment_book("O1", sh.BookIn(state="Maharashtra"), DESK)
        db.state["pickup_fail"] = False
        r2 = await sh.order_shipment_book("O1", sh.BookIn(), DESK)
        return r1, r2
    r1, r2 = asyncio.run(go())
    assert r1["shipment"]["awb"] == "AWB123" and not r1["shipment"]["pickup_requested"] and r1["shipment"]["pickup_error"]
    assert r1["shipment"]["stage"] == "booked" and r2["shipment"]["stage"] == "pickup_scheduled"
    assert len([c for c in db.calls if c[1] == "/orders/create/adhoc"]) == 1 and len([c for c in db.calls if c[1] == "/courier/assign/awb"]) == 1


def test_booking_needs_a_connected_partner_a_paid_order_and_a_full_address(db):
    async def go():
        await _seed(db, connect=False)
        out = []

        async def attempt():
            try:
                await sh.order_shipment_book("O1", sh.BookIn(), DESK)
                out.append("ok")
            except HTTPException as e:
                out.append(e.status_code)
        await attempt()                                                             # nothing connected
        await db.app_settings.insert_one({"_id": "courier", "provider": "shiprocket", "email": "a@b.in", "password": "x" * 8, "pickup_location": "Office"})
        await db.qr_orders.update_one({"id": "O1"}, {"$set": {"paid": False}})
        await attempt()                                                             # not paid
        await db.qr_orders.update_one({"id": "O1"}, {"$set": {"paid": True, "address.pincode": "4110"}})
        await attempt()                                                             # bad PIN code
        return out
    assert asyncio.run(go()) == [400, 400, 400]


def test_webhook_moves_the_order_messages_each_stage_once_and_starts_the_plan(db):
    def hook(status, sid, scans):
        return Hook({"awb": "AWB123", "courier_name": "Delhivery Surface", "current_status": status, "current_status_id": sid,
                     "etd": "2026-12-05 18:00:00", "scans": scans}, "hook-token")

    async def go():
        await _seed(db)
        await sh.order_shipment_book("O1", sh.BookIn(), DESK)
        db.sent.clear()
        s1 = [{"date": f"{_D1} 10:20:00", "activity": "Shipment picked up", "location": "Delhi Hub", "sr-status": "42", "sr-status-label": "PICKED UP"}]
        await sh.courier_updates(Hook({"awb": "AWB123", "current_status": "DELIVERED", "current_status_id": 7}, "wrong-token"))   # ignored
        a = (await db.qr_orders.find_one({"id": "O1"}))["status"]
        await sh.courier_updates(hook("PICKED UP", 42, s1))
        await sh.courier_updates(hook("PICKED UP", 42, s1))                           # the same update again
        b = await db.qr_orders.find_one({"id": "O1"})
        s2 = s1 + [{"date": f"{_D2} 09:00:00", "activity": "Out for delivery", "location": "Pune", "sr-status": "17", "sr-status-label": "OUT FOR DELIVERY"}]
        await sh.courier_updates(hook("OUT FOR DELIVERY", 17, s2))
        await sh.courier_updates(hook("IN TRANSIT", 18, s1))                          # an older update arriving late
        c = await db.qr_orders.find_one({"id": "O1"})
        await sh.courier_updates(hook("DELIVERED", 7, s2 + [{"date": f"{_D2} 13:00:00", "activity": "Delivered to consignee", "location": "Pune", "sr-status": "7", "sr-status-label": "DELIVERED"}]))
        d = await db.qr_orders.find_one({"id": "O1"})
        return a, b, c, d, await db.vehicles.find_one({"id": "VH1"}), cm._order_out(d)
    a, b, c, d, veh, mine = asyncio.run(go())
    assert a == "printed"
    assert b["status"] == "shipped" and b["shipment"]["stage"] == "picked_up" and len(b["shipment"]["events"]) == 2   # booking line + pickup scan
    assert c["status"] == "out_for_delivery" and c["shipment"]["stage"] == "out_for_delivery"
    assert d["status"] == "delivered" and d["activated_at"] and veh["plan_status"] == "active" and veh["plan_name"] == "1 Year"
    titles = [m[1]["title"] for m in db.sent if m[0] == ["C1"]]
    assert titles == ["Your Nek Sathi QR is shipped", "Out for delivery today", "Delivered"]
    assert mine["shipment"]["title"] == "Delivered" and mine["shipment"]["events"][0]["text"] == "Delivered to consignee"
    assert mine["shipment"]["events"][0]["place"] == "Pune" and "label_url" not in mine["shipment"]
    assert mine["tracking_url"] == "https://shiprocket.co/tracking/AWB123"


def test_delivery_problem_is_flagged_and_the_desk_is_told(db):
    async def go():
        await _seed(db)
        await sh.order_shipment_book("O1", sh.BookIn(), DESK)
        db.sent.clear()
        await sh.courier_updates(Hook({"awb": "AWB123", "current_status": "RTO INITIATED", "current_status_id": 9, "scans": []}, "hook-token"))
        o = await db.qr_orders.find_one({"id": "O1"})
        lst = await cm.admin_orders(status="attention", _=SUPER)
        return o, lst, await content_mod.admin_inbox_summary(SUPER)
    o, lst, badge = asyncio.run(go())
    assert o["shipment"]["attention"] and o["status"] == "printed"
    assert [x["id"] for x in lst["items"]] == ["O1"] and lst["courier"]["ready"]
    assert badge["ship_attention"] == 1 and badge["orders_todo"] == 1
    desk = [m for m in db.sent if "A1" in m[0]]
    assert len(desk) == 1 and set(desk[0][0]) == {"S1", "A1"} and desk[0][1]["title"] == "A parcel needs attention"
    assert [m[1]["title"] for m in db.sent if m[0] == ["C1"]] == ["Your parcel is coming back to us"]


def test_refresh_reads_tracking_and_background_sync_skips_finished_parcels(db):
    async def go():
        await _seed(db)
        await sh.order_shipment_book("O1", sh.BookIn(), DESK)
        r0 = await sh.order_shipment_refresh("O1", DESK)                              # the courier has no news yet
        db.state["track"] = {"tracking_data": {"shipment_status": 18, "track_url": "https://shiprocket.co/tracking/AWB123", "etd": "2026-12-05 18:00:00",
                             "shipment_track": [{"current_status": "IN TRANSIT"}],
                             "shipment_track_activities": [{"date": "2026-12-02 15:00:00", "activity": "Reached hub", "location": "Mumbai", "sr-status": "18", "sr-status-label": "IN TRANSIT"}]}}
        n1 = await sh.sync_active_shipments()
        o = await db.qr_orders.find_one({"id": "O1"})
        await db.qr_orders.update_one({"id": "O1"}, {"$set": {"shipment.stage": "delivered"}})
        n2 = await sh.sync_active_shipments()
        return r0, n1, o, n2
    r0, n1, o, n2 = asyncio.run(go())
    assert r0["updated"] is False and n1 == 1 and n2 == 0
    assert o["status"] == "shipped" and o["shipment"]["stage"] == "in_transit" and o["shipment"]["etd"] is not None


def test_cancel_before_pickup_then_book_again_with_a_new_partner_number(db):
    async def go():
        await _seed(db)
        await sh.order_shipment_book("O1", sh.BookIn(), DESK)
        await sh.order_shipment_cancel("O1", DESK)
        o = await db.qr_orders.find_one({"id": "O1"})
        await sh.order_shipment_book("O1", sh.BookIn(), DESK)
        await sh.courier_updates(Hook({"awb": "AWB123", "current_status": "PICKED UP", "current_status_id": 42, "scans": []}, "hook-token"))
        try:
            await sh.order_shipment_cancel("O1", DESK)
            late = "ok"
        except HTTPException as e:
            late = e.status_code
        return o, late
    o, late = asyncio.run(go())
    assert "shipment" not in o and o["tracking_no"] is None and o["ship_attempts"] == 1 and o["shipment_cancelled"]["cancelled_by_name"] == "Print desk"
    ids = [c[2]["order_id"] for c in db.calls if c[1] == "/orders/create/adhoc"]
    assert len(ids) == 2 and ids[1] == ids[0] + "-2" and late == 400


def test_auto_book_after_printed_and_the_desk_hears_about_a_new_paid_order(db):
    async def go():
        await _seed(db)
        await db.app_settings.update_one({"_id": "courier"}, {"$set": {"auto_book": True}})
        await db.qr_orders.insert_one({"id": "O2", "user_id": "C1", "status": "pending_payment", "paid": False, "number_plate": "MH12XY0001",
                                       "plan_id": "P1", "plan_name": "1 Year", "amount_paise": 49900, "vehicle_id": "VH1", "timeline": [],
                                       "created_at": now_utc(), "address": {"name": "Asha Verma", "phone": "9812345678", "line1": "12 MG Road", "city": "Pune", "pincode": "411001"}})
        o2 = await db.qr_orders.find_one({"id": "O2"})
        first, second = await cm._mark_order_paid(o2, "pay_1"), await cm._mark_order_paid(o2, "pay_1")
        told = [m for m in db.sent if m[1].get("type") == "new_qr_order"]
        badge = await content_mod.admin_inbox_summary(SUPER)
        r = await cm.admin_order_advance("O2", cm.AdvanceIn(status="printed"), DESK)
        return first, second, told, badge, r, await db.qr_orders.find_one({"id": "O2"})
    first, second, told, badge, r, o2 = asyncio.run(go())
    assert first is True and second is False
    assert len(told) == 1 and set(told[0][0]) == {"S1", "A1"} and "MH12XY0001" in told[0][1]["message"] and "Pune" in told[0][1]["message"]
    assert badge["orders_to_print"] == 1
    assert r["courier_booked"] is True and o2["shipment"]["awb"] == "AWB123" and o2["sticker_code"]


def test_shipping_apis_follow_the_rights():
    desk = {"is_admin": True, "admin_role": "staff", "admin_perms": ["orders"]}
    content = {"is_admin": True, "admin_role": "staff", "admin_perms": ["content"]}
    assert security.admin_can_call(desk, "/api/admin/orders/O1/shipment/book", "POST")
    assert not security.admin_can_call(content, "/api/admin/orders/O1/shipment/book", "POST")
    assert not security.admin_can_call(desk, "/api/admin/integrations/courier")           # keys are Super Admin only
