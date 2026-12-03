"""Print jobs and boxes of stickers.

Every sticker has its own QR and nothing readable is printed on it. A print job
makes boxes of stickers; a box is given to a distributor by scanning its label,
and only that distributor (or a sub-distributor of theirs) can activate its
stickers. Every sticker can be traced. (The older "packet" stock, one QR on
several stickers, and the wait-for-the-press step still work.)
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
    body = pk.PrintJobIn(**{"packets": 5, "box_size": 2, "product_type": "vehicle", "product_subtype": "Car", **kw})
    return run(pk.print_job_create(body, admin=ADMIN))


def _serials(db, **filt):
    return [i["serial_no"] for i in run(db.qr_inventory.find(filt).sort("seq", 1).to_list(None))]


def test_print_job_makes_single_stickers_in_boxes_straight_into_stock(db):
    j = _job()
    assert j["job_no"] == "PJ-0001" and j["packets"] == 5 and j["boxes"] == 3 and j["status"] == "received"
    assert j["sticker_count"] == 1 and j["number_on_sticker"] is False
    assert len(j["box_nos"]) == 3 and len(set(j["box_nos"])) == 3
    items = run(db.qr_inventory.find({}).sort("seq", 1).to_list(None))
    assert [i["status"] for i in items] == ["unclaimed"] * 5                       # in company stock at once
    assert len({i["serial_no"] for i in items}) == 5 and len({i["qr_id"] for i in items}) == 5      # every sticker its own QR
    assert len({i["code"] for i in items}) == 5 and all(len(i["code"]) == 6 for i in items)
    assert [i["box_no"] for i in items] == [j["box_nos"][0]] * 2 + [j["box_nos"][1]] * 2 + [j["box_nos"][2]]
    assert all(i["sticker_count"] == 1 for i in items)
    boxes = run(db.qr_boxes.find({}).sort("seq", 1).to_list(None))
    assert [b["count"] for b in boxes] == [2, 2, 1] and {b["status"] for b in boxes} == {"in_stock"}
    # a second job never reuses a job, box, sticker number or code; big boxes are allowed
    j2 = _job(packets=3, box_size=10000)
    assert j2["job_no"] == "PJ-0002" and j2["boxes"] == 1 and not set(j2["box_nos"]) & set(j["box_nos"])
    all_items = run(db.qr_inventory.find({}).to_list(None))
    assert len({i["serial_no"] for i in all_items}) == 8 and len({i["code"] for i in all_items}) == 8


def test_codes_never_repeat_one_already_in_stock(db, monkeypatch):
    run(db.qr_inventory.insert_one({"id": "old", "seq": 1, "serial_no": "NS-0000-000001", "qr_id": "q", "code": "000007", "status": "sold"}))
    seq = iter([7] * 40 + list(range(100, 400)))
    monkeypatch.setattr(pk.random, "randint", lambda a, b: next(seq))
    codes = run(pk._unique_codes(5))
    assert len(codes) == 5 and "000007" not in codes and len(set(codes)) == 5


def test_the_wait_for_the_press_step_still_works_when_asked_for(db):
    j = _job(ready_now=False)
    b1, b2 = j["box_nos"][0], j["box_nos"][1]
    serial = _serials(db)[0]
    assert j["status"] == "created" and run(db.qr_inventory.count_documents({"status": "printing"})) == 5
    inv, problem = run(find_stock_qr(db, serial, "V1"))
    assert problem and problem[0] == 409 and "not ready" in problem[1]
    r = run(ct.qr_find(value=serial, user=CUST))
    assert r["ok"] is False and r["reason"] == "printing"
    assert run(sp.public_claim_preview(serial))["status"] == "blocked"
    with pytest.raises(HTTPException) as e:
        run(sp.qr_claim(ClaimIn(serial_no=serial, product_type="vehicle", payload={"number_plate": "DL1AB1234"}), user=CUST))
    assert e.value.status_code == 409 and "not ready" in e.value.detail
    with pytest.raises(HTTPException) as e:
        run(pk.box_give(b1, pk.GiveIn(vendor_id="V1"), admin=ADMIN))
    assert e.value.status_code == 409 and "press" in e.value.detail
    assert run(aq.admin_qr_assign_dealer(AssignDealerIn(vendor_id="V1", batch_id=j["id"]), _=ADMIN))["assigned"] == 0
    in2 = run(db.qr_inventory.find_one({"box_no": b2}))
    with pytest.raises(HTTPException) as e:          # nothing scanned
        run(pk.box_receive(pk.ReceiveIn(box_no=b1), admin=ADMIN))
    assert e.value.status_code == 422
    with pytest.raises(HTTPException) as e:          # a sticker of another box
        run(pk.box_receive(pk.ReceiveIn(box_no=b1, checks=[f"https://neksathi.in/claim/{in2['serial_no']}"]), admin=ADMIN))
    assert e.value.status_code == 409 and b2 in e.value.detail and "mixed up" in e.value.detail
    r = run(pk.box_receive(pk.ReceiveIn(box_no=b1.lower(), checks=[serial]), admin=ADMIN))
    assert r["ok"] and r["packets"] == 2 and r["box"]["status"] == "in_stock"
    assert run(pk.box_receive(pk.ReceiveIn(box_no=b1, skip_check=True), admin=ADMIN))["already"] is True
    assert run(pk.print_job_receive_all(j["id"], admin=ADMIN))["packets"] == 3
    assert run(db.qr_print_jobs.find_one({"id": j["id"]}))["status"] == "received"


def test_give_take_back_and_block_a_box(db):
    j = _job()
    b1 = j["box_nos"][0]
    with pytest.raises(HTTPException) as e:
        run(pk.box_give(b1, pk.GiveIn(vendor_id="V0"), admin=ADMIN))
    assert e.value.status_code == 409 and "switched off" in e.value.detail
    r = run(pk.box_give(b1, pk.GiveIn(vendor_id="V1"), admin=ADMIN))
    assert r["packets"] == 2 and r["vendor_name"] == "City Motors"
    assert run(db.qr_inventory.count_documents({"box_no": b1, "status": "sold", "sold_vendor_id": "V1"})) == 2
    with pytest.raises(HTTPException) as e:           # already with City Motors
        run(pk.box_give(b1, pk.GiveIn(vendor_id="V9"), admin=ADMIN))
    assert e.value.status_code == 409 and "City Motors" in e.value.detail
    serial = _serials(db, box_no=b1)[0]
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
    assert box["box"]["counts"]["with_distributor"] == 2 and len(box["packets"]) == 2 and box["box"]["sheets"] == 1


def test_old_batch_assign_keeps_the_box_record_right(db):
    j = _job()
    assert run(aq.admin_qr_assign_dealer(AssignDealerIn(vendor_id="V1", batch_id=j["id"]), _=ADMIN))["assigned"] == 5
    boxes = run(db.qr_boxes.find({}).to_list(None))
    assert {b["status"] for b in boxes} == {"with_distributor"} and {b["vendor_name"] for b in boxes} == {"City Motors"}


def test_only_the_distributor_who_got_the_box_can_use_its_stickers(db):
    run(db.vendors.insert_one({"id": "V2", "name": "City Motors East", "active": True, "parent_vendor_id": "V1"}))
    j = _job(packets=4, box_size=2)
    b1, b2 = j["box_nos"]
    run(pk.box_give(b1, pk.GiveIn(vendor_id="V1"), admin=ADMIN))
    mine, company = _serials(db, box_no=b1)[0], _serials(db, box_no=b2)[0]
    assert run(find_stock_qr(db, mine, "V1"))[1] is None
    # a sticker still in company stock: no distributor can use it (no selling past the boxes given)
    inv, problem = run(find_stock_qr(db, company, "V1"))
    assert problem[0] == 403 and "not in your stock" in problem[1]
    look = run(dl.dealer_qr_lookup(value=company, user=DEALER))
    assert look["ok"] is False and look["serial_no"] is None
    # another distributor cannot use it; a sub-distributor of the holder can
    assert run(find_stock_qr(db, mine, "V9"))[1][0] == 403
    assert run(find_stock_qr(db, mine, "V2"))[1] is None
    assert run(find_stock_qr(db, mine, None))[1][0] == 403
    assert run(pk.overflow_list(_=ADMIN)) == {"by_distributor": [], "items": []}
    d = run(dl.dealer_boxes(user=DEALER))
    assert d["left"] == 2 and d["sold"] == 0 and d["waiting"] == 0 and [x["box_no"] for x in d["boxes"]] == [b1]
    assert run(dl.dealer_boxes(user=OTHER))["boxes"] == []


def test_history_of_a_sticker(db):
    j = _job(ready_now=False)
    b1 = j["box_nos"][0]
    run(pk.print_job_sent(j["id"], admin=ADMIN))
    inv = run(db.qr_inventory.find_one({"box_no": b1}))
    run(pk.box_receive(pk.ReceiveIn(box_no=b1, checks=[inv["serial_no"]]), admin=ADMIN))
    run(pk.box_give(b1, pk.GiveIn(vendor_id="V1"), admin=ADMIN))
    for value in (inv["serial_no"], inv["code"], f"https://neksathi.in/claim/{inv['serial_no']}"):
        h = run(pk.packet_history(value=value, _=ADMIN))
        assert h["ok"] and h["packet"]["serial_no"] == inv["serial_no"]
    p, texts = h["packet"], [x["text"] for x in h["timeline"]]
    assert p["status"] == "sold" and p["box_no"] == b1 and p["job_no"] == "PJ-0001" and p["distributor"] == "City Motors"
    assert p["waiting"] is False and p["with"] == []
    assert texts[0].startswith("Made in print job PJ-0001") and "sent to the press" in texts[1]
    assert "received from the press" in texts[2] and "given to City Motors" in texts[3]
    assert run(pk.packet_history(value="NS-0000-999999", _=ADMIN))["ok"] is False


def test_void_stickers_can_never_be_used(db):
    j = _job()
    items = run(db.qr_inventory.find({}).sort("seq", 1).to_list(None))
    run(sp.qr_claim(ClaimIn(serial_no=items[0]["serial_no"], product_type="vehicle", payload={"number_plate": "DL1"}), user=CUST))
    r = run(pk.packets_void(pk.VoidIn(serials=[items[0]["serial_no"], items[1]["serial_no"].lower(), "NS-0000-999999"], note="spoiled at the press"), admin=ADMIN))
    assert r["voided"] == [items[1]["serial_no"]] and r["skipped"] == [items[0]["serial_no"], "NS-0000-999999"]
    assert run(find_stock_qr(db, items[1]["serial_no"], "V1"))[1][0] in (403, 409)
    assert run(ct.qr_find(value=items[1]["serial_no"], user=CUST))["ok"] is False
    with pytest.raises(HTTPException):
        run(sp.qr_claim(ClaimIn(serial_no=items[1]["serial_no"], product_type="vehicle", payload={}), user=CUST))
    assert run(pk.packet_history(value=items[1]["serial_no"], _=ADMIN))["packet"]["status_text"].startswith("Void")
    assert j["counts"]["in_stock"] == 5


def test_print_file_of_a_box_label_on_top_then_the_stickers(db, monkeypatch):
    monkeypatch.setattr(pk, "SHEET_STICKERS", 2)                 # small sheets, so a box of 3 takes two files
    j = _job(packets=4, box_size=3)
    b1, b2 = j["box_nos"]
    assert run(pk.box_get(b1, _=ADMIN))["box"]["sheets"] == 2
    t = run(pk.print_job_ticket(j["id"], pk.TicketIn(kind="stickers", box_no=b1), admin=ADMIN))
    assert t["taken_before"] == 0
    html = run(pk.print_job_page(j["id"], ticket=t["ticket"])).body.decode()
    assert html.count('class="top"') == 1 and b1 in html and "3 stickers" in html        # the box label, on top
    grid = html.split('class="grid"')[1]
    assert grid.count("<img ") == 2                                                        # two stickers on this sheet
    assert "NS-" not in html and "Code" not in html                                        # nothing readable about a sticker
    # the second sheet of the same box: no label, the last sticker
    t2 = run(pk.print_job_ticket(j["id"], pk.TicketIn(kind="stickers", box_no=b1, sheet=2), admin=ADMIN))
    page2 = run(pk.print_job_page(j["id"], ticket=t2["ticket"])).body.decode()
    assert 'class="top"' not in page2.split("</style>")[1] and "sheet 2 of 2" in page2
    assert page2.split('class="grid"')[1].count("<img ") == 1
    # the same file asked for again: the admin is told it was already taken (per sheet)
    assert run(pk.print_job_ticket(j["id"], pk.TicketIn(kind="stickers", box_no=b1), admin=ADMIN))["taken_before"] == 1
    assert run(pk.print_job_ticket(j["id"], pk.TicketIn(kind="stickers", box_no=b1, sheet=2), admin=ADMIN))["taken_before"] == 1
    labels = run(pk.print_job_page(j["id"], ticket=run(pk.print_job_ticket(j["id"], pk.TicketIn(kind="labels"), admin=ADMIN))["ticket"])).body.decode()
    assert labels.count('class="bx"') == 2 and all(b in labels for b in j["box_nos"]) and "packets" not in labels.split("</style>")[1]
    slip = run(pk.print_job_page(j["id"], ticket=run(pk.print_job_ticket(j["id"], pk.TicketIn(kind="slip"), admin=ADMIN))["ticket"])).body.decode()
    assert "PJ-0001" in slip and "4 stickers" in slip and "every sticker has its own QR" in slip
    with pytest.raises(HTTPException) as e:
        run(pk.print_job_page(j["id"], ticket="wrong"))
    assert e.value.status_code == 401
    csv = run(pk.print_job_csv(j["id"], _=ADMIN)).body.decode().strip().split("\n")
    assert len(csv) == 5 and csv[1].split(",")[5] == f"https://neksathi.in/claim/{j['first_serial']}" and csv[1].split(",")[4] == "1"


def test_an_older_packet_job_still_prints_one_strip_per_packet(db):
    j = _job(packets=3, sticker_count=3, box_size=2, ready_now=False, number_on_sticker=True)
    t = run(pk.print_job_ticket(j["id"], pk.TicketIn(kind="stickers", box_no=j["box_nos"][0]), admin=ADMIN))
    html = run(pk.print_job_page(j["id"], ticket=t["ticket"])).body.decode()
    assert html.count('class="pk"') == 2 and html.count("<use href=") == 4 and html.count("<image id=") == 2
    assert j["first_serial"] in html and "One strip is one packet" in html
    slip = run(pk.print_job_page(j["id"], ticket=run(pk.print_job_ticket(j["id"], pk.TicketIn(kind="slip"), admin=ADMIN))["ticket"])).body.decode()
    assert "9 stickers in all" in slip


def test_lists_and_counts(db):
    j = _job(ready_now=False)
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
def _order(db, oid="O1", status="paid", product="vehicle", vtype="car", **kw):
    async def go():
        if product == "tag":
            await db.tags.insert_one({"id": "T1", "owner_id": "C1", "qr_id": "own-qr-t", "name": "Bruno", "tag_type": "pet"})
        else:
            await db.vehicles.insert_one({"id": "VH1", "owner_id": "C1", "qr_id": "own-qr", "number_plate": "DL01AB1234", "vehicle_type": vtype})
        await db.qr_orders.insert_one({"id": oid, "user_id": "C1", "product_type": product, "status": status, "paid": True,
                                       "vehicle_id": None if product == "tag" else "VH1", "tag_id": "T1" if product == "tag" else None,
                                       "number_plate": "DL01AB1234", "plan_id": "P99", "timeline": [], "sticker_code": None, **kw})
    run(go())


def test_online_order_gets_two_stock_stickers_and_both_open_the_vehicle(db, monkeypatch):
    monkeypatch.setattr(cm, "db", db)
    j = _job()
    s = _serials(db)
    _order(db)
    inv0 = run(db.qr_inventory.find_one({"serial_no": s[0]}))
    with pytest.raises(HTTPException) as e:                 # a car needs the front and the back sticker
        run(pk.order_use_packet("O1", pk.OrderPacketIn(value=s[0]), admin=ADMIN))
    assert e.value.status_code == 422 and "both stickers" in e.value.detail
    with pytest.raises(HTTPException) as e:
        run(pk.order_use_packet("O1", pk.OrderPacketIn(values=[s[0], inv0["code"]]), admin=ADMIN))
    assert e.value.status_code == 409 and "twice" in e.value.detail
    out = run(pk.order_use_packet("O1", pk.OrderPacketIn(values=[inv0["code"], f"https://neksathi.in/claim/{s[1]}"]), admin=ADMIN))
    assert out["ok"] and out["serials"] == [s[0], s[1]] and out["sticker_count"] == 2 and out["status"] == "printed"
    o = run(db.qr_orders.find_one({"id": "O1"}))
    assert o["status"] == "printed" and o["packet_serials"] == [s[0], s[1]] and o["timeline"][-1]["status"] == "printed"
    v = run(db.vehicles.find_one({"id": "VH1"}))
    assert v["qr_id"] == inv0["qr_id"]
    a, b = run(db.qr_inventory.find_one({"serial_no": s[0]})), run(db.qr_inventory.find_one({"serial_no": s[1]}))
    assert a["status"] == b["status"] == "assigned" and a["assigned_to_user_id"] == b["assigned_to_user_id"] == "C1"
    assert (a["slot"], b["slot"]) == ("front", "back") and b["linked_qr_id"] == inv0["qr_id"] and "linked_qr_id" not in a
    # a scan of either sticker goes to the same vehicle, and nobody else can claim them
    assert run(sp.public_claim_preview(s[0]))["qr_id"] == inv0["qr_id"]
    assert run(sp.public_claim_preview(s[1]))["qr_id"] == inv0["qr_id"]
    with pytest.raises(HTTPException) as e:
        run(sp.qr_claim(ClaimIn(serial_no=s[1], product_type="vehicle", payload={}), user={"id": "C2"}))
    assert e.value.status_code == 409
    h = run(pk.packet_history(value=s[1], _=ADMIN))
    assert h["packet"]["online_order"] and h["packet"]["with"] == [s[0]] and h["packet"]["item"]["label"] == "DL01AB1234"
    assert any("online order of Ravi for DL01AB1234" in t["text"] for t in h["timeline"])
    with pytest.raises(HTTPException) as e:
        run(pk.order_use_packet("O1", pk.OrderPacketIn(values=[s[2], s[3]]), admin=ADMIN))
    assert e.value.status_code == 409 and "already has its stickers" in e.value.detail
    assert j["counts"]["in_stock"] == 5


def test_online_order_refuses_stickers_that_are_not_free_stock(db, monkeypatch):
    monkeypatch.setattr(cm, "db", db)
    j = _job(ready_now=False)                               # still at the press
    s = _serials(db)
    _order(db)

    def refuse(values, text, oid="O1"):
        with pytest.raises(HTTPException) as e:
            run(pk.order_use_packet(oid, pk.OrderPacketIn(values=values), admin=ADMIN))
        assert e.value.status_code in (404, 409, 422) and text in e.value.detail, e.value.detail

    refuse([s[0], s[1]], "not ready")
    run(pk.print_job_receive_all(j["id"], admin=ADMIN))
    run(pk.box_give(j["box_nos"][0], pk.GiveIn(vendor_id="V1"), admin=ADMIN))
    refuse([s[2], s[0]], "is with City Motors")
    run(pk.packets_void(pk.VoidIn(serials=[s[2]], note="torn"), admin=ADMIN))
    refuse([s[3], s[2]], "void")
    refuse([s[3], "NS-0000-999999"], "No sticker found")
    refuse([], "Scan the stickers")
    _order(db, oid="O2", product="tag")
    refuse([s[3]], "for a vehicle, but the order is for a tag", oid="O2")
    run(db.qr_orders.update_one({"id": "O1"}, {"$set": {"status": "shipped"}}))
    refuse([s[3], s[4]], "already printed")
    run(db.qr_orders.update_one({"id": "O1"}, {"$set": {"status": "paid", "paid": False}}))
    refuse([s[3], s[4]], "paid order")
    assert run(db.vehicles.find_one({"id": "VH1"}))["qr_id"] == "own-qr"
    assert run(db.qr_inventory.count_documents({"status": "assigned"})) == 0


def test_bike_takes_a_third_sticker_and_a_tag_one_or_two(db, monkeypatch):
    monkeypatch.setattr(cm, "db", db)
    _job(packets=6, box_size=6, product_type=None, product_subtype=None)
    s = _serials(db)
    _order(db, vtype="bike")
    out = run(pk.order_use_packet("O1", pk.OrderPacketIn(values=s[:3]), admin=ADMIN))
    assert out["sticker_count"] == 3
    assert [run(db.qr_inventory.find_one({"serial_no": x}))["slot"] for x in s[:3]] == ["front", "back", "helmet"]
    _order(db, oid="O2", product="tag")
    with pytest.raises(HTTPException) as e:
        run(pk.order_use_packet("O2", pk.OrderPacketIn(values=s[3:6]), admin=ADMIN))
    assert e.value.status_code == 422 and "Only 2 stickers" in e.value.detail
    assert run(pk.order_use_packet("O2", pk.OrderPacketIn(value=s[3]), admin=ADMIN))["sticker_count"] == 1


def test_wrong_stickers_can_be_taken_off_the_order_before_it_is_sent(db, monkeypatch):
    monkeypatch.setattr(cm, "db", db)
    _job()
    s = _serials(db)
    _order(db, status="generating")
    run(pk.order_use_packet("O1", pk.OrderPacketIn(values=[s[0], s[1]]), admin=ADMIN))
    out = run(pk.order_remove_packet("O1", admin=ADMIN))
    assert out["ok"] and out["status"] == "generating"
    o = run(db.qr_orders.find_one({"id": "O1"}))
    assert o["status"] == "generating" and "packet_serial" not in o and "packet_serials" not in o and not o.get("sticker_code")
    v = run(db.vehicles.find_one({"id": "VH1"}))
    assert v["qr_id"] == "own-qr" and "sticker_code" not in v
    for x in (s[0], s[1]):
        inv = run(db.qr_inventory.find_one({"serial_no": x}))
        assert inv["status"] == "unclaimed" and not {"order_id", "assigned_to_user_id", "linked_qr_id", "slot", "item_id"} & set(inv)
    # the stickers are free again and can go to this or another order
    run(pk.order_use_packet("O1", pk.OrderPacketIn(values=[s[1], s[0]]), admin=ADMIN))
    run(db.qr_orders.update_one({"id": "O1"}, {"$set": {"status": "shipped"}}))
    with pytest.raises(HTTPException) as e:
        run(pk.order_remove_packet("O1", admin=ADMIN))
    assert e.value.status_code == 409 and "already sent" in e.value.detail
    with pytest.raises(HTTPException) as e:
        run(pk.order_remove_packet("NOPE", admin=ADMIN))
    assert e.value.status_code == 404
