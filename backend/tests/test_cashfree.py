"""Cashfree as the second payment gateway: active gateway switch, order
creation, server-side confirmation (success / failure / pending), webhook
signature and duplicate webhook, masked secrets, and Razorpay left untouched."""
import asyncio
import base64
import hashlib
import hmac
import json

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient

from app.routers import commerce as cm
from app.routers import wallet as wr
from app.services import payments as PAY
from app.services import wallet as W

U = {"id": "U1", "name": "Sunil Kumar", "phone": "+919812345678", "phone_verified": True}
SUPER = {"id": "S1", "name": "Owner", "is_admin": True}
ADDR = cm.AddressIn(name="Sunil Kumar", phone="9812345678", line1="12 MG Road", city="Gurugram", pincode="122001")
SECRET = "cfsk_test_secret_1234"


class FakeCashfree:
    """Stands in for the Cashfree API."""

    def __init__(self):
        self.status = "ACTIVE"
        self.calls = []
        self.amount = None

    async def __call__(self, method, path, json=None, idem=None):
        self.calls.append((method, path, json))
        if method == "POST" and path == "/orders":
            self.amount = json["order_amount"]
            return 200, {"cf_order_id": "2149460581", "order_id": json["order_id"], "order_status": "ACTIVE",
                         "payment_session_id": "session_abc123"}
        if method == "GET" and path.endswith("/payments"):
            return 200, {"items": [{"cf_payment_id": "5114917039291", "payment_status": "SUCCESS"}]}
        if method == "GET":
            return 200, {"order_status": self.status, "order_amount": self.amount, "cf_order_id": "2149460581"}
        return 404, {}


def _db(monkeypatch, active="cashfree", keys=True):
    db = AsyncMongoMockClient()["test"]
    for mod in (cm, wr, W, PAY):
        monkeypatch.setattr(mod, "db", db)
    for k in ("CASHFREE_APP_ID", "CASHFREE_SECRET_KEY", "CASHFREE_ENV", "RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET"):
        monkeypatch.delenv(k, raising=False)
    fake = FakeCashfree()
    monkeypatch.setattr(PAY, "_cf_request", fake)

    async def seed():
        await db.users.insert_one(dict(U))
        await db.vehicles.insert_one({"id": "VH1", "owner_id": "U1", "number_plate": "HR26DK8337"})
        await db.plans.insert_one({"id": "P999", "code": "family", "name": "Family", "price_cents": 99900, "validity_days": 365})
        await db.app_settings.insert_one({"_id": "payments", "active": active})
        if keys:
            await db.app_settings.insert_one({"_id": "cashfree", "app_id": "TEST1234APPID", "secret_key": SECRET, "env": "sandbox", "enabled": True})
    asyncio.run(seed())
    return db, fake


def _sign(raw: bytes, ts: str = "1746427759733") -> dict:
    mac = hmac.new(SECRET.encode(), ts.encode() + raw, hashlib.sha256).digest()
    return {"x-webhook-timestamp": ts, "x-webhook-signature": base64.b64encode(mac).decode()}


class Req:
    def __init__(self, raw, headers):
        self._raw, self.headers = raw, headers

    async def body(self):
        return self._raw


def _event(order_id, status="SUCCESS", kind="PAYMENT_SUCCESS_WEBHOOK"):
    return json.dumps({"data": {"order": {"order_id": order_id, "order_amount": 999.0},
                                "payment": {"cf_payment_id": "5114917039291", "payment_status": status, "payment_amount": 999.0}},
                       "event_time": "2026-12-01T11:47:29+05:30", "type": kind}).encode()


