"""Customer detail page and its actions, partner enquiries, courier details on
an order, and the record kept when an account is deleted."""
import asyncio
from datetime import timedelta

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient

from app import security
from app.routers import auth, commerce as cm
from app.routers.admin import content as content_mod
from app.routers.admin import customers as cust
from app.routers.admin import partners as part
from app.services import account as account_svc
from app.services import audit as audit_svc
from app.services import fcm
from app.services import shipping as ship_svc
from app.services import wallet as W
from app.utils import now_utc

SUPER = {"id": "S1", "name": "Owner", "is_admin": True}
DESK = {"id": "A1", "name": "Desk", "is_admin": True, "admin_role": "staff", "admin_perms": ["users"]}
ACCOUNTS = {"id": "A2", "name": "Accounts", "is_admin": True, "admin_role": "staff", "admin_perms": ["users", "finance"]}


@pytest.fixture
def db(monkeypatch):
    d = AsyncMongoMockClient()["test"]
    for mod in (cust, part, cm, W, account_svc, audit_svc, auth, content_mod, security, ship_svc):
        monkeypatch.setattr(mod, "db", d)
    sent = []

    async def fake_push(recipients, data, **kw):
        sent.append((list(recipients), data))
    monkeypatch.setattr(fcm, "send_push", fake_push)
    d.sent = sent
    return d


async def _seed(db):
    now = now_utc()
    await db.users.insert_many([
        dict(SUPER), dict(DESK), dict(ACCOUNTS),
        {"id": "C1", "name": "Asha Verma", "phone": "+919812345678", "phone_norm": "919812345678",
         "email": "asha@example.com", "created_at": now - timedelta(days=40), "source": "dealer", "source_vendor_id": "V1"},
        {"id": "C2", "name": "Other", "phone": "+919800000002", "phone_norm": "919800000002", "email": "other@example.com"},
        {"id": "D1", "name": "City Motors login", "is_dealer": True, "vendor_id": "V1"},
    ])
    await db.vendors.insert_one({"id": "V1", "name": "City Motors"})
    await db.vehicles.insert_many([
        {"id": "VH1", "owner_id": "C1", "number_plate": "DL01AB1234", "vehicle_type": "car", "qr_id": "Q1",
         "plan_name": "1 Year", "plan_expires_at": now + timedelta(days=10), "created_at": now, "photo_base64": "x" * 50},
        {"id": "VH2", "owner_id": "C1", "number_plate": "DL02ZZ0001", "vehicle_type": "bike", "qr_id": "Q2", "created_at": now},
    ])
    await db.tags.insert_one({"id": "T1", "owner_id": "C1", "name": "Bruno", "tag_type": "pet", "qr_id": "Q3", "created_at": now})
    await db.qr_orders.insert_one({"id": "O1", "user_id": "C1", "status": "printed", "number_plate": "DL01AB1234",
                                   "plan_name": "1 Year", "amount_paise": 49900, "paid": True, "created_at": now,
                                   "timeline": [{"status": "paid", "at": now}]})
    await db.recharges.insert_many([
        {"id": "R1", "user_id": "C1", "target_id": "VH1", "product_type": "vehicle", "amount_paise": 29900,
         "paid": True, "provider": "razorpay", "created_at": now},
        {"id": "R2", "user_id": "C1", "target_id": "VH1", "product_type": "vehicle", "amount_paise": 29900,
         "paid": False, "created_at": now},
    ])
    await db.devices.insert_one({"id": "DV1", "user_id": "C1", "name": "Redmi Note", "platform": "android", "created_at": now})
    await db.support_tickets.insert_one({"id": "TK1", "user_id": "C1", "subject": "QR not scanning", "status": "open", "created_at": now})
    await W.credit("customer", "C1", 5000, "referral", note="Reward")


