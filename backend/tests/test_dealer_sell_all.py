"""A distributor can sell every kind of plan: a vehicle sticker (as before),
a tag sticker (phone, bag, child…) and a safety service (no sticker). Cash
sales come out of the distributor's wallet; a failed sale leaves nothing
half-saved."""
import asyncio

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient

from app.routers import commerce as cm
from app.routers import dealer as dl
from app.routers import services as S
from app.services import payments as PAY
from app.services import wallet as W

DEALER = {"id": "DU1", "name": "Dealer One", "is_dealer": True, "vendor_id": "V1"}


def _db(monkeypatch, enforced=True, balance=50000):
    db = AsyncMongoMockClient()["test"]
    for mod in (cm, dl, W, PAY, S):
        monkeypatch.setattr(mod, "db", db)

    async def seed():
        await db.vendors.insert_one({"id": "V1", "name": "City Motors", "active": True})
        await db.plans.insert_one({"id": "P99", "code": "basic", "name": "Basic", "price_cents": 9900, "validity_days": 365, "active": True})
        await db.tag_plans.insert_many([
            {"id": "TB", "tag_type": "bag", "name": "Bag tag", "price_cents": 4900, "validity_days": 365, "active": True},
            {"id": "TK", "tag_type": "kid", "name": "Child tag", "price_cents": 9900, "validity_days": 365, "active": True}])
        await db.service_plans.insert_many([
            {"id": "SF", "name": "Family safety pack", "services": ["family", "zones"], "price_cents": 19900, "validity_days": 365, "active": True},
            {"id": "SX", "name": "Old pack", "services": ["road"], "price_cents": 100, "validity_days": 30, "active": False}])
        await db.app_settings.insert_one({"_id": "money", "wallet_enforced": enforced})
        await db.qr_inventory.insert_many([
            {"id": "I1", "seq": 1, "serial_no": "NS-2612-000001", "qr_id": "Q1", "status": "sold", "sold_vendor_id": "V1", "sold_to_vendor": "City Motors", "sticker_count": 2},
            {"id": "I2", "seq": 2, "serial_no": "NS-2612-000002", "qr_id": "Q2", "status": "sold", "sold_vendor_id": "V1", "sold_to_vendor": "City Motors", "sticker_count": 2}])
        if balance:
            await W.credit("dealer", "V1", balance, "recharge", note="advance")
    asyncio.run(seed())

    async def fake_otp_send(phone):
        return {"channel": "sms", "dev_code": "123456"}

    async def fake_otp_check(phone, code):
        return code == "123456"
    monkeypatch.setattr(cm, "_otp_send", fake_otp_send)
    monkeypatch.setattr(cm, "_otp_check", fake_otp_check)
    return db


def _start(**kw):
    return cm.dealer_assign_start(cm.AssignStartIn(customer_mobile="9811111111", customer_name="Asha Verma", **kw), user=DEALER)


async def _status(fn):
    try:
        await fn
        return 200
    except HTTPException as e:
        return e.status_code