def test_order_is_created_on_cashfree_and_paid_only_after_the_server_confirms(monkeypatch):
    db, fake = _db(monkeypatch)

    async def go():
        cfg = await cm.payments_config(user=U)
        made = await cm.order_create(cm.OrderCreateIn(vehicle_id="VH1", plan_id="P999", address=ADDR), user=U)
        sent = fake.calls[0][2]
        out = {"cfg": cfg, "made": made, "sent": sent}
        # customer closed the pop-up: Cashfree still says ACTIVE
        try:
            await cm.order_verify(cm.OrderVerifyIn(qr_order_id=made["qr_order_id"]), user=U)
        except HTTPException as e:
            out["pending"] = e.status_code
        fake.status = "EXPIRED"
        try:
            await cm.order_verify(cm.OrderVerifyIn(qr_order_id=made["qr_order_id"]), user=U)
        except HTTPException as e:
            out["failed"] = e.status_code
        out["paid_before"] = (await db.qr_orders.find_one({"id": made["qr_order_id"]}))["paid"]
        fake.status = "PAID"
        out["ok"] = await cm.order_verify(cm.OrderVerifyIn(qr_order_id=made["qr_order_id"]), user=U)
        out["order"] = await db.qr_orders.find_one({"id": made["qr_order_id"]})
        return out

    o = asyncio.run(go())
    assert o["cfg"] == {"provider": "cashfree", "dry_run": False, "key_id": None, "cf_mode": "sandbox"}
    assert o["made"]["provider"] == "cashfree" and o["made"]["payment_session_id"] == "session_abc123"
    assert o["made"]["cf_mode"] == "sandbox" and o["made"]["dry_run"] is False
    assert o["sent"]["order_amount"] == 999.0 and o["sent"]["order_currency"] == "INR"
    assert o["sent"]["customer_details"] == {"customer_id": "U1", "customer_phone": "9812345678", "customer_name": "Sunil Kumar"}
    assert o["sent"]["order_id"] == o["made"]["provider_order_id"] and len(o["sent"]["order_id"]) <= 45
    assert o["pending"] == 409 and o["failed"] == 400 and o["paid_before"] is False
    assert o["ok"]["ok"] and o["order"]["paid"] is True
    assert o["order"]["provider"] == "cashfree" and o["order"]["payment_id"] == "5114917039291"


def test_wrong_amount_from_gateway_is_not_accepted(monkeypatch):
    db, fake = _db(monkeypatch)

    async def go():
        made = await cm.order_create(cm.OrderCreateIn(vehicle_id="VH1", plan_id="P999", address=ADDR), user=U)
        fake.status, fake.amount = "PAID", 1.0            # paid, but not the amount of this order
        try:
            await cm.order_verify(cm.OrderVerifyIn(qr_order_id=made["qr_order_id"]), user=U)
            return None
        except HTTPException as e:
            return e.status_code

    assert asyncio.run(go()) == 400


def test_webhook_signature_and_duplicate_event(monkeypatch):
    db, fake = _db(monkeypatch)

    async def go():
        made = await cm.order_create(cm.OrderCreateIn(vehicle_id="VH1", plan_id="P999", address=ADDR), user=U)
        raw = _event(made["provider_order_id"])
        out = {}
        try:
            await cm.cashfree_webhook(Req(raw, {"x-webhook-timestamp": "1", "x-webhook-signature": "forged"}))
        except HTTPException as e:
            out["forged"] = e.status_code
        out["dropped"] = await cm.cashfree_webhook(Req(_event(made["provider_order_id"], "USER_DROPPED", "PAYMENT_USER_DROPPED_WEBHOOK"),
                                                      _sign(_event(made["provider_order_id"], "USER_DROPPED", "PAYMENT_USER_DROPPED_WEBHOOK"))))
        out["first"] = await cm.cashfree_webhook(Req(raw, _sign(raw)))
        out["again"] = await cm.cashfree_webhook(Req(raw, _sign(raw)))          # Cashfree retries: nothing happens twice
        out["order"] = await db.qr_orders.find_one({"id": made["qr_order_id"]})
        out["entries"] = await db.wallet_ledger.count_documents({"owner_id": "U1", "type": "online_payment"})
        return out

    o = asyncio.run(go())
    assert o["forged"] == 400 and o["dropped"]["completed"] is False
    assert o["first"]["completed"] is True and o["again"]["completed"] is False
    assert o["order"]["paid"] is True and o["order"]["payment_id"] == "5114917039291"
    assert o["entries"] == 1
    assert len([t for t in o["order"]["timeline"] if t["status"] == "paid"]) == 1
    # the alternative "timestamp.body" form from the docs is accepted too
    raw = b'{"x":1}'
    mac = base64.b64encode(hmac.new(SECRET.encode(), b"17." + raw, hashlib.sha256).digest()).decode()
    assert PAY.cashfree_webhook_ok(raw, "17", mac, SECRET) and not PAY.cashfree_webhook_ok(raw, "18", mac, SECRET)


