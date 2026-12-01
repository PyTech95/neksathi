"""Search box, CSV downloads, renewal refund, money messages, TDS, the
low-balance alert and the faster lists."""
import asyncio
from datetime import timedelta

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient

from app import security
from app.routers import commerce as cm
from app.routers import wallet as wr
from app.routers.admin import content as content_mod
from app.routers.admin import dashboard as dash
from app.routers.admin import tools
from app.services import fcm
from app.services import payments as PAY
from app.services import shipping as ship_svc
from app.services import wallet as W
from app.utils import now_utc

SUPER = {"id": "S1", "name": "Owner", "is_admin": True}
QR_ONLY = {"id": "A1", "name": "QR desk", "is_admin": True, "admin_role": "staff", "admin_perms": ["qr"]}
DEALER = {"id": "DU1", "name": "City login", "is_dealer": True, "vendor_id": "V1"}


@pytest.fixture
def db(monkeypatch):
    d = AsyncMongoMockClient()["test"]
    for mod in (tools, cm, wr, W, PAY, content_mod, dash, security, ship_svc):
        monkeypatch.setattr(mod, "db", d)
    sent = []

    async def fake_push(recipients, data, **kw):
        sent.append((list(recipients), data))
    monkeypatch.setattr(fcm, "send_push", fake_push)
    d.sent = sent
    return d


async def body_of(resp) -> str:
    out = ""
    async for chunk in resp.body_iterator:
        out += chunk if isinstance(chunk, str) else chunk.decode()
    return out


async def _seed(db):
    now = now_utc()
    await db.users.insert_many([
        dict(SUPER), dict(QR_ONLY), dict(DEALER),
        {"id": "C1", "name": "Asha Verma", "phone": "+919812345678", "phone_norm": "919812345678", "email": "asha@example.com",
         "created_at": now - timedelta(days=3), "source": "dealer", "source_vendor_id": "V1"},
        {"id": "C2", "name": "=cmd|' /C calc'!A0", "phone": "+919800000002", "phone_norm": "919800000002", "created_at": now},
    ])
    await db.vendors.insert_many([{"id": "V1", "name": "City Motors", "city": "Pune", "phone": "9811111111", "commission_pct": 10},
                                  {"id": "V2", "name": "City Sub", "city": "Pune", "parent_vendor_id": "V1", "commission_pct": 6}])
    await db.vehicles.insert_one({"id": "VH1", "owner_id": "C1", "number_plate": "DL01AB1234", "vendor_id": "V2", "plan_id": "P1",
                                  "plan_name": "1 Year", "plan_expires_at": now + timedelta(days=400)})
    await db.plans.insert_one({"id": "P1", "code": "yearly", "name": "1 Year", "validity_days": 365, "price_cents": 30000})
    await db.qr_orders.insert_one({"id": "O1", "user_id": "C1", "status": "shipped", "paid": True, "paid_at": now, "number_plate": "DL01AB1234",
                                   "plan_name": "1 Year", "amount_paise": 49900, "provider": "razorpay", "courier": "DTDC", "tracking_no": "D8822",
                                   "created_at": now, "address": {"name": "Asha Verma", "city": "Pune", "pincode": "411001"}})
    await db.qr_inventory.insert_one({"id": "I1", "serial_no": "NS-0001-000101", "status": "unclaimed", "batch_label": "Dec batch"})
    await db.app_settings.insert_one({"_id": "money", "wallet_enforced": True, "tds_pct": 5})


