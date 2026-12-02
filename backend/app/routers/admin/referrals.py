"""Admin views of the referral program: who referred whom, the referral
report, and reversing a reward when an order is refunded."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException

from app.db import db
from app.security import display_phone, require_admin
from app.services import wallet as W
from app.utils import now_utc

router = APIRouter()


def _person(u: dict) -> dict:
    return {"id": u["id"], "name": u.get("name") or "Nek Sathi User", "phone": display_phone(u.get("phone")),
            "joined_at": u.get("referred_at") or u.get("created_at"),
            "reward_paise": int(u.get("referral_reward_paise") or 0),
            "bought": bool(u.get("referral_used") or u.get("referral_rewarded"))}


@router.get("/admin/users/{user_id}/chain")
async def admin_user_chain(user_id: str, _: dict = Depends(require_admin)):
    """How this customer came, who referred them, and whom they referred."""
    u = await db.users.find_one({"id": user_id})
    if not u:
        raise HTTPException(404, "User not found")
    source = u.get("source") or ("referral" if u.get("referred_by") else "direct")
    referred_by = None
    if u.get("referred_by"):
        r = await db.users.find_one({"id": u["referred_by"]})
        referred_by = _person(r) if r else None
    dealer = None
    if u.get("source_vendor_id"):
        v = await db.vendors.find_one({"id": u["source_vendor_id"]})
        dealer = {"id": v["id"], "name": v.get("name"), "city": v.get("city")} if v else None
    referred = []
    async for f in db.users.find({"referred_by": user_id}).sort("referred_at", -1).limit(200):
        referred.append(_person(f))
    return {"user": {"id": u["id"], "name": u.get("name"), "phone": display_phone(u.get("phone")),
                     "referral_code": u.get("referral_code")},
            "source": source, "referred_by": referred_by, "dealer": dealer, "referred": referred,
            "wallet_balance_paise": await W.balance("customer", user_id),
            "earned_paise": sum(x["reward_paise"] for x in referred)}


@router.get("/admin/referrals/report")
async def admin_referral_report(_: dict = Depends(require_admin)):
    """Referrals made, plans bought through referral, discount given, rewards
    paid, and the top referrers."""
    s = await W.money_settings()
    made = await db.users.count_documents({"referred_by": {"$nin": [None, ""]}})
    bought = await db.users.count_documents({"referred_by": {"$nin": [None, ""]}, "referral_used": True})
    discount = 0
    for coll in (db.qr_orders, db.recharges, db.service_orders):
        async for g in coll.aggregate([{"$match": {"paid": True, "referral_discount_paise": {"$gt": 0}}},
                                       {"$group": {"_id": None, "sum": {"$sum": "$referral_discount_paise"}}}]):
            discount += int(g["sum"])
    rewards = 0
    async for g in db.wallet_ledger.aggregate([{"$match": {"type": "referral"}},
                                               {"$group": {"_id": None, "sum": {"$sum": "$amount_paise"}}}]):
        rewards = int(g["sum"])
    reversed_paise = 0
    async for e in db.wallet_ledger.find({"type": "reversal", "ref.friend_id": {"$exists": True}}):
        reversed_paise += -int(e["amount_paise"])
    top = []
    async for g in db.users.aggregate([
        {"$match": {"referred_by": {"$nin": [None, ""]}}},
        {"$group": {"_id": "$referred_by", "count": {"$sum": 1},
                    "earned": {"$sum": {"$ifNull": ["$referral_reward_paise", 0]}}}},
        {"$sort": {"count": -1}}, {"$limit": 20},
    ]):
        r = await db.users.find_one({"id": g["_id"]}, {"name": 1, "phone": 1, "referral_code": 1})
        if r:
            top.append({"id": g["_id"], "name": r.get("name") or "Nek Sathi User", "phone": display_phone(r.get("phone")),
                        "code": r.get("referral_code"), "count": int(g["count"]), "earned_paise": int(g["earned"])})
    recent = []
    async for f in db.users.find({"referred_by": {"$nin": [None, ""]}}).sort("referred_at", -1).limit(30):
        r = await db.users.find_one({"id": f["referred_by"]}, {"name": 1})
        recent.append({**_person(f), "referrer_name": (r or {}).get("name")})
    return {"enabled": bool(s["referral_enabled"]), "friend_discount_pct": float(s["friend_discount_pct"]),
            "referrer_reward_pct": float(s["referrer_reward_pct"]),
            "referrals_made": made, "plans_bought": bought, "discount_given_paise": discount,
            "rewards_paid_paise": rewards - reversed_paise, "top_referrers": top, "recent": recent}


@router.post("/admin/orders/{oid}/refund")
async def admin_order_mark_refunded(oid: str, admin: dict = Depends(require_admin)):
    """Record that an order's money was sent back (do the refund itself in the
    payment gateway). Takes back the referral reward paid for this order and
    returns any wallet balance the customer used."""
    order = await db.qr_orders.find_one({"id": oid})
    if not order:
        raise HTTPException(404, "Order not found")
    if not order.get("paid"):
        raise HTTPException(400, "This order was not paid.")
    r = await db.qr_orders.update_one({"id": oid, "refunded": {"$ne": True}}, {"$set": {
        "refunded": True, "refunded_at": now_utc(), "refunded_by": admin.get("id")}})
    if r.modified_count == 0:
        raise HTTPException(409, "This order is already marked as refunded.")
    out = {"ok": True, "reward_reversed_paise": 0, "wallet_returned_paise": 0, "released": False}
    # Refunded before delivery: the vehicle or tag goes back to "Set up QR" (the
    # customer can order again or remove it). A plan this order started at
    # payment is taken back (an earlier plan it extended is put back as it was).
    if order.get("status") != "delivered" and (not order.get("activated_at") or order.get("activated_on") == "payment"):
        from app.routers.commerce import _order_target
        product, tid = _order_target(order)
        coll = db.tags if product == "tag" else db.vehicles
        if tid:
            done = await coll.update_one({"id": tid, "qr_order_id": oid}, {"$set": {"qr_ordered": False}, "$unset": {"qr_order_id": ""}})
            out["released"] = done.modified_count > 0
            if order.get("activated_on") == "payment":
                prev = order.get("prev_plan") or {}
                if order.get("prev_plan_expires_at"):
                    await coll.update_one({"id": tid}, {"$set": {**prev, "plan_expires_at": order["prev_plan_expires_at"]}})
                else:
                    await coll.update_one({"id": tid}, {"$set": {"plan_status": "none"}, "$unset": {
                        "plan_id": "", "plan_code": "", "plan_name": "", "plan_validity_days": "",
                        "plan_activated_at": "", "plan_expires_at": ""}})
                out["plan_taken_back"] = True
    reward = await db.wallet_ledger.find_one({"idem_key": f"ref:{order['user_id']}", "ref.order_id": oid})
    if reward:
        back = await W.reverse(reward, note="Order refunded, referral reward taken back", actor=admin, role="admin")
        if back:
            out["reward_reversed_paise"] = int(reward["amount_paise"])
            await db.users.update_one({"id": order["user_id"]}, {"$set": {"referral_reward_paise": 0, "referral_reward_reversed": True}})
    used = int(order.get("wallet_used_paise") or 0)
    if used:
        got = await W.credit("customer", order["user_id"], used, "refund", note="Order refunded",
                             ref={"order_id": oid}, actor=admin, role="admin", idem_key=f"refund:{oid}")
        out["wallet_returned_paise"] = used if got else 0
    return out
