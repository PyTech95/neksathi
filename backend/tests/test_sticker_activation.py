"""Activating a vehicle or tag with its stickers.

Every sticker has its own QR. A car takes two (front, back), a bike two and, if
wanted, the helmet, a tag one or two. A distributor sells from the boxes given
to them. A customer who scans the stickers themselves sends a request: the
distributor whose box they came in accepts it (the plan price leaves their
wallet) or rejects it; the admin sees every request and can do the same.
"""
import asyncio

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient

from app.routers import activations as act
from app.routers import cart as ct
from app.routers import commerce as cm
from app.routers import dealer as dl
from app.routers import scan_public as sp
from app.routers.admin import packets as pk
from app.schemas import ClaimIn
from app.services import payments as PAY
from app.services import wallet as W
from app.services.stock_qr import check_sticker_count, slots_for

ADMIN = {"id": "A1", "name": "Asha Admin", "is_admin": True}
DEALER = {"id": "DU1", "name": "Ajit", "is_dealer": True, "vendor_id": "V1"}
OTHER = {"id": "DU9", "name": "Dealer Nine", "is_dealer": True, "vendor_id": "V9"}
SUB = {"id": "DU2", "name": "Sub Shop", "is_dealer": True, "vendor_id": "V2"}
CUST = {"id": "C1", "name": "Rakesh", "phone": "+919811100001", "phone_verified": True}
CUST2 = {"id": "C2", "name": "Meena", "phone": "+919811100002", "phone_verified": True}
run = asyncio.run


@pytest.fixture
def db(monkeypatch):
    d = AsyncMongoMockClient()["test"]
    for mod in (act, pk, cm, dl, sp, ct, W, PAY):
        monkeypatch.setattr(mod, "db", d)
    monkeypatch.setenv("FRONTEND_URL", "https://neksathi.in")

    async def seed():
        await d.vendors.insert_many([{"id": "V1", "name": "Ajit Auto", "active": True, "commission_pct": 20.0},
                                     {"id": "V2", "name": "Ajit Auto East", "active": True, "parent_vendor_id": "V1"},
                                     {"id": "V9", "name": "Far Away Autos", "active": True}])
        await d.plans.insert_many([{"id": "P99", "code": "car1", "name": "Car 1 year", "price_cents": 59900, "validity_days": 365, "active": True},
                                   {"id": "P2Y", "code": "car2", "name": "Car 2 years", "price_cents": 99900, "validity_days": 730, "active": True},
                                   {"id": "PBK", "code": "bike1", "name": "Bike 1 year", "price_cents": 29900, "validity_days": 365, "active": True, "applies_to": ["bike"]}])
        await d.tag_plans.insert_one({"id": "TB", "tag_type": "bag", "name": "Bag tag", "price_cents": 9900, "validity_days": 365, "active": True})
        await d.app_settings.insert_one({"_id": "money", "wallet_enforced": True})
        await d.users.insert_many([dict(CUST), dict(CUST2), dict(DEALER), dict(OTHER), dict(SUB)])
    run(seed())

    async def fake_otp_send(phone):
        return {"channel": "sms", "dev_code": "123456"}

    async def fake_otp_check(phone, code):
        return code == "123456"
    monkeypatch.setattr(cm, "_otp_send", fake_otp_send)
    monkeypatch.setattr(cm, "_otp_check", fake_otp_check)
    pushed = []

    async def fake_push(ids, data):
        pushed.append((list(ids), data))
    monkeypatch.setattr(W, "_push", fake_push)
    d.pushed = pushed
    return d


def _stock(db, n=8, give=("V1",), box_size=4):
    """`n` stickers in boxes of `box_size`; the first boxes go to the distributors in `give`."""
    j = run(pk.print_job_create(pk.PrintJobIn(packets=n, box_size=box_size), admin=ADMIN))
    for box, vendor in zip(j["box_nos"], give):
        run(pk.box_give(box, pk.GiveIn(vendor_id=vendor), admin=ADMIN))
    return [i["serial_no"] for i in run(db.qr_inventory.find({}).sort("seq", 1).to_list(None))]


def _sell(user, serial, extra=(), mobile="9811100055", **kw):
    body = {"serial_no": serial, "extra_serials": list(extra), "customer_name": "Sunil Kumar", "customer_mobile": mobile,
            "number_plate": "hr 26 dk-8337", "vehicle_type": "car", "plan_id": "P99", **kw}
    start = run(cm.dealer_assign_start(cm.AssignStartIn(**body), user=user))
    return run(cm.dealer_assign_verify(cm.AssignVerifyIn(assign_id=start["assign_id"], code="123456"), user=user))


