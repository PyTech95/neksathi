"""App settings (maintenance, pause, update), coupons at checkout, broadcast,
the health page, moving a sub-distributor and the per-distributor limit."""
import asyncio
from datetime import timedelta

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient

from app import security
from app.routers import commerce as cm
from app.routers import wallet as wr
from app.routers.admin import system as sy
from app.services import fcm
from app.services import payments as PAY
from app.services import shipping as ship_svc
from app.services import wallet as W
from app.utils import now_utc

SUPER = {"id": "S1", "name": "Owner", "is_admin": True}
CUST = {"id": "C1", "name": "Asha Verma", "phone": "+919812345678", "phone_verified": True}
ADDR = cm.OrderCreateIn.model_fields["address"].annotation(name="Asha Verma", phone="9812345678", line1="12 MG Road", city="Pune", pincode="411001")


@pytest.fixture
def db(monkeypatch):
    d = AsyncMongoMockClient()["test"]
    for mod in (sy, cm, wr, W, PAY, security, ship_svc):
        monkeypatch.setattr(mod, "db", d)
    sent = []

    async def fake_push(recipients, data, **kw):
        sent.append((list(recipients), data))
    monkeypatch.setattr(fcm, "send_push", fake_push)
    d.sent = sent
    return d


async def _seed(db):
    now = now_utc()
    await db.users.insert_many([dict(SUPER), dict(CUST), {"id": "C2", "name": "Imran"}, {"id": "C3", "name": "No plan"},
                                {"id": "DU1", "name": "City login", "is_dealer": True, "vendor_id": "V1"}])
    await db.plans.insert_one({"id": "P1", "code": "yearly", "name": "1 Year", "validity_days": 365, "price_cents": 49900, "active": True})
    await db.vehicles.insert_many([
        {"id": "VH1", "owner_id": "C1", "number_plate": "DL01AB1234", "plan_expires_at": now + timedelta(days=10)},
        {"id": "VH2", "owner_id": "C2", "number_plate": "DL02", "plan_expires_at": now - timedelta(days=40)}])
    await db.vendors.insert_many([{"id": "V1", "name": "City Motors", "commission_pct": 10}, {"id": "V2", "name": "Metro Autos", "commission_pct": 8},
                                  {"id": "V3", "name": "Sub One", "parent_vendor_id": "V1", "commission_pct": 9}])


def test_app_settings_public_config_and_pause(db):
    async def go():
        await _seed(db)
        out = []
        for body in (dict(maintenance_on=True), dict(min_version="1.x"), dict(store_url="http://x")):
            try:
                await sy.admin_app_settings_save(sy.AppSettingsIn(**body), SUPER)
                out.append("ok")
            except HTTPException as e:
                out.append(e.status_code)
        await sy.admin_app_settings_save(sy.AppSettingsIn(maintenance_on=True, maintenance_message="Back at 6 pm", pause_purchases=True,
                                                          min_version="1.10.0", latest_version="1.11.0"), SUPER)
        pub = await sy.public_app_config()
        try:
            await cm.order_create(cm.OrderCreateIn(vehicle_id="VH1", plan_id="P1", address=ADDR), CUST)
            paused = "ok"
        except HTTPException as e:
            paused = (e.status_code, e.detail)
        await sy.admin_app_settings_save(sy.AppSettingsIn(pause_purchases=False), SUPER)
        r = await cm.order_create(cm.OrderCreateIn(vehicle_id="VH1", plan_id="P1", address=ADDR), CUST)
        return out, pub, paused, r
    out, pub, paused, r = asyncio.run(go())
    assert out == [400, 400, 400]
    assert pub["maintenance"] == {"on": True, "message": "Back at 6 pm"} and pub["purchases_paused"] is True
    assert pub["update"]["min_version"] == "1.10.0" and pub["update"]["store_url"].startswith("https://play.google.com")
    assert paused == (503, cm.PURCHASES_PAUSED_MSG) and r["amount_paise"] == 49900