def test_search_finds_by_number_plate_serial_and_name_and_respects_rights(db):
    async def go():
        await _seed(db)
        return (await tools.admin_search("98123 45678", SUPER), await tools.admin_search("dl 01 ab", SUPER),
                await tools.admin_search("NS-0001", QR_ONLY), await tools.admin_search("city", SUPER),
                await tools.admin_search("d8822", SUPER), await tools.admin_search("ab", SUPER), await tools.admin_search("asha (", QR_ONLY))
    by_phone, by_plate, qr, vend, track, short, none = asyncio.run(go())
    names = lambda r: [g["name"] for g in r["groups"]]
    assert names(by_phone) == ["Customers"] and by_phone["groups"][0]["items"][0]["to"] == "/admin/users/C1"
    assert "Vehicles and tags" in names(by_plate) and "QR orders" in names(by_plate)
    assert names(qr) == ["QR codes"] and qr["groups"][0]["items"][0]["title"] == "NS-0001-000101"
    assert names(vend) == ["Distributors"] and {i["title"] for i in vend["groups"][0]["items"]} == {"City Motors", "City Sub"}
    assert track["groups"][0]["items"][0]["to"] == "/admin/orders?q=D8822"
    assert short["groups"] == [] and none["groups"] == []          # too short; a QR-only admin never sees customers


def test_csv_downloads_are_safe_for_spreadsheets(db):
    async def go():
        await _seed(db)
        await db.withdrawals.insert_one({"id": "W1", "vendor_name": "City Motors", "amount_paise": 100000, "tds_pct": 5, "tds_paise": 5000,
                                         "status": "paid", "payout": {"method": "upi", "upi_id": "city@upi"}, "created_at": now_utc()})
        return (await body_of(await tools.users_csv(SUPER)), await body_of(await tools.orders_csv(SUPER)),
                await body_of(await tools.withdrawals_csv(SUPER)), await body_of(await tools.revenue_csv(SUPER)),
                await body_of(await tools.orders_csv(SUPER, date_from="2020-01-01", date_to="2020-01-31")))
    users, orders, wd, rev, none = asyncio.run(go())
    assert users.startswith("﻿Name,Mobile") and "Asha Verma,+919812345678" in users and "City Motors" in users
    assert "'=cmd" in users and "\n=cmd" not in users                    # a name can never start a formula
    assert "DL01AB1234" in orders and "499.00" in orders and "DTDC,D8822" in orders
    assert "1000.00,5,50.00,950.00" in wd and "city@upi" in wd
    assert "499.00" in rev and rev.count("\n") == 2                      # header + one day
    assert none.count("\n") == 1


def test_renewal_refund_takes_back_days_commission_and_wallet_money(db):
    async def go():
        await _seed(db)
        r = {"id": "R1", "user_id": "C1", "product_type": "vehicle", "target_id": "VH1", "plan_id": "P1", "amount_paise": 28000,
             "base_amount_paise": 30000, "wallet_used_paise": 2000, "paid": False, "created_at": now_utc()}
        await db.recharges.insert_one(dict(r))
        before = cm._aware((await db.vehicles.find_one({"id": "VH1"}))["plan_expires_at"])
        await cm._complete_recharge(r, "pay_1")
        mid = cm._aware((await db.vehicles.find_one({"id": "VH1"}))["plan_expires_at"])
        bal_mid = (await W.balance("dealer", "V2"), await W.balance("dealer", "V1"))
        out = await tools.recharge_mark_refunded("R1", SUPER)
        after = cm._aware((await db.vehicles.find_one({"id": "VH1"}))["plan_expires_at"])
        try:
            await tools.recharge_mark_refunded("R1", SUPER)
            twice = "ok"
        except HTTPException as e:
            twice = e.status_code
        return before, mid, after, bal_mid, out, twice, (await W.balance("dealer", "V2"), await W.balance("dealer", "V1")), \
            await W.balance("customer", "C1"), (await W.sales_total("V2"))["paise"]
    before, mid, after, bal_mid, out, twice, bal_end, cust, sales = asyncio.run(go())
    assert (mid - before).days == 365 and abs((after - before).total_seconds()) < 5
    assert bal_mid == (1800, 1200)                                        # 6% to the sub, the other 4% to the distributor
    assert out["days_removed"] == 365 and out["commission_reversed_paise"] == 3000 and out["wallet_returned_paise"] == 2000
    assert bal_end == (0, 0) and cust == 2000 and sales == 0 and twice == 409


