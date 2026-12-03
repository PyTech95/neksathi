"""Print jobs, boxes and packets: sticker stock run like SIM cards.

One packet = one QR on several stickers. A box of packets is given to a
distributor by its label. Nothing printed can be activated before its box is
received back from the press, and every packet can be traced.
"""
import asyncio

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient

from app.routers import cart as ct
from app.routers import commerce as cm
from app.routers import dealer as dl
from app.routers import scan_public as sp
from app.routers.admin import packets as pk
from app.routers.admin import qr as aq
from app.schemas import AssignDealerIn, ClaimIn
from app.services import payments as PAY
from app.services import wallet as W
from app.services.stock_qr import find_stock_qr

ADMIN = {"id": "A1", "name": "Asha Admin", "is_admin": True}
DEALER = {"id": "DU1", "name": "Dealer One", "is_dealer": True, "vendor_id": "V1"}
OTHER = {"id": "DU9", "name": "Dealer Nine", "is_dealer": True, "vendor_id": "V9"}
CUST = {"id": "C1", "name": "Ravi", "phone": "+919811100001"}
PLAN = {"id": "P99", "code": "basic", "name": "Basic", "price_cents": 9900, "validity_days": 365, "active": True}
run = asyncio.run


@pytest.fixture
def db(monkeypatch):
    d = AsyncMongoMockClient()["test"]
    for mod in (pk, aq, cm, dl, sp, ct, W, PAY):
        monkeypatch.setattr(mod, "db", d)
    monkeypatch.setenv("FRONTEND_URL", "https://neksathi.in")

    async def seed():
        await d.vendors.insert_many([{"id": "V1", "name": "City Motors", "active": True},
                                     {"id": "V9", "name": "Far Away Autos", "active": True},
                                     {"id": "V0", "name": "Closed Shop", "active": False}])
        await d.plans.insert_one(dict(PLAN))
        await d.app_settings.insert_one({"_id": "money", "wallet_enforced": False})
        await d.users.insert_one(dict(CUST))
    run(seed())

    async def fake_otp_send(phone):
        return {"channel": "sms", "dev_code": "123456"}
    monkeypatch.setattr(cm, "_otp_send", fake_otp_send)
    return d


def _job(**kw):
    body = pk.PrintJobIn(**{"packets": 5, "sticker_count": 2, "box_size": 2, "product_type": "vehicle", "product_subtype": "Car", **kw})
    return run(pk.print_job_create(body, admin=ADMIN))


def test_print_job_makes_packets_in_boxes_with_unique_numbers(db):
    j = _job()
    assert j["job_no"] == "PJ-0001" and j["packets"] == 5 and j["boxes"] == 3 and j["status"] == "created"
    assert len(j["box_nos"]) == 3 and len(set(j["box_nos"])) == 3
    items = run(db.qr_inventory.find({}).sort("seq", 1).to_list(None))
    assert [i["status"] for i in items] == ["printing"] * 5
    assert len({i["serial_no"] for i in items}) == 5 and len({i["qr_id"] for i in items}) == 5
    assert len({i["code"] for i in items}) == 5 and all(len(i["code"]) == 6 for i in items)
    assert [i["box_no"] for i in items] == [j["box_nos"][0]] * 2 + [j["box_nos"][1]] * 2 + [j["box_nos"][2]]
    assert all(i["sticker_count"] == 2 for i in items)
    boxes = run(db.qr_boxes.find({}).sort("seq", 1).to_list(None))
    assert [b["count"] for b in boxes] == [2, 2, 1]
    assert boxes[0]["first_serial"] == items[0]["serial_no"] and boxes[0]["last_serial"] == items[1]["serial_no"]
    # a second job never reuses a job, box, packet number or code
    j2 = _job(packets=3)
    assert j2["job_no"] == "PJ-0002" and not set(j2["box_nos"]) & set(j["box_nos"])
    all_items = run(db.qr_inventory.find({}).to_list(None))
    assert len({i["serial_no"] for i in all_items}) == 8 and len({i["code"] for i in all_items}) == 8


def test_codes_never_repeat_one_already_in_stock(db, monkeypatch):
    run(db.qr_inventory.insert_one({"id": "old", "seq": 1, "serial_no": "NS-0000-000001", "qr_id": "q", "code": "000007", "status": "sold"}))
    seq = iter([7] * 40 + list(range(100, 400)))
    monkeypatch.setattr(pk.random, "randint", lambda a, b: next(seq))
    codes = run(pk._unique_codes(5))
    assert len(codes) == 5 and "000007" not in codes and len(set(codes)) == 5


