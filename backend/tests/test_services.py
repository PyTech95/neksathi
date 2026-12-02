"""Safety services sold on their own or as a bundle: admin plans, buying them
in the basket (no address needed), who gets which service, gates, refunds."""
import asyncio
from datetime import timedelta

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient

from app.routers import cart as K
from app.routers import commerce as cm
from app.routers import devices as dv
from app.routers import family as fm
from app.routers import safezones as sz
from app.routers import services as S
from app.routers.admin import system as sysm
from app.schemas import DeviceIn, FamilyCreateIn, SafeZoneIn
from app.services import payments as PAY
from app.services import wallet as W

U = {"id": "U1", "name": "Sunil Kumar", "phone_verified": True, "phone": "+919811111111"}
ADMIN = {"id": "A1", "is_admin": True, "is_super_admin": True}
ADDR = cm.AddressIn(name="Sunil Kumar", phone="9811111111", line1="House 12", city="Gurugram", pincode="122003")


def _db(monkeypatch):
    db = AsyncMongoMockClient()["test"]
    for mod in (cm, K, S, W, PAY, fm, sz, dv, sysm):
        monkeypatch.setattr(mod, "db", db, raising=False)

    async def dry_cfg():
        return {"dry_run": True, "key_id": "", "key_secret": "", "webhook_secret": "", "enabled": True}
    monkeypatch.setattr(cm, "rzp_cfg", dry_cfg)

    async def seed():
        await db.users.insert_one(dict(U, source="direct"))
        await db.vehicles.insert_one({"id": "VC", "owner_id": "U1", "number_plate": "MH12AB1234", "vehicle_type": "car"})
        await db.plans.insert_one({"id": "PSTD", "code": "std", "name": "Standard", "price_cents": 49900, "validity_days": 365, "active": True})
    asyncio.run(seed())
    return db


async def _plans():
    theft = await S.admin_service_plan_create(S.ServicePlanIn(name="Phone theft protection", services=["theft"], price_cents=9900), ADMIN)
    bundle = await S.admin_service_plan_create(S.ServicePlanIn(name="All safety", services=["theft", "family", "zones", "sos_plus", "road", "theft"],
                                                               price_cents=29900, popular=True, features=["Everything", " "]), ADMIN)
    return theft, bundle


def _cart(*items, **kw):
    return K.CartIn(items=[K.CartItemIn(kind=k, id=i, plan_id=p) for k, i, p in items], **kw)


def test_admin_makes_single_and_bundle_plans(monkeypatch):
    _db(monkeypatch)

    async def go():
        theft, bundle = await _plans()
        listed = await S.list_service_plans()
        await S.admin_service_plan_update(theft["id"], S.ServicePlanIn(name="Theft", services=["theft"], price_cents=9900, active=False), ADMIN)
        after = await S.list_service_plans()
        return theft, bundle, listed, after

    theft, bundle, listed, after = asyncio.run(go())
    assert bundle["services"] == ["theft", "family", "zones", "sos_plus", "road"] and bundle["features"] == ["Everything"]
    assert [p["name"] for p in listed["items"]] == ["Phone theft protection", "All safety"]
    assert [p["name"] for p in after["items"]] == ["All safety"]          # switched off = not on sale
    assert set(listed["services"]) == {"theft", "family", "zones", "sos_plus", "road"}
    with pytest.raises(Exception):
        S.ServicePlanIn(name="Nothing", services=[], price_cents=100)


