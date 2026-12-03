"""Referral program in rupees: friend's discount, referrer's reward, admin
settings, the safety rules, and the admin report."""
import asyncio

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient

from app.routers import commerce as cm
from app.routers import wallet as wr
from app.routers.admin import referrals as rf
from app.routers.admin import users as au
from app.services import payments as PAY
from app.services import wallet as W

R = {"id": "R1", "name": "Rajeev Singh", "phone_verified": True}          # referrer
F = {"id": "F1", "name": "Anita Sharma", "phone_verified": True}          # friend
SUPER = {"id": "S1", "name": "Owner", "is_admin": True}
DEALER = {"id": "DU1", "name": "Dealer", "is_dealer": True, "vendor_id": "V1"}
ADDR = cm.AddressIn(name="Anita Sharma", phone="9811100000", line1="5 Park Street", city="Delhi", pincode="110001")


def _db(monkeypatch):
    db = AsyncMongoMockClient()["test"]
    for mod in (cm, wr, rf, au, W, PAY):
        monkeypatch.setattr(mod, "db", db)

    async def dry_cfg():
        return {"dry_run": True, "key_id": "", "key_secret": "", "webhook_secret": "", "enabled": True}

    async def otp_send(phone):
        return {"channel": "sms", "dev_code": "123456"}

    async def otp_check(phone, code):
        return True
    monkeypatch.setattr(cm, "rzp_cfg", dry_cfg)
    monkeypatch.setattr(cm, "_otp_send", otp_send)
    monkeypatch.setattr(cm, "_otp_check", otp_check)

    async def seed():
        await db.users.insert_many([
            dict(R, referral_code="RAJ123", phone="+919812345678", phone_norm="919812345678", fcm_tokens=["tokR"], source="direct"),
            dict(F, phone="+919811100000", phone_norm="919811100000", fcm_tokens=["tokF"], source="direct"),
        ])
        await db.vehicles.insert_one({"id": "VF", "owner_id": "F1", "number_plate": "DL1CAA1111"})
        await db.plans.insert_many([{"id": "P499", "code": "plus", "name": "Plus", "price_cents": 49900, "validity_days": 365},
                                    {"id": "P999", "code": "family", "name": "Family", "price_cents": 99900, "validity_days": 365}])
        await db.vendors.insert_one({"id": "V1", "name": "City Motors", "active": True})
    asyncio.run(seed())
    return db


async def _buy(user, plan="P499", vehicle="VF"):
    made = await cm.order_create(cm.OrderCreateIn(vehicle_id=vehicle, plan_id=plan, address=ADDR), user=user)
    await cm.order_verify(cm.OrderVerifyIn(qr_order_id=made["qr_order_id"]), user=user)
    return made