def test_packet_at_the_press_cannot_be_sold_claimed_or_given(db):
    j = _job()
    serial = run(db.qr_inventory.find_one({}, sort=[("seq", 1)]))["serial_no"]
    inv, problem = run(find_stock_qr(db, serial, "V1"))
    assert problem and problem[0] == 409 and "not ready" in problem[1]
    r = run(ct.qr_find(value=serial, user=CUST))
    assert r["ok"] is False and r["reason"] == "printing"
    assert run(sp.public_claim_preview(serial))["status"] == "blocked"
    with pytest.raises(HTTPException) as e:
        run(sp.qr_claim(ClaimIn(serial_no=serial, product_type="vehicle", payload={"number_plate": "DL1AB1234"}), user=CUST))
    assert e.value.status_code == 409 and "not ready" in e.value.detail
    with pytest.raises(HTTPException) as e:
        run(pk.box_give(j["box_nos"][0], pk.GiveIn(vendor_id="V1"), admin=ADMIN))
    assert e.value.status_code == 409 and "press" in e.value.detail
    # giving the whole batch the old way moves nothing either
    assert run(aq.admin_qr_assign_dealer(AssignDealerIn(vendor_id="V1", batch_id=j["id"]), _=ADMIN))["assigned"] == 0


def test_receive_checks_the_packets_against_the_box(db):
    j = _job()
    b1, b2 = j["box_nos"][0], j["box_nos"][1]
    in1 = run(db.qr_inventory.find_one({"box_no": b1}))
    in2 = run(db.qr_inventory.find_one({"box_no": b2}))
    with pytest.raises(HTTPException) as e:          # nothing scanned
        run(pk.box_receive(pk.ReceiveIn(box_no=b1), admin=ADMIN))
    assert e.value.status_code == 422
    with pytest.raises(HTTPException) as e:          # a packet of another box
        run(pk.box_receive(pk.ReceiveIn(box_no=b1, checks=[f"https://neksathi.in/claim/{in2['serial_no']}"]), admin=ADMIN))
    assert e.value.status_code == 409 and b2 in e.value.detail and "mixed up" in e.value.detail
    assert run(db.qr_inventory.count_documents({"status": "printing"})) == 5
    r = run(pk.box_receive(pk.ReceiveIn(box_no=b1.lower(), checks=[in1["serial_no"], in1["code"]]), admin=ADMIN))
    assert r["ok"] and r["packets"] == 2 and r["box"]["status"] == "in_stock" and len(r["checked"]) == 2
    assert run(db.qr_inventory.count_documents({"box_no": b1, "status": "unclaimed"})) == 2
    assert run(db.qr_print_jobs.find_one({"id": j["id"]}))["status"] == "created"       # other boxes still out
    again = run(pk.box_receive(pk.ReceiveIn(box_no=b1, skip_check=True), admin=ADMIN))
    assert again["already"] is True and again["packets"] == 0
    assert run(pk.print_job_receive_all(j["id"], admin=ADMIN))["packets"] == 3
    assert run(db.qr_print_jobs.find_one({"id": j["id"]}))["status"] == "received"


