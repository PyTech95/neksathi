"""Promo codes at checkout: a free (100 percent) code asks for no payment, a
percent code comes off every item of a cart, a "many" code can be used again
by the same customer, and the rules that stay."""
import asyncio

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient

from app.routers import cart as K
from app.routers import commerce as cm
from app.routers.admin import system as sy
from app.services import payments as PAY
from app.services import wallet as W

U = {"id": "U1", "name": "Rajeev Kumar", "phone_verified": True, "phone": "+919811111111"}
SUPER = {"id": "S1", "name": "Owner", "is_admin": True}
ADDR = cm.AddressIn(name="Rajeev Kumar", phone="9811111111", line1="House 12, Sector 45", city="Gurugram", pincode="122003")


@pytest.fixture
def db(monkeypatch):
    d = AsyncMongoMockClient()["test"]
    for mod in (cm, K, sy, W, PAY):
        monkeypatch.setattr(mod, "db", d)

    async def dry_cfg():
        return {"dry_run": True, "key_id": "", "key_secret": "", "webhook_secret": "", "enabled": True}
    monkeypatch.setattr(cm, "rzp_cfg", dry_cfg)

    async def seed():
        await d.users.insert_one(dict(U, source="direct"))
        await d.vehicles.insert_many([{"id": "VC", "owner_id": "U1", "number_plate": "MH12AB1234", "vehicle_type": "car"},
                                      {"id": "VB", "owner_id": "U1", "number_plate": "DL3SCA5521", "vehicle_type": "bike"}])
        await d.tags.insert_one({"id": "TB", "owner_id": "U1", "name": "Office bag", "tag_type": "bag"})
        await d.plans.insert_many([
            {"id": "PCAR", "code": "car", "name": "Car 1 year", "price_cents": 49900, "validity_days": 365, "active": True, "applies_to": ["car"]},
            {"id": "PBIKE", "code": "bike", "name": "Bike 1 year", "price_cents": 9900, "validity_days": 365, "active": True, "applies_to": ["bike"]}])
        await d.tag_plans.insert_one({"id": "TBAG", "tag_type": "bag", "name": "Bag 1 year", "price_cents": 9900, "validity_days": 365, "active": True})
    asyncio.run(seed())
    return d


def _cart(*items, **kw):
    return K.CartIn(items=[K.CartItemIn(kind=k, id=i, plan_id=p) for k, i, p in items], address=ADDR, **kw)


def _coupon(**k):
    return sy.CouponIn(**{"code": "FREE100", "kind": "percent", "value": 100, "per_customer": "many", **k})


def test_a_free_code_asks_for_no_payment_and_the_plans_start(db):
    async def go():
        made_c = await sy.admin_coupon_create(_coupon(), SUPER)
        q = await cm.checkout_quote(product_type="vehicle", plan_id="PCAR", vehicle_id="VC", coupon="free100", kind="new", user=U)
        made = await K.cart_checkout(_cart(("vehicle", "VC", "PCAR"), ("vehicle", "VB", "PBIKE"), ("tag", "TB", "TBAG"), coupon_code="FREE100"), user=U)
        paid = await K.cart_verify(K.CartVerifyIn(cart_id=made["cart_id"]), user=U)
        orders = await db.qr_orders.find({"cart_id": made["cart_id"]}).to_list(10)
        car = await db.vehicles.find_one({"id": "VC"})
        listed = (await sy.admin_coupons(SUPER))["items"][0]
        return made_c, q, made, paid, orders, car, listed
    made_c, q, made, paid, orders, car, listed = asyncio.run(go())
    assert made_c["free"] is True and made_c["per_customer"] == "many"
    assert q["coupon_discount_paise"] == 49900 and q["pay_paise"] == 0 and q["coupon_percent"] == 100 and q["coupon_error"] is None
    assert made["amount_paise"] == 0 and made["dry_run"] is True and made["provider_order_id"].startswith("free_")
    assert len(orders) == 3 and all(o["paid"] and o["amount_paise"] == 0 and o["coupon_code"] == "FREE100" for o in orders)
    assert car.get("plan_expires_at") is not None and paid
    # three items in one cart count as ONE use; the money given is the whole cart
    assert listed["used"] == 1 and listed["given_paise"] == 49900 + 9900 + 9900