def _ask(user, serials, **kw):
    body = {"serials": serials, "kind": "vehicle", "number_plate": "dl 01 ab 1234", "vehicle_type": "car", "plan_id": "P99", **kw}
    return run(act.activation_create(act.ActivationIn(**body), user=user))


def _err(fn):
    with pytest.raises(HTTPException) as e:
        fn()
    return e.value.status_code, str(e.value.detail)


def _inv(db, serial):
    return run(db.qr_inventory.find_one({"serial_no": serial}))


def test_how_many_stickers_each_item_takes():
    assert [(k, req) for k, _, req in slots_for("vehicle", "car")] == [("front", True), ("back", True)]
    assert [(k, req) for k, _, req in slots_for("vehicle", "bike")] == [("front", True), ("back", True), ("helmet", False)]
    assert [(k, req) for k, _, req in slots_for("tag")] == [("main", True), ("second", False)]
    assert "both stickers" in check_sticker_count("vehicle", "car", 1)
    assert check_sticker_count("vehicle", "car", 2) is None and "Only 2" in check_sticker_count("vehicle", "car", 3)
    assert check_sticker_count("vehicle", "bike", 2) is None and check_sticker_count("vehicle", "bike", 3) is None
    assert check_sticker_count("tag", None, 1) is None and check_sticker_count("tag", None, 2) is None
    assert check_sticker_count("vehicle", "car", 1, total=2) is None          # an older packet: one QR on two stickers


# --------------------------------------------------------------------------- the distributor sells
def test_distributor_sells_a_car_with_any_two_stickers_from_the_box(db):
    s = _stock(db)
    run(W.credit("dealer", "V1", 200000, "admin_credit", note="advance"))
    assert _err(lambda: _sell(DEALER, s[0]))[0] == 422                                     # one sticker is not enough for a car
    code, msg = _err(lambda: _sell(DEALER, s[0], [f"https://neksathi.in/claim/{s[0]}"]))
    assert code == 409 and "twice" in msg
    assert _err(lambda: _sell(DEALER, s[0], [s[1], s[2]]))[0] == 422                       # three is too many for a car
    assert _err(lambda: _sell(DEALER, s[0], [s[4]]))[0] == 403                             # the other is still company stock
    done = _sell(DEALER, s[3], [s[1]])                                                     # any two, in any order
    assert done["ok"] and done["stickers"] == 2
    v = run(db.vehicles.find_one({"id": done["vehicle_id"]}))
    a, b = _inv(db, s[3]), _inv(db, s[1])
    assert v["qr_id"] == a["qr_id"] and v["number_plate"] == "HR26DK8337" and v["vendor_id"] == "V1"
    assert a["status"] == b["status"] == "assigned" and (a["slot"], b["slot"]) == ("front", "back")
    assert b["linked_qr_id"] == a["qr_id"] and a["item_id"] == b["item_id"] == v["id"]
    assert a["assigned_to_user_id"] == b["assigned_to_user_id"] == v["owner_id"]
    # both stickers open the same vehicle
    assert run(sp.public_claim_preview(s[3]))["qr_id"] == run(sp.public_claim_preview(s[1]))["qr_id"] == v["qr_id"]
    # the plan is charged once, for the vehicle, not per sticker
    assert run(W.balance("dealer", "V1")) == 200000 - 59900 + 11980
    boxes = run(dl.dealer_boxes(user=DEALER))
    assert boxes["left"] == 2 and boxes["sold"] == 2
    assert _err(lambda: _sell(DEALER, s[0], [s[1]], mobile="9811100066"))[0] == 409        # one sticker, one vehicle
    h = run(pk.packet_history(value=s[1], _=ADMIN))
    assert h["packet"]["with"] == [s[3]] and h["packet"]["slot"] == "back"
    assert any("Sold and activated by Ajit Auto" in t["text"] for t in h["timeline"])


def test_a_bike_may_add_the_helmet_and_a_tag_takes_one_or_two(db):
    s = _stock(db, n=8, box_size=8)
    run(W.credit("dealer", "V1", 200000, "admin_credit"))
    bike = _sell(DEALER, s[0], [s[1], s[2]], vehicle_type="bike", plan_id="PBK", number_plate="DL5SAB1234")
    assert bike["stickers"] == 3 and [_inv(db, x)["slot"] for x in s[:3]] == ["front", "back", "helmet"]
    assert _sell(DEALER, s[3], [s[4]], vehicle_type="bike", plan_id="PBK", number_plate="DL5SAB9999", mobile="9811100077")["stickers"] == 2
    tag = _sell(DEALER, s[5], kind="tag", tag_type="bag", item_name="School bag", plan_id="TB", mobile="9811100088")
    assert tag["stickers"] == 1 and tag["tag_id"]
    two = _sell(DEALER, s[6], [s[7]], kind="tag", tag_type="bag", item_name="Laptop bag", plan_id="TB", mobile="9811100099")
    assert two["stickers"] == 2 and _inv(db, s[7])["linked_qr_id"] == _inv(db, s[6])["qr_id"]