def test_give_take_back_and_block_a_box(db):
    j = _job(ready_now=True)
    b1 = j["box_nos"][0]
    assert run(db.qr_inventory.count_documents({"status": "unclaimed"})) == 5
    with pytest.raises(HTTPException) as e:
        run(pk.box_give(b1, pk.GiveIn(vendor_id="V0"), admin=ADMIN))
    assert e.value.status_code == 409 and "switched off" in e.value.detail
    r = run(pk.box_give(b1, pk.GiveIn(vendor_id="V1"), admin=ADMIN))
    assert r["packets"] == 2 and r["vendor_name"] == "City Motors"
    assert run(db.qr_inventory.count_documents({"box_no": b1, "status": "sold", "sold_vendor_id": "V1"})) == 2
    with pytest.raises(HTTPException) as e:           # already with City Motors
        run(pk.box_give(b1, pk.GiveIn(vendor_id="V9"), admin=ADMIN))
    assert e.value.status_code == 409 and "City Motors" in e.value.detail
    # the other distributor cannot sell from this box
    serial = run(db.qr_inventory.find_one({"box_no": b1}))["serial_no"]
    assert run(find_stock_qr(db, serial, "V9"))[1][0] == 403
    assert run(find_stock_qr(db, serial, "V1"))[1] is None
    # block: nothing in it can be used; unblock: everything is as it was
    assert run(pk.box_block(b1, pk.BlockIn(blocked=True, note="lost in transit"), admin=ADMIN))["packets"] == 2
    assert run(find_stock_qr(db, serial, "V1"))[1][0] == 409
    assert run(pk.box_block(b1, pk.BlockIn(blocked=False), admin=ADMIN))["status"] == "with_distributor"
    assert run(db.qr_inventory.count_documents({"box_no": b1, "status": "sold", "sold_vendor_id": "V1"})) == 2
    # take back, then give to someone else
    assert run(pk.box_take_back(b1, admin=ADMIN))["packets"] == 2
    assert run(db.qr_boxes.find_one({"box_no": b1}))["status"] == "in_stock"
    assert run(pk.box_give(b1, pk.GiveIn(vendor_id="V9"), admin=ADMIN))["vendor_name"] == "Far Away Autos"
    box = run(pk.box_get(b1, _=ADMIN))
    assert [e["kind"] for e in box["box"]["events"]] == ["made", "given", "blocked", "unblocked", "taken_back", "given"]
    assert box["box"]["counts"]["with_distributor"] == 2 and len(box["packets"]) == 2


def test_old_batch_assign_keeps_the_box_record_right(db):
    j = _job(ready_now=True)
    assert run(aq.admin_qr_assign_dealer(AssignDealerIn(vendor_id="V1", batch_id=j["id"]), _=ADMIN))["assigned"] == 5
    boxes = run(db.qr_boxes.find({}).to_list(None))
    assert {b["status"] for b in boxes} == {"with_distributor"} and {b["vendor_name"] for b in boxes} == {"City Motors"}


def _sell(db, user, serial, plate="DL01AB1234"):
    start = run(cm.dealer_assign_start.__wrapped__(request=None, body=cm.AssignStartIn(
        serial_no=serial, customer_name="Ravi", customer_mobile="9811100001", number_plate=plate, vehicle_type="car", plan_id="P99"), user=user)) \
        if hasattr(cm.dealer_assign_start, "__wrapped__") else run(cm.dealer_assign_start(body=cm.AssignStartIn(
            serial_no=serial, customer_name="Ravi", customer_mobile="9811100001", number_plate=plate, vehicle_type="car", plan_id="P99"), user=user))
    ar = run(db.assign_requests.find_one({"id": start["assign_id"]}))
    return run(cm._complete_assignment(ar, user))


def test_sale_outside_assigned_stock_is_counted_and_listed(db, monkeypatch):
    async def ok_verify(*a, **k):
        return True
    j = _job(ready_now=True, packets=4, box_size=2)
    b1, b2 = j["box_nos"]
    run(pk.box_give(b1, pk.GiveIn(vendor_id="V1"), admin=ADMIN))
    mine = run(db.qr_inventory.find_one({"box_no": b1}))["serial_no"]
    extra = run(db.qr_inventory.find_one({"box_no": b2}))["serial_no"]          # still company stock
    _sell(db, DEALER, mine)
    _sell(db, DEALER, extra, plate="DL02CD5678")
    a = run(db.qr_inventory.find_one({"serial_no": mine}))
    b = run(db.qr_inventory.find_one({"serial_no": extra}))
    assert a["status"] == "assigned" and not a.get("overflow")
    assert b["status"] == "assigned" and b["overflow"] is True and b["sold_vendor_id"] == "V1" and b["sold_to_vendor"] == "City Motors"
    o = run(pk.overflow_list(_=ADMIN))
    assert o["by_distributor"] == [{"vendor_id": "V1", "vendor_name": "City Motors", "count": 1}]
    assert [i["serial_no"] for i in o["items"]] == [extra]
    # the distributor's own view: the box given, and the extra packet's box
    d = run(dl.dealer_boxes(user=DEALER))
    assert d["sold"] == 2 and d["left"] == 1
    assert {x["box_no"]: (x["total"], x["left"], x["sold"]) for x in d["boxes"]} == {b1: (2, 1, 1), b2: (1, 0, 1)}
    assert run(dl.dealer_boxes(user=OTHER))["boxes"] == []


