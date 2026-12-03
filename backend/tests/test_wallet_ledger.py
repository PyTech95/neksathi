"""Distributor wallet, commission, sub-distributors and withdraw requests."""
import asyncio

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient

from app.routers import commerce as cm
from app.routers import wallet as wr
from app.services import payments as PAY
from app.services import wallet as W
from app.utils import now_utc

SUPER = {"id": "S1", "name": "Owner", "is_admin": True}
DEALER = {"id": "DU1", "name": "Dealer One", "is_dealer": True, "vendor_id": "V1"}
SUBUSER = {"id": "DU2", "name": "Sub One", "is_dealer": True, "vendor_id": "V2"}
PLAN = {"id": "P999", "code": "family", "name": "Family", "price_cents": 99900, "validity_days": 365}
PLAN99 = {"id": "P99", "code": "car", "name": "Car", "price_cents": 9900, "validity_days": 365}


def _db(monkeypatch, enforced=True):
    db = AsyncMongoMockClient()["test"]
    for mod in (cm, wr, W, PAY):
        monkeypatch.setattr(mod, "db", db)

    async def seed():
        await db.vendors.insert_many([
            {"id": "V1", "name": "City Motors", "active": True, "commission_pct": 20.0},
            {"id": "V2", "name": "Sub Shop", "active": True, "parent_vendor_id": "V1", "commission_pct": 12.0},
        ])
        await db.plans.insert_many([dict(PLAN), dict(PLAN99)])
        await db.app_settings.insert_one({"_id": "money", "wallet_enforced": enforced})
        for i in range(1, 6):
            await db.qr_inventory.insert_one({"id": f"I{i}", "serial_no": f"NS-0001-00000{i}", "qr_id": f"Q{i}",
                                              "status": "sold", "sold_vendor_id": "V1", "sold_to_vendor": "City Motors",
                                              "sticker_count": 2})      # one QR on two stickers: enough for a car
    asyncio.run(seed())

    async def fake_otp_send(phone):
        return {"channel": "sms", "dev_code": "123456"}

    async def fake_otp_check(phone, code):
        return code == "123456"

    async def dry_cfg():
        return {"dry_run": True, "key_id": "", "key_secret": "", "webhook_secret": "", "enabled": True}
    monkeypatch.setattr(cm, "_otp_send", fake_otp_send)
    monkeypatch.setattr(cm, "_otp_check", fake_otp_check)
    monkeypatch.setattr(cm, "rzp_cfg", dry_cfg)
    return db


async def _assign(user, serial, mobile="9812345678", plan="P999", mode=None, plate="hr 26 dk-8337"):
    start = await cm.dealer_assign_start(cm.AssignStartIn(
        serial_no=serial, customer_name="Sunil Kumar", customer_mobile=mobile, number_plate=plate,
        plan_id=plan, payment_mode=mode), user=user)
    done = await cm.dealer_assign_verify(cm.AssignVerifyIn(assign_id=start["assign_id"], code="123456"), user=user)
    return start, done


