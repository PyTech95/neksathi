"""A vehicle plan can send several stickers for one vehicle (front, back,
dashboard). The number set on the plan reaches the order, so the print team
knows how many copies to print."""
import asyncio

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient
from pydantic import ValidationError

from app.routers import cart as K
from app.routers import commerce as cm
from app.routers import packs as P
from app.routers import services as S
from app.routers.admin import content as AC
from app.schemas.billing import PlanIn
from app.services import payments as PAY
from app.services import wallet as W

U = {"id": "U1", "name": "Sunil Kumar", "phone_verified": True, "phone": "+919811111111"}
ADMIN = {"id": "A1", "is_admin": True, "is_super_admin": True}
ADDR = cm.AddressIn(name="Sunil Kumar", phone="9811111111", line1="House 12", city="Gurugram", pincode="122003")


def _db(monkeypatch):
    db = AsyncMongoMockClient()["test"]
    for mod in (cm, K, P, S, W, PAY, AC):
        monkeypatch.setattr(mod, "db", db, raising=False)

    async def dry_cfg():
        return {"dry_run": True, "key_id": "", "key_secret": "", "webhook_secret": "", "enabled": True}
    monkeypatch.setattr(cm, "rzp_cfg", dry_cfg)

    async def seed():
        await db.users.insert_one(dict(U, source="direct"))
        await db.vehicles.insert_many([{"id": "V1", "owner_id": "U1", "number_plate": "HR26DK8337", "vehicle_type": "car"},
                                       {"id": "V2", "owner_id": "U1", "number_plate": "HR26AA0001", "vehicle_type": "car"}])
    asyncio.run(seed())
    return db


def _plan(code, **kw):
    return PlanIn(code=code, name=f"Car {code}", price_cents=59900, validity_days=365, applies_to=["car"], **kw)


def test_plan_sticker_count_reaches_the_order(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        three = await AC.admin_create_plan(_plan("three", sticker_count=3), ADMIN)
        one = await AC.admin_create_plan(_plan("one"), ADMIN)
        made = await K.cart_checkout(K.CartIn(items=[
            K.CartItemIn(kind="vehicle", id="V1", plan_id=three.id),
            K.CartItemIn(kind="vehicle", id="V2", plan_id=one.id)], address=ADDR), user=U)
        orders = {o["vehicle_id"]: o async for o in db.qr_orders.find({"cart_id": made["cart_id"]})}
        return three, one, orders

    three, one, orders = asyncio.run(go())
    assert three.sticker_count == 3 and one.sticker_count == 1          # one sticker unless the admin says more
    assert orders["V1"]["sticker_count"] == 3 and orders["V2"]["sticker_count"] == 1
    assert cm._order_out(orders["V1"])["sticker_count"] == 3
    assert cm._order_out({**orders["V2"], "sticker_count": None})["sticker_count"] == 1     # orders made before this


def test_sticker_count_is_between_1_and_5():
    for bad in (0, 6):
        with pytest.raises(ValidationError):
            _plan("x", sticker_count=bad)


def test_a_plan_code_cannot_be_changed_to_one_in_use(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        a = await AC.admin_create_plan(_plan("gold"), ADMIN)
        b = await AC.admin_create_plan(_plan("silver"), ADMIN)
        try:
            await AC.admin_update_plan(b.id, _plan("gold"), ADMIN)
            clash = 200
        except HTTPException as e:
            clash = e.status_code
        same = await AC.admin_update_plan(b.id, _plan("silver", sticker_count=2), ADMIN)     # its own code is fine
        return clash, same

    clash, same = asyncio.run(go())
    assert clash == 409 and same.code == "silver" and same.sticker_count == 2