def test_withdraw_with_tds_and_messages_to_admin_and_distributor(db):
    async def go():
        await _seed(db)
        await W.credit("dealer", "V1", 500000, "commission", note="Commission")
        try:
            await wr.dealer_withdraw(wr.WithdrawIn(amount_rupees=1000, method="upi", upi_id="city@upi", pan="BAD"), DEALER)
            bad = "ok"
        except HTTPException as e:
            bad = e.status_code
        w = await wr.dealer_withdraw(wr.WithdrawIn(amount_rupees=1000, method="upi", upi_id="city@upi", pan="abcde1234f"), DEALER)
        view = await wr.dealer_wallet(DEALER)
        paid = await wr.admin_withdrawal_pay(w["id"], wr.WithdrawPayIn(reference_no="UTR99"), SUPER)
        return bad, w, view, paid
    bad, w, view, paid = asyncio.run(go())
    assert bad == 400
    assert w["tds_pct"] == 5 and w["tds_paise"] == 5000 and w["net_paise"] == 95000 and w["pan"] == "ABCDE1234F"
    assert view["tds_pct"] == 5 and view["pan"] == "ABCDE1234F" and paid["status"] == "paid"
    to_admin = [m for m in db.sent if m[1]["title"] == "New withdraw request"]
    to_dealer = [m for m in db.sent if m[1]["title"] == "Withdrawal paid"]
    assert to_admin[0][0] == ["S1"] and "City Motors" in to_admin[0][1]["message"]
    assert to_dealer[0][0] == ["DU1"] and "₹950" in to_dealer[0][1]["message"] and "UTR99" in to_dealer[0][1]["message"]


def test_wallet_credit_and_low_balance_messages(db):
    async def go():
        await _seed(db)
        await wr.admin_wallet_credit("V1", wr.AdminWalletIn(amount_rupees=500, note="Advance by UPI"), SUPER)
        first, second = await W.low_balance_alert("V1"), await W.low_balance_alert("V1")       # only once a day
        await W.credit("dealer", "V1", 500000, "admin_credit", note="More")
        return first, second, await W.low_balance_alert("V1")
    first, second, healthy = asyncio.run(go())
    titles = [m[1]["title"] for m in db.sent if m[0] == ["DU1"]]
    assert titles == ["Money added to your wallet", "Wallet balance is low"] and (first, second, healthy) == (True, False, False)
    assert "₹500" in db.sent[0][1]["message"]


def test_tds_is_a_super_admin_setting(db):
    async def go():
        await _seed(db)
        return await wr.admin_money_settings_save(wr.MoneySettingsIn(tds_pct=2), SUPER), await wr.admin_money_settings(SUPER)
    saved, read = asyncio.run(go())
    assert saved["tds_pct"] == 2 and read["tds_pct"] == 2


def test_lists_can_leave_photos_out_and_counts_use_the_database(db):
    async def go():
        now = now_utc()
        await db.users.insert_one({"id": "C1", "name": "Asha", "phone": "98"})
        await db.intruder_events.insert_many([{"id": "E1", "user_id": "C1", "photo_base64": "A" * 200, "created_at": now},
                                              {"id": "E2", "user_id": "C1", "created_at": now - timedelta(minutes=1)}])
        await db.incidents.insert_one({"id": "N1", "type": "theft", "number_plate": "DL1", "status": "open", "created_at": now,
                                       "evidence_photo_base64": "data:image/jpeg;base64,AAAA"})
        await db.notifications.insert_many([{"id": "1", "status": "sent", "channel": "sms"}, {"id": "2", "status": "failed", "channel": "whatsapp"},
                                            {"id": "3", "status": "sent", "channel": "whatsapp"}])
        light = await content_mod.admin_intruder_events(SUPER, photos=0)
        heavy = await content_mod.admin_intruder_events(SUPER)
        photo = await content_mod.admin_intruder_photo("E1", SUPER)
        inc = await content_mod.admin_incidents(SUPER, photos=0)
        inc_photos = await content_mod.admin_incident_photos("N1", SUPER)
        notes = await content_mod.admin_notifications(SUPER)
        return light, heavy, photo, inc, inc_photos, notes
    light, heavy, photo, inc, inc_photos, notes = asyncio.run(go())
    assert light["total"] == 2 and "photo_base64" not in light["items"][0] and [e["has_photo"] for e in light["items"]] == [True, False]
    assert heavy["items"][0]["photo_base64"] and photo["photo_base64"] == "A" * 200
    assert inc["results"][0]["evidence_photo_base64"] is None and inc["results"][0]["has_evidence_photo"] and inc["matching"] == 1
    assert inc_photos["evidence_photo_base64"].startswith("data:image")
    assert notes["stats"] == {"total": 3, "sent": 2, "mock": 0, "failed": 1, "skipped": 0, "whatsapp": 2, "sms": 1}