def test_a_sub_distributor_sells_from_the_box_of_the_distributor_above(db):
    s = _stock(db)
    run(W.credit("dealer", "V2", 100000, "admin_credit"))
    done = _sell(SUB, s[0], [s[1]])
    assert done["ok"] and run(db.vehicles.find_one({"id": done["vehicle_id"]}))["vendor_id"] == "V2"
    assert _inv(db, s[0])["used_by_vendor_id"] == "V2" and _inv(db, s[0])["sold_vendor_id"] == "V1"
    assert run(W.balance("dealer", "V2")) < 100000                      # the seller's wallet pays
    assert _err(lambda: _sell(OTHER, s[2], [s[3]]))[0] == 403


# --------------------------------------------------------------------------- the customer asks, the distributor answers
def test_customer_request_waits_then_the_distributor_accepts(db):
    s = _stock(db)
    run(W.credit("dealer", "V1", 100000, "admin_credit", note="advance"))
    # the app first looks a sticker up: it is told this one needs approval, not who the distributor is
    f = run(ct.qr_find(value=s[0], user=CUST))
    assert f["ok"] and f["needs_approval"] is True
    code, msg = _err(lambda: run(sp.qr_claim(ClaimIn(serial_no=s[0], product_type="vehicle", payload={"number_plate": "DL1"}), user=CUST)))
    assert code == 409 and "after approval" in msg                      # no way around the approval
    r = _ask(CUST, [f"https://neksathi.in/claim/{s[0]}", s[2]])
    assert r["status"] == "pending" and r["status_text"] == "Waiting for approval" and r["stickers"] == 2 and r["label"] == "DL01AB1234"
    assert "vendor_name" not in r and "customer_phone" not in r         # the customer is not told who the distributor is
    assert db.pushed[-1][0] == ["DU1"] and "Rakesh wants to activate DL01AB1234" in db.pushed[-1][1]["message"]
    # nothing is active yet and the stickers are kept for this request
    assert run(db.vehicles.count_documents({})) == 0 and _inv(db, s[0])["status"] == "sold"
    assert run(sp.public_claim_preview(s[0]))["status"] == "sold"
    assert _err(lambda: _sell(DEALER, s[0], [s[1]]))[0] == 409 and "Waiting for your approval" in _err(lambda: _sell(DEALER, s[0], [s[1]]))[1]
    assert _err(lambda: _ask(CUST2, [s[0], s[1]]))[0] == 409
    assert run(ct.qr_find(value=s[2], user=CUST2))["reason"] == "waiting"
    assert run(dl.dealer_boxes(user=DEALER))["waiting"] == 2
    mine = run(act.activation_mine(user=CUST))
    assert mine["pending"] == 1 and mine["items"][0]["id"] == r["id"]
    # the distributor sees who asked, for what, and what it will cost
    lst = run(act.dealer_activations(user=DEALER))
    assert lst["pending"] == 1 and lst["items"][0]["customer_name"] == "Rakesh" and lst["items"][0]["customer_phone"] == "+919811100001"
    assert lst["items"][0]["plan_price_paise"] == 59900 and lst["items"][0]["serials"] == [s[0], s[2]]
    assert run(act.dealer_activations(user=OTHER)) == {"items": [], "pending": 0}
    assert _err(lambda: run(act.dealer_activation_accept(r["id"], act.AcceptIn(), user=OTHER)))[0] == 404
    done = run(act.dealer_activation_accept(r["id"], act.AcceptIn(), user=DEALER))
    assert done["ok"] and done["request"]["status"] == "approved" and done["wallet_balance_paise"] == 100000 - 59900 + 11980
    v = run(db.vehicles.find_one({"id": done["request"]["vehicle_id"]}))
    assert v["owner_id"] == "C1" and v["number_plate"] == "DL01AB1234" and v["vendor_id"] == "V1" and v["plan_status"] == "active"
    a, b = _inv(db, s[0]), _inv(db, s[2])
    assert a["status"] == b["status"] == "assigned" and "hold_request_id" not in a and "hold_request_id" not in b
    assert b["linked_qr_id"] == a["qr_id"] == v["qr_id"] and a["assigned_to_user_id"] == "C1"
    assert run(db.users.count_documents({})) == 5                       # no second account was made for the customer
    assert db.pushed[-1][0] == ["C1"] and db.pushed[-1][1]["title"] == "Your QR is active"
    assert _err(lambda: run(act.dealer_activation_accept(r["id"], act.AcceptIn(), user=DEALER)))[0] == 409      # answered once
    assert _err(lambda: run(act.dealer_activation_reject(r["id"], act.RejectIn(), user=DEALER)))[0] == 409
    mine = run(act.activation_mine(user=CUST))
    assert mine["pending"] == 0 and mine["items"][0]["status"] == "approved" and mine["items"][0]["vehicle_id"] == v["id"]
    assert run(act.dealer_activations(user=DEALER))["pending"] == 0 and run(dl.dealer_boxes(user=DEALER))["waiting"] == 0
    assert any("Sold and activated by Ajit Auto to Rakesh for DL01AB1234" in t["text"] for t in run(pk.packet_history(value=s[2], _=ADMIN))["timeline"])


