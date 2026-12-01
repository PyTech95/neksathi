"""Deleting an account for good.

Used when a customer deletes their own account and when the Super Admin does
it for them (customers ask for this through Support). Personal data is removed;
payment records stay because accounts need them, but they no longer point to a
name, a number or an email. One small record of the deletion is kept, with the
contact details masked, so the admin can show when and why an account was
removed.
"""
from __future__ import annotations

from typing import Optional

from app.db import db
from app.utils import new_id, now_utc

# Collections that hold one person's own data, with the field that names them.
_PERSONAL = [
    ("cards", "owner_id"), ("subscriptions", "user_id"), ("tickets", "user_id"),
    ("support_tickets", "user_id"), ("devices", "user_id"), ("intruder_events", "user_id"),
    ("emergency_contacts", "user_id"), ("family_members", "user_id"), ("user_locations", "user_id"),
    ("audio_evidence", "user_id"), ("live_shares", "user_id"), ("blocked_numbers", "owner_id"),
]


def mask_phone(p: Optional[str]) -> Optional[str]:
    d = "".join(ch for ch in (p or "") if ch.isdigit())[-10:]
    return ("•" * max(0, len(d) - 4) + d[-4:]) if d else None


def mask_email(e: Optional[str]) -> Optional[str]:
    name, _, dom = (e or "").partition("@")
    if not name or not dom:
        return None
    return name[:1] + "***" + (name[-1:] if len(name) > 2 else "") + "@" + dom


async def purge_account(user: dict, *, by: Optional[dict] = None, reason: Optional[str] = None) -> dict:
    """Remove the account and its personal data. Returns the deletion record."""
    uid = user["id"]
    vehicles = [v["id"] async for v in db.vehicles.find({"owner_id": uid}, {"id": 1})]
    tag_ids = [t["id"] async for t in db.tags.find({"owner_id": uid}, {"id": 1})]
    try:
        wallet = await db.wallets.find_one({"_id": f"customer:{uid}"}) or {}
    except Exception:
        wallet = {}
    record = {
        "id": new_id(), "user_id": uid,
        "phone_masked": mask_phone(user.get("phone")), "email_masked": mask_email(user.get("email")),
        "joined_at": user.get("created_at"), "deleted_at": now_utc(),
        "by": "admin" if by else "customer", "by_id": (by or {}).get("id"), "by_name": (by or {}).get("name"),
        "reason": (reason or "").strip()[:300] or None,
        "vehicles": len(vehicles), "tags": len(tag_ids),
        "orders": await db.qr_orders.count_documents({"user_id": uid}),
        "wallet_balance_paise": int(wallet.get("balance_paise") or 0),
        "source": user.get("source") or ("referral" if user.get("referred_by") else "direct"),
    }

    await db.contacts.delete_many({"vehicle_id": {"$in": vehicles}})
    await db.locations.delete_many({"vehicle_id": {"$in": vehicles}})
    await db.alerts.delete_many({"$or": [{"vehicle_id": {"$in": vehicles}}, {"tag_id": {"$in": tag_ids}}]})
    await db.vehicles.delete_many({"owner_id": uid})
    await db.tags.delete_many({"owner_id": uid})
    for coll, field in _PERSONAL:
        try:
            await db[coll].delete_many({field: uid})
        except Exception:
            pass                    # one failed clean-up must not stop the deletion
    if user.get("phone"):
        await db.bridge_sessions.delete_many({"owner_phone": user.get("phone")})
    await db.users.delete_one({"id": uid})
    try:
        await db.account_deletions.insert_one(dict(record))
    except Exception:
        pass
    return record
