"""Buying several QR stickers in one payment, plans that say which vehicle they
are for, the plan starting at payment, and finding a sticker to activate."""
import asyncio
from datetime import timedelta

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient

from app.routers import cart as K
from app.routers import commerce as cm
from app.routers.admin import referrals as rf
from app.services import payments as PAY
from app.services import wallet as W

U = {"id": "U1", "name": "Rajeev Kumar", "phone_verified": True, "phone": "+919811111111"}
SUPER = {"id": "S1", "name": "Owner", "is_admin": True}
ADDR = cm.AddressIn(name="Rajeev Kumar", phone="9811111111", line1="House 12, Sector 45", city="Gurugram", pincode="122003")


def _db(monkeypatch):
    db = AsyncMongoMockClient()["test"]
    for mod in (cm, K, rf, W, PAY):
        monkeypatch.setattr(mod, "db", db)

    async def dry_cfg():
        return {"dry_run": True, "key_id": "", "key_secret": "", "webhook_secret": "", "enabled": True}
    monkeypatch.setattr(cm, "rzp_cfg", dry_cfg)

    async def seed():
        await db.users.insert_one(dict(U, source="direct"))
        await db.vehicles.insert_many([
            {"id": "VC", "owner_id": "U1", "number_plate": "MH12AB1234", "vehicle_type": "car"},
            {"id": "VB", "owner_id": "U1", "number_plate": "DL3SCA5521", "vehicle_type": "bike"},
            {"id": "VX", "owner_id": "U9", "number_plate": "UP16XY0001", "vehicle_type": "car"},
        ])
        await db.tags.insert_many([{"id": "TB", "owner_id": "U1", "name": "Office bag", "tag_type": "bag"},
                                   {"id": "TK", "owner_id": "U1", "name": "Car keys", "tag_type": "keys"}])
        await db.plans.insert_many([
            {"id": "PSTD", "code": "std", "name": "Standard", "price_cents": 49900, "validity_days": 365, "active": True, "applies_to": ["car"]},
            {"id": "PBIKE", "code": "bike", "name": "Bike basic", "price_cents": 9900, "validity_days": 365, "active": True, "applies_to": ["bike"]},
            {"id": "PANY", "code": "any", "name": "Any vehicle", "price_cents": 19900, "validity_days": 365, "active": True},
            {"id": "POFF", "code": "off", "name": "Old plan", "price_cents": 100, "validity_days": 30, "active": False},
        ])
        await db.tag_plans.insert_one({"id": "TBAG", "tag_type": "bag", "name": "Bag 1 year", "price_cents": 9900, "validity_days": 365, "active": True})
        await db.qr_inventory.insert_many([
            {"id": "I1", "serial_no": "NS-2612-000447", "code": "482913", "qr_id": "Q1", "status": "sold", "sold_vendor_id": "V1"},
            {"id": "I2", "serial_no": "NS-2612-000448", "code": "111111", "qr_id": "Q2", "status": "assigned"},
            {"id": "I3", "serial_no": "NS-2612-000449", "code": "222222", "qr_id": "Q3", "status": "blocked"},
            {"id": "I4", "serial_no": "NS-2612-000450", "code": "777777", "qr_id": "Q4", "status": "sold"},
            {"id": "I5", "serial_no": "NS-2612-000451", "code": "777777", "qr_id": "Q5", "status": "in_stock"},
        ])
        await db.vendors.insert_one({"id": "V1", "name": "City Motors", "active": True})
    asyncio.run(seed())
    return db


def _cart(*items, **kw):
    return K.CartIn(items=[K.CartItemIn(kind=k, id=i, plan_id=p) for k, i, p in items], address=ADDR, **kw)