def test_low_wallet_keeps_the_request_waiting_and_the_distributor_can_change_the_plan(db):
    s = _stock(db)
    r = _ask(CUST, [s[0], s[1]])
    code, msg = _err(lambda: run(act.dealer_activation_accept(r["id"], act.AcceptIn(), user=DEALER)))
    assert code == 402 and "wallet" in msg.lower()
    assert run(db.activation_requests.find_one({"id": r["id"]}))["status"] == "pending"
    assert _inv(db, s[0])["hold_request_id"] == r["id"] and _inv(db, s[0])["status"] == "sold" and run(db.vehicles.count_documents({})) == 0
    assert run(db.assign_requests.count_documents({})) == 0
    run(W.credit("dealer", "V1", 150000, "recharge"))
    done = run(act.dealer_activation_accept(r["id"], act.AcceptIn(plan_id="P2Y"), user=DEALER))      # sold the 2-year plan
    assert done["request"]["plan_name"] == "Car 2 years" and done["wallet_balance_paise"] == 150000 - 99900 + 19980


def test_reject_and_cancel_free_the_stickers(db):
    s = _stock(db)
    run(W.credit("dealer", "V1", 200000, "admin_credit"))
    r = _ask(CUST, [s[0], s[1]])
    out = run(act.dealer_activation_reject(r["id"], act.RejectIn(reason="  Not  sold by us "), user=DEALER))
    assert out["request"]["status"] == "rejected" and out["request"]["reason"] == "Not sold by us"
    assert "hold_request_id" not in _inv(db, s[0]) and _inv(db, s[0])["status"] == "sold"
    assert db.pushed[-1][0] == ["C1"] and db.pushed[-1][1]["title"] == "Activation not approved"
    assert run(act.activation_mine(user=CUST))["items"][0]["status"] == "rejected"
    assert run(W.balance("dealer", "V1")) == 200000                     # nothing was charged
    r2 = _ask(CUST2, [s[0], s[1]], number_plate="UP16BT4410")          # the stickers can be asked for again, or sold
    assert run(act.activation_cancel(r2["id"], user=CUST2)) == {"ok": True}
    assert _err(lambda: run(act.activation_cancel(r2["id"], user=CUST2)))[0] == 409
    assert _err(lambda: run(act.activation_cancel(r["id"], user=CUST2)))[0] == 409      # not theirs
    assert _sell(DEALER, s[0], [s[1]])["ok"]