def test_coupon_rules_and_checkout(db):
    async def go():
        await _seed(db)
        mk = lambda **k: sy.CouponIn(**{"code": "new 50", "kind": "percent", "value": 50, **k})
        bad = []
        for body in (mk(value=101), mk(code="!!!!"), mk(starts_on="2026-12-10", ends_on="2026-12-01")):
            try:
                await sy.admin_coupon_create(body, SUPER)
                bad.append("ok")
            except HTTPException as e:
                bad.append(e.status_code)
        c = await sy.admin_coupon_create(mk(max_discount_rupees=100, max_uses=1), SUPER)
        await sy.admin_coupon_create(sy.CouponIn(code="RENEW20", kind="flat", value=20, applies_to="renewal"), SUPER)
        q = await cm.checkout_quote(product_type="vehicle", plan_id="P1", vehicle_id="VH1", coupon="new50", kind="new", user=CUST)
        q_wrong = await cm.checkout_quote(product_type="vehicle", plan_id="P1", vehicle_id="VH1", coupon="RENEW20", kind="new", user=CUST)
        q_none = await cm.checkout_quote(product_type="vehicle", plan_id="P1", vehicle_id="VH1", user=CUST)
        r = await cm.order_create(cm.OrderCreateIn(vehicle_id="VH1", plan_id="P1", address=ADDR, coupon_code="NEW50"), CUST)
        o = await db.qr_orders.find_one({"id": r["qr_order_id"]})
        before = (await sy.admin_coupons(SUPER))["items"]
        await cm._mark_order_paid(o, "pay_1")
        await cm._mark_order_paid(o, "pay_1")                                   # paid event twice: counted once
        after = (await sy.admin_coupons(SUPER))["items"]
        errs = []
        for user, code in ((CUST, "NEW50"), ({"id": "C2", "name": "Imran", "phone_verified": True}, "NEW50"), (CUST, "NOPE")):
            try:
                await sy.coupon_discount(user, code, 49900, kind="new")
                errs.append("ok")
            except HTTPException as e:
                errs.append(e.detail)
        try:
            await sy.coupon_discount({"id": "C9"}, "RENEW20", 49900, kind="renewal", referral_discount=4990)
            with_ref = "ok"
        except HTTPException as e:
            with_ref = e.detail
        gone = await sy.admin_coupon_delete(c["id"], SUPER)
        return bad, c, q, q_wrong, q_none, r, o, before, after, errs, with_ref, gone
    bad, c, q, q_wrong, q_none, r, o, before, after, errs, with_ref, gone = asyncio.run(go())
    assert bad == [400, 400, 400] and c["code"] == "NEW50" and c["state"] == "live"
    assert q["coupon_discount_paise"] == 10000 and q["pay_paise"] == 39900 and q["coupon_code"] == "NEW50" and q["has_coupons"]   # 50% capped at Rs 100
    assert q_wrong["coupon_discount_paise"] == 0 and "renewal" in q_wrong["coupon_error"] and q_none["coupon_discount_paise"] == 0
    assert r["amount_paise"] == 39900 and r["coupon_discount_paise"] == 10000 and o["coupon_code"] == "NEW50" and o["base_amount_paise"] == 49900
    used = lambda items: [x for x in items if x["code"] == "NEW50"][0]
    assert used(before)["used"] == 0 and used(after)["used"] == 1 and used(after)["given_paise"] == 10000 and used(after)["state"] == "used_up"
    assert errs == ["This coupon has been used up.", "This coupon has been used up.", "This coupon code is not valid."]
    assert "referral discount" in with_ref and gone == {"ok": True, "switched_off": True}


