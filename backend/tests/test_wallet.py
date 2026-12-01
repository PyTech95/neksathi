"""Customer wallet (rupees): balance and history, paying with wallet balance,
and old "Nek Coins" converted to rupees."""
import asyncio

from mongomock_motor import AsyncMongoMockClient

from app import startup
from app.routers import commerce as cm
from app.services import payments as PAY
from app.services import wallet as W

U = {"id": "U1", "name": "Sunil Kumar", "phone_verified": True}
ADDR = cm.AddressIn(name="Sunil Kumar", phone="9812345678", line1="12 MG Road", city="Gurugram", pincode="122001")


def _db(monkeypatch):
    db = AsyncMongoMockClient()["test"]
    for mod in (cm, W, startup, PAY):
        monkeypatch.setattr(mod, "db", db)

    async def dry_cfg():
        return {"dry_run": True, "key_id": "", "key_secret": "", "webhook_secret": "", "enabled": True}
    monkeypatch.setattr(cm, "rzp_cfg", dry_cfg)

    async def seed():
        await db.users.insert_one(dict(U))
        await db.vehicles.insert_one({"id": "VH1", "owner_id": "U1", "number_plate": "HR26DK8337"})
        await db.plans.insert_many([{"id": "P99", "code": "car", "name": "Car", "price_cents": 9900, "validity_days": 365},
                                    {"id": "P999", "code": "family", "name": "Family", "price_cents": 99900, "validity_days": 365}])
    asyncio.run(seed())
    return db


def test_wallet_shows_rupees_and_keeps_old_keys(monkeypatch):
    _db(monkeypatch)

    async def run():
        await W.credit("customer", "U1", 4990, "referral", note="Reward for referring Anita")
        return await cm.my_wallet(user=U, skip=0, limit=20), await cm.my_tokens(user=U)

    res, tok = asyncio.run(run())
    assert res["balance_paise"] == 4990 and res["balance_rupees"] == 49.9
    assert res["total"] == 1 and res["entries"][0]["type"] == "referral" and res["entries"][0]["amount_paise"] == 4990
    # an older app build must not crash: the old names are still there, tokens are zero
    assert res["tokens"] == 0 and res["value_rupees"] == 49.9 and res["tokens_per_rupee"] == 10
    assert res["history"][0]["reason"] == "referral"
    assert tok["tokens"] == 0 and tok["balance_paise"] == 4990


def test_wallet_history_newest_first_and_paginates(monkeypatch):
    db = _db(monkeypatch)

    async def run():
        for i in range(25):
            await W.credit("customer", "U1", 100 + i, "adjustment", note=f"entry {i}")
        await W.credit("customer", "U2", 9999, "adjustment", note="someone else")     # must not leak in
        return await cm.my_wallet(user=U, skip=0, limit=20), await cm.my_wallet(user=U, skip=20, limit=20)

    p1, p2 = asyncio.run(run())
    assert p1["total"] == 25 and p1["count"] == 20 and p2["count"] == 5
    assert p1["entries"][0]["note"] == "entry 24" and p2["entries"][-1]["note"] == "entry 0"
    assert all(e["type"] == "adjustment" for e in p1["entries"])


def test_pay_part_of_a_plan_from_the_wallet(monkeypatch):
    db = _db(monkeypatch)

    async def run():
        await W.credit("customer", "U1", 4990, "referral", note="reward")
        quote = await cm.checkout_quote(product_type="vehicle", plan_id="P99", vehicle_id="VH1", user=U)
        first = await cm.order_create(cm.OrderCreateIn(vehicle_id="VH1", plan_id="P99", address=ADDR, use_wallet=True), user=U)
        held = await W.balance("customer", "U1")
        # The customer goes back and starts again: the first checkout is replaced and its money returned.
        second = await cm.order_create(cm.OrderCreateIn(vehicle_id="VH1", plan_id="P99", address=ADDR, use_tokens=50), user=U)
        try:
            await cm.order_verify(cm.OrderVerifyIn(qr_order_id=first["qr_order_id"]), user=U)
            old = None
        except Exception as e:
            old = getattr(e, "status_code", None)
        await cm.order_verify(cm.OrderVerifyIn(qr_order_id=second["qr_order_id"]), user=U)
        led = await W.ledger("customer", "U1")
        return quote, first, held, second, old, await W.balance("customer", "U1"), [e["type"] for e in led["items"]]

    quote, first, held, second, old, bal, types = asyncio.run(run())
    assert quote["wallet_usable_paise"] == 4990 and quote["pay_with_wallet_paise"] == 4910
    assert first["amount_paise"] == 4910 and first["wallet_used_paise"] == 4990 and held == 0
    assert second["amount_paise"] == 4910          # an older app sending use_tokens also uses the wallet
    assert old == 409 and bal == 0
    assert types[:2] == ["plan_activation", "online_payment"]       # every online payment has a wallet entry
    assert types.count("wallet_payment") == 2 and types.count("reversal") == 1


def test_plan_fully_paid_from_wallet_needs_no_gateway(monkeypatch):
    db = _db(monkeypatch)

    async def run():
        await W.credit("customer", "U1", 20000, "refund", note="earlier refund")
        made = await cm.order_create(cm.OrderCreateIn(vehicle_id="VH1", plan_id="P99", address=ADDR, use_wallet=True), user=U)
        order = await db.qr_orders.find_one({"id": made["qr_order_id"]})
        res = await cm.order_verify(cm.OrderVerifyIn(qr_order_id=made["qr_order_id"]), user=U)
        return made, order, res, await W.balance("customer", "U1")

    made, order, res, bal = asyncio.run(run())
    assert made["amount_paise"] == 0 and order["provider"] == "free" and res["ok"]
    assert bal == 20000 - 9900


def test_abandoned_checkout_gives_the_wallet_money_back(monkeypatch):
    db = _db(monkeypatch)

    async def run():
        from datetime import timedelta
        from app.utils import now_utc
        await W.credit("customer", "U1", 5000, "refund", note="x")
        made = await cm.order_create(cm.OrderCreateIn(vehicle_id="VH1", plan_id="P99", address=ADDR, use_wallet=True), user=U)
        fresh = (await cm.my_wallet(user=U))["balance_paise"]                    # still held: checkout is recent
        await db.qr_orders.update_one({"id": made["qr_order_id"]}, {"$set": {"created_at": now_utc() - timedelta(minutes=45)}})
        return fresh, (await cm.my_wallet(user=U))["balance_paise"]

    fresh, later = asyncio.run(run())
    assert fresh == 0 and later == 5000


def test_old_nek_coins_become_rupees_once(monkeypatch):
    db = _db(monkeypatch)

    async def run():
        await db.users.insert_one({"id": "U9", "name": "Old User", "tokens": 150})
        await startup._migrate_money()
        await startup._migrate_money()                       # every restart runs it again: nothing more happens
        led = await W.ledger("customer", "U9")
        return await W.balance("customer", "U9"), led, await db.users.find_one({"id": "U9"})

    bal, led, u = asyncio.run(run())
    assert bal == 1500                                       # 150 coins at 10 per rupee = Rs 15
    assert led["total"] == 1 and led["items"][0]["type"] == "token_conversion"
    assert u["tokens"] == 0 and u["tokens_converted"] == 150 and u["source"] == "direct"
