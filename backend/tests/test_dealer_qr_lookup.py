"""A distributor can find a stock sticker by its serial, by the web address in
its QR (camera scan) or by the 6-digit code printed on it."""
import asyncio

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient

from app.routers import commerce as cm
from app.routers import dealer as dl
from app.services import payments as PAY
from app.services import wallet as W
from app.services.stock_qr import read_value

DEALER = {"id": "DU1", "name": "Dealer One", "is_dealer": True, "vendor_id": "V1"}
OTHER = {"id": "DU9", "name": "Dealer Nine", "is_dealer": True, "vendor_id": "V9"}
PLAN = {"id": "P99", "code": "basic", "name": "Basic", "price_cents": 9900, "validity_days": 365, "active": True}


def _db(monkeypatch):
    db = AsyncMongoMockClient()["test"]
    for mod in (cm, dl, W, PAY):
        monkeypatch.setattr(mod, "db", db)

    async def seed():
        await db.vendors.insert_many([{"id": "V1", "name": "City Motors", "active": True},
                                      {"id": "V9", "name": "Far Away Autos", "active": True}])
        await db.plans.insert_one(dict(PLAN))
        await db.app_settings.insert_one({"_id": "money", "wallet_enforced": False})
        await db.qr_inventory.insert_many([
            {"id": "I1", "serial_no": "NS-2612-000447", "code": "482913", "qr_id": "Q1", "status": "sold", "sold_vendor_id": "V1", "sold_to_vendor": "City Motors", "sticker_count": 2},
            {"id": "I2", "serial_no": "NS-2612-000448", "code": "111111", "qr_id": "Q2", "status": "assigned", "sold_vendor_id": "V1", "sold_to_vendor": "City Motors"},
            {"id": "I3", "serial_no": "NS-2612-000449", "code": "222222", "qr_id": "Q3", "status": "blocked", "sold_vendor_id": "V1", "sold_to_vendor": "City Motors"},
            {"id": "I4", "serial_no": "NS-2612-000900", "code": "333333", "qr_id": "Q4", "status": "sold", "sold_vendor_id": "V9", "sold_to_vendor": "Far Away Autos"},
            # same printed code twice in one stock (codes are random, so this can happen)
            {"id": "I5", "serial_no": "NS-2612-000450", "code": "777777", "qr_id": "Q5", "status": "sold", "sold_vendor_id": "V1", "sold_to_vendor": "City Motors"},
            {"id": "I6", "serial_no": "NS-2612-000451", "code": "777777", "qr_id": "Q6", "status": "sold", "sold_vendor_id": "V1", "sold_to_vendor": "City Motors"},
            # same code as I1 but in another stock: I1 (own, unused) must win
            {"id": "I7", "serial_no": "NS-2612-000901", "code": "482913", "qr_id": "Q7", "status": "sold", "sold_vendor_id": "V9", "sold_to_vendor": "Far Away Autos"},
        ])
    asyncio.run(seed())

    async def fake_otp_send(phone):
        return {"channel": "sms", "dev_code": "123456"}
    monkeypatch.setattr(cm, "_otp_send", fake_otp_send)
    return db


def test_read_value_understands_serial_address_and_code():
    assert read_value("https://neksathi.in/claim/NS-2612-000447") == ("serial", "NS-2612-000447")
    assert read_value("/claim/NS-2612-000447?x=1") == ("serial", "NS-2612-000447")
    assert read_value("  NS-2612-000447 ") == ("serial", "NS-2612-000447")
    assert read_value("482 913") == ("code", "482913")
    assert read_value("https://neksathi.in/scan/0f3a9c1e-77aa-4b4b") == ("item", "")
    assert read_value("https://api.neksathi.in/t/abcdef12") == ("item", "")
    assert read_value("") == ("empty", "")


def test_lookup_finds_own_sticker_by_address_serial_lowercase_and_code(monkeypatch):
    _db(monkeypatch)

    async def go():
        return [await dl.dealer_qr_lookup(value=v, user=DEALER) for v in (
            "https://neksathi.in/claim/NS-2612-000447", "NS-2612-000447", "ns-2612-000447", "482913")]

    for r in asyncio.run(go()):
        assert r["ok"] is True and r["serial_no"] == "NS-2612-000447"


def test_lookup_explains_why_a_sticker_cannot_be_used(monkeypatch):
    _db(monkeypatch)

    async def go():
        return {v: await dl.dealer_qr_lookup(value=v, user=DEALER) for v in (
            "NS-2612-000448", "NS-2612-000449", "NS-2612-000900", "NS-0000-999999",
            "https://neksathi.in/scan/0f3a9c1e-77aa-4b4b", "777777", "")}

    r = asyncio.run(go())
    assert r["NS-2612-000448"]["ok"] is False and "already activated" in r["NS-2612-000448"]["message"]
    assert "blocked" in r["NS-2612-000449"]["message"]
    other = r["NS-2612-000900"]
    assert other["ok"] is False and "not in your stock" in other["message"] and other["serial_no"] is None
    assert "not found" in r["NS-0000-999999"]["message"]
    assert "already set up" in r["https://neksathi.in/scan/0f3a9c1e-77aa-4b4b"]["message"]
    assert "More than one sticker" in r["777777"]["message"]
    assert r[""]["ok"] is False


def test_assign_accepts_the_scanned_address_and_the_printed_code(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        a = await cm.dealer_assign_start(cm.AssignStartIn(serial_no="https://neksathi.in/claim/NS-2612-000447",
                                                          customer_mobile="9811111111", number_plate="DL1CAA1111", plan_id="P99"), user=DEALER)
        b = await cm.dealer_assign_start(cm.AssignStartIn(serial_no="482913", customer_mobile="9822222222",
                                                          number_plate="DL1CAA2222", plan_id="P99"), user=DEALER)
        rows = [await db.assign_requests.find_one({"id": x["assign_id"]}) for x in (a, b)]
        return rows

    rows = asyncio.run(go())
    assert [r["serial_no"] for r in rows] == ["NS-2612-000447", "NS-2612-000447"]
    assert all(r["qr_id"] == "Q1" for r in rows)


def test_assign_keeps_the_old_errors(monkeypatch):
    _db(monkeypatch)

    async def start(serial, user=DEALER):
        with pytest.raises(HTTPException) as ei:
            await cm.dealer_assign_start(cm.AssignStartIn(serial_no=serial, customer_mobile="9811111111",
                                                          number_plate="DL1CAA1111", plan_id="P99"), user=user)
        return ei.value.status_code, ei.value.detail

    async def go():
        return [await start("NS-0000-999999"), await start("NS-2612-000448"), await start("NS-2612-000449"),
                await start("NS-2612-000447", user=OTHER)]

    assert asyncio.run(go()) == [(404, "QR serial not found"), (409, "This QR is already activated"),
                                 (409, "This QR is blocked"), (403, "This QR is not in your stock")]
