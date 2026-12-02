"""The first scans of a new sticker ask "Is this your sticker?" and offer the
app to its owner. The owner's answer ends the question; it also ends after a
few showings. Stickers from before this feature never ask."""
import asyncio

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient

from app.routers import cart as K
from app.routers import commerce as cm
from app.routers import packs as P
from app.routers import scan_public as SP
from app.routers import services as S
from app.routers import tags as T
from app.services import payments as PAY
from app.services import wallet as W
from app.services.first_scan import FIRST_SCAN_TIMES, FirstScanIn

U = {"id": "U1", "name": "Sunil Kumar", "phone_verified": True, "phone": "+919811111111"}
ADDR = cm.AddressIn(name="Sunil Kumar", phone="9811111111", line1="House 12", city="Gurugram", pincode="122003")
first_qr = SP.public_qr_first_scan.__wrapped__
first_tag = T.public_tag_first_scan.__wrapped__


def _db(monkeypatch):
    db = AsyncMongoMockClient()["test"]
    for mod in (cm, K, P, S, W, PAY, SP, T):
        monkeypatch.setattr(mod, "db", db, raising=False)

    async def dry_cfg():
        return {"dry_run": True, "key_id": "", "key_secret": "", "webhook_secret": "", "enabled": True}
    monkeypatch.setattr(cm, "rzp_cfg", dry_cfg)

    async def seed():
        await db.users.insert_one(dict(U, source="direct"))
        await db.plans.insert_one({"id": "PC", "code": "std", "name": "Standard", "price_cents": 49900, "validity_days": 365, "active": True, "applies_to": ["car"]})
        await db.tag_plans.insert_one({"id": "TK", "tag_type": "keys", "name": "Key tag", "price_cents": 4900, "validity_days": 365, "active": True})
        await db.vehicles.insert_many([
            {"id": "V1", "owner_id": "U1", "qr_id": "QV1", "number_plate": "HR26DK8337", "vehicle_type": "car"},
            {"id": "V0", "owner_id": "U1", "qr_id": "QOLD", "number_plate": "HR26AA0001", "vehicle_type": "car"}])
        await db.tags.insert_one({"id": "G1", "owner_id": "U1", "qr_id": "QG1", "name": "Home keys", "tag_type": "keys", "lost_mode": False})
    asyncio.run(seed())
    return db


async def _buy(db):
    made = await K.cart_checkout(K.CartIn(items=[K.CartItemIn(kind="vehicle", id="V1", plan_id="PC"),
                                                 K.CartItemIn(kind="tag", id="G1", plan_id="TK")], address=ADDR), user=U)
    await K.cart_verify(K.CartVerifyIn(cart_id=made["cart_id"]), user=U)


def test_a_sticker_bought_online_asks_on_its_first_scans(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        before = (await SP.public_qr_lookup("QV1")).first_scan
        await _buy(db)
        new = (await SP.public_qr_lookup("QV1")).first_scan, (await T.public_tag_lookup("QG1")).first_scan
        old = (await SP.public_qr_lookup("QOLD")).first_scan
        await first_qr(request=None, qr_id="QV1", payload=FirstScanIn(mine=False))       # someone else scanned first
        still = (await SP.public_qr_lookup("QV1")).first_scan
        await first_qr(request=None, qr_id="QV1", payload=FirstScanIn(mine=True))        # the owner
        done = (await SP.public_qr_lookup("QV1")).first_scan
        for _ in range(FIRST_SCAN_TIMES):                                                # never the owner: it ends by itself
            await first_tag(request=None, qr_id="QG1", payload=FirstScanIn())
        tag_done = (await T.public_tag_lookup("QG1")).first_scan
        await first_tag(request=None, qr_id="QG1", payload=FirstScanIn())                # once more does no harm
        return before, new, old, still, done, tag_done, (await db.tags.find_one({"id": "G1"}))["first_scan_left"]

    before, new, old, still, done, tag_done, left = asyncio.run(go())
    assert before is False and new == (True, True)
    assert old is False                                  # a sticker from before this feature never asks
    assert still is True and done is False
    assert tag_done is False and left == 0


def test_unknown_qr_is_404(monkeypatch):
    _db(monkeypatch)

    async def go():
        try:
            await first_qr(request=None, qr_id="NOPE", payload=FirstScanIn(mine=True))
        except HTTPException as e:
            return e.status_code
    assert asyncio.run(go()) == 404