def test_no_keys_means_dry_run_and_takes_no_money(monkeypatch):
    db, fake = _db(monkeypatch, keys=False)

    async def go():
        cfg = await cm.payments_config(user=U)
        made = await cm.order_create(cm.OrderCreateIn(vehicle_id="VH1", plan_id="P999", address=ADDR), user=U)
        return cfg, made, fake.calls

    cfg, made, calls = asyncio.run(go())
    assert cfg["provider"] == "cashfree" and cfg["dry_run"] is True
    assert made["dry_run"] is True and made["provider"] == "dry" and calls == []


def test_admin_saves_keys_masked_and_switches_gateway(monkeypatch):
    db, fake = _db(monkeypatch, active="razorpay", keys=False)

    async def go():
        before = await cm.admin_payments_get(_=SUPER)
        await cm.admin_cashfree_set(cm.CashfreeSettingsIn(app_id=" APP123456 ", secret_key="cfsk_live_abcdef9876", env="production"), _=SUPER)
        await cm.admin_cashfree_set(cm.CashfreeSettingsIn(app_id="APP123456", secret_key="", env="production"), _=SUPER)   # empty keeps the saved secret
        await cm.admin_payments_set_active(cm.ActiveGatewayIn(provider="cashfree"), _=SUPER)
        after = await cm.admin_payments_get(_=SUPER)
        try:
            await cm.admin_payments_set_active(cm.ActiveGatewayIn(provider="paypal"), _=SUPER)
            bad = None
        except HTTPException as e:
            bad = e.status_code
        return before, after, bad

    before, after, bad = asyncio.run(go())
    assert before["active"] == "razorpay" and before["cashfree"]["status"] == "Not configured"
    assert before["razorpay"]["status"] == "Not configured"
    assert after["active"] == "cashfree" and after["cashfree"]["status"] == "LIVE"
    assert after["cashfree"]["app_id"] == "APP123456" and after["cashfree"]["secret_masked"] == "••••9876"
    assert "secret_key" not in after["cashfree"] and "cfsk_live" not in json.dumps(after)
    assert bad == 400


def test_server_env_keys_take_priority(monkeypatch):
    _db(monkeypatch)
    monkeypatch.setenv("CASHFREE_APP_ID", "ENVAPP")
    monkeypatch.setenv("CASHFREE_SECRET_KEY", "env_secret_value_0001")
    monkeypatch.setenv("CASHFREE_ENV", "production")
    cfg = asyncio.run(PAY.cashfree_cfg())
    assert cfg["app_id"] == "ENVAPP" and cfg["env"] == "production" and cfg["from_server"] and cfg["status"] == "LIVE"


def test_an_order_stays_with_the_gateway_it_was_created_on(monkeypatch):
    """Switching the active gateway does not affect an order already in progress."""
    db, fake = _db(monkeypatch)

    async def go():
        made = await cm.order_create(cm.OrderCreateIn(vehicle_id="VH1", plan_id="P999", address=ADDR), user=U)
        await PAY.set_active_provider("razorpay")
        fake.status = "PAID"
        res = await cm.payments_confirm(cm.PayConfirmIn(provider_order_id=made["provider_order_id"]), user=U)   # return page
        other = None
        try:
            await cm.payments_confirm(cm.PayConfirmIn(provider_order_id=made["provider_order_id"]), user={"id": "SOMEONE"})
        except HTTPException as e:
            other = e.status_code
        return res, other, await db.qr_orders.find_one({"id": made["qr_order_id"]})

    res, other, order = asyncio.run(go())
    assert res == {"ok": True, "kind": "order", "id": order["id"]} and order["paid"] and other == 404