def test_broadcast_audiences_one_message_and_a_gap_between_two(db):
    async def go():
        await _seed(db)
        counts = {a: (await sy.broadcast_audience(a, SUPER))["count"] for a in sy.AUDIENCES}
        r = await sy.broadcast_send(sy.BroadcastIn(audience="expired", title="Renew today", message="Your plan has ended. Renew now.", action_url="/subscription"), SUPER)
        await asyncio.sleep(0.05)                                                # the background sender
        out = []
        for body in (dict(audience="customers", title="Second", message="Too soon after the first"),):
            try:
                await sy.broadcast_send(sy.BroadcastIn(**body), SUPER)
                out.append("ok")
            except HTTPException as e:
                out.append(e.status_code)
        await db.broadcasts.update_many({}, {"$set": {"created_at": now_utc() - timedelta(minutes=10)}})
        for body in (dict(audience="customers", title="Outside", message="A link that leaves the app", action_url="https://evil.example"),
                     dict(audience="nobody", title="Wrong group", message="No such audience here")):
            try:
                await sy.broadcast_send(sy.BroadcastIn(**body), SUPER)
                out.append("ok")
            except HTTPException as e:
                out.append(e.status_code)
        return counts, r, out, (await sy.broadcasts(SUPER))["items"][0]
    counts, r, out, last = asyncio.run(go())
    assert counts == {"customers": 3, "active": 1, "expiring": 1, "expired": 1, "no_plan": 1, "dealers": 1}
    assert r["count"] == 1 and db.sent[0][0] == ["C2"] and db.sent[0][1]["action_url"] == "/subscription"
    assert out == [429, 400, 400] and last["status"] == "done" and last["sent"] == 1 and last["audience_name"] == "Plan has ended"


def test_health_reports_real_problems(db, monkeypatch):
    async def go():
        await _seed(db)
        monkeypatch.delenv("FCM_CREDENTIALS_FILE", raising=False)
        monkeypatch.delenv("MSG91_AUTHKEY", raising=False)
        await W.credit("dealer", "V1", 5000, "admin_credit", note="x")
        good = await sy.admin_health(SUPER)
        await db.wallets.update_one({"_id": "dealer:V1"}, {"$inc": {"balance_paise": 100}})      # someone changed a balance by hand
        await db.qr_orders.insert_one({"id": "O9", "paid": False, "provider": "cashfree", "provider_order_id": "ns_1", "amount_paise": 49900,
                                       "created_at": now_utc() - timedelta(hours=3)})
        return good, await sy.admin_health(SUPER)
    good, bad = asyncio.run(go())
    by = lambda h: {c["key"]: c for c in h["checks"]}
    assert by(good)["db"]["status"] == "ok" and by(good)["books"]["status"] == "ok" and by(good)["checkouts"]["status"] == "ok"
    assert by(good)["push"]["status"] == "bad" and by(good)["sms"]["status"] == "bad" and good["status"] == "bad"
    assert by(bad)["books"]["status"] == "bad" and "1 wallet" in by(bad)["books"]["text"] and by(bad)["checkouts"]["status"] == "warn"


def test_recheck_completes_a_payment_whose_webhook_was_missed(db, monkeypatch):
    async def fake_state(order_id, expect_paise=None):
        return ("paid", "cf_pay_1") if order_id == "ns_paid" else ("pending", None)
    monkeypatch.setattr(PAY, "cashfree_order_state", fake_state)

    async def go():
        await _seed(db)
        base = {"user_id": "C1", "vehicle_id": "VH1", "plan_id": "P1", "plan_name": "1 Year", "amount_paise": 49900, "provider": "cashfree",
                "paid": False, "status": "pending_payment", "timeline": [], "created_at": now_utc() - timedelta(hours=2)}
        await db.qr_orders.insert_many([{**base, "id": "O1", "provider_order_id": "ns_paid"}, {**base, "id": "O2", "provider_order_id": "ns_open"}])
        r = await sy.recheck_payments(SUPER)
        return r, await db.qr_orders.find_one({"id": "O1"}), await db.qr_orders.find_one({"id": "O2"})
    r, o1, o2 = asyncio.run(go())
    assert r["checked"] == 2 and r["completed"] == 1 and o1["paid"] is True and o1["payment_id"] == "cf_pay_1" and o2["paid"] is False