def test_customer_detail_shows_everything_without_photos(db):
    async def go():
        await _seed(db)
        return await cust.admin_user_detail("C1", admin=DESK), await cust.admin_user_detail("C1", admin=SUPER)
    d, as_super = asyncio.run(go())
    assert d["user"]["name"] == "Asha Verma" and d["user"]["source"] == "dealer" and d["user"]["source_name"] == "City Motors"
    assert [v["number_plate"] for v in d["vehicles"]] and "photo_base64" not in d["vehicles"][0]
    plans = {v["number_plate"]: v["plan"]["status"] for v in d["vehicles"]}
    assert plans == {"DL01AB1234": "active", "DL02ZZ0001": "none"}
    assert d["tags"][0]["name"] == "Bruno" and d["orders"][0]["id"] == "O1"
    assert [p["id"] for p in d["payments"]] == ["R1"] and d["payments"][0]["item"] == "DL01AB1234"   # unpaid one is not shown
    assert d["wallet"]["balance_paise"] == 5000 and d["wallet"]["entries"][0]["type"] == "referral"
    assert d["devices"][0]["name"] == "Redmi Note" and d["tickets"][0]["subject"] == "QR not scanning"
    # a desk admin may correct details and plans, but not money and not deletion
    assert d["can"] == {"edit": True, "plan": True, "wallet": False, "delete": False}
    assert as_super["can"] == {"edit": True, "plan": True, "wallet": True, "delete": True}


def test_edit_customer_checks_the_number_and_duplicates(db):
    async def go():
        await _seed(db)
        out = []
        for body in ({"phone": "12345"}, {"phone": "9800000002"}, {"email": "other@example.com"}):
            try:
                await cust.admin_user_edit("C1", cust.UserEditIn(**body), admin=DESK)
                out.append("ok")
            except HTTPException as e:
                out.append(e.status_code)
        r = await cust.admin_user_edit("C1", cust.UserEditIn(name="  Asha   Sharma ", phone="98111 22233"), admin=DESK)
        try:
            await cust.admin_user_edit("S1", cust.UserEditIn(name="Hacked"), admin=DESK)
            out.append("ok")
        except HTTPException as e:
            out.append(e.status_code)
        return out, r, await db.users.find_one({"id": "C1"})
    out, r, u = asyncio.run(go())
    assert out == [400, 400, 400, 400]
    assert r["changed"] == ["name", "phone"]
    assert u["name"] == "Asha Sharma" and u["phone_norm"] == "919811122233" and u["phone_verified"] is False


def test_add_and_remove_plan_days_keeps_a_record(db):
    async def go():
        await _seed(db)
        before = cm._aware((await db.vehicles.find_one({"id": "VH1"}))["plan_expires_at"])
        a = await cust.admin_user_plan_days("C1", cust.PlanDaysIn(product="vehicle", target_id="VH1", days=30, note="Late delivery"), admin=DESK)
        after = cm._aware((await db.vehicles.find_one({"id": "VH1"}))["plan_expires_at"])
        # no plan yet: days start from today and the plan gets a name
        b = await cust.admin_user_plan_days("C1", cust.PlanDaysIn(product="tag", target_id="T1", days=7, note="Goodwill"), admin=DESK)
        tag = await db.tags.find_one({"id": "T1"})
        # take 5 days back
        await cust.admin_user_plan_days("C1", cust.PlanDaysIn(product="vehicle", target_id="VH1", days=-5, note="Typed too many"), admin=DESK)
        final = cm._aware((await db.vehicles.find_one({"id": "VH1"}))["plan_expires_at"])
        errs = []
        for body in (dict(product="vehicle", target_id="VH1", days=0, note="zero"),
                     dict(product="vehicle", target_id="VH2", days=-3, note="no plan"),
                     dict(product="vehicle", target_id="NOPE", days=3, note="wrong id")):
            try:
                await cust.admin_user_plan_days("C1", cust.PlanDaysIn(**body), admin=DESK)
            except HTTPException as e:
                errs.append(e.status_code)
        return before, after, final, a, b, tag, errs, await db.plan_adjustments.count_documents({})
    before, after, final, a, b, tag, errs, n = asyncio.run(go())
    assert (after - before).days == 30 and (after - final).days == 5
    assert a["plan"]["status"] == "active" and b["plan"]["days_left"] == 7 and tag["plan_name"] == "Added by admin"
    assert errs == [400, 400, 404] and n == 3
    assert len(db.sent) == 2 and db.sent[0][0] == ["C1"]          # a message only when days are added


