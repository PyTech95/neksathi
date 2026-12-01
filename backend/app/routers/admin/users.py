from __future__ import annotations

from datetime import timedelta
from typing import List, Literal, Optional
from fastapi import APIRouter, Depends, File, HTTPException, Request, Response, UploadFile
from app.db import db
from app.security import is_super_admin, require_admin
from app.utils import now_utc, safe_regex

router = APIRouter()


@router.get("/admin/stats")
async def admin_stats(_: dict = Depends(require_admin)):
    now = now_utc()
    day_ago = now - timedelta(days=1)
    week_ago = now - timedelta(days=7)
    total_users = await db.users.count_documents({})
    admins = await db.users.count_documents({"is_admin": True})
    suspended = await db.users.count_documents({"suspended": True})
    total_vehicles = await db.vehicles.count_documents({})
    total_alerts = await db.alerts.count_documents({})
    alerts_24h = await db.alerts.count_documents({"created_at": {"$gte": day_ago}})
    alerts_7d = await db.alerts.count_documents({"created_at": {"$gte": week_ago}})
    emergencies = await db.alerts.count_documents({"type": "emergency"})
    wrong_parking = await db.alerts.count_documents({"type": "wrong_parking"})
    accidents = await db.alerts.count_documents({"type": {"$regex": "^accident"}})
    sos_videos = await db.sos_videos.count_documents({})
    return {
        "users": total_users,
        "admins": admins,
        "suspended": suspended,
        "vehicles": total_vehicles,
        "alerts_total": total_alerts,
        "alerts_24h": alerts_24h,
        "alerts_7d": alerts_7d,
        "emergencies": emergencies,
        "wrong_parking": wrong_parking,
        "accidents": accidents,
        "sos_videos": sos_videos,
    }


@router.get("/admin/users")
async def admin_users(_: dict = Depends(require_admin), q: Optional[str] = None,
                      status: Optional[str] = None, source: Optional[str] = None,
                      skip: int = 0, limit: int = 50):
    filt: dict = {}
    # How the customer came: direct online, by referral, or through a distributor.
    if source in ("direct", "referral", "dealer"):
        filt["source"] = source
        filt["is_admin"] = {"$ne": True}
    if q:
        filt["$or"] = [
            {"email": {"$regex": safe_regex(q), "$options": "i"}},
            {"name": {"$regex": safe_regex(q), "$options": "i"}},
            {"phone": {"$regex": safe_regex(q), "$options": "i"}},
        ]
    # Optional status filter for the Users page chips (All / Active / Suspended / Admins).
    if status == "suspended":
        filt["suspended"] = True
    elif status == "active":
        filt["suspended"] = {"$ne": True}
    elif status in ("admin", "admins"):
        filt["is_admin"] = True
    # Dashboard-card filters (Active-30d / New / Live / Paid / Expiring).
    elif status == "new":
        filt["is_admin"] = {"$ne": True}
        filt["created_at"] = {"$gte": now_utc() - timedelta(days=7)}
    elif status == "active30":
        filt["is_admin"] = {"$ne": True}
        filt["last_seen"] = {"$gte": now_utc() - timedelta(days=30)}
    elif status == "live":
        filt["is_admin"] = {"$ne": True}
        filt["last_seen"] = {"$gte": now_utc() - timedelta(minutes=5)}
    elif status in ("paid", "expiring"):
        now = now_utc()
        exp = {"$ne": None, "$gt": now}
        if status == "expiring":
            exp = {"$ne": None, "$gt": now, "$lte": now + timedelta(days=30)}
        ids: set = set()
        for coll in (db.vehicles, db.tags):
            try:
                ids.update(await coll.distinct("owner_id", {"plan_expires_at": exp}))
            except Exception:
                pass
        ids.discard(None)
        filt["is_admin"] = {"$ne": True}
        filt["id"] = {"$in": list(ids)}
    skip = max(0, skip)
    limit = max(1, min(200, limit))
    total = await db.users.count_documents(filt)
    users = []
    names: dict = {}

    async def _name(coll, _id):
        if not _id:
            return None
        if _id not in names:
            d = await coll.find_one({"id": _id}, {"name": 1})
            names[_id] = (d or {}).get("name")
        return names[_id]

    async for u in db.users.find(filt).sort("created_at", -1).skip(skip).limit(limit):
        v_count = await db.vehicles.count_documents({"owner_id": u["id"]})
        src = u.get("source") or ("referral" if u.get("referred_by") else "direct")
        src_name = (await _name(db.users, u.get("referred_by")) if src == "referral"
                    else await _name(db.vendors, u.get("source_vendor_id")) if src == "dealer" else None)
        # The user's best current plan = latest expiry across their vehicles + tags.
        plan_name, plan_expires = None, None
        for coll in (db.vehicles, db.tags):
            doc = await coll.find_one(
                {"owner_id": u["id"], "plan_expires_at": {"$ne": None}},
                sort=[("plan_expires_at", -1)],
            )
            if doc and (plan_expires is None or (doc.get("plan_expires_at") and doc["plan_expires_at"] > plan_expires)):
                plan_name = doc.get("plan_name")
                plan_expires = doc.get("plan_expires_at")
        users.append({
            "id": u.get("id"),
            # OTP / phone-only sign-ups have no email, and older docs may miss a
            # field — never index with u["..."] here, or one bad doc 500s the
            # whole list and the admin table shows empty.
            "email": u.get("email") or "",
            "name": u.get("name") or "Nek Sathi User",
            "phone": u.get("phone") or "",
            "is_admin": bool(u.get("is_admin", False)),
            "suspended": bool(u.get("suspended", False)),
            "vehicles": v_count,
            "plan_name": plan_name,
            "plan_expires_at": plan_expires,
            "created_at": u.get("created_at"),
            "source": None if u.get("is_admin") or u.get("is_dealer") else src,
            "source_name": src_name,
        })
    return {"total": total, "count": len(users), "results": users}


@router.post("/admin/users/{user_id}/suspend")
async def admin_suspend(user_id: str, payload: dict, admin: dict = Depends(require_admin)):
    if user_id == admin["id"]:
        raise HTTPException(status_code=400, detail="Cannot suspend yourself")
    target = await db.users.find_one({"id": user_id})
    if not target:
        raise HTTPException(status_code=404, detail="User not found")
    suspend = bool(payload.get("suspended", False))
    if target.get("is_admin"):
        # An admin account is managed in Team and rights, by the Super Admin only.
        if not is_super_admin(admin):
            raise HTTPException(status_code=403, detail="Only the Super Admin can switch an admin account on or off.")
        if suspend and is_super_admin(target):
            others = 0
            async for u in db.users.find({"is_admin": True, "id": {"$ne": user_id}}):
                if is_super_admin(u) and not u.get("suspended"):
                    others += 1
            if others == 0:
                raise HTTPException(status_code=400, detail="At least one Super Admin must remain.")
    await db.users.update_one({"id": user_id}, {"$set": {"suspended": suspend}})
    return {"user_id": user_id, "suspended": suspend}