def test_buy_a_service_alone_without_address_and_it_unlocks(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        theft, _ = await _plans()
        before = await S.has_service("U1", "theft")
        made = await K.cart_checkout(_cart(("service", theft["id"], theft["id"])), user=U)
        paid = await K.cart_verify(K.CartVerifyIn(cart_id=made["cart_id"]), user=U)
        mine = await S.my_services(user=U)
        cart = await K.my_cart(made["cart_id"], user=U)
        tx = await cm.my_transactions(user=U)
        return before, made, paid, mine, cart, tx, await db.qr_orders.count_documents({})

    before, made, paid, mine, cart, tx, qr_count = asyncio.run(go())
    assert before is False and qr_count == 0
    assert made["amount_paise"] == 9900 and made["service_order_ids"] and made["qr_order_ids"] == []
    assert paid["services"][0]["status"] == "active"
    assert mine["services"]["theft"]["active"] is True and 364 <= mine["services"]["theft"]["days_left"] <= 365
    assert mine["services"]["family"]["active"] is False
    assert cart["paid"] is True and cart["services"][0]["plan_name"] == "Phone theft protection"
    assert any(t["kind"] == "service" and t["status"] == "successful" for t in tx["items"])


def test_sticker_and_service_in_one_payment_and_address_rule(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        _, bundle = await _plans()
        try:
            await K.cart_checkout(_cart(("vehicle", "VC", "PSTD"), ("service", bundle["id"], bundle["id"])), user=U)
            no_addr = None
        except HTTPException as e:
            no_addr = e.status_code
        made = await K.cart_checkout(_cart(("vehicle", "VC", "PSTD"), ("service", bundle["id"], bundle["id"]), address=ADDR), user=U)
        done = await cm._complete_by_gateway_order(made["provider_order_id"], "pay_9")     # the webhook path
        return no_addr, made, done, await db.qr_orders.find_one({}), await db.service_orders.find_one({})

    no_addr, made, done, qo, so = asyncio.run(go())
    assert no_addr == 422
    assert made["amount_paise"] == 49900 + 29900
    assert done is True and qo["paid"] and so["paid"] and so["payment_id"] == "pay_9"
    assert qo["provider_order_id"] == so["provider_order_id"]


def test_buying_again_adds_days_after_the_current_end(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        theft, _ = await _plans()
        for _ in range(2):
            made = await K.cart_checkout(_cart(("service", theft["id"], theft["id"])), user=U)
            await K.cart_verify(K.CartVerifyIn(cart_id=made["cart_id"]), user=U)
        return await db.user_services.find({"user_id": "U1"}).to_list(10)

    subs = asyncio.run(go())
    assert len(subs) == 1
    left = cm._aware(subs[0]["expires_at"]) - cm.now_utc()
    assert timedelta(days=729) < left <= timedelta(days=730)


def test_vehicle_plans_unlock_services_old_plans_unlock_all(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        exp = cm.now_utc() + timedelta(days=100)
        await db.vehicles.update_one({"id": "VC"}, {"$set": {"plan_id": "PSTD", "plan_expires_at": exp, "plan_name": "Standard"}})
        legacy = await S.active_services("U1")
        await db.plans.update_one({"id": "PSTD"}, {"$set": {"services": ["family"]}})
        limited = await S.active_services("U1")
        await db.plans.update_one({"id": "PSTD"}, {"$set": {"services": []}})
        none = await S.active_services("U1")
        return legacy, limited, none

    legacy, limited, none = asyncio.run(go())
    assert set(legacy) == set(S.SERVICES)            # a plan never given a list keeps everything
    assert set(limited) == {"family"}
    assert none == {}


def test_gates_family_zones_and_new_phone(monkeypatch):
    _db(monkeypatch)

    async def attempt(fn):
        try:
            await fn()
            return 200
        except HTTPException as e:
            return e.status_code

    async def go():
        before = [
            await attempt(lambda: fm.create_family(FamilyCreateIn(name="Kumar family"), user=U)),
            await attempt(lambda: sz.add_safe_zone(SafeZoneIn(name="Home", zone_type="home", latitude=0.0, longitude=0.0, radius_m=300), U)),
            await attempt(lambda: dv.register_device(DeviceIn(name="My phone"), user=U)),
        ]
        _, bundle = await _plans()
        made = await K.cart_checkout(_cart(("service", bundle["id"], bundle["id"])), user=U)
        await K.cart_verify(K.CartVerifyIn(cart_id=made["cart_id"]), user=U)
        after = [
            await attempt(lambda: fm.create_family(FamilyCreateIn(name="Kumar family"), user=U)),
            await attempt(lambda: sz.add_safe_zone(SafeZoneIn(name="Home", zone_type="home", latitude=0.0, longitude=0.0, radius_m=300), U)),
            await attempt(lambda: dv.register_device(DeviceIn(name="My phone"), user=U)),
        ]
        return before, after

    before, after = asyncio.run(go())
    assert before == [403, 403, 403]
    assert after == [200, 200, 200]


def test_refund_takes_the_days_back(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        theft, _ = await _plans()
        made = await K.cart_checkout(_cart(("service", theft["id"], theft["id"])), user=U)
        await K.cart_verify(K.CartVerifyIn(cart_id=made["cart_id"]), user=U)
        await S.admin_service_order_refund(made["service_order_ids"][0], admin=ADMIN)
        sales = await S.admin_service_orders(_=ADMIN)
        return await S.has_service("U1", "theft"), sales

    has, sales = asyncio.run(go())
    assert has is False and sales["items"][0]["refunded"] is True


def test_admin_ticks_services_on_vehicle_and_tag_plans(monkeypatch):
    db = _db(monkeypatch)
    from app.routers.admin import content as ct
    from app.schemas.billing import PlanIn
    monkeypatch.setattr(ct, "db", db, raising=False)

    async def go():
        made = await ct.admin_create_plan(PlanIn(code="fam", name="Family car", price_cents=59900, services=["family", "zones"]), ADMIN)
        # an older admin page that does not send "services" keeps them
        await ct.admin_update_plan(made.id, PlanIn(code="fam", name="Family car plus", price_cents=59900), ADMIN)
        kept = await db.plans.find_one({"id": made.id})
        await ct.admin_update_plan(made.id, PlanIn(code="fam", name="Family car plus", price_cents=59900, services=[]), ADMIN)
        emptied = await db.plans.find_one({"id": made.id})
        tag = await cm.admin_tag_plan_create(cm.TagPlanIn(tag_type="kid", name="Kid", price_cents=9900, services=["family"]), ADMIN)
        await cm.admin_tag_plan_update(tag["id"], cm.TagPlanIn(tag_type="kid", name="Kid tag", price_cents=9900), ADMIN)
        tag_kept = await db.tag_plans.find_one({"id": tag["id"]})
        legacy = await cm.admin_tag_plan_create(cm.TagPlanIn(tag_type="bag", name="Bag", price_cents=4900), ADMIN)
        return made, kept, emptied, tag, tag_kept, legacy

    made, kept, emptied, tag, tag_kept, legacy = asyncio.run(go())
    assert made.services == ["family", "zones"] and kept["services"] == ["family", "zones"] and kept["name"] == "Family car plus"
    assert emptied["services"] == []
    assert tag["services"] == ["family"] and tag_kept["services"] == ["family"]
    assert legacy.get("services") is None            # not sent = every service, as before