def test_friend_gets_discount_and_referrer_gets_rupees_once(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        applied = await cm.apply_referral(cm.RefApplyIn(code="raj123"), user=F)
        quote = await cm.checkout_quote(product_type="vehicle", plan_id="P499", vehicle_id="VF", user=F)
        first = await _buy(F)
        after_first = await W.balance("customer", "R1")
        second = await _buy(F, plan="P999")                        # a later purchase: no discount, no second reward
        mine = await cm.my_referral(request=None, user=R)
        led = await W.ledger("customer", "R1")
        return applied, quote, first, after_first, second, await W.balance("customer", "R1"), mine, led["items"][0], \
            await db.users.find_one({"id": "F1"})

    applied, quote, first, after_first, second, final, mine, entry, friend = asyncio.run(go())
    assert "10% off" in applied["note"]
    # the sheet's example: Rs 499 plan, 10% and 10% -> friend pays 449.10, referrer gets 49.90
    assert quote["referral_discount_paise"] == 4990 and quote["pay_paise"] == 44910
    assert first["amount_paise"] == 44910 and first["referral_discount_paise"] == 4990
    assert after_first == 4990 and final == 4990
    assert second["amount_paise"] == 99900 and second["referral_discount_paise"] == 0
    assert entry["type"] == "referral" and "Anita" in entry["note"]
    assert friend["source"] == "referral" and friend["referral_reward_paise"] == 4990
    assert mine["earned_paise"] == 4990 and mine["friends"][0]["status"] == "reward_credited"
    assert mine["friends"][0]["name"] == "Anita S." and mine["tokens"] == 0
    assert mine["offer"] == "Your friend gets 10% off. You get 10% in your wallet."


def test_admin_changes_percentages_and_cap(monkeypatch):
    _db(monkeypatch)

    async def go():
        await wr.admin_money_settings_save(wr.MoneySettingsIn(friend_discount_pct=20, referrer_reward_pct=15, max_reward_rupees=50), admin=SUPER)
        await cm.apply_referral(cm.RefApplyIn(code="RAJ123"), user=F)
        made = await _buy(F, plan="P999")
        return made, await W.balance("customer", "R1")

    made, reward = asyncio.run(go())
    assert made["amount_paise"] == 99900 - 19980            # 20% off
    assert reward == 5000                                   # 15% of 999 is 149.85, capped at Rs 50


def test_referral_safety_rules(monkeypatch):
    db = _db(monkeypatch)

    async def codes():
        out = []
        await db.users.insert_many([
            {"id": "X1", "name": "Same Phone", "phone_norm": "919812345678", "fcm_tokens": []},
            {"id": "X2", "name": "Same Device", "phone_norm": "919700000001", "fcm_tokens": ["tokR"]},
            {"id": "X3", "name": "Already Bought", "phone_norm": "919700000002", "fcm_tokens": []},
        ])
        await db.qr_orders.insert_one({"id": "O0", "user_id": "X3", "paid": True})
        for user, code in ((R, "RAJ123"), ({"id": "X1"}, "RAJ123"), ({"id": "X2"}, "RAJ123"), ({"id": "X3"}, "RAJ123"), (F, "NOPE99")):
            try:
                await cm.apply_referral(cm.RefApplyIn(code=code), user=user)
                out.append(None)
            except HTTPException as e:
                out.append(e.status_code)
        await cm.apply_referral(cm.RefApplyIn(code="RAJ123"), user=F)
        try:
            await cm.apply_referral(cm.RefApplyIn(code="RAJ123"), user=F)       # only one code per account
        except HTTPException as e:
            out.append(e.status_code)
        return out

    assert asyncio.run(codes()) == [400, 400, 400, 400, 404, 400]


def test_dealer_activation_is_outside_the_referral_program(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        await cm.apply_referral(cm.RefApplyIn(code="RAJ123"), user=F)
        await db.qr_inventory.insert_one({"id": "I1", "serial_no": "NS-1", "qr_id": "Q1", "status": "sold", "sold_vendor_id": "V1", "sticker_count": 2})
        start = await cm.dealer_assign_start(cm.AssignStartIn(serial_no="NS-1", customer_mobile="+919811100000",
                                                             number_plate="DL1CAA2222", plan_id="P999"), user=DEALER)
        await cm.dealer_assign_verify(cm.AssignVerifyIn(assign_id=start["assign_id"], code="123456"), user=DEALER)
        reward_after_dealer = await W.balance("customer", "R1")
        # the friend's first plan came through a distributor, so a later online plan has no referral discount
        quote = await cm.checkout_quote(product_type="vehicle", plan_id="P499", vehicle_id="VF", user=F)
        await _buy(F)
        mine = await cm.my_referral(request=None, user=R)
        return reward_after_dealer, quote, await W.balance("customer", "R1"), mine["friends"][0]["status"]

    reward_after_dealer, quote, final, status = asyncio.run(go())
    assert reward_after_dealer == 0 and quote["referral_discount_paise"] == 0 and final == 0
    assert status == "plan_bought"


def test_program_switched_off_gives_nothing(monkeypatch):
    _db(monkeypatch)

    async def go():
        await cm.apply_referral(cm.RefApplyIn(code="RAJ123"), user=F)
        await W.save_money_settings({"referral_enabled": False})
        made = await _buy(F)
        return made, await W.balance("customer", "R1"), await cm.my_referral(request=None, user=R)

    made, reward, mine = asyncio.run(go())
    assert made["amount_paise"] == 49900 and reward == 0 and mine["enabled"] is False


def test_refund_takes_the_reward_back(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        await cm.apply_referral(cm.RefApplyIn(code="RAJ123"), user=F)
        made = await _buy(F)
        before = await W.balance("customer", "R1")
        res = await rf.admin_order_mark_refunded(made["qr_order_id"], admin=SUPER)
        try:
            await rf.admin_order_mark_refunded(made["qr_order_id"], admin=SUPER)
            again = None
        except HTTPException as e:
            again = e.status_code
        rep = await rf.admin_referral_report(_=SUPER)
        return before, res, again, await W.balance("customer", "R1"), rep

    before, res, again, after, rep = asyncio.run(go())
    assert before == 4990 and res["reward_reversed_paise"] == 4990 and after == 0 and again == 409
    assert rep["rewards_paid_paise"] == 0 and rep["discount_given_paise"] == 4990


def test_admin_report_chain_and_source_filter(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        await cm.apply_referral(cm.RefApplyIn(code="RAJ123"), user=F)
        await _buy(F)
        rep = await rf.admin_referral_report(_=SUPER)
        chain_r = await rf.admin_user_chain("R1", _=SUPER)
        chain_f = await rf.admin_user_chain("F1", _=SUPER)
        by_ref = await au.admin_users(_=SUPER, source="referral")
        direct = await au.admin_users(_=SUPER, source="direct")
        return rep, chain_r, chain_f, by_ref, direct

    rep, chain_r, chain_f, by_ref, direct = asyncio.run(go())
    assert rep["referrals_made"] == 1 and rep["plans_bought"] == 1
    assert rep["discount_given_paise"] == 4990 and rep["rewards_paid_paise"] == 4990
    assert rep["top_referrers"][0]["name"] == "Rajeev Singh" and rep["top_referrers"][0]["earned_paise"] == 4990
    assert chain_r["referred"][0]["name"] == "Anita Sharma" and chain_r["earned_paise"] == 4990
    assert chain_f["source"] == "referral" and chain_f["referred_by"]["name"] == "Rajeev Singh"
    assert [u["id"] for u in by_ref["results"]] == ["F1"] and by_ref["results"][0]["source_name"] == "Rajeev Singh"
    assert [u["id"] for u in direct["results"]] == ["R1"]


def test_refund_before_delivery_frees_the_vehicle_and_after_delivery_does_not(monkeypatch):
    # The plan starts at payment; refunded before delivery = vehicle free again and the plan taken back.
    db = _db(monkeypatch)

    async def go():
        made = await _buy(F)
        oid = made["qr_order_id"]
        order = await db.qr_orders.find_one({"id": oid})
        vid = order["vehicle_id"]
        waiting = await db.vehicles.find_one({"id": vid})          # paid, sticker not delivered yet
        state = cm.plan_state(waiting)["status"]
        res = await rf.admin_order_mark_refunded(oid, admin=SUPER)
        freed = await db.vehicles.find_one({"id": vid})

        # a second order that IS delivered: the plan has started, so a refund does not unlock the vehicle
        made2 = await _buy(F)
        o2 = await db.qr_orders.find_one({"id": made2["qr_order_id"]})
        await cm.advance_order(o2, "delivered")
        res2 = await rf.admin_order_mark_refunded(made2["qr_order_id"], admin=SUPER)
        kept = await db.vehicles.find_one({"id": vid})
        return waiting, state, res, freed, res2, kept
    waiting, state, res, freed, res2, kept = asyncio.run(go())
    assert waiting["qr_ordered"] is True and state == "active"         # the plan starts at payment (Dec 2026)
    assert res["released"] is True and freed["qr_ordered"] is False and "qr_order_id" not in freed
    assert res.get("plan_taken_back") is True and cm.plan_state(freed)["status"] == "none"
    assert res2["released"] is False and kept["qr_ordered"] is True and cm.plan_state(kept)["status"] == "active"
