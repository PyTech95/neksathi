"""One customer, in full — and the few things support needs to do for them.

  * see everything one customer has: vehicles, tags, plans, orders, payments,
    wallet, phones and support tickets;
  * correct a name, mobile number or email;
  * add (or remove) days on a plan, with a reason;
  * add or remove wallet money (Super Admin or the Wallets right);
  * delete the account for good when the customer asks (Super Admin only);
  * a list of deleted accounts, with contact details masked.
"""
from __future__ import annotations

from datetime import timedelta
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, EmailStr, Field

from app.db import db
from app.security import admin_perms, canon_phone, display_phone, is_super_admin, require_admin
from app.services import wallet as W
from app.services.account import mask_phone, purge_account
from app.services.audit import audit
from app.utils import new_id, now_utc

router = APIRouter()


def _iso(d):
    return d.isoformat() if hasattr(d, "isoformat") else d


def _plan(doc: dict) -> dict:
    from app.routers.commerce import plan_state
    return plan_state(doc)


async def _user_or_404(user_id: str) -> dict:
    u = await db.users.find_one({"id": user_id})
    if not u:
        raise HTTPException(404, "User not found")
    return u


def _can_money(admin: dict) -> bool:
    return is_super_admin(admin) or "finance" in admin_perms(admin)


def _is_staff_account(u: dict) -> bool:
    return bool(u.get("is_admin") or u.get("is_dealer") or u.get("is_org"))


@router.get("/admin/users/{user_id}")
async def admin_user_detail(user_id: str, admin: dict = Depends(require_admin)):
    u = await _user_or_404(user_id)
    source = u.get("source") or ("referral" if u.get("referred_by") else "direct")
    source_name = None
    if source == "referral" and u.get("referred_by"):
        source_name = ((await db.users.find_one({"id": u["referred_by"]}, {"name": 1})) or {}).get("name")
    elif source == "dealer" and u.get("source_vendor_id"):
        source_name = ((await db.vendors.find_one({"id": u["source_vendor_id"]}, {"name": 1})) or {}).get("name")

    label: dict = {}
    vehicles = []
    async for v in db.vehicles.find({"owner_id": user_id}, {"photo_base64": 0}).sort("created_at", -1).limit(100):
        label[v["id"]] = v.get("number_plate")
        vehicles.append({
            "id": v["id"], "number_plate": v.get("number_plate"), "vehicle_type": v.get("vehicle_type"),
            "make_model": v.get("make_model") or " ".join(x for x in (v.get("brand"), v.get("model")) if x) or None,
            "qr_id": v.get("qr_id"), "lost_mode": bool(v.get("lost_mode")), "qr_paused": bool(v.get("qr_paused")),
            "plan": _plan(v), "created_at": _iso(v.get("created_at"))})
    tags = []
    async for t in db.tags.find({"owner_id": user_id}, {"photo_base64": 0}).sort("created_at", -1).limit(100):
        label[t["id"]] = t.get("name")
        tags.append({"id": t["id"], "name": t.get("name"), "tag_type": t.get("tag_type"), "qr_id": t.get("qr_id"),
                     "lost_mode": bool(t.get("lost_mode")), "plan": _plan(t), "created_at": _iso(t.get("created_at"))})

    orders = []
    async for o in db.qr_orders.find({"user_id": user_id}).sort("created_at", -1).limit(30):
        orders.append({
            "id": o["id"], "status": o.get("status"), "item": o.get("number_plate"),
            "product_type": o.get("product_type", "vehicle"), "plan_name": o.get("plan_name"),
            "amount_paise": int(o.get("amount_paise") or 0), "paid": bool(o.get("paid")),
            "refunded": bool(o.get("refunded")), "provider": o.get("provider"),
            "courier": o.get("courier"), "tracking_no": o.get("tracking_no"),
            "created_at": _iso(o.get("created_at"))})
    payments = []
    async for r in db.recharges.find({"user_id": user_id, "paid": True}).sort("created_at", -1).limit(30):
        payments.append({
            "id": r["id"], "item": label.get(r.get("target_id")) or "—", "product_type": r.get("product_type"),
            "plan_code": r.get("plan_code"), "amount_paise": int(r.get("amount_paise") or 0),
            "provider": r.get("provider"), "refunded": bool(r.get("refunded")),
            "created_at": _iso(r.get("paid_at") or r.get("created_at"))})

    led = await W.ledger("customer", user_id, limit=15)
    entries = [{"id": e["id"], "type": e["type"], "amount_paise": int(e["amount_paise"]),
                "balance_after_paise": int(e["balance_after_paise"]), "note": e.get("note"),
                "actor_name": e.get("actor_name"), "created_at": _iso(e.get("created_at"))} for e in led["items"]]

    devices = []
    async for d in db.devices.find({"user_id": user_id}).sort("created_at", -1).limit(20):
        devices.append({"id": d.get("id"), "name": d.get("name"), "platform": d.get("platform"),
                        "locked": bool(d.get("locked")), "last_seen": _iso(d.get("last_seen")),
                        "created_at": _iso(d.get("created_at"))})
    tickets = []
    async for t in db.support_tickets.find({"user_id": user_id}).sort("created_at", -1).limit(5):
        tickets.append({"id": t["id"], "subject": t.get("subject"), "status": t.get("status"),
                        "created_at": _iso(t.get("created_at"))})
    extra = []
    async for a in db.plan_adjustments.find({"user_id": user_id}).sort("created_at", -1).limit(10):
        extra.append({"id": a["id"], "item": a.get("item"), "days": a.get("days"), "note": a.get("note"),
                      "by_name": a.get("by_name"), "created_at": _iso(a.get("created_at"))})

    staff = _is_staff_account(u)
    return {
        "user": {
            "id": u["id"], "name": u.get("name") or "Nek Sathi User", "email": u.get("email") or "",
            "phone": display_phone(u.get("phone")) or "", "suspended": bool(u.get("suspended")),
            "is_admin": bool(u.get("is_admin")), "is_dealer": bool(u.get("is_dealer")), "is_org": bool(u.get("is_org")),
            "created_at": _iso(u.get("created_at")), "last_seen": _iso(u.get("last_seen")),
            "phone_verified": bool(u.get("phone_verified")), "email_verified": bool(u.get("email_verified")),
            "lang": u.get("lang") or "en", "referral_code": u.get("referral_code"),
            "source": None if staff else source, "source_name": source_name,
        },
        "vehicles": vehicles, "tags": tags, "orders": orders, "payments": payments,
        "wallet": {"balance_paise": await W.balance("customer", user_id), "entries": entries, "total": led["total"]},
        "devices": devices, "tickets": tickets, "plan_changes": extra,
        "referred_count": await db.users.count_documents({"referred_by": user_id}),
        "can": {"edit": not u.get("is_admin"), "plan": True, "wallet": _can_money(admin) and not staff,
                "delete": is_super_admin(admin) and not staff and u["id"] != admin["id"]},
    }


