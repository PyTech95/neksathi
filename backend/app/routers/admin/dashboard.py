"""Super-admin dashboard — one endpoint with every number, the 30-day chart
series and the live/active signals, plus the lightweight presence heartbeat the
app sends. Everything is best-effort: a metric that can't be computed returns 0
or an empty list rather than failing the whole dashboard. Heavy counts are
cached for 60s. All day boundaries are IST."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from app.db import db
from app.security import require_admin, require_super_admin, current_user
from app.services.audit import audit
from app.services import sosmedia
from app.utils import now_utc

router = APIRouter()

_IST = timedelta(hours=5, minutes=30)
_IST_TZ = "+05:30"
_CACHE_TTL = 60  # seconds
_cache: dict = {"at": None, "data": None}

ALERT_TYPES = ["emergency", "wrong_parking", "theft", "fire", "towing",
               "speed_alert", "accident", "sos_video", "found", "card_message"]


# ---- helpers ---------------------------------------------------------------
def _ist_today_start(now: datetime) -> datetime:
    ist = now + _IST
    return ist.replace(hour=0, minute=0, second=0, microsecond=0) - _IST


def _ist_month_start(now: datetime) -> datetime:
    ist = now + _IST
    return ist.replace(day=1, hour=0, minute=0, second=0, microsecond=0) - _IST


def _ist_day_str(now: datetime) -> str:
    return (now + _IST).strftime("%Y-%m-%d")


def _aware(dt):
    # Prod reads tz-aware datetimes (tz_aware=True); mongomock returns naive —
    # normalise so comparisons with now_utc() never raise in either.
    if dt is not None and getattr(dt, "tzinfo", None) is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


async def _count(coll, filt: dict) -> int:
    try:
        return await coll.count_documents(filt)
    except Exception:
        return 0


async def _sum(coll, filt: dict, field: str = "amount_paise") -> int:
    try:
        async for row in coll.aggregate([{"$match": filt}, {"$group": {"_id": None, "s": {"$sum": f"${field}"}}}]):
            return int(row.get("s") or 0)
    except Exception:
        pass
    return 0


# Money received through the payment gateway. Each source keeps its own "paid" flag and time.
_REVENUE_SOURCES = [
    # (collection name, filter, time field, amount field, key in the breakdown)
    ("qr_orders", {"paid": True}, "paid_at", "amount_paise", "orders"),
    ("recharges", {"paid": True}, "paid_at", "amount_paise", "renewals"),
    ("wallet_recharges", {"paid": True}, "paid_at", "amount_paise", "wallet_recharges"),
    ("assign_requests", {"payment_mode": "online", "paid": True, "used": True}, "used_at", "plan_price_paise", "online_activations"),
    ("service_orders", {"paid": True}, "paid_at", "amount_paise", "services"),
]


async def _revenue_since(since: datetime) -> dict:
    """Money received online since a moment, by source, minus refunds."""
    out = {}
    for name, filt, tfield, afield, key in _REVENUE_SOURCES:
        out[key] = await _sum(db[name], {**filt, tfield: {"$gte": since}}, afield)
    out["refunds"] = (await _sum(db.qr_orders, {"refunded": True, "refunded_at": {"$gte": since}})
                      + await _sum(db.recharges, {"refunded": True, "refunded_at": {"$gte": since}})
                      + await _sum(db.service_orders, {"refunded": True, "refunded_at": {"$gte": since}}))
    out["total"] = sum(out[k] for _n, _f, _t, _a, k in _REVENUE_SOURCES) - out["refunds"]
    return out


async def _revenue_by_day(since: datetime) -> list:
    """Money received online per day (India time), all sources together."""
    days: dict = {}
    for name, filt, tfield, afield, _key in _REVENUE_SOURCES:
        try:
            async for r in db[name].find({**filt, tfield: {"$gte": since}}, {"_id": 0, tfield: 1, afield: 1}):
                d = _ist_day_str(_aware(r[tfield]))
                days[d] = days.get(d, 0) + int(r.get(afield) or 0)
        except Exception:
            pass
    return [{"_id": {"day": d}, "paise": v} for d, v in sorted(days.items())]


async def _money(month: datetime) -> dict:
    """Wallet and payout numbers for the dashboard."""
    async def ledger_sum(match: dict) -> int:
        try:
            async for g in db.wallet_ledger.aggregate([{"$match": match}, {"$group": {"_id": None, "s": {"$sum": "$amount_paise"}}}]):
                return int(g["s"])
        except Exception:
            pass
        return 0

    async def wallets_sum(owner_type: str) -> int:
        try:
            async for g in db.wallets.aggregate([{"$match": {"owner_type": owner_type}}, {"$group": {"_id": None, "s": {"$sum": "$balance_paise"}}}]):
                return int(g["s"])
        except Exception:
            pass
        return 0

    top = []
    try:
        async for g in db.dealer_sales.aggregate([
            {"$match": {"created_at": {"$gte": month}}},
            {"$group": {"_id": "$vendor_id", "paise": {"$sum": "$base_paise"}, "n": {"$sum": 1}}},
            {"$sort": {"paise": -1}}, {"$limit": 5}]):
            v = await db.vendors.find_one({"id": g["_id"]}, {"name": 1, "city": 1})
            if v:
                top.append({"vendor_id": g["_id"], "name": v.get("name"), "city": v.get("city"),
                            "sales_paise": int(g["paise"]), "sales": int(g["n"])})
    except Exception:
        top = []
    return {
        "dealer_wallets_paise": await wallets_sum("dealer"),
        "customer_wallets_paise": await wallets_sum("customer"),
        "pending_withdrawals": await _count(db.withdrawals, {"status": "pending"}),
        "pending_withdrawals_paise": await _sum(db.withdrawals, {"status": "pending"}),
        "commission_month_paise": await ledger_sum({"type": "commission", "created_at": {"$gte": month}}),
        "referral_month_paise": await ledger_sum({"type": "referral", "created_at": {"$gte": month}}),
        "advance_month_paise": await ledger_sum({"type": "admin_credit", "created_at": {"$gte": month}}),
        "top_distributors": top,
    }


async def _active_owner_ids(lo: Optional[datetime], hi: Optional[datetime]) -> set:
    """Distinct owner ids across vehicles + tags whose plan expiry is in
    (lo, hi]. lo None = no lower bound, hi None = no upper bound."""
    exp: dict = {"$ne": None}
    if lo is not None:
        exp["$gt"] = lo
    if hi is not None:
        exp["$lte"] = hi
    ids: set = set()
    for coll in (db.vehicles, db.tags):
        try:
            ids.update(await coll.distinct("owner_id", {"plan_expires_at": exp}))
        except Exception:
            pass
    ids.discard(None)
    return ids


async def _daily(coll, date_field: str, since: datetime, match: Optional[dict] = None, by: Optional[str] = None):
    m: dict = {date_field: {"$gte": since}}
    if match:
        m.update(match)
    gid: dict = {"day": {"$dateToString": {"format": "%Y-%m-%d", "date": f"${date_field}", "timezone": _IST_TZ}}}
    if by:
        gid["k"] = f"${by}"
    try:
        return [r async for r in coll.aggregate([{"$match": m}, {"$group": {"_id": gid, "n": {"$sum": 1}}}])]
    except Exception:
        return []


# ---- presence heartbeat ----------------------------------------------------
@router.post("/me/heartbeat")
async def heartbeat(user: dict = Depends(current_user)):
    """Any signed-in user, every ~60s while the app is open. Updates last_seen
    (powers Live/Active) and records one daily-active row per user+IST-day."""
    now = now_utc()
    try:
        await db.users.update_one({"id": user["id"]}, {"$set": {"last_seen": now}})
    except Exception:
        pass
    try:
        day = _ist_day_str(now)
        await db.user_activity.update_one(
            {"user_id": user["id"], "day": day},
            {"$setOnInsert": {"user_id": user["id"], "day": day, "first_at": now}},
            upsert=True,
        )
    except Exception:
        pass
    return {"ok": True}


# ---- dashboard -------------------------------------------------------------
@router.get("/admin/dashboard")
async def admin_dashboard(_: dict = Depends(require_admin)):
    now = now_utc()
    if _cache["data"] is not None and _cache["at"] is not None and (now - _cache["at"]).total_seconds() < _CACHE_TTL:
        return _cache["data"]

    today = _ist_today_start(now)
    month = _ist_month_start(now)
    d7 = now - timedelta(days=7)
    d30 = now - timedelta(days=30)
    min5 = now - timedelta(minutes=5)
    min30 = now - timedelta(minutes=30)
    plus30 = now + timedelta(days=30)
    not_admin = {"is_admin": {"$ne": True}}

    # ---- E1: user numbers ----
    paid_ids = await _active_owner_ids(now, None)                 # plan still valid
    expiring_ids = await _active_owner_ids(now, plus30)           # expires within 30d
    sos_active = await _count(db.sos_events, {"created_at": {"$gte": min30}, "acknowledged": {"$ne": True}})
    try:
        sos_ids_today = len(set(await db.sos_events.distinct("user_id", {"created_at": {"$gte": today}})))
        sos_ids_30 = len(set(await db.sos_events.distinct("user_id", {"created_at": {"$gte": d30}})))
        sos_ids_all = len(set(await db.sos_events.distinct("user_id", {})))
    except Exception:
        sos_ids_today = sos_ids_30 = sos_ids_all = 0

    user_numbers = {
        "total": await _count(db.users, not_admin),
        "live": await _count(db.users, {**not_admin, "last_seen": {"$gte": min5}}),
        "active": {
            "m30": await _count(db.users, {**not_admin, "last_seen": {"$gte": d30}}),
            "d7": await _count(db.users, {**not_admin, "last_seen": {"$gte": d7}}),
            "today": await _count(db.users, {**not_admin, "last_seen": {"$gte": today}}),
        },
        "sos": {"active": sos_active, "today": sos_ids_today, "m30": sos_ids_30, "all": sos_ids_all},
        "new": {
            "today": await _count(db.users, {**not_admin, "created_at": {"$gte": today}}),
            "d7": await _count(db.users, {**not_admin, "created_at": {"$gte": d7}}),
        },
        "paid": len(paid_ids),
        "expiring": len(expiring_ids),
        "suspended": await _count(db.users, {**not_admin, "suspended": True}),
    }

    # ---- E2: business numbers ----
    paid_order = {"status": {"$in": ["paid", "generating", "printed", "shipped", "out_for_delivery", "delivered"]}}
    revenue_today = await _revenue_since(today)
    revenue_month = await _revenue_since(month)
    business = {
        "vehicles": await _count(db.vehicles, {}),
        "tags": await _count(db.tags, {}),
        "active_plans": (await _count(db.vehicles, {"plan_expires_at": {"$gt": now}})
                         + await _count(db.tags, {"plan_expires_at": {"$gt": now}})),
        "revenue": {"today_paise": revenue_today["total"], "month_paise": revenue_month["total"],
                    "today": revenue_today, "month": revenue_month},
        "orders": {s: await _count(db.qr_orders, {"status": s})
                   for s in ["paid", "generating", "printed", "shipped", "out_for_delivery"]},
        "qr_stock": {
            "available": await _count(db.qr_inventory, {"status": {"$in": ["unclaimed", "available"]}}),
            "with_dealers": await _count(db.qr_inventory, {"status": "sold"}),
            "activated": await _count(db.qr_inventory, {"status": "assigned"}),
            "blocked": await _count(db.qr_inventory, {"status": "blocked"}),
            "at_press": await _count(db.qr_inventory, {"status": "printing"}),
        },
        "active_dealers": await _count(db.users, {"is_dealer": True, "suspended": {"$ne": True}}),
    }

    # ---- E3: safety & system numbers ----
    alerts_by_type = {}
    for t in ALERT_TYPES:
        tf = {"type": {"$regex": "^accident"}} if t == "accident" else {"type": t}
        alerts_by_type[t] = await _count(db.alerts, {**tf, "created_at": {"$gte": now - timedelta(hours=24)}})
    safety = {
        "alerts_24h_by_type": alerts_by_type,
        "alerts_24h_total": await _count(db.alerts, {"created_at": {"$gte": now - timedelta(hours=24)}}),
        "open_incidents": await _count(db.incidents, {"resolved": {"$ne": True}}),
        "intruder_today": await _count(db.intruder_events, {"created_at": {"$gte": today}}),
        "open_tickets": await _count(db.support_tickets, {"status": {"$in": ["new", "open", "in_progress"]}}),
        "msgs_failed_today": await _count(db.notifications, {"status": "failed", "created_at": {"$gte": today}}),
        "calls_today": await _count(db.webrtc_calls, {"status": {"$in": ["accepted", "ended"]}, "created_at": {"$gte": today}}),
    }

    # ---- E4: 30-day chart series (IST days) ----
    charts = {
        "new_users": await _daily(db.users, "created_at", d30, not_admin),
        "active_users": await _daily(db.user_activity, "first_at", d30),
        "alerts": await _daily(db.alerts, "created_at", d30, by="type"),
        "orders": await _daily(db.qr_orders, "created_at", d30),
    }
    # money received online per day (paise): orders, renewals, wallet recharges, online activations
    charts["revenue"] = await _revenue_by_day(d30)

    # ---- E5/E1: active SOS list (red banner) ----
    active_sos = []
    try:
        async for s in db.sos_events.find({"created_at": {"$gte": min30}, "acknowledged": {"$ne": True}}).sort("created_at", -1).limit(20):
            u = await db.users.find_one({"id": s.get("user_id")})
            active_sos.append({
                "id": s.get("id"),
                "user_id": s.get("user_id"),
                "user_name": (u or {}).get("name") or "Nek Sathi User",
                "user_phone": (u or {}).get("phone") or "",
                "latitude": s.get("latitude"), "longitude": s.get("longitude"),
                "has_photo": bool(s.get("has_photo")),
                "source": s.get("source"),
                "created_at": s.get("created_at"),
            })
    except Exception:
        pass

    data = {
        "user_numbers": user_numbers,
        "business": business,
        "safety": safety,
        "charts": charts, "money": await _money(month),
        "active_sos": active_sos,
        "updated_at": now,
    }
    _cache["at"] = now
    _cache["data"] = data
    return data


# ---- clickable-card lists --------------------------------------------------
@router.get("/admin/live-users")
async def live_users(_: dict = Depends(require_admin), limit: int = 100):
    """Users whose app contacted the server in the last 5 minutes."""
    cutoff = now_utc() - timedelta(minutes=5)
    out = []
    try:
        async for u in db.users.find({"is_admin": {"$ne": True}, "last_seen": {"$gte": cutoff}}).sort("last_seen", -1).limit(min(300, max(1, limit))):
            out.append({"id": u.get("id"), "name": u.get("name") or "Nek Sathi User",
                        "phone": u.get("phone") or "", "email": u.get("email") or "",
                        "last_seen": u.get("last_seen")})
    except Exception:
        pass
    return {"count": len(out), "results": out}


@router.get("/admin/sos-video/{video_id}")
async def sos_video_for_admin(video_id: str, admin: dict = Depends(require_super_admin)):
    """A clip recorded with an SOS (a detected crash). Super Admin only, and every
    viewing is written to the activity log. A recording that was not sent with an
    SOS (an older personal one) is not opened here: only its owner can."""
    doc = await db.sos_videos.find_one({"id": video_id})
    if not doc or not doc.get("sos_event_id"):
        raise HTTPException(status_code=404, detail="Video not found")
    u = await db.users.find_one({"id": doc.get("user_id")}) or {}
    await audit(admin, "sos_video.view", target_type="user", target_id=doc.get("user_id"), target_name=u.get("name"),
                detail={"video_id": video_id, "sos_event_id": doc.get("sos_event_id"), "camera": doc.get("camera")})
    return {"id": video_id, "camera": doc.get("camera"), "duration_ms": int(doc.get("duration_ms") or 0),
            "user_name": u.get("name") or "Nek Sathi User", "created_at": _aware(doc.get("created_at")),
            "video_base64": doc["video_base64"]}


@router.get("/admin/sos-events/{event_id}/photo")
async def sos_photo_for_admin(event_id: str, admin: dict = Depends(require_super_admin)):
    """The photo a phone took with an SOS. Super Admin only, and every viewing is
    written to the activity log (the same rule as the SOS videos)."""
    s = await db.sos_events.find_one({"id": event_id})
    if not s or not s.get("photo_base64"):
        raise HTTPException(status_code=404, detail="No photo was taken with this SOS.")
    u = await db.users.find_one({"id": s.get("user_id")}) or {}
    await audit(admin, "sos_photo.view", target_type="user", target_id=s.get("user_id"), target_name=u.get("name"),
                detail={"sos_event_id": event_id})
    return {"id": event_id, "user_name": u.get("name") or "Nek Sathi User", "created_at": _aware(s.get("created_at")),
            "photo_base64": s["photo_base64"]}


@router.get("/admin/sos-events")
async def sos_events_list(_: dict = Depends(require_admin), days: int = 30, limit: int = 200):
    """Each SOS with user, time, location and whether it is still active."""
    now = now_utc()
    filt: dict = {}
    if days > 0:
        filt["created_at"] = {"$gte": now - timedelta(days=days)}
    live_cutoff = now - timedelta(minutes=30)
    out = []
    try:
        # the photos themselves are not read for a list: each can be 100s of KB
        events = [s async for s in db.sos_events.find(filt, {"photo_base64": 0}).sort("created_at", -1).limit(min(500, max(1, limit)))]
        photos = await sosmedia.with_photo(db, [s.get("id") for s in events])
        for s in events:
            u = await db.users.find_one({"id": s.get("user_id")})
            ca = _aware(s.get("created_at"))
            active = bool(ca and ca >= live_cutoff and not s.get("acknowledged"))
            out.append({"id": s.get("id"), "user_id": s.get("user_id"),
                        "user_name": (u or {}).get("name") or "Nek Sathi User",
                        "user_phone": (u or {}).get("phone") or "",
                        "latitude": s.get("latitude"), "longitude": s.get("longitude"),
                        "has_photo": s.get("id") in photos, "source": s.get("source"),
                        # clips recorded with the SOS; only a Super Admin can open one
                        "videos": [{"id": v.get("id"), "camera": v.get("camera"), "duration_ms": int(v.get("duration_ms") or 0)}
                                   for v in (s.get("videos") or []) if v.get("id")],
                        "acknowledged": bool(s.get("acknowledged")), "active": active,
                        "created_at": ca})
    except Exception:
        pass
    return {"count": len(out), "results": out}