def test_sell_a_tag_sticker_from_the_wallet(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        a = await _start(kind="tag", serial_no="NS-2612-000001", tag_type="bag", item_name="School  bag", plan_id="TB")
        done = await cm.dealer_assign_verify(cm.AssignVerifyIn(assign_id=a["assign_id"], code="123456"), user=DEALER)
        tag = await db.tags.find_one({"id": done["tag_id"]})
        inv = await db.qr_inventory.find_one({"id": "I1"})
        cust = await db.users.find_one({"phone": a["mobile"]})
        again = await _status(_start(kind="tag", serial_no="NS-2612-000001", tag_type="bag", plan_id="TB"))
        mine = await cm.dealer_assignments(user=DEALER)
        return a, done, tag, inv, cust, await W.balance("dealer", "V1"), again, mine

    a, done, tag, inv, cust, bal, again, mine = asyncio.run(go())
    assert a["kind"] == "tag" and a["wallet_after_paise"] == 50000 - 4900
    assert done["kind"] == "tag" and done["vehicle_id"] is None
    assert tag["name"] == "School bag" and tag["tag_type"] == "bag" and tag["qr_id"] == "Q1"
    assert tag["owner_id"] == cust["id"] and tag["plan_name"] == "Bag tag" and tag["vendor_id"] == "V1"
    assert tag["first_scan_left"] == 3                    # its first scans ask "Is this your sticker?"
    assert inv["status"] == "assigned" and inv["product_type"] == "tag" and inv["assigned_to_user_id"] == cust["id"]
    assert cust["name"] == "Asha Verma"
    assert bal == 50000 - 4900 + done["commission_paise"]      # price out of the wallet, commission back in
    assert again != 200                                   # the sticker is used now
    assert [o["kind"] for o in mine["others"]] == ["tag"] and mine["others"][0]["title"] == "School bag"


def test_tag_plan_must_match_what_the_tag_is_for(monkeypatch):
    _db(monkeypatch)

    async def go():
        return [await _status(_start(kind="tag", serial_no="NS-2612-000001", tag_type="bag", plan_id="TK")),
                await _status(_start(kind="tag", serial_no="NS-2612-000001", tag_type="rocket", plan_id="TB")),
                await _status(_start(kind="tag", tag_type="bag", plan_id="TB")),            # no sticker scanned
                await _status(_start(kind="vehicle", serial_no="NS-2612-000001", plan_id="P99"))]   # no vehicle number

    assert asyncio.run(go()) == [422, 422, 404, 422]


def test_sell_a_safety_service_without_a_sticker(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        before = await db.qr_inventory.count_documents({"status": "sold"})
        a = await _start(kind="service", plan_id="SF")
        done = await cm.dealer_assign_verify(cm.AssignVerifyIn(assign_id=a["assign_id"], code="123456"), user=DEALER)
        cust = await db.users.find_one({"phone": a["mobile"]})
        has = [await S.has_service(cust["id"], k) for k in ("family", "zones", "theft")]
        # sold again: the days are added after the current end
        b = await _start(kind="service", plan_id="SF")
        done2 = await cm.dealer_assign_verify(cm.AssignVerifyIn(assign_id=b["assign_id"], code="123456"), user=DEALER)
        done["commission_total"] = done["commission_paise"] + done2["commission_paise"]
        subs = await db.user_services.find({"user_id": cust["id"]}).to_list(10)
        off = await _status(_start(kind="service", plan_id="SX"))
        mine = await cm.dealer_assignments(user=DEALER)
        return before, a, done, has, subs, off, mine, await W.balance("dealer", "V1"), await db.qr_inventory.count_documents({"status": "sold"}), \
            await db.service_orders.count_documents({})

    before, a, done, has, subs, off, mine, bal, after, orders = asyncio.run(go())
    assert a["kind"] == "service" and done["kind"] == "service" and done["qr_id"] is None
    assert has == [True, True, False]
    assert len(subs) == 1 and subs[0]["vendor_id"] == "V1"
    left = (cm._aware(subs[0]["expires_at"]) - cm.now_utc()).days
    assert 728 <= left <= 730
    assert off == 404                                      # a plan that is switched off cannot be sold
    assert bal == 50000 - 2 * 19900 + done["commission_total"] and before == after    # no sticker was used
    assert orders == 0                                     # not counted a second time as online revenue
    assert [o["kind"] for o in mine["others"]] == ["service", "service"]


def test_low_wallet_blocks_and_a_failed_sale_puts_everything_back(monkeypatch):
    db = _db(monkeypatch, balance=5000)

    async def go():
        low = await _status(_start(kind="service", plan_id="SF"))                 # 199 > 50
        a = await _start(kind="tag", serial_no="NS-2612-000002", tag_type="bag", plan_id="TB")

        async def boom(*_a, **_k):
            raise RuntimeError("database went away")
        monkeypatch.setattr(cm, "_activate_plan", boom)
        try:
            await cm.dealer_assign_verify(cm.AssignVerifyIn(assign_id=a["assign_id"], code="123456"), user=DEALER)
            failed = False
        except RuntimeError:
            failed = True
        return low, failed, await W.balance("dealer", "V1"), await db.tags.count_documents({}), \
            await db.qr_inventory.find_one({"id": "I2"}), await db.assign_requests.find_one({"id": a["assign_id"]})

    low, failed, bal, tags, inv, ar = asyncio.run(go())
    assert low == 402 and failed is True
    assert bal == 5000 and tags == 0 and inv["status"] == "sold" and ar["used"] is False


def test_vehicle_sale_still_works_the_old_way(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        # an older app sends no "kind"
        a = await cm.dealer_assign_start(cm.AssignStartIn(serial_no="NS-2612-000001", customer_mobile="9811111111",
                                                          number_plate="hr 26 dk-8337", plan_id="P99"), user=DEALER)
        done = await cm.dealer_assign_verify(cm.AssignVerifyIn(assign_id=a["assign_id"], code="123456"), user=DEALER)
        return done, await db.vehicles.find_one({"id": done["vehicle_id"]}), await db.qr_inventory.find_one({"id": "I1"})

    done, v, inv = asyncio.run(go())
    assert done["kind"] == "vehicle" and v["number_plate"] == "HR26DK8337" and v["plan_name"] == "Basic"
    assert inv["product_type"] == "vehicle" and inv["status"] == "assigned"
    assert v["first_scan_left"] == 3


def test_admin_makes_a_batch_straight_for_a_distributor(monkeypatch):
    db = _db(monkeypatch)
    from app.routers.admin import qr as aq
    from app.schemas import BulkGenerateIn
    monkeypatch.setattr(aq, "db", db)
    admin = {"id": "A1", "is_admin": True}

    async def go():
        made = await aq.admin_qr_bulk_generate(BulkGenerateIn(count=3, product_type="tag", product_subtype="Keys", vendor_id="V1"), admin)
        plain = await aq.admin_qr_bulk_generate(BulkGenerateIn(count=2), admin)
        try:
            await aq.admin_qr_bulk_generate(BulkGenerateIn(count=1, vendor_id="nobody"), admin)
            missing = 200
        except HTTPException as e:
            missing = e.status_code
        mine = [d async for d in db.qr_inventory.find({"batch_id": made["batch_id"]})]
        free = [d async for d in db.qr_inventory.find({"batch_id": plain["batch_id"]})]
        # the distributor can hand one over right away
        a = await _start(kind="tag", serial_no=mine[0]["serial_no"], tag_type="bag", plan_id="TB")
        return made, mine, free, missing, a

    made, mine, free, missing, a = asyncio.run(go())
    assert made["vendor_name"] == "City Motors" and len(mine) == 3
    assert all(d["status"] == "sold" and d["sold_vendor_id"] == "V1" and d["sold_to_vendor"] == "City Motors" for d in mine)
    assert all(d["status"] == "unclaimed" and d["sold_to_vendor"] is None for d in free)
    assert missing == 404 and a["kind"] == "tag"