def test_move_a_sub_distributor_and_the_per_distributor_limit(db):
    async def go():
        await _seed(db)
        out = []
        for vid, parent in (("V1", "V2"), ("V3", "V3"), ("V2", "V3"), ("V3", "NOPE")):
            try:
                await sy.admin_move_sub(vid, sy.MoveSubIn(parent_id=parent), SUPER)
                out.append("ok")
            except HTTPException as e:
                out.append(e.status_code)
        moved = await sy.admin_move_sub("V3", sy.MoveSubIn(parent_id="V2"), SUPER)           # 9% is above Metro's 8% -> lowered
        free = await sy.admin_move_sub("V3", sy.MoveSubIn(parent_id=None), SUPER)
        await wr.admin_wallet_terms("V2", wr.DealerTermsIn(max_subs=1), SUPER)
        await sy.admin_move_sub("V3", sy.MoveSubIn(parent_id="V2"), SUPER)
        await db.vendors.insert_one({"id": "V4", "name": "Sub Two"})
        try:
            await sy.admin_move_sub("V4", sy.MoveSubIn(parent_id="V2"), SUPER)
            full = "ok"
        except HTTPException as e:
            full = e.status_code
        view = await wr.admin_wallet_dealer("V2", _=SUPER)
        return out, moved, free, full, view
    out, moved, free, full, view = asyncio.run(go())
    assert out == [400, 400, 400, 404]
    assert moved["parent_name"] == "Metro Autos" and moved["commission_pct"] == 8 and free["parent_id"] is None and full == 400
    w = view.get("wallet") or view
    assert w["max_subs"] == 1 and w["subs_count"] == 1


def test_system_apis_are_super_admin_only():
    staff = {"is_admin": True, "admin_role": "staff", "admin_perms": ["finance", "content", "users"]}
    for path in ("/api/admin/health", "/api/admin/coupons", "/api/admin/broadcast", "/api/admin/settings/app"):
        assert not security.admin_can_call(staff, path, "POST") and not security.admin_can_call(staff, path)
    assert security.admin_can_call({"is_admin": True, "admin_role": "staff", "admin_perms": ["dealers"]}, "/api/admin/vendors/V3/parent", "PATCH")


def test_backup_line_on_the_health_page(tmp_path, monkeypatch):
    import json
    f = tmp_path / "status.json"
    monkeypatch.setenv("BACKUP_STATUS_FILE", str(f))
    iso = lambda hours: (now_utc() - timedelta(hours=hours)).strftime("%Y-%m-%dT%H:%M:%SZ")
    out = [sy.backup_check()]                                               # nothing set up yet
    for st in ({"ok": True, "at": iso(5), "bytes": 13_000_000, "copied": True},
               {"ok": True, "at": iso(5), "bytes": 40_000, "copied": False},
               {"ok": True, "at": iso(80), "bytes": 40_000, "copied": True},
               {"ok": False, "at": iso(2), "message": "mongodump could not read the database"}):
        f.write_text(json.dumps(st))
        out.append(sy.backup_check())
    f.write_text("not json")
    out.append(sy.backup_check())
    assert [o[0] for o in out] == ["warn", "ok", "warn", "bad", "bad", "warn"]
    assert "No automatic database backup" in out[0][1] and "deploy/BACKUP.md" in out[0][1]
    assert "5 hours ago (12.4 MB)" in out[1][1] and "off the server" in out[1][1]
    assert "this server only" in out[2][1] and "39 KB" in out[2][1]
    assert "3 days ago" in out[3][1] and "FAILED" in out[4][1] and "could not read" in out[4][1]


def test_old_nearby_address_no_longer_returns_made_up_hospitals():
    from app.routers import misc
    r = asyncio.run(misc.nearby())
    assert r == {"count": 0, "results": []} and not hasattr(misc, "NEARBY_MOCK")