def test_customer_wallet_needs_the_wallets_right(db):
    async def go():
        await _seed(db)
        out = []
        for admin, body in ((DESK, dict(direction="credit", amount_rupees=100, note="Goodwill")),
                            (ACCOUNTS, dict(direction="credit", amount_rupees=100, note="Goodwill")),
                            (ACCOUNTS, dict(direction="debit", amount_rupees=500, note="Too much")),
                            (SUPER, dict(direction="debit", amount_rupees=20, note="Correction"))):
            try:
                r = await cust.admin_user_wallet("C1", cust.CustomerWalletIn(**body), admin=admin)
                out.append(r["balance_paise"])
            except HTTPException as e:
                out.append(e.status_code)
        try:
            await cust.admin_user_wallet("D1", cust.CustomerWalletIn(direction="credit", amount_rupees=5, note="nope"), admin=SUPER)
        except HTTPException as e:
            out.append(e.status_code)
        return out
    assert asyncio.run(go()) == [403, 15000, 400, 13000, 400]


def test_delete_account_by_super_admin_leaves_a_masked_record(db):
    async def go():
        await _seed(db)
        out = []
        body = cust.AccountDeleteByAdminIn(confirm="DELETE", reason="Customer asked on call")
        for admin, target in ((DESK, "C1"), (SUPER, "S1"), (SUPER, "A1"), (SUPER, "D1")):
            try:
                await cust.admin_user_delete(target, body, admin=admin)
                out.append("ok")
            except HTTPException as e:
                out.append(e.status_code)
        await cust.admin_user_delete("C1", body, admin=SUPER)
        left = {c: await db[c].count_documents({}) for c in ("vehicles", "tags", "devices", "support_tickets")}
        return (out, left, await db.users.find_one({"id": "C1"}), await cust.admin_account_deletions(SUPER),
                await db.qr_orders.count_documents({"user_id": "C1"}), await db.admin_audit.find_one({}))
    out, left, gone, recs, orders, log = asyncio.run(go())
    assert out == [403, 400, 400, 400] and gone is None
    assert left == {"vehicles": 0, "tags": 0, "devices": 0, "support_tickets": 0}
    assert orders == 1                                           # payment records stay
    r = recs["items"][0]
    assert recs["total"] == 1 and r["by"] == "admin" and r["by_name"] == "Owner" and r["reason"] == "Customer asked on call"
    assert r["phone_masked"] == "••••••5678" and r["email_masked"] == "a***a@example.com"
    assert r["vehicles"] == 2 and r["tags"] == 1 and r["wallet_balance_paise"] == 5000
    assert "9812345678" not in str(r) and "asha@example.com" not in str(r) and "Asha" not in str(r)
    assert log["action"] == "Deleted a customer account" and "5678" in log["target_name"]
    # the automatic log line is skipped for this API (it writes its own, with the masked number)
    assert audit_svc.describe("DELETE", "/api/admin/users/C1")[0] is None


def test_customer_deleting_their_own_account_is_recorded(db):
    async def go():
        await _seed(db)
        u = {**(await db.users.find_one({"id": "C1"})), "password_hash": security.hash_password("secret12")}
        from app.schemas import AccountDeleteIn
        await auth.delete_my_account(AccountDeleteIn(password="secret12"), user=u)
        return await db.account_deletions.find_one({}), await db.users.find_one({"id": "C1"})
    rec, gone = asyncio.run(go())
    assert gone is None and rec["by"] == "customer" and rec["by_name"] is None