def test_a_percent_code_comes_off_every_item_of_the_cart(db):
    async def go():
        await sy.admin_coupon_create(_coupon(code="HALF50", value=50, per_customer="once"), SUPER)
        q = await cm.checkout_quote(product_type="vehicle", plan_id="PCAR", vehicle_id="VC", coupon="HALF50", kind="new", user=U)
        made = await K.cart_checkout(_cart(("vehicle", "VC", "PCAR"), ("vehicle", "VB", "PBIKE"), coupon_code="HALF50"), user=U)
        rows = {o["vehicle_id"]: o async for o in db.qr_orders.find({"cart_id": made["cart_id"]})}
        return q, made, rows
    q, made, rows = asyncio.run(go())
    assert q["coupon_percent"] == 50 and q["coupon_discount_paise"] == 24950
    assert rows["VC"]["amount_paise"] == 24950 and rows["VB"]["amount_paise"] == 4950
    assert made["amount_paise"] == 24950 + 4950 and made["dry_run"] is True      # test gateway; a real one is asked for this amount


def test_flat_and_capped_codes_stay_on_the_most_expensive_item(db):
    async def go():
        await sy.admin_coupon_create(_coupon(code="FLAT100", kind="flat", value=100, per_customer="once"), SUPER)
        await sy.admin_coupon_create(_coupon(code="CAP50", value=50, max_discount_rupees=100, per_customer="once"), SUPER)
        out = []
        for code in ("FLAT100", "CAP50"):
            made = await K.cart_checkout(_cart(("vehicle", "VC", "PCAR"), ("vehicle", "VB", "PBIKE"), coupon_code=code), user=U)
            q = await cm.checkout_quote(product_type="vehicle", plan_id="PCAR", vehicle_id="VC", coupon=code, kind="new", user=U)
            out.append((made["amount_paise"], q["coupon_percent"]))
        return out
    out = asyncio.run(go())
    assert out == [(49900 - 10000 + 9900, None), (49900 - 10000 + 9900, None)]


def test_once_and_many_and_a_free_renewal(db):
    async def go():
        await sy.admin_coupon_create(_coupon(), SUPER)                                   # FREE100, many
        await sy.admin_coupon_create(_coupon(code="ONCE10", value=10, per_customer="once"), SUPER)
        seen = []
        for code in ("FREE100", "FREE100", "ONCE10", "ONCE10"):
            try:
                made = await K.cart_checkout(_cart(("vehicle", "VC", "PCAR"), coupon_code=code), user=U)
                await K.cart_verify(K.CartVerifyIn(cart_id=made["cart_id"]), user=U)
                seen.append(made["amount_paise"])
            except HTTPException as e:
                seen.append(e.detail)
        r = await cm.recharge_create(cm.RechargeCreateIn(product_type="vehicle", vehicle_id="VB", plan_id="PBIKE", coupon_code="FREE100"), U)
        return seen, r
    seen, r = asyncio.run(go())
    assert seen == [0, 0, 49900 - 4990, "You have already used this coupon."]
    assert r["amount_paise"] == 0 and r["provider_order_id"].startswith("free_")


def test_a_free_code_works_with_the_referral_discount_and_the_limits_hold(db):
    async def go():
        c = await sy.admin_coupon_create(_coupon(), SUPER)
        free = await sy.coupon_discount(U, "FREE100", 49900, kind="new", referral_discount=4990)
        bad = []
        for kw in ({"code": "TOOMUCH", "value": 101}, {"code": "ZERO", "value": 0}):
            try:
                await sy.admin_coupon_create(_coupon(**kw), SUPER)
                bad.append("made")
            except HTTPException as e:
                bad.append(e.status_code)
            except ValueError:
                bad.append(422)
        return c, free, bad
    c, free, bad = asyncio.run(go())
    assert free[0] == 49900 - 4990 and free[1]["id"] == c["id"]        # covers exactly what is left to pay
    assert bad == [400, 422]
