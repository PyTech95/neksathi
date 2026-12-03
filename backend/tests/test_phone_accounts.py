"""One mobile number, one account: a distributor sale and the OTP login must
land in the same account, however the number is spelled. Pairs of accounts
made by the older code are joined at login."""
import asyncio

import pytest
from mongomock_motor import AsyncMongoMockClient

from app.routers import auth as A
from app.routers import commerce as cm
from app.routers import services as S
from app.schemas import OtpRequestIn, OtpVerifyIn
from app.services import otp as O
from app.services import payments as PAY
from app.services import phone_accounts as PA
from app.services import wallet as W

DEALER = {"id": "DU1", "name": "Dealer One", "is_dealer": True, "vendor_id": "V1"}
otp_request = A.otp_request.__wrapped__
otp_verify = A.otp_verify.__wrapped__


def _db(monkeypatch):
    db = AsyncMongoMockClient()["test"]
    for mod in (cm, W, PAY, S, A, O):
        monkeypatch.setattr(mod, "db", db, raising=False)

    async def seed():
        await db.vendors.insert_one({"id": "V1", "name": "City Motors", "active": True})
        await db.plans.insert_one({"id": "P99", "code": "basic", "name": "Basic", "price_cents": 9900, "validity_days": 365, "active": True})
        await db.app_settings.insert_one({"_id": "money", "wallet_enforced": True})
        await db.qr_inventory.insert_many([
            {"id": f"I{i}", "seq": i, "serial_no": f"NS-2612-00000{i}", "qr_id": f"Q{i}", "status": "sold", "sold_vendor_id": "V1", "sold_to_vendor": "City Motors", "sticker_count": 2}
            for i in (1, 2)])
        await W.credit("dealer", "V1", 50000, "recharge", note="advance")
    asyncio.run(seed())

    async def fake_otp_send(phone):
        return {"channel": "sms", "dev_code": "123456"}

    async def fake_otp_check(phone, code):
        return code == "123456"
    monkeypatch.setattr(cm, "_otp_send", fake_otp_send)
    monkeypatch.setattr(cm, "_otp_check", fake_otp_check)
    return db


async def _login(phone):
    q = await otp_request(request=None, payload=OtpRequestIn(phone=phone))
    return await otp_verify(request=None, payload=OtpVerifyIn(phone=phone, code=q["dev_code"]))


async def _sell(serial, mobile, plate):
    a = await cm.dealer_assign_start(cm.AssignStartIn(serial_no=serial, customer_mobile=mobile, customer_name="Sunil Kumar",
                                                      number_plate=plate, plan_id="P99"), user=DEALER)
    return await cm.dealer_assign_verify(cm.AssignVerifyIn(assign_id=a["assign_id"], code="123456"), user=DEALER)


def test_bought_from_a_distributor_then_login_is_the_same_account(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        sale = await _sell("NS-2612-000001", "9811111111", "HR26DK8337")
        tok = await _login("+91 98111 11111")
        mine = [v["number_plate"] async for v in db.vehicles.find({"owner_id": tok.user.id})]
        return sale, tok, mine, await db.users.count_documents({})

    sale, tok, mine, users = asyncio.run(go())
    assert tok.user.id == sale["customer_id"] and tok.is_new is False
    assert tok.user.name == "Sunil Kumar" and tok.user.phone_verified is True
    assert mine == ["HR26DK8337"] and users == 1


def test_an_app_user_who_buys_from_a_distributor_keeps_one_account(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        first = await _login("9811111111")
        sale = await _sell("NS-2612-000001", "9811111111", "HR26DK8337")
        return first, sale, await db.users.count_documents({}), await db.vehicles.find_one({"number_plate": "HR26DK8337"})

    first, sale, users, v = asyncio.run(go())
    assert first.is_new is True and sale["customer_id"] == first.user.id and users == 1
    assert v["owner_id"] == first.user.id


def test_pairs_made_by_the_older_code_are_joined_at_login(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        me = await _login("9811111111")                      # the customer's own account
        # what the older distributor sale left behind: a second account, bare number, no phone_norm
        await db.users.insert_one({"id": "OLD", "email": "9811111111@phone.neksaathi.app", "name": "Sunil Kumar", "phone": "9811111111",
                                   "password_hash": "", "is_admin": False, "auth": "otp", "source": "dealer"})
        await db.vehicles.insert_one({"id": "V9", "owner_id": "OLD", "qr_id": "Q9", "number_plate": "DL8CAF5031", "vehicle_type": "bike"})
        await db.user_services.insert_one({"id": "S9", "user_id": "OLD", "plan_id": "SF"})
        # a different person's account with a password is never touched, even with the same number on it
        await db.users.insert_one({"id": "STAFF", "email": "x@example.com", "name": "Staff", "phone": "+919811111111", "password_hash": "h"})
        await db.vehicles.insert_one({"id": "V8", "owner_id": "STAFF", "qr_id": "Q8", "number_plate": "UP16AA0001", "vehicle_type": "car"})
        again = await _login("9811111111")
        third = await _login("9811111111")
        return (me, again, third, [v["id"] async for v in db.vehicles.find({"owner_id": me.user.id})],
                await db.user_services.find_one({"id": "S9"}), await db.users.find_one({"id": "OLD"}), await db.vehicles.find_one({"id": "V8"}))

    me, again, third, mine, svc, old, staff_v = asyncio.run(go())
    assert again.user.id == me.user.id == third.user.id and again.is_new is False
    assert mine == ["V9"] and svc["user_id"] == me.user.id
    assert again.user.name == "Sunil Kumar"                 # the name the distributor typed replaces "Nek Sathi User"
    assert old["merged_into"] == me.user.id and "phone_norm" not in old
    assert staff_v["owner_id"] == "STAFF"


def test_an_older_distributor_account_alone_is_found_by_the_login(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        await db.users.insert_one({"id": "OLD", "email": "9811111111@phone.neksaathi.app", "name": "Sunil Kumar", "phone": "9811111111",
                                   "password_hash": "", "is_admin": False, "auth": "otp", "source": "dealer"})
        tok = await _login("09811111111")
        return tok, await db.users.find_one({"id": "OLD"}), await db.users.count_documents({})

    tok, old, users = asyncio.run(go())
    assert tok.user.id == "OLD" and tok.is_new is False and users == 1
    assert old["phone_norm"] == "919811111111" and old["phone_verified"] is True


def test_phone_forms():
    norm, forms = PA.phone_forms("+91 98111-11111")
    assert norm == "919811111111" and {"9811111111", "+919811111111", "919811111111", "09811111111"} <= set(forms)
    assert PA.phone_forms("") == ("", [])