def test_tool_apis_follow_the_rights():
    acc = {"is_admin": True, "admin_role": "staff", "admin_perms": ["finance"]}
    qr = {"is_admin": True, "admin_role": "staff", "admin_perms": ["qr"]}
    assert security.admin_can_call(qr, "/api/admin/search") and security.admin_can_call(acc, "/api/admin/revenue/export.csv")
    assert not security.admin_can_call(qr, "/api/admin/users/export.csv") and not security.admin_can_call(qr, "/api/admin/withdrawals/export.csv")
    assert security.admin_can_call(acc, "/api/admin/recharges/R1/refund", "POST") and not security.admin_can_call(qr, "/api/admin/recharges/R1/refund", "POST")


def test_support_enquiries_and_call_logs_come_one_page_at_a_time(db, monkeypatch):
    from app.routers import calls
    monkeypatch.setattr(calls, "db", db)

    async def go():
        now = now_utc()
        await db.support_tickets.insert_many([{"id": f"T{i}", "status": "open" if i % 2 else "resolved", "created_at": now - timedelta(minutes=i)} for i in range(7)])
        await db.contact_enquiries.insert_many([{"id": f"E{i}", "subject": f"s{i}", "created_at": now - timedelta(minutes=i), **({"status": "closed"} if i == 0 else {})} for i in range(5)])
        await db.call_records.insert_many([{"id": f"K{i}", "kind": "incident", "provider": "mock", "created_at": now - timedelta(minutes=i)} for i in range(6)])
        t1 = await content_mod.admin_list_tickets(SUPER, limit=3)
        t2 = await content_mod.admin_list_tickets(SUPER, limit=3, skip=6)
        t_open = await content_mod.admin_list_tickets(SUPER, status_filter="open", limit=50)
        e_old = await content_mod.admin_list_contacts(SUPER)                       # an older screen sends nothing
        e_new = await content_mod.admin_list_contacts(SUPER, status="new", limit=2, skip=2)
        c = await calls.admin_call_records(SUPER, limit=4, skip=4)
        return t1, t2, t_open, e_old, e_new, c
    t1, t2, t_open, e_old, e_new, c = asyncio.run(go())
    assert [x["id"] for x in t1["results"]] == ["T0", "T1", "T2"] and t1["total"] == 7 and [x["id"] for x in t2["results"]] == ["T6"]
    assert t_open["total"] == 3 and e_old["count"] == 5 and e_old["total"] == 5
    assert e_new["total"] == 4 and [x["id"] for x in e_new["results"]] == ["E3", "E4"]   # no status saved = still new
    assert c["matching"] == 6 and [x["id"] for x in c["results"]] == ["K4", "K5"]


def test_sample_blackspots_are_added_once_and_stay_removed(db, monkeypatch):
    from app import startup
    monkeypatch.setattr(startup, "db", db)

    async def go():
        await startup._seed_blackspots()
        first = await db.blackspots.count_documents({})
        await db.blackspots.delete_many({})            # the admin removed the sample zones
        await startup._seed_blackspots()               # the server restarts
        return first, await db.blackspots.count_documents({})
    first, after = asyncio.run(go())
    assert first == 4 and after == 0
