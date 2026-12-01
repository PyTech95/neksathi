"""Admin safety: who may suspend whom, the sticker print ticket, search with
symbols, dashboard money, login history, forced password change, the optional
OTP at admin login, and the activity log."""
import asyncio
from datetime import timedelta

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from mongomock_motor import AsyncMongoMockClient

import app as app_module
from app import security
from app.routers import auth
from app.routers.admin import dashboard as dash
from app.routers.admin import qr as qrmod
from app.routers.admin import security_center as sc
from app.routers.admin import team
from app.routers.admin import users as au
from app.services import audit as audit_svc
from app.services import otp as otp_svc
from app.utils import now_utc

SUPER = {"id": "S1", "name": "Owner", "email": "owner@x.in", "is_admin": True}
STAFF = {"id": "A1", "name": "Desk", "is_admin": True, "admin_role": "staff", "admin_perms": ["users"]}
raw = lambda fn: getattr(fn, "__wrapped__", fn)


class Req:
    headers = {"user-agent": "pytest", "x-forwarded-for": "203.0.113.9, 10.0.0.1"}
    client = None


def _db(monkeypatch):
    db = AsyncMongoMockClient()["test"]
    for mod in (au, qrmod, dash, auth, sc, team, audit_svc, otp_svc, security):
        monkeypatch.setattr(mod, "db", db)
    return db