class UserEditIn(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=80)
    phone: Optional[str] = Field(default=None, max_length=20)
    email: Optional[EmailStr] = None


@router.patch("/admin/users/{user_id}")
async def admin_user_edit(user_id: str, body: UserEditIn, admin: dict = Depends(require_admin)):
    u = await _user_or_404(user_id)
    if u.get("is_admin"):
        raise HTTPException(400, "An admin account is changed in Team and rights.")
    upd: dict = {}
    if body.name is not None:
        upd["name"] = " ".join(body.name.split())
    if body.phone is not None:
        norm = canon_phone(body.phone)
        if not (len(norm) == 12 and norm.startswith("91") and norm[2] in "6789"):
            raise HTTPException(400, "Enter a valid 10-digit mobile number.")
        if norm != (u.get("phone_norm") or canon_phone(u.get("phone"))):
            if await db.users.find_one({"phone_norm": norm, "id": {"$ne": user_id}}):
                raise HTTPException(400, "This mobile number is already used by another account.")
            upd["phone"] = "+" + norm
            upd["phone_norm"] = norm
            upd["phone_verified"] = False        # they confirm the new number with an OTP at next login
    if body.email is not None:
        email = str(body.email).lower().strip()
        if email != (u.get("email") or "").lower():
            if await db.users.find_one({"email": email, "id": {"$ne": user_id}}):
                raise HTTPException(400, "This email is already used by another account.")
            upd["email"] = email
            upd["email_verified"] = False
    if not upd:
        return {"ok": True, "changed": []}
    await db.users.update_one({"id": user_id}, {"$set": upd})
    return {"ok": True, "changed": sorted(k for k in upd if k in ("name", "phone", "email"))}


class PlanDaysIn(BaseModel):
    product: Literal["vehicle", "tag"]
    target_id: str
    days: int = Field(ge=-365, le=1100)          # a minus number takes days away (to correct a mistake)
    note: str = Field(min_length=3, max_length=200)