def test_what_a_customer_may_not_ask_for(db):
    s = _stock(db, n=12, give=("V1", "V9"), box_size=4)                 # 0-3 Ajit, 4-7 Far Away, 8-11 company stock
    assert _err(lambda: _ask(CUST, [s[0]]))[0] == 422                   # a car needs two
    code, msg = _err(lambda: _ask(CUST, [s[0], s[4]]))
    assert code == 409 and "same shop" in msg                           # two shops' stickers on one car
    code, msg = _err(lambda: _ask(CUST, [s[0], s[8]]))
    assert code == 409 and "Activate my QR" in msg                      # company stock is not approved by a distributor
    assert _err(lambda: _ask(CUST, [s[0], s[0]]))[0] == 409
    assert _err(lambda: _ask(CUST, [s[0], "NS-0000-999999"]))[0] == 404
    assert _err(lambda: _ask(CUST, [s[0], s[1]], number_plate=""))[0] == 422
    assert _err(lambda: _ask(CUST, [s[0], s[1]], plan_id="PBK"))[0] == 422      # a bike plan for a car
    assert _err(lambda: _ask({"id": "C3", "name": "No Phone"}, [s[0], s[1]]))[0] == 400
    run(pk.box_block(run(db.qr_inventory.find_one({"serial_no": s[4]}))["box_no"], pk.BlockIn(blocked=True), admin=ADMIN))
    assert _err(lambda: _ask(CUST, [s[4], s[5]]))[0] == 409
    assert run(db.activation_requests.count_documents({})) == 0 and run(db.qr_inventory.count_documents({"hold_request_id": {"$exists": True}})) == 0
    # a tag: one sticker is enough; a bike: two, and the helmet if wanted
    assert _ask(CUST, [s[0]], kind="tag", tag_type="bag", item_name="School bag", plan_id="TB")["stickers"] == 1
    assert _ask(CUST, [s[1], s[2], s[3]], vehicle_type="bike", plan_id="PBK", number_plate="DL5SAB1234")["stickers"] == 3


def test_admin_sees_every_request_and_can_answer_for_the_distributor(db):
    s = _stock(db, n=8, give=("V1", "V9"), box_size=4)
    run(W.credit("dealer", "V9", 100000, "admin_credit"))
    r1 = _ask(CUST, [s[0], s[1]])
    r2 = _ask(CUST2, [s[4], s[5]], number_plate="UP16BT4410")
    lst = run(act.admin_activations(_=ADMIN))
    assert lst["pending"] == 2 and {x["vendor_name"]: x["count"] for x in lst["by_distributor"]} == {"Ajit Auto": 1, "Far Away Autos": 1}
    assert [x["id"] for x in run(act.admin_activations(_=ADMIN, vendor_id="V9"))["items"]] == [r2["id"]]
    done = run(act.admin_activation_accept(r2["id"], act.AcceptIn(), admin=ADMIN))
    assert done["request"]["status"] == "approved" and done["request"]["answered_by"] == "Asha Admin"
    assert run(W.balance("dealer", "V9")) == 100000 - 59900 + done["commission_paise"]     # that distributor's wallet pays
    assert run(W.balance("dealer", "V1")) == 0
    assert run(db.vehicles.find_one({"number_plate": "UP16BT4410"}))["owner_id"] == "C2"
    assert run(act.admin_activation_reject(r1["id"], act.RejectIn(reason="Box reported stolen"), admin=ADMIN))["request"]["status"] == "rejected"
    assert run(act.admin_activations(_=ADMIN))["pending"] == 0
    assert len(run(act.admin_activations(_=ADMIN, status="approved"))["items"]) == 1
    assert _err(lambda: run(act.admin_activation_accept("nope", act.AcceptIn(), admin=ADMIN)))[0] == 404


def test_with_the_wallet_rule_off_accepting_charges_nothing(db):
    run(db.app_settings.update_one({"_id": "money"}, {"$set": {"wallet_enforced": False}}))
    s = _stock(db)
    r = _ask(CUST, [s[0], s[1]])
    done = run(act.dealer_activation_accept(r["id"], act.AcceptIn(), user=DEALER))
    assert done["request"]["status"] == "approved" and done["wallet_balance_paise"] is None


def test_company_stock_stickers_are_claimed_directly_and_can_be_two(db):
    s = _stock(db, n=6, give=(), box_size=6)                            # all in company stock
    f = run(ct.qr_find(value=s[0], user=CUST))
    assert f["ok"] and f["needs_approval"] is False
    out = run(sp.qr_claim(ClaimIn(serial_no=s[0], product_type="vehicle", payload={"number_plate": "dl1cab1234"},
                                  extra_serials=[f"https://neksathi.in/claim/{s[1]}"]), user=CUST))
    assert out["ok"] and out["stickers"] == 2
    a, b = _inv(db, s[0]), _inv(db, s[1])
    assert a["status"] == b["status"] == "assigned" and b["linked_qr_id"] == a["qr_id"] == out["qr_id"]
    assert run(sp.public_claim_preview(s[1]))["qr_id"] == out["qr_id"]
    # a second sticker that is not free is refused and nothing is taken
    code, _ = _err(lambda: run(sp.qr_claim(ClaimIn(serial_no=s[2], product_type="vehicle", payload={"number_plate": "DL2"}, extra_serials=[s[1]]), user=CUST2)))
    assert code == 409 and _inv(db, s[2])["status"] == "unclaimed" and run(db.vehicles.count_documents({})) == 1
