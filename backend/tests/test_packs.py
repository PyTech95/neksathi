"""Packs (combos): the admin puts several plans together at one price; the
customer buys the pack in the basket and pays the pack price."""
import asyncio

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient

from app.routers import cart as K
from app.routers import commerce as cm
from app.routers import packs as P
from app.routers import services as S
from app.services import payments as PAY
from app.services import wallet as W

U = {"id": "U1", "name": "Sunil Kumar", "phone_verified": True, "phone": "+919811111111"}
ADMIN = {"id": "A1", "is_admin": True, "is_super_admin": True}
ADDR = cm.AddressIn(name="Sunil Kumar", phone="9811111111", line1="House 12", city="Gurugram", pincode="122003")


def _db(monkeypatch):
    db = AsyncMongoMockClient()["test"]
    for mod in (cm, K, P, S, W, PAY):
        monkeypatch.setattr(mod, "db", db, raising=False)

    async def dry_cfg():
        return {"dry_run": True, "key_id": "", "key_secret": "", "webhook_secret": "", "enabled": True}
    monkeypatch.setattr(cm, "rzp_cfg", dry_cfg)

    async def seed():
        await db.users.insert_one(dict(U, source="direct"))
        await db.plans.insert_one({"id": "PC", "code": "std", "name": "Standard", "price_cents": 49900, "validity_days": 365, "active": True, "applies_to": ["car"]})
        await db.tag_plans.insert_one({"id": "TK", "tag_type": "keys", "name": "Key tag", "price_cents": 4900, "validity_days": 365, "active": True})
        await db.service_plans.insert_one({"id": "SF", "name": "Family safety pack", "services": ["family", "zones"], "price_cents": 19900, "validity_days": 365, "active": True})
        await db.vehicles.insert_many([{"id": "V1", "owner_id": "U1", "number_plate": "HR26DK8337", "vehicle_type": "car"},
                                       {"id": "V2", "owner_id": "U1", "number_plate": "HR26AA0001", "vehicle_type": "car"}])
        await db.tags.insert_many([{"id": "G1", "owner_id": "U1", "name": "Home keys", "tag_type": "keys"},
                                   {"id": "G2", "owner_id": "U1", "name": "Car keys", "tag_type": "keys"}])
    asyncio.run(seed())
    return db


def _pack(price=59900, **kw):
    return P.PackIn(name="Family pack", description="Car, keys and family safety", price_cents=price, items=[
        P.PackItemIn(kind="vehicle", type="car", plan_id="PC"),
        P.PackItemIn(kind="tag", type="keys", plan_id="TK", qty=2),
        P.PackItemIn(kind="service", plan_id="SF")], **kw)


def _items(pid, *, drop=None, extra=()):
    rows = [("vehicle", "V1", "PC"), ("tag", "G1", "TK"), ("tag", "G2", "TK"), ("service", "SF", "SF")]
    rows = [r for r in rows if r[1] != drop]
    return ([K.CartItemIn(kind=k, id=i, plan_id=p, pack_id=pid) for k, i, p in rows]
            + [K.CartItemIn(kind=k, id=i, plan_id=p) for k, i, p in extra])


async def _status(coro):
    try:
        await coro
        return 200
    except HTTPException as e:
        return e.status_code