def test_razorpay_works_exactly_as_before_when_it_is_active(monkeypatch):
    db, fake = _db(monkeypatch, active="razorpay")

    async def live_cfg():
        return {"dry_run": False, "key_id": "rzp_test_x", "key_secret": "sec", "webhook_secret": "", "enabled": True}

    async def rzp_order(amount, receipt, customer=None):
        return {"provider": "razorpay", "order_id": "order_RZP1", "dry_run": False, "key_id": "rzp_test_x"}

    monkeypatch.setattr(cm, "rzp_cfg", live_cfg)
    monkeypatch.setattr(cm, "_create_provider_order", rzp_order)

    async def go():
        made = await cm.order_create(cm.OrderCreateIn(vehicle_id="VH1", plan_id="P999", address=ADDR), user=U)
        good = hmac.new(b"sec", b"order_RZP1|pay_1", hashlib.sha256).hexdigest()
        try:
            await cm.order_verify(cm.OrderVerifyIn(qr_order_id=made["qr_order_id"], razorpay_payment_id="pay_1", razorpay_signature="bad"), user=U)
            bad = None
        except HTTPException as e:
            bad = e.status_code
        # a signature that is valid for ANOTHER gateway order must not unlock this one
        other = hmac.new(b"sec", b"order_OTHER|pay_1", hashlib.sha256).hexdigest()
        try:
            await cm.order_verify(cm.OrderVerifyIn(qr_order_id=made["qr_order_id"], razorpay_payment_id="pay_1",
                                                   razorpay_order_id="order_OTHER", razorpay_signature=other), user=U)
            swapped = None
        except HTTPException as e:
            swapped = e.status_code
        ok = await cm.order_verify(cm.OrderVerifyIn(qr_order_id=made["qr_order_id"], razorpay_payment_id="pay_1", razorpay_signature=good), user=U)
        return made, bad, swapped, ok, fake.calls

    made, bad, swapped, ok, calls = asyncio.run(go())
    assert made["provider"] == "razorpay" and made["key_id"] == "rzp_test_x" and made["payment_session_id"] is None
    assert bad == 400 and swapped == 400 and ok["ok"] and calls == []


def test_the_app_gets_the_website_page_to_pay_on(monkeypatch):
    """A page inside the Android app has the address https://localhost, which
    Cashfree does not approve. The order carries the website's own pay page, and
    Cashfree sends the customer back to the website's return page."""
    db, fake = _db(monkeypatch)
    monkeypatch.setenv("FRONTEND_URL", "https://neksathi.in/")
    made = asyncio.run(cm.order_create(cm.OrderCreateIn(vehicle_id="VH1", plan_id="P999", address=ADDR), user=U))
    assert made["pay_page"] == "https://neksathi.in/pay/start"
    sent = fake.calls[0][2]
    assert sent["order_meta"]["return_url"] == f"https://neksathi.in/pay/return?order_id={made['provider_order_id']}"
    # no public https address on the server: no pay page is offered
    db2, _ = _db(monkeypatch)
    for k in ("FRONTEND_URL", "PUBLIC_WEB_URL", "PUBLIC_APP_URL"):
        monkeypatch.delenv(k, raising=False)
    made2 = asyncio.run(cm.order_create(cm.OrderCreateIn(vehicle_id="VH1", plan_id="P999", address=ADDR), user=U))
    assert made2["pay_page"] is None and made2["payment_session_id"] == "session_abc123"
    # Razorpay orders have none
    _db(monkeypatch, active="razorpay")
    assert cm._checkout_fields({"provider": "razorpay"})["pay_page"] is None