@router.post("/admin/users/{user_id}/plan")
async def admin_user_plan_days(user_id: str, body: PlanDaysIn, admin: dict = Depends(require_admin)):
    """Add days to (or take days from) the plan of one vehicle or tag."""
    from app.routers.commerce import _aware
    await _user_or_404(user_id)
    if body.days == 0:
        raise HTTPException(400, "Enter the number of days.")
    coll = db.tags if body.product == "tag" else db.vehicles
    doc = await coll.find_one({"id": body.target_id, "owner_id": user_id})
    if not doc:
        raise HTTPException(404, "This vehicle or tag does not belong to this customer.")
    now = now_utc()
    cur = _aware(doc.get("plan_expires_at"))
    if body.days < 0 and not cur:
        raise HTTPException(400, "There is no plan to take days from.")
    base = cur if (cur and cur > now) or body.days < 0 else now
    new_exp = base + timedelta(days=body.days)
    upd = {"plan_expires_at": new_exp, "plan_status": "active" if new_exp > now else "expired",
           "renew_reminded": None}
    if not cur:
        upd["plan_activated_at"] = now
        upd["plan_name"] = doc.get("plan_name") or "Added by admin"
    await coll.update_one({"id": doc["id"]}, {"$set": upd})
    item = doc.get("number_plate") if body.product == "vehicle" else doc.get("name")
    await db.plan_adjustments.insert_one({
        "id": new_id(), "user_id": user_id, "product": body.product, "target_id": doc["id"], "item": item,
        "days": body.days, "note": body.note.strip(), "old_expires_at": cur, "new_expires_at": new_exp,
        "by_id": admin["id"], "by_name": admin.get("name"), "created_at": now})
    if body.days > 0:
        try:
            from app.services.fcm import send_push
            await send_push([user_id], {
                "type": "plan_extended", "title": "Your plan is extended",
                "message": f"{body.days} days added for {item}. Valid till {new_exp.strftime('%d %b %Y')}.",
                "action_url": "/dashboard"})
        except Exception:
            pass
    return {"ok": True, "plan": _plan({**doc, **upd})}


class CustomerWalletIn(BaseModel):
    direction: Literal["credit", "debit"]
    amount_rupees: float = Field(gt=0, le=100_000)
    note: str = Field(min_length=3, max_length=200)          # every manual entry needs a reason


@router.post("/admin/users/{user_id}/wallet")
async def admin_user_wallet(user_id: str, body: CustomerWalletIn, admin: dict = Depends(require_admin)):
    if not _can_money(admin):
        raise HTTPException(403, "Only the Super Admin or an admin with the Wallets right can change a wallet.")
    u = await _user_or_404(user_id)
    if _is_staff_account(u):
        raise HTTPException(400, "This is not a customer account.")
    paise = W.rupees_to_paise(body.amount_rupees)
    if body.direction == "credit":
        e = await W.credit("customer", user_id, paise, "admin_credit", note=body.note.strip(), actor=admin, role="admin")
    else:
        try:
            e = await W.debit("customer", user_id, paise, "admin_debit", note=body.note.strip(), actor=admin, role="admin")
        except W.InsufficientBalance:
            raise HTTPException(400, "The wallet balance is lower than this amount.")
    return {"ok": True, "entry_id": (e or {}).get("id"), "balance_paise": await W.balance("customer", user_id)}


class AccountDeleteByAdminIn(BaseModel):
    confirm: Literal["DELETE"]
    reason: str = Field(min_length=3, max_length=300)


@router.delete("/admin/users/{user_id}")
async def admin_user_delete(user_id: str, body: AccountDeleteByAdminIn, admin: dict = Depends(require_admin)):
    """Delete a customer account for good (the customer asked for it)."""
    if not is_super_admin(admin):
        raise HTTPException(403, "Only the Super Admin can delete an account.")
    u = await _user_or_404(user_id)
    if user_id == admin["id"]:
        raise HTTPException(400, "You cannot delete yourself.")
    if u.get("is_admin"):
        raise HTTPException(400, "Remove an admin in Team and rights.")
    if u.get("is_dealer") or u.get("is_org"):
        raise HTTPException(400, "This login belongs to a distributor or an organization. Switch it off from that page instead.")
    rec = await purge_account(u, by=admin, reason=body.reason)
    await audit(admin, "Deleted a customer account", target_type="user", target_id=user_id,
                target_name=f"Customer {mask_phone(u.get('phone')) or ''}".strip(),
                detail={"reason": rec.get("reason"), "vehicles": rec["vehicles"], "tags": rec["tags"]})
    return {"ok": True, "deleted": True}


@router.get("/admin/account-deletions")
async def admin_account_deletions(_: dict = Depends(require_admin), skip: int = 0, limit: int = 50):
    skip, limit = max(0, skip), max(1, min(200, limit))
    total = await db.account_deletions.count_documents({})
    items = []
    async for r in db.account_deletions.find({}, {"_id": 0}).sort("deleted_at", -1).skip(skip).limit(limit):
        items.append({**r, "joined_at": _iso(r.get("joined_at")), "deleted_at": _iso(r.get("deleted_at"))})
    return {"total": total, "items": items}