def test_one_payment_for_several_items_and_plans_start_at_payment(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        made = await K.cart_checkout(_cart(("tag", "TB", "TBAG"), ("vehicle", "VC", "PSTD")), user=U)
        paid = await K.cart_verify(K.CartVerifyIn(cart_id=made["cart_id"]), user=U)
        again = await K.cart_verify(K.CartVerifyIn(cart_id=made["cart_id"]), user=U)          # safe to repeat
        mine = await K.my_cart(made["cart_id"], user=U)
        orders = [o async for o in db.qr_orders.find({}).sort("cart_position", 1)]
        return made, paid, again, mine, orders, await db.vehicles.find_one({"id": "VC"}), await db.tags.find_one({"id": "TB"})

    made, paid, again, mine, orders, car, bag = asyncio.run(go())
    assert made["amount_paise"] == 59800 and made["dry_run"] is True and len(made["qr_order_ids"]) == 2
    assert [o["plan_id"] for o in orders] == ["PSTD", "TBAG"]                    # most expensive first
    assert all(o["cart_id"] == made["cart_id"] and o["provider_order_id"] == made["provider_order_id"] for o in orders)
    assert all(o["paid"] and o["status"] == "generating" and o["activated_on"] == "payment" for o in orders)
    assert [x["plan"]["status"] for x in paid["orders"]] == ["active", "active"] and again["ok"]
    assert mine["paid"] is True and mine["amount_paise"] == 59800 and len(mine["orders"]) == 2
    assert [o["plan"]["status"] for o in mine["orders"]] == ["active", "active"]
    for doc in (car, bag):
        left = cm._aware(doc["plan_expires_at"]) - cm.now_utc()
        assert doc["plan_status"] == "active" and timedelta(days=364) < left <= timedelta(days=365)
        assert doc["qr_ordered"] is True


def test_plans_must_fit_the_item(monkeypatch):
    _db(monkeypatch)

    async def attempt(*items, user=U):
        try:
            await K.cart_checkout(_cart(*items), user=user)
        except HTTPException as e:
            return e.status_code, str(e.detail)
        return 200, ""

    async def go():
        return {
            "bike plan on a car": await attempt(("vehicle", "VC", "PBIKE")),
            "plan for any vehicle": await attempt(("vehicle", "VB", "PANY")),
            "bag plan on keys": await attempt(("tag", "TK", "TBAG")),
            "not on sale": await attempt(("vehicle", "VC", "POFF")),
            "someone else's car": await attempt(("vehicle", "VX", "PSTD")),
            "twice": await attempt(("vehicle", "VC", "PSTD"), ("vehicle", "VC", "PSTD")),
            "unverified": await attempt(("vehicle", "VC", "PSTD"), user=dict(U, phone_verified=False)),
        }

    r = asyncio.run(go())
    assert r["bike plan on a car"][0] == 422 and "not for a car" in r["bike plan on a car"][1]
    assert r["plan for any vehicle"][0] == 200
    assert r["bag plan on keys"][0] == 422
    assert r["not on sale"][0] == 409
    assert r["someone else's car"][0] == 404
    assert r["twice"][0] == 422
    assert r["unverified"][0] == 403


def test_wallet_is_used_once_on_the_most_expensive_item(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        await W.credit("customer", "U1", 5000, "referral", note="test")
        made = await K.cart_checkout(_cart(("vehicle", "VB", "PBIKE"), ("vehicle", "VC", "PSTD"), use_wallet=True), user=U)
        orders = [o async for o in db.qr_orders.find({}).sort("cart_position", 1)]
        return made, orders, await W.balance("customer", "U1")

    made, orders, bal = asyncio.run(go())
    assert made["wallet_used_paise"] == 5000 and made["amount_paise"] == 49900 + 9900 - 5000
    assert orders[0]["plan_id"] == "PSTD" and orders[0]["wallet_used_paise"] == 5000 and orders[1]["wallet_used_paise"] == 0
    assert bal == 0


def test_gateway_message_finishes_every_order_of_the_cart(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        made = await K.cart_checkout(_cart(("vehicle", "VC", "PSTD"), ("tag", "TB", "TBAG")), user=U)
        done = await cm._complete_by_gateway_order(made["provider_order_id"], "pay_123")
        return done, [o async for o in db.qr_orders.find({})]

    done, orders = asyncio.run(go())
    assert done is True and all(o["paid"] and o["payment_id"] == "pay_123" for o in orders)


def test_single_order_also_starts_at_payment_and_a_refund_before_delivery_takes_it_back(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        made = await cm.order_create(cm.OrderCreateIn(vehicle_id="VC", plan_id="PSTD", address=ADDR), user=U)
        await cm.order_verify(cm.OrderVerifyIn(qr_order_id=made["qr_order_id"]), user=U)
        after_pay = await db.vehicles.find_one({"id": "VC"})
        await rf.admin_order_mark_refunded(made["qr_order_id"], admin=SUPER)
        return after_pay, await db.vehicles.find_one({"id": "VC"})

    after_pay, after_refund = asyncio.run(go())
    assert after_pay["plan_status"] == "active" and after_pay["plan_name"] == "Standard"
    assert after_refund["plan_status"] == "none" and "plan_expires_at" not in after_refund and after_refund["qr_ordered"] is False


def test_a_running_plan_is_extended_not_restarted(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        later = cm.now_utc() + timedelta(days=100)
        await db.vehicles.update_one({"id": "VC"}, {"$set": {"plan_expires_at": later, "plan_status": "active", "plan_name": "Standard"}})
        made = await K.cart_checkout(_cart(("vehicle", "VC", "PSTD")), user=U)
        await K.cart_verify(K.CartVerifyIn(cart_id=made["cart_id"]), user=U)
        return await db.vehicles.find_one({"id": "VC"})

    car = asyncio.run(go())
    left = cm._aware(car["plan_expires_at"]) - cm.now_utc()
    assert timedelta(days=464) < left <= timedelta(days=465)


def test_find_a_sticker_by_code_serial_or_qr(monkeypatch):
    _db(monkeypatch)

    async def go():
        vals = ["482913", "ns-2612-000447", "https://neksathi.in/claim/NS-2612-000447", "111111", "222222",
                "777777", "999999", "https://neksathi.in/scan/0f3a9c1e-77aa-4b4b", ""]
        return {v: await K.qr_find(value=v, user=U) for v in vals}

    r = asyncio.run(go())
    for v in ("482913", "ns-2612-000447", "https://neksathi.in/claim/NS-2612-000447"):
        assert r[v]["ok"] is True and r[v]["serial_no"] == "NS-2612-000447" and r[v]["shop"] == "City Motors"
    assert r["111111"]["reason"] == "assigned" and r["222222"]["reason"] == "blocked"
    assert r["777777"]["reason"] == "many" and r["999999"]["reason"] == "none"
    assert r["https://neksathi.in/scan/0f3a9c1e-77aa-4b4b"]["reason"] == "item" and r[""]["reason"] == "empty"