def test_partner_enquiries_list_update_and_badge(db):
    async def go():
        now = now_utc()
        await db.partner_leads.insert_many([
            {"id": "P1", "name": "Ravi", "company": "Ravi Autos (Pvt)", "phone": "9811111111", "city": "Pune", "status": "new", "created_at": now},
            {"id": "P2", "name": "Meena", "phone": "9822222222", "city": "Indore", "status": "new", "created_at": now - timedelta(days=1)},
        ])
        badge = await content_mod.admin_inbox_summary(SUPER)
        lst = await part.admin_partners(SUPER, q="(pvt")              # brackets in the search must not break it
        upd = await part.admin_partner_update("P1", part.PartnerUpdateIn(status="contacted", note=" Call back Monday "), admin=DESK)
        after = await part.admin_partners(SUPER, status="new")
        try:
            await part.admin_partner_update("NOPE", part.PartnerUpdateIn(status="closed"), admin=DESK)
            missing = "ok"
        except HTTPException as e:
            missing = e.status_code
        return badge, lst, upd, after, missing
    badge, lst, upd, after, missing = asyncio.run(go())
    assert badge["new_partners"] == 2
    assert [p["id"] for p in lst["items"]] == ["P1"]
    assert upd["status"] == "contacted" and upd["note"] == "Call back Monday" and upd["updated_by_name"] == "Desk"
    assert after["total"] == 1 and after["counts"] == {"new": 1, "contacted": 1, "converted": 0, "closed": 0}
    assert missing == 404


def test_order_tracking_is_saved_shown_to_the_customer_and_messaged_once(db):
    async def go():
        await _seed(db)
        await db.qr_orders.insert_one({"id": "O2", "user_id": "C1", "status": "pending_payment", "paid": False, "timeline": []})
        out = []
        for oid, body in (("O2", dict(courier="DTDC", tracking_no="D123")),
                          ("O1", dict(courier="DTDC", tracking_no="D123", tracking_url="javascript:alert(1)")),
                          ("NOPE", dict(courier="DTDC", tracking_no="D123"))):
            try:
                await cm.admin_order_tracking(oid, cm.TrackingIn(**body), SUPER)
                out.append("ok")
            except HTTPException as e:
                out.append(e.status_code)
        body = cm.TrackingIn(courier=" India  Post ", tracking_no="EM123456789IN", tracking_url="https://www.indiapost.gov.in/")
        await cm.admin_order_tracking("O1", body, SUPER)
        await cm.admin_order_tracking("O1", body, SUPER)             # saved again: no second message
        o = await db.qr_orders.find_one({"id": "O1"})
        return out, cm._order_out(o), (await cm.admin_orders(_=SUPER))["items"]
    out, mine, admin_list = asyncio.run(go())
    assert out == [400, 400, 404]
    assert mine["courier"] == "India Post" and mine["tracking_no"] == "EM123456789IN" and mine["tracking_url"].startswith("https://")
    assert [o for o in admin_list if o["id"] == "O1"][0]["tracking_no"] == "EM123456789IN"
    assert len(db.sent) == 1 and db.sent[0][1]["action_url"] == "/orders/O1"


def test_new_admin_apis_follow_the_rights():
    desk = {"is_admin": True, "admin_role": "staff", "admin_perms": ["users"]}
    qr_only = {"is_admin": True, "admin_role": "staff", "admin_perms": ["qr"]}
    support = {"is_admin": True, "admin_role": "staff", "admin_perms": ["support"]}
    assert security.admin_can_call(desk, "/api/admin/users/C1") and security.admin_can_call(desk, "/api/admin/account-deletions")
    assert not security.admin_can_call(qr_only, "/api/admin/users/C1", "PATCH")
    assert security.admin_can_call(support, "/api/admin/partners") and not security.admin_can_call(qr_only, "/api/admin/partners")
    assert security.admin_can_call({"is_admin": True, "admin_role": "staff", "admin_perms": ["orders"]}, "/api/admin/orders/O1/tracking", "PATCH")