def test_customer_activation_credits_the_distributor_and_history_shows_everything(db):
    j = _job()
    b1 = j["box_nos"][0]
    run(pk.print_job_sent(j["id"], admin=ADMIN))
    inv = run(db.qr_inventory.find_one({"box_no": b1}))
    run(pk.box_receive(pk.ReceiveIn(box_no=b1, checks=[inv["serial_no"]]), admin=ADMIN))
    run(pk.box_give(b1, pk.GiveIn(vendor_id="V1"), admin=ADMIN))
    r = run(sp.qr_claim(ClaimIn(serial_no=inv["serial_no"], product_type="vehicle", payload={"number_plate": "hr26dk8337"}), user=CUST))
    assert r["ok"] and run(db.vehicles.find_one({"id": r["id"]}))["vendor_id"] == "V1"
    with pytest.raises(HTTPException) as e:           # one packet, one activation
        run(sp.qr_claim(ClaimIn(serial_no=inv["serial_no"], product_type="vehicle", payload={}), user=CUST))
    assert e.value.status_code == 409
    for value in (inv["serial_no"], inv["code"], f"https://neksathi.in/claim/{inv['serial_no']}"):
        h = run(pk.packet_history(value=value, _=ADMIN))
        assert h["ok"] and h["packet"]["serial_no"] == inv["serial_no"]
    p, texts = h["packet"], [x["text"] for x in h["timeline"]]
    assert p["status"] == "assigned" and p["box_no"] == b1 and p["job_no"] == "PJ-0001" and p["distributor"] == "City Motors"
    assert p["customer"]["name"] == "Ravi" and p["item"] == {"kind": "vehicle", "label": "HR26DK8337", "sub": "car"}
    assert texts[0].startswith("Made in print job PJ-0001") and "sent to the press" in texts[1]
    assert "received from the press" in texts[2] and "given to City Motors" in texts[3]
    assert texts[-1].startswith("Activated by Ravi for HR26DK8337") and "City Motors" in texts[-1]
    assert run(pk.packet_history(value="NS-0000-999999", _=ADMIN))["ok"] is False


def test_void_packets_can_never_be_used(db):
    j = _job(ready_now=True)
    items = run(db.qr_inventory.find({}).sort("seq", 1).to_list(None))
    run(sp.qr_claim(ClaimIn(serial_no=items[0]["serial_no"], product_type="vehicle", payload={"number_plate": "DL1"}), user=CUST))
    r = run(pk.packets_void(pk.VoidIn(serials=[items[0]["serial_no"], items[1]["serial_no"].lower(), "NS-0000-999999"], note="spoiled at the press"), admin=ADMIN))
    assert r["voided"] == [items[1]["serial_no"]] and r["skipped"] == [items[0]["serial_no"], "NS-0000-999999"]
    assert run(find_stock_qr(db, items[1]["serial_no"], "V1"))[1][0] == 409
    assert run(pk.packet_history(value=items[1]["serial_no"], _=ADMIN))["packet"]["status_text"].startswith("Void")
    assert j["counts"]["in_stock"] == 5


def test_print_files_one_strip_per_packet_and_download_record(db):
    j = _job(packets=3, sticker_count=3, box_size=2)
    t = run(pk.print_job_ticket(j["id"], pk.TicketIn(kind="stickers", box_no=j["box_nos"][0]), admin=ADMIN))
    assert t["taken_before"] == 0
    html = run(pk.print_job_page(j["id"], ticket=t["ticket"])).body.decode()
    assert html.count('class="pk"') == 2                       # the box has two packets
    assert html.count("<use href=") == 4 and html.count("<image id=") == 2      # 3 stickers each: 1 image + 2 copies
    assert j["first_serial"] in html and j["box_nos"][0] in html and "One strip is one packet" in html
    # the same file asked for again: the admin is told it was already taken
    assert run(pk.print_job_ticket(j["id"], pk.TicketIn(kind="stickers", box_no=j["box_nos"][0]), admin=ADMIN))["taken_before"] == 1
    # a reprint of one packet only
    one = run(db.qr_inventory.find_one({"box_no": j["box_nos"][1]}))["serial_no"]
    t2 = run(pk.print_job_ticket(j["id"], pk.TicketIn(kind="stickers", serials=[one]), admin=ADMIN))
    page = run(pk.print_job_page(j["id"], ticket=t2["ticket"])).body.decode()
    assert page.count('class="pk"') == 1 and "REPRINT" in page and one in page
    labels = run(pk.print_job_page(j["id"], ticket=run(pk.print_job_ticket(j["id"], pk.TicketIn(kind="labels"), admin=ADMIN))["ticket"])).body.decode()
    assert labels.count('class="bx"') == 2 and all(b in labels for b in j["box_nos"])
    slip = run(pk.print_job_page(j["id"], ticket=run(pk.print_job_ticket(j["id"], pk.TicketIn(kind="slip"), admin=ADMIN))["ticket"])).body.decode()
    assert "PJ-0001" in slip and "9 stickers in all" in slip
    with pytest.raises(HTTPException) as e:
        run(pk.print_job_page(j["id"], ticket="wrong"))
    assert e.value.status_code == 401
    csv = run(pk.print_job_csv(j["id"], _=ADMIN)).body.decode().strip().split("\n")
    assert csv[0] == "job_no,box_no,packet_no,code,stickers_in_packet,qr_url,status" and len(csv) == 4
    assert csv[1].split(",")[5] == f"https://neksathi.in/claim/{j['first_serial']}" and csv[1].split(",")[4] == "3"