def test_staff_cannot_suspend_an_admin_and_the_last_super_admin_stays(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        await db.users.insert_many([dict(SUPER), dict(STAFF), {"id": "S2", "name": "Second", "is_admin": True},
                                    {"id": "C1", "name": "Customer", "is_admin": False}])
        out = []
        for actor, target in ((STAFF, "S1"), (STAFF, "C1"), (SUPER, "A1"), (SUPER, "S2")):
            try:
                await au.admin_suspend(target, {"suspended": True}, admin=actor)
                out.append("ok")
            except HTTPException as e:
                out.append(e.status_code)
        # S2 is now off, so S1 is the last Super Admin: even another Super Admin could not switch S1 off
        await db.users.update_one({"id": "S2"}, {"$set": {"suspended": False}})
        await au.admin_suspend("S1", {"suspended": True}, admin={"id": "S2", "is_admin": True})
        try:
            await au.admin_suspend("S2", {"suspended": True}, admin=SUPER)
            out.append("ok")
        except HTTPException as e:
            out.append(e.status_code)
        return out

    assert asyncio.run(go()) == [403, "ok", "ok", "ok", 400]


def test_sticker_sheet_needs_a_fresh_ticket(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        out = []
        for ticket in (None, "made-up"):
            try:
                await qrmod._check_print_ticket("B1", ticket)
                out.append("ok")
            except HTTPException as e:
                out.append(e.status_code)
        t = (await qrmod.admin_qr_print_ticket("B1", admin=SUPER))["ticket"]
        await qrmod._check_print_ticket("B1", t)
        out.append("ok")
        try:
            await qrmod._check_print_ticket("OTHER", t)             # a ticket is for one batch only
        except HTTPException as e:
            out.append(e.status_code)
        await db.print_tickets.update_one({"ticket": t}, {"$set": {"expires_at": now_utc() - timedelta(minutes=1)}})
        try:
            await qrmod._check_print_ticket("B1", t)
        except HTTPException as e:
            out.append(e.status_code)
        return out

    assert asyncio.run(go()) == [401, 401, "ok", 401, 401]
    import inspect
    assert "ticket" in inspect.signature(qrmod.admin_qr_batch_stickers).parameters


def test_search_with_plus_and_brackets_finds_the_user(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        await db.users.insert_one({"id": "C1", "name": "Sunil (Rohtak)", "phone": "+919812345678", "is_admin": False, "created_at": now_utc()})
        a = await au.admin_users(_=SUPER, q="+91981")
        b = await au.admin_users(_=SUPER, q="(Rohtak")
        return a["total"], b["total"]

    assert asyncio.run(go()) == (1, 1)


def test_dashboard_revenue_counts_every_online_payment_minus_refunds(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        now = now_utc()
        await db.qr_orders.insert_many([
            {"id": "O1", "paid": True, "status": "generating", "amount_paise": 99900, "paid_at": now},
            {"id": "O2", "paid": True, "status": "delivered", "amount_paise": 49900, "paid_at": now, "refunded": True, "refunded_at": now},
            {"id": "O3", "paid": False, "status": "pending_payment", "amount_paise": 99900}])
        await db.recharges.insert_one({"id": "R1", "paid": True, "amount_paise": 9900, "paid_at": now})
        await db.wallet_recharges.insert_one({"id": "W1", "paid": True, "amount_paise": 1000000, "paid_at": now})
        await db.assign_requests.insert_one({"id": "AR1", "payment_mode": "online", "paid": True, "used": True, "plan_price_paise": 99900, "used_at": now})
        await db.assign_requests.insert_one({"id": "AR2", "payment_mode": "cash", "used": True, "plan_price_paise": 99900, "used_at": now})
        await db.qr_inventory.insert_many([{"id": "I1", "status": "unclaimed"}, {"id": "I2", "status": "sold"}])
        await db.wallets.insert_many([{"_id": "dealer:V1", "owner_type": "dealer", "balance_paise": 500000},
                                      {"_id": "customer:C1", "owner_type": "customer", "balance_paise": 4990}])
        await db.withdrawals.insert_one({"id": "WD1", "status": "pending", "amount_paise": 20000})
        await db.wallet_ledger.insert_many([{"type": "commission", "amount_paise": 19980, "created_at": now},
                                            {"type": "admin_credit", "amount_paise": 500000, "created_at": now}])
        await db.vendors.insert_one({"id": "V1", "name": "City Motors"})
        await db.dealer_sales.insert_one({"vendor_id": "V1", "base_paise": 99900, "created_at": now})
        dash._cache.clear() if hasattr(dash, "_cache") else None
        since = now - timedelta(hours=1)
        return await dash._revenue_since(since), await dash._revenue_by_day(since), await dash._money(since), \
            await dash._count(db.qr_inventory, {"status": {"$in": ["unclaimed", "available"]}})

    rev, by_day, money, stock = asyncio.run(go())
    assert rev["orders"] == 149800 and rev["renewals"] == 9900 and rev["wallet_recharges"] == 1000000
    assert rev["online_activations"] == 99900 and rev["refunds"] == 49900
    assert rev["total"] == 149800 + 9900 + 1000000 + 99900 - 49900
    assert sum(d["paise"] for d in by_day) == 149800 + 9900 + 1000000 + 99900
    assert money["dealer_wallets_paise"] == 500000 and money["customer_wallets_paise"] == 4990
    assert money["pending_withdrawals"] == 1 and money["pending_withdrawals_paise"] == 20000
    assert money["commission_month_paise"] == 19980 and money["advance_month_paise"] == 500000
    assert money["top_distributors"][0]["name"] == "City Motors" and stock == 1


def test_login_history_and_forced_password_change(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        await db.users.insert_one(dict(SUPER))
        made = await team.team_create(team.TeamCreateIn(name="Ravi Kumar", email="ravi@x.in", password="temp12345", perms=["qr"]), admin=SUPER)
        login = raw(auth.login)
        try:
            await login(Req(), auth.LoginIn(email="ravi@x.in", password="wrong"))
        except HTTPException as e:
            bad = e.status_code
        tok = await login(Req(), auth.LoginIn(email="ravi@x.in", password="temp12345"))
        me = await db.users.find_one({"id": made["id"]})
        out = {"bad": bad, "flag": tok.user.must_change_password}
        for new in ("short7x", "temp12345"):
            try:
                await auth.change_password(auth.ChangePasswordIn(old_password="temp12345", new_password=new), user=me)
            except HTTPException as e:
                out.setdefault("rejected", []).append(e.status_code)
        await auth.change_password(auth.ChangePasswordIn(old_password="temp12345", new_password="MyOwnPass99"), user=me)
        out["after"] = (await db.users.find_one({"id": made["id"]}))["must_change_password"]
        out["history"] = await sc.login_history(limit=10, _=SUPER)
        out["warn"] = [w["code"] for w in await sc._warnings()]
        # an account made by OTP has no password: a wrong-password answer, never a crash
        await db.users.insert_one({"id": "C9", "email": "c9@x.in", "password_hash": ""})
        try:
            await login(Req(), auth.LoginIn(email="c9@x.in", password="anything"))
        except HTTPException as e:
            out["empty_hash"] = e.status_code
        return out

    o = asyncio.run(go())
    assert o["bad"] == 401 and o["flag"] is True and o["rejected"] == [400, 400] and o["after"] is False
    rows = o["history"]["items"]
    assert [r["ok"] for r in rows] == [True, False] and rows[0]["ip"] == "203.0.113.9" and rows[0]["email"] == "ravi@x.in"
    assert "otp" in o["warn"] and "password" not in o["warn"] and o["empty_hash"] == 401
    assert security.verify_password("x", "") is False and security.verify_password("x", "not-a-hash") is False


def test_otp_at_admin_login_only_after_email_is_proved(monkeypatch):
    db = _db(monkeypatch)
    sent = {"ok": False, "codes": {}}

    async def fake_issue(email):
        code = "654321"
        await db.email_verify_otps.update_one({"email": email}, {"$set": {"email": email, "code": code, "expires_at": now_utc() + timedelta(minutes=10)}}, upsert=True)
        return {"dev_code": None if sent["ok"] else code, "email_sent": sent["ok"]}
    monkeypatch.setattr(otp_svc, "_issue_email_otp", fake_issue)

    async def go():
        await db.users.insert_one(dict(SUPER, password_hash=security.hash_password("OwnerPass99")))
        out = {}
        try:
            await sc.login_otp_start(admin=SUPER)                  # no email service: refuse, nobody gets locked out
        except HTTPException as e:
            out["no_smtp"] = e.status_code
        sent["ok"] = True
        await sc.login_otp_start(admin=SUPER)
        try:
            await sc.login_otp_enable(sc.OtpCodeIn(code="000000"), admin=SUPER)
        except HTTPException as e:
            out["wrong_test_code"] = e.status_code
        await sc.login_otp_enable(sc.OtpCodeIn(code="654321"), admin=SUPER)
        login, login_otp = raw(auth.login), raw(auth.login_otp)
        try:
            await login(Req(), auth.LoginIn(email="owner@x.in", password="OwnerPass99"))
        except HTTPException as e:
            out["step1"] = (e.status_code, e.detail["code"], e.detail["sent_to"])
            ticket = e.detail["ticket"]
        try:
            await login_otp(Req(), auth.LoginOtpIn(ticket=ticket, code="111111"))
        except HTTPException as e:
            out["wrong"] = e.status_code
        tok = await login_otp(Req(), auth.LoginOtpIn(ticket=ticket, code="654321"))
        out["token"] = bool(tok.access_token)
        try:
            await login_otp(Req(), auth.LoginOtpIn(ticket=ticket, code="654321"))     # a ticket works once
        except HTTPException as e:
            out["reuse"] = e.status_code
        # a customer is never asked for this code
        await db.users.insert_one({"id": "C1", "email": "c@x.in", "name": "C", "phone": "", "password_hash": security.hash_password("custpass")})
        out["customer"] = bool((await login(Req(), auth.LoginIn(email="c@x.in", password="custpass"))).access_token)
        await sc.login_otp_disable(admin=SUPER)
        out["off"] = bool((await login(Req(), auth.LoginIn(email="owner@x.in", password="OwnerPass99"))).access_token)
        return out

    o = asyncio.run(go())
    assert o["no_smtp"] == 400 and o["wrong_test_code"] == 400
    assert o["step1"] == (403, "otp_required", "o***r@x.in") and o["wrong"] == 401
    assert o["token"] and o["reuse"] == 401 and o["customer"] and o["off"]


def test_activity_log_records_changes_without_secrets(monkeypatch):
    db = _db(monkeypatch)
    assert audit_svc.describe("POST", "/api/admin/users/U1/suspend") == ("Suspended or reactivated an account", "user", "U1")
    assert audit_svc.describe("POST", "/api/admin/qr/NS-1/block")[0] == "Blocked or unblocked a QR"
    assert audit_svc.describe("POST", "/api/admin/qr/generate-bulk")[0] == "Generated QR codes"
    assert audit_svc.describe("PUT", "/api/admin/brand-new-thing")[0] == "PUT /admin/brand-new-thing"
    assert not audit_svc.should_track("GET", "/api/admin/users") and not audit_svc.should_track("POST", "/api/orders/create")
    assert not audit_svc.should_track("POST", "/api/admin/team")
    safe = audit_svc.safe_detail({"key_id": "rzp_live_x", "key_secret": "s3cret", "password": "p", "amount_rupees": 500,
                                  "note": "Advance by UPI", "photo_base64": "A" * 5000, "enabled": True})
    assert safe == {"amount_rupees": 500, "note": "Advance by UPI", "enabled": True}

    # through real HTTP: the endpoint still gets its JSON body, and only a successful change is logged
    mini = FastAPI()
    mini.middleware("http")(app_module._admin_activity_log)

    @mini.post("/api/admin/wallets/dealer/{vid}/credit")
    async def credit(vid: str, body: dict):
        if body.get("amount_rupees", 0) <= 0:
            raise HTTPException(400, "bad amount")
        return {"got": body}

    async def seed():
        await db.users.insert_one(dict(SUPER))
        await db.vendors.insert_one({"id": "V1", "name": "City Motors"})
    asyncio.get_event_loop_policy().new_event_loop().run_until_complete(seed()) if False else asyncio.run(seed())
    token = security.create_access_token("S1")
    c = TestClient(mini)
    ok = c.post("/api/admin/wallets/dealer/V1/credit", json={"amount_rupees": 10000, "note": "Advance", "reference_no": "UTR1"},
                headers={"Authorization": f"Bearer {token}"})
    bad = c.post("/api/admin/wallets/dealer/V1/credit", json={"amount_rupees": 0, "note": "x"}, headers={"Authorization": f"Bearer {token}"})
    anon = c.post("/api/admin/wallets/dealer/V1/credit", json={"amount_rupees": 5, "note": "x"})
    assert ok.status_code == 200 and ok.json()["got"]["amount_rupees"] == 10000 and bad.status_code == 400 and anon.status_code == 200

    async def read():
        log = await sc.activity_log(q="city", _=SUPER)
        return log, await db.admin_audit.count_documents({})
    log, n = asyncio.run(read())
    assert n == 1                                            # the failed one and the one without a login are not logged
    row = log["items"][0]
    assert row["action"] == "Added money to a distributor wallet" and row["target_name"] == "City Motors"
    assert row["actor_name"] == "Owner" and row["actor_title"] == "Super Admin"
    assert row["detail"] == {"amount_rupees": 10000, "note": "Advance", "reference_no": "UTR1"}