def test_admin_makes_a_pack_and_customers_see_it(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        made = await P.admin_pack_create(_pack(), ADMIN)
        shown = await P.list_packs()
        bad = [await _status(P.admin_pack_create(P.PackIn(name="x", price_cents=1, items=[P.PackItemIn(kind="tag", type="bag", plan_id="TK")]), ADMIN)),
               await _status(P.admin_pack_create(P.PackIn(name="x", price_cents=1, items=[P.PackItemIn(kind="vehicle", type="bike", plan_id="PC")]), ADMIN)),
               await _status(P.admin_pack_create(P.PackIn(name="x", price_cents=1, items=[P.PackItemIn(kind="service", plan_id="NOPE")]), ADMIN))]
        await db.tag_plans.update_one({"id": "TK"}, {"$set": {"active": False}})      # a plan in the pack goes off sale
        hidden = await P.list_packs()
        adm = await P.admin_packs(ADMIN)
        return made, shown, bad, hidden, adm

    made, shown, bad, hidden, adm = asyncio.run(go())
    assert made["total_cents"] == 49900 + 2 * 4900 + 19900 and made["save_cents"] == made["total_cents"] - 59900
    assert [i["product"] for i in made["items"]] == ["Car QR", "Key tag", "Family safety pack"]
    assert len(shown["items"]) == 1 and shown["items"][0]["name"] == "Family pack"
    assert bad == [422, 422, 422]
    assert hidden["items"] == [] and adm["items"][0]["sellable"] is False and adm["items"][0]["sold"] == 0


def test_buying_a_pack_charges_the_pack_price(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        pack = await P.admin_pack_create(_pack(), ADMIN)
        made = await K.cart_checkout(K.CartIn(items=_items(pack["id"]), address=ADDR), user=U)
        await K.cart_verify(K.CartVerifyIn(cart_id=made["cart_id"]), user=U)
        orders = [o async for o in db.qr_orders.find({"cart_id": made["cart_id"]})]
        svc = [o async for o in db.service_orders.find({"cart_id": made["cart_id"]})]
        adm = await P.admin_packs(ADMIN)
        gone = await P.admin_pack_delete(pack["id"], ADMIN)
        return pack, made, orders, svc, adm, gone, await S.has_service("U1", "family")

    pack, made, orders, svc, adm, gone, family = asyncio.run(go())
    assert made["amount_paise"] == 59900 and made["pack_discount_paise"] == pack["save_cents"]
    assert made["base_amount_paise"] == pack["total_cents"]
    rows = orders + svc
    assert sum(o["amount_paise"] for o in rows) == 59900 and sum(o["pack_discount_paise"] for o in rows) == pack["save_cents"]
    assert all(o["pack_id"] == pack["id"] and o["pack_name"] == "Family pack" and o["paid"] for o in rows)
    assert all(o["amount_paise"] == o["base_amount_paise"] - o["pack_discount_paise"] for o in rows)
    assert family is True and adm["items"][0]["sold"] == 1
    assert gone == {"deleted": False, "switched_off": True}          # it was bought: only switched off


def test_a_pack_with_an_item_missing_is_refused_and_extras_pay_full_price(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        pack = await P.admin_pack_create(_pack(), ADMIN)
        missing = await _status(K.cart_checkout(K.CartIn(items=_items(pack["id"], drop="G2"), address=ADDR), user=U))
        made = await K.cart_checkout(K.CartIn(items=_items(pack["id"], extra=[("vehicle", "V2", "PC")]), address=ADDR), user=U)
        await db.packs.update_one({"id": pack["id"]}, {"$set": {"active": False}})
        off = await _status(K.cart_checkout(K.CartIn(items=_items(pack["id"]), address=ADDR), user=U))
        plain = await K.cart_checkout(K.CartIn(items=[K.CartItemIn(kind="vehicle", id="V1", plan_id="PC")], address=ADDR), user=U)
        return missing, made, off, plain

    missing, made, off, plain = asyncio.run(go())
    assert missing == 422 and off == 409
    assert made["amount_paise"] == 59900 + 49900          # the pack, plus one more car at its normal price
    assert plain["amount_paise"] == 49900 and plain["pack_discount_paise"] == 0


def test_quote_can_be_asked_on_the_price_left_after_the_pack(monkeypatch):
    _db(monkeypatch)

    async def go():
        full = await cm.checkout_quote(product_type="vehicle", plan_id="PC", user=U)
        part = await cm.checkout_quote(product_type="vehicle", plan_id="PC", price_paise=30000, user=U)
        over = await cm.checkout_quote(product_type="vehicle", plan_id="PC", price_paise=99999999, user=U)
        return full, part, over

    full, part, over = asyncio.run(go())
    assert full["plan_price_paise"] == 49900 and part["plan_price_paise"] == 30000 and over["plan_price_paise"] == 49900