def test_lists_and_counts(db):
    j = _job()
    run(pk.box_receive(pk.ReceiveIn(box_no=j["box_nos"][0], skip_check=True), admin=ADMIN))
    run(pk.box_give(j["box_nos"][0], pk.GiveIn(vendor_id="V1"), admin=ADMIN))
    jobs = run(pk.print_job_list(_=ADMIN))["items"]
    assert jobs[0]["counts"] == {"total": 5, "printing": 3, "in_stock": 0, "with_distributor": 2, "activated": 0, "blocked": 0}
    one = run(pk.print_job_get("pj-0001", _=ADMIN))
    assert [b["status"] for b in one["boxes"]] == ["with_distributor", "printing", "printing"]
    lst = run(pk.box_list(_=ADMIN))
    assert lst["total"] == 3 and lst["summary"] == {"with_distributor": 1, "printing": 2}
    assert [b["box_no"] for b in run(pk.box_list(_=ADMIN, q="city"))["items"]] == [j["box_nos"][0]]
    assert run(pk.box_list(_=ADMIN, status="printing"))["total"] == 2
    with pytest.raises(HTTPException) as e:
        run(pk.box_get("BX-0000-9999", _=ADMIN))
    assert e.value.status_code == 404


# --------------------------------------------------------------------------- an online order sent from stock
def _order(db, oid="O1", status="paid", product="vehicle", **kw):
    async def go():
        if product == "tag":
            await db.tags.insert_one({"id": "T1", "owner_id": "C1", "qr_id": "own-qr-t", "name": "Bruno", "tag_type": "pet"})
        else:
            await db.vehicles.insert_one({"id": "VH1", "owner_id": "C1", "qr_id": "own-qr", "number_plate": "DL01AB1234", "vehicle_type": "car"})
        await db.qr_orders.insert_one({"id": oid, "user_id": "C1", "product_type": product, "status": status, "paid": True,
                                       "vehicle_id": None if product == "tag" else "VH1", "tag_id": "T1" if product == "tag" else None,
                                       "number_plate": "DL01AB1234", "plan_id": "P99", "timeline": [], "sticker_code": None, **kw})
    run(go())


def _stock(db):
    j = _job()
    run(pk.print_job_receive_all(j["id"], admin=ADMIN))
    return [i["serial_no"] for i in run(db.qr_inventory.find({}).sort("seq", 1).to_list(None))], j


def test_online_order_gets_a_stock_packet(db, monkeypatch):
    monkeypatch.setattr(cm, "db", db)
    serials, _ = _stock(db)
    _order(db)
    inv = run(db.qr_inventory.find_one({"serial_no": serials[0]}))
    out = run(pk.order_use_packet("O1", pk.OrderPacketIn(value=inv["code"]), admin=ADMIN))      # typed 6-digit code
    assert out["ok"] and out["packet_no"] == serials[0] and out["status"] == "printed"
    o = run(db.qr_orders.find_one({"id": "O1"}))
    assert o["status"] == "printed" and o["packet_serial"] == serials[0] and o["sticker_code"] == serials[0]
    assert o["packet_box_no"] == inv["box_no"] and o["timeline"][-1]["status"] == "printed"
    v = run(db.vehicles.find_one({"id": "VH1"}))
    assert v["qr_id"] == inv["qr_id"]                       # the printed QR now opens this vehicle
    after = run(db.qr_inventory.find_one({"serial_no": serials[0]}))
    assert after["status"] == "assigned" and after["assigned_to_user_id"] == "C1" and after["order_id"] == "O1"
    # a scan of the sticker goes to the vehicle, and nobody else can claim it
    assert run(sp.public_claim_preview(serials[0]))["qr_id"] == inv["qr_id"]
    with pytest.raises(HTTPException) as e:
        run(sp.qr_claim(ClaimIn(serial_no=serials[0], product_type="vehicle", payload={}), user={"id": "C2"}))
    assert e.value.status_code == 409
    h = run(pk.packet_history(value=serials[0], _=ADMIN))
    assert h["packet"]["online_order"] and any("online order of Ravi for DL01AB1234" in t["text"] for t in h["timeline"])
    # the order cannot get a second packet, and the packet cannot go to a second order
    with pytest.raises(HTTPException) as e:
        run(pk.order_use_packet("O1", pk.OrderPacketIn(value=serials[1]), admin=ADMIN))
    assert e.value.status_code == 409 and "already has packet" in e.value.detail