def test_admin_credit_then_cash_activation_deducts_price_and_pays_commission(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        await wr.admin_wallet_credit("V1", wr.AdminWalletIn(amount_rupees=10000, note="Advance by UPI", reference_no="UTR1"), admin=SUPER)
        start, done = await _assign(DEALER, "NS-0001-000001")
        bal = await W.balance("dealer", "V1")
        led = await wr.dealer_wallet_ledger(user=DEALER)
        veh = await db.vehicles.find_one({"id": done["vehicle_id"]})
        cust = await W.ledger("customer", done["customer_id"])
        return start, done, bal, led, veh, cust

    start, done, bal, led, veh, cust = asyncio.run(go())
    assert start["wallet_after_paise"] == 1000000 - 99900
    # 10,000 - 999 + 20% commission (199.80)
    assert bal == 1000000 - 99900 + 19980
    assert done["commission_paise"] == 19980 and done["wallet_balance_paise"] == bal
    assert asyncio.run(W.sales_total("V1")) == {"paise": 99900, "count": 1}
    assert [e["type"] for e in led["items"]] == ["commission", "plan_activation", "admin_credit"]
    assert led["items"][1]["amount_paise"] == -99900 and led["items"][1]["balance_after_paise"] == 900100
    assert led["items"][1]["ref"]["serial_no"] == "NS-0001-000001"
    assert veh["number_plate"] == "HR26DK8337" and veh["vendor_id"] == "V1"
    # the customer sees the payment in their own history, balance unchanged
    assert sorted(e["type"] for e in cust["items"]) == ["cash_payment", "plan_activation"]


def test_insufficient_balance_blocks_activation_and_saves_nothing(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        await W.credit("dealer", "V1", 50000, "admin_credit", note="small")
        try:
            await _assign(DEALER, "NS-0001-000001")
            return None
        except HTTPException as e:
            return e, await W.balance("dealer", "V1"), await db.vehicles.count_documents({}), \
                (await db.qr_inventory.find_one({"id": "I1"}))["status"]

    e, bal, vehicles, status = asyncio.run(go())
    assert e.status_code == 402 and "Low wallet balance" in e.detail
    assert bal == 50000 and vehicles == 0 and status == "sold"


def test_two_activations_at_once_never_go_below_zero(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        await W.credit("dealer", "V1", 150000, "admin_credit", note="covers one plan only")
        a = await cm.dealer_assign_start(cm.AssignStartIn(serial_no="NS-0001-000001", customer_mobile="9811111111",
                                                         number_plate="DL1CAA1111", plan_id="P999"), user=DEALER)
        b = await cm.dealer_assign_start(cm.AssignStartIn(serial_no="NS-0001-000002", customer_mobile="9822222222",
                                                         number_plate="DL1CAA2222", plan_id="P999"), user=DEALER)
        res = await asyncio.gather(
            cm.dealer_assign_verify(cm.AssignVerifyIn(assign_id=a["assign_id"], code="123456"), user=DEALER),
            cm.dealer_assign_verify(cm.AssignVerifyIn(assign_id=b["assign_id"], code="123456"), user=DEALER),
            return_exceptions=True)
        return res, await W.balance("dealer", "V1"), await db.vehicles.count_documents({})

    res, bal, vehicles = asyncio.run(go())
    ok = [r for r in res if isinstance(r, dict)]
    bad = [r for r in res if isinstance(r, HTTPException)]
    assert len(ok) == 1 and len(bad) == 1 and bad[0].status_code == 402
    assert vehicles == 1 and bal >= 0
    assert bal == 150000 - 99900 + 19980


def test_failed_activation_gives_the_money_back(monkeypatch):
    db = _db(monkeypatch)

    async def boom(*a, **k):
        raise RuntimeError("database hiccup")

    async def go():
        await W.credit("dealer", "V1", 500000, "admin_credit", note="advance")
        start = await cm.dealer_assign_start(cm.AssignStartIn(serial_no="NS-0001-000001", customer_mobile="9811111111",
                                                             number_plate="DL1CAA1111", plan_id="P999"), user=DEALER)
        monkeypatch.setattr(cm, "_activate_plan", boom)
        with pytest.raises(RuntimeError):
            await cm.dealer_assign_verify(cm.AssignVerifyIn(assign_id=start["assign_id"], code="123456"), user=DEALER)
        led = await W.ledger("dealer", "V1")
        return (await W.balance("dealer", "V1"), [e["type"] for e in led["items"]],
                await db.vehicles.count_documents({}), (await db.qr_inventory.find_one({"id": "I1"}))["status"],
                (await db.assign_requests.find_one({"id": start["assign_id"]}))["used"])

    bal, types, vehicles, status, used = asyncio.run(go())
    assert bal == 500000 and types == ["reversal", "plan_activation", "admin_credit"]
    assert vehicles == 0 and status == "sold" and used is False


def test_online_payment_does_not_touch_the_dealer_wallet(monkeypatch):
    db = _db(monkeypatch)

    async def live_cfg():
        return {"dry_run": False, "key_id": "rzp_test_x", "key_secret": "sec", "webhook_secret": "", "enabled": True}

    async def fake_order(amount, receipt, customer=None):
        return {"provider": "razorpay", "order_id": "order_ABC", "dry_run": False, "key_id": "rzp_test_x"}

    monkeypatch.setattr(cm, "rzp_cfg", live_cfg)
    monkeypatch.setattr(cm, "_create_provider_order", fake_order)
    monkeypatch.setattr(cm, "_verify_sig", lambda oid, pid, sig, sec: oid == "order_ABC" and sig == "good")

    async def go():
        start, step = await _assign(DEALER, "NS-0001-000001", mode="online")     # wallet is empty: still allowed
        not_yet = await db.vehicles.count_documents({})
        try:
            await cm.dealer_assign_pay_verify(cm.AssignPayVerifyIn(assign_id=start["assign_id"], razorpay_payment_id="pay_1",
                                                                   razorpay_signature="bad"), user=DEALER)
            bad = None
        except HTTPException as e:
            bad = e.status_code
        done = await cm.dealer_assign_pay_verify(cm.AssignPayVerifyIn(assign_id=start["assign_id"], razorpay_payment_id="pay_1",
                                                                      razorpay_signature="good"), user=DEALER)
        led = await W.ledger("dealer", "V1")
        return step, not_yet, bad, done, [e["type"] for e in led["items"]], await W.balance("dealer", "V1")

    step, not_yet, bad, done, types, bal = asyncio.run(go())
    assert step["payment_required"] is True and step["amount_paise"] == 99900 and not_yet == 0
    assert bad == 400 and done["ok"] and done["payment_mode"] == "online"
    assert types == ["commission"] and bal == 19980          # no debit, commission only


def test_commission_on_renewal_and_setting_can_switch_it_off(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        await W.credit("dealer", "V1", 500000, "admin_credit", note="advance")
        _, done = await _assign(DEALER, "NS-0001-000001", plan="P99")
        before = await W.balance("dealer", "V1")
        rec = {"id": "R1", "user_id": done["customer_id"], "product_type": "vehicle", "target_id": done["vehicle_id"],
               "vehicle_id": done["vehicle_id"], "plan_id": "P99", "amount_paise": 9900, "base_amount_paise": 9900, "paid": False}
        await db.recharges.insert_one(dict(rec))
        await cm._complete_recharge(rec, "pay_r1")
        again = await cm._complete_recharge(rec, "pay_r1")           # webhook repeats: nothing more
        after_renewal = await W.balance("dealer", "V1")
        await W.save_money_settings({"commission_on_renewal": False})
        rec2 = dict(rec, id="R2")
        await db.recharges.insert_one(dict(rec2))
        await cm._complete_recharge(rec2, "pay_r2")
        after_off = await W.balance("dealer", "V1")
        # an upgrade to a higher plan still pays
        rec3 = dict(rec, id="R3", plan_id="P999", amount_paise=99900, base_amount_paise=99900)
        await db.recharges.insert_one(dict(rec3))
        await cm._complete_recharge(rec3, "pay_r3")
        return before, again, after_renewal, after_off, await W.balance("dealer", "V1")

    before, again, after_renewal, after_off, after_upgrade = asyncio.run(go())
    assert again is None
    assert after_renewal - before == 1980            # 20% of Rs 99
    assert after_off == after_renewal
    assert after_upgrade - after_off == 19980        # 20% of Rs 999


def test_sub_distributor_gets_stock_balance_and_split_commission(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        await W.credit("dealer", "V1", 500000, "admin_credit", note="advance")
        made = await wr.dealer_sub_create(wr.SubIn(name="Ravi Auto", contact_name="Ravi Kumar", phone="9876543210", city="Rohtak",
                                                   email="ravi@x.in", password="secret1", commission_pct=12), user=DEALER)
        sub_user = await db.users.find_one({"email": "ravi@x.in"})
        stock = await wr.dealer_sub_give_stock(made["id"], wr.SubStockIn(count=2), user=DEALER)
        await wr.dealer_sub_give_balance(made["id"], wr.SubBalanceIn(amount_rupees=2000, note="starting balance"), user=DEALER)
        parent_before = await W.balance("dealer", "V1")
        _, done = await _assign(sub_user, "NS-0001-000001")
        # the distributor can no longer activate a QR that was given to the sub
        try:
            await _assign(DEALER, "NS-0001-000002", mobile="9800000000")
            wrong = None
        except HTTPException as e:
            wrong = e.status_code
        subs = await wr.dealer_subs(user=DEALER)
        return made, stock, parent_before, await W.balance("dealer", "V1"), await W.balance("dealer", made["id"]), done, wrong, subs

    made, stock, parent_before, parent_after, sub_bal, done, wrong, subs = asyncio.run(go())
    assert made["commission_pct"] == 12 and stock["moved"] == 2
    assert stock["serial_from"] == "NS-0001-000001" and stock["my_stock"]["available"] == 3
    assert parent_before == 500000 - 200000
    assert sub_bal == 200000 - 99900 + 11988                 # sub: 12% of 999
    assert parent_after - parent_before == 7992              # distributor keeps 20% - 12% = 8%
    assert done["commission_paise"] == 11988 and wrong == 403
    mine = next(x for x in subs["items"] if x["id"] == made["id"])
    assert mine["stock"] == {"total": 2, "available": 1, "activated": 1}
    assert mine["customers"] == 1 and subs["can_manage"] is True


def test_sub_distributor_guards(monkeypatch):
    db = _db(monkeypatch)

    async def codes():
        out = []
        for call in (
            lambda: wr.dealer_sub_create(wr.SubIn(name="Too High", phone="9876543210", email="a@x.in", password="secret1", commission_pct=25), user=DEALER),
            lambda: wr.dealer_sub_create(wr.SubIn(name="city motors", phone="9876543210", email="b@x.in", password="secret1", commission_pct=5), user=DEALER),
            lambda: wr.dealer_sub_create(wr.SubIn(name="Nested", phone="9876543210", email="c@x.in", password="secret1", commission_pct=5), user=SUBUSER),
            lambda: wr.dealer_sub_give_balance("V2", wr.SubBalanceIn(amount_rupees=100), user=DEALER),          # empty wallet
            lambda: wr.dealer_wallet_recharge_create(wr.WalletRechargeIn(amount_rupees=20000), user=SUBUSER),   # sub cannot recharge
            lambda: wr.dealer_withdraw(wr.WithdrawIn(amount_rupees=600, method="upi", upi_id="a@upi"), user=SUBUSER),
        ):
            try:
                await call()
                out.append(None)
            except HTTPException as e:
                out.append(e.status_code)
        return out

    assert asyncio.run(codes()) == [400, 400, 403, 400, 403, 403]


def test_recharge_minimum_dry_run_block_and_single_credit(monkeypatch):
    db = _db(monkeypatch)

    async def live_cfg():
        return {"dry_run": False, "key_id": "k", "key_secret": "sec", "webhook_secret": "", "enabled": True}

    async def fake_order(amount, receipt, customer=None):
        return {"provider": "razorpay", "order_id": "order_W1", "dry_run": False, "key_id": "k"}

    async def go():
        out = {}
        try:
            await wr.dealer_wallet_recharge_create(wr.WalletRechargeIn(amount_rupees=20000), user=DEALER)
        except HTTPException as e:
            out["dry"] = e.status_code                       # a test gateway must not fill a real wallet
        monkeypatch.setattr(cm, "rzp_cfg", live_cfg)
        monkeypatch.setattr(cm, "_create_provider_order", fake_order)
        monkeypatch.setattr(cm, "_verify_sig", lambda oid, pid, sig, sec: oid == "order_W1" and sig == "good")
        try:
            await wr.dealer_wallet_recharge_create(wr.WalletRechargeIn(amount_rupees=5000), user=DEALER)
        except HTTPException as e:
            out["min"] = (e.status_code, e.detail)
        made = await wr.dealer_wallet_recharge_create(wr.WalletRechargeIn(amount_rupees=10000), user=DEALER)
        body = wr.WalletRechargeVerifyIn(recharge_id=made["recharge_id"], razorpay_payment_id="pay_w", razorpay_signature="good")
        await wr.dealer_wallet_recharge_verify(body, user=DEALER)
        await wr.dealer_wallet_recharge_verify(body, user=DEALER)                       # app retries
        await wr.complete_wallet_recharge(await db.wallet_recharges.find_one({"id": made["recharge_id"]}), "pay_w")  # webhook
        out["bal"] = await W.balance("dealer", "V1")
        out["view"] = await wr.dealer_wallet(user=DEALER)
        return out

    out = asyncio.run(go())
    assert out["dry"] == 503
    assert out["min"][0] == 400 and "10,000" in out["min"][1]
    assert out["bal"] == 1000000
    assert out["view"]["min_recharge_paise"] == 0 and out["view"]["first_recharge_done"] is True


def test_withdraw_only_commission_then_pay_or_reject(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        await W.credit("dealer", "V1", 500000, "admin_credit", note="advance")
        await _assign(DEALER, "NS-0001-000001")                                  # earns 199.80
        await W.save_money_settings({"min_withdraw_paise": 10000})
        out = {"can": await W.withdrawable("V1")}
        try:
            await wr.dealer_withdraw(wr.WithdrawIn(amount_rupees=500, method="upi", upi_id="dealer@upi"), user=DEALER)
        except HTTPException as e:
            out["too_much"] = e.status_code                                      # advance money cannot be withdrawn
        req = await wr.dealer_withdraw(wr.WithdrawIn(amount_rupees=150, method="bank", account_name="City Motors",
                                                     account_no="1234567890123", ifsc="hdfc0001234"), user=DEALER)
        out["held"] = await W.balance("dealer", "V1")
        try:
            await wr.dealer_withdraw(wr.WithdrawIn(amount_rupees=100, method="upi", upi_id="dealer@upi"), user=DEALER)
        except HTTPException as e:
            out["second"] = e.status_code
        out["req"] = req
        out["admin_list"] = await wr.admin_withdrawals(status="pending", _=SUPER)
        rej = await wr.admin_withdrawal_reject(req["id"], wr.WithdrawRejectIn(reason="Wrong account number"), admin=SUPER)
        out["after_reject"] = await W.balance("dealer", "V1")
        try:
            await wr.admin_withdrawal_pay(req["id"], wr.WithdrawPayIn(reference_no="UTR9"), admin=SUPER)
        except HTTPException as e:
            out["closed"] = e.status_code
        req2 = await wr.dealer_withdraw(wr.WithdrawIn(amount_rupees=199.80, method="upi", upi_id="dealer@upi"), user=DEALER)
        paid = await wr.admin_withdrawal_pay(req2["id"], wr.WithdrawPayIn(reference_no="UTR10"), admin=SUPER)
        out.update(rej=rej, paid=paid, final=await W.balance("dealer", "V1"), left=await W.withdrawable("V1"))
        return out

    o = asyncio.run(go())
    start = 500000 - 99900 + 19980
    assert o["can"] == 19980 and o["too_much"] == 400
    assert o["held"] == start - 15000 and o["second"] == 409
    assert o["req"]["account_no_masked"].endswith("0123") and "account_no" not in o["req"]
    assert o["admin_list"]["items"][0]["account_no"] == "1234567890123" and o["admin_list"]["pending"] == 1
    assert o["rej"]["status"] == "rejected" and o["after_reject"] == start and o["closed"] == 409
    assert o["paid"]["status"] == "paid" and o["final"] == start - 19980 and o["left"] == 0


def test_wallet_switched_off_keeps_old_behaviour(monkeypatch):
    db = _db(monkeypatch, enforced=False)

    async def go():
        start, done = await _assign(DEALER, "NS-0001-000001")       # empty wallet, still activates
        return start, done, await db.wallet_ledger.count_documents({})

    start, done, entries = asyncio.run(go())
    assert done["ok"] and start["wallet_enforced"] is False and entries == 0


def test_admin_report_terms_and_manual_entries_need_super_admin_and_a_note(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        await wr.admin_wallet_credit("V1", wr.AdminWalletIn(amount_rupees=3000, note="Cash advance"), admin=SUPER)
        await wr.admin_wallet_debit("V1", wr.AdminWalletIn(amount_rupees=500, note="Wrong entry"), admin=SUPER)
        try:
            await wr.admin_wallet_debit("V1", wr.AdminWalletIn(amount_rupees=5000, note="Too much"), admin=SUPER)
            over = None
        except HTTPException as e:
            over = e.status_code
        view = await wr.admin_wallet_terms("V1", wr.DealerTermsIn(commission_pct=15, min_first_recharge_rupees=5000), admin=SUPER)
        back = await wr.admin_wallet_terms("V1", wr.DealerTermsIn(use_default_commission=True), admin=SUPER)
        rep = await wr.admin_wallets_dealers(_=SUPER)
        return over, view, back, rep

    over, view, back, rep = asyncio.run(go())
    assert over == 400 and view["commission_pct"] == 15 and back["commission_pct"] == 10      # default from settings
    assert {"sales_paise", "active_customers", "spent_paise"} <= set(rep["items"][0])
    row = next(r for r in rep["items"] if r["vendor_id"] == "V1")
    assert row["balance_paise"] == 250000 and rep["totals"]["balance_paise"] == 250000
    sub = next(r for r in rep["items"] if r["vendor_id"] == "V2")
    assert sub["is_sub"] and sub["parent_name"] == "City Motors"
    with pytest.raises(Exception):
        wr.AdminWalletIn(amount_rupees=100, note="")                 # a manual entry needs a note


def test_money_settings_round_trip_and_pct_rounding(monkeypatch):
    _db(monkeypatch)

    async def go():
        return await wr.admin_money_settings_save(wr.MoneySettingsIn(
            default_commission_pct=12.5, min_first_recharge_rupees=15000, friend_discount_pct=10, max_reward_rupees=100), admin=SUPER)

    s = asyncio.run(go())
    assert s["default_commission_pct"] == 12.5 and s["min_first_recharge_rupees"] == 15000 and s["max_reward_rupees"] == 100
    assert W.pct_of(49900, 10) == 4990 and W.pct_of(99900, 12.5) == 12488 and W.pct_of(0, 10) == 0
    assert W.rupees_to_paise(199.80) == 19980


def test_rename_keeps_stock_and_delete_is_blocked_when_money_or_people_exist(monkeypatch):
    from app.routers.admin import content as ct
    from app.schemas import VendorIn
    db = _db(monkeypatch)
    monkeypatch.setattr(ct, "db", db)

    async def go():
        await db.vendors.update_one({"id": "V1"}, {"$set": {"created_at": now_utc()}})
        await ct.admin_vendor_update("V1", VendorIn(name="City Motors Gurugram"), _=SUPER)
        named = await db.qr_inventory.count_documents({"sold_to_vendor": "City Motors Gurugram"})
        made = await wr.dealer_sub_create(wr.SubIn(name="Ravi Auto", phone="9876543210", email="ravi@x.in", password="secret1", commission_pct=5), user=DEALER)
        moved = await wr.dealer_sub_give_stock(made["id"], wr.SubStockIn(count=2), user=DEALER)      # still works after the rename
        out = []
        for vid in ("V1", made["id"]):
            try:
                await ct.admin_vendor_delete(vid, _=SUPER)
                out.append(None)
            except HTTPException as e:
                out.append(e.status_code)
        listed = await ct.admin_vendors_list(_=SUPER)
        return named, moved["moved"], out, listed

    named, moved, out, listed = asyncio.run(go())
    assert named == 5 and moved == 2
    assert out == [400, None]                 # has sub-distributors -> blocked; an empty new sub can be deleted
    sub = next(v for v in listed["items"] if v["id"] == "V2")
    assert sub["parent_name"] == "City Motors Gurugram"


def test_payment_history_lists_only_money_paid_in(monkeypatch):
    """The distributor page's payment history: advances, recharges and what an
    admin took back, never sales or commission."""
    _db(monkeypatch)

    async def go():
        await wr.admin_wallet_credit("V1", wr.AdminWalletIn(amount_rupees=10000, note="Advance by UPI", reference_no="UTR1"), admin=SUPER)
        await wr.admin_wallet_credit("V1", wr.AdminWalletIn(amount_rupees=5000, note="Cash at office"), admin=SUPER)
        await wr.admin_wallet_debit("V1", wr.AdminWalletIn(amount_rupees=500, note="Entered twice by mistake"), admin=SUPER)
        await _assign(DEALER, "NS-0001-000001")            # a sale: plan_activation + commission entries
        everything = await wr.admin_wallet_dealer("V1", _=SUPER)
        pay = await wr.admin_wallet_dealer("V1", type="payments", _=SUPER)
        newest = await wr.admin_wallet_dealer("V1", type="payments", limit=1, _=SUPER)
        two = await wr.admin_wallet_dealer("V1", type="admin_credit, admin_debit", _=SUPER)
        one = await wr.admin_wallet_dealer("V1", type="commission", _=SUPER)
        return everything, pay, newest, two, one

    everything, pay, newest, two, one = asyncio.run(go())
    assert {e["type"] for e in everything["items"]} >= {"admin_credit", "admin_debit", "plan_activation", "commission"}
    assert [e["type"] for e in pay["items"]] == ["admin_debit", "admin_credit", "admin_credit"]      # newest first
    assert [e["amount_paise"] for e in pay["items"]] == [-50000, 500000, 1000000]
    assert pay["items"][2]["reference_no"] == "UTR1" and pay["items"][2]["actor_name"] == "Owner"
    assert pay["total"] == 3 and newest["total"] == 3 and len(newest["items"]) == 1
    assert pay["wallet"]["recharged_paise"] == 1500000 and pay["wallet"]["removed_paise"] == 50000
    assert two["total"] == 3
    assert [e["type"] for e in one["items"]] == ["commission"]