def test_online_order_refuses_a_packet_that_is_not_free_stock(db, monkeypatch):
    monkeypatch.setattr(cm, "db", db)
    j = _job()                                              # still at the press
    serials = [i["serial_no"] for i in run(db.qr_inventory.find({}).sort("seq", 1).to_list(None))]
    _order(db)

    def refuse(value, text, oid="O1"):
        with pytest.raises(HTTPException) as e:
            run(pk.order_use_packet(oid, pk.OrderPacketIn(value=value), admin=ADMIN))
        assert e.value.status_code in (404, 409) and text in e.value.detail, e.value.detail

    refuse(serials[0], "not ready")
    run(pk.print_job_receive_all(j["id"], admin=ADMIN))
    run(pk.box_give(j["box_nos"][0], pk.GiveIn(vendor_id="V1"), admin=ADMIN))
    refuse(serials[0], "is with City Motors")
    run(pk.packets_void(pk.VoidIn(serials=[serials[2]], note="torn"), admin=ADMIN))
    refuse(serials[2], "void")
    refuse("NS-0000-999999", "No packet found")
    # a tag order cannot take a vehicle packet
    _order(db, oid="O2", product="tag")
    refuse(serials[3], "for a vehicle, but the order is for a tag", oid="O2")
    # an order that is not paid, or already printed, is refused
    run(db.qr_orders.update_one({"id": "O1"}, {"$set": {"status": "shipped"}}))
    refuse(serials[3], "already printed")
    run(db.qr_orders.update_one({"id": "O1"}, {"$set": {"status": "paid", "paid": False}}))
    refuse(serials[3], "paid order")
    assert run(db.vehicles.find_one({"id": "VH1"}))["qr_id"] == "own-qr"
    assert run(db.qr_inventory.find_one({"serial_no": serials[3]}))["status"] == "unclaimed"


def test_wrong_packet_can_be_taken_off_the_order_before_it_is_sent(db, monkeypatch):
    monkeypatch.setattr(cm, "db", db)
    serials, _ = _stock(db)
    _order(db, status="generating")
    run(pk.order_use_packet("O1", pk.OrderPacketIn(value=serials[0]), admin=ADMIN))
    out = run(pk.order_remove_packet("O1", admin=ADMIN))
    assert out["ok"] and out["status"] == "generating"
    o = run(db.qr_orders.find_one({"id": "O1"}))
    assert o["status"] == "generating" and "packet_serial" not in o and not o.get("sticker_code")
    v = run(db.vehicles.find_one({"id": "VH1"}))
    assert v["qr_id"] == "own-qr" and "sticker_code" not in v
    inv = run(db.qr_inventory.find_one({"serial_no": serials[0]}))
    assert inv["status"] == "unclaimed" and "order_id" not in inv and "assigned_to_user_id" not in inv
    # the packet is free again and can go to this or another order
    run(pk.order_use_packet("O1", pk.OrderPacketIn(value=serials[0]), admin=ADMIN))
    # once the parcel is sent, the packet stays
    run(db.qr_orders.update_one({"id": "O1"}, {"$set": {"status": "shipped"}}))
    with pytest.raises(HTTPException) as e:
        run(pk.order_remove_packet("O1", admin=ADMIN))
    assert e.value.status_code == 409 and "already sent" in e.value.detail
    with pytest.raises(HTTPException) as e:
        run(pk.order_remove_packet("NOPE", admin=ADMIN))
    assert e.value.status_code == 404
