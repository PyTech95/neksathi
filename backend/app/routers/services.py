"""Safety services sold on their own (no sticker): phone theft protection,
family and live location, safe zones, SOS plus, road safety.

Admin makes "service plans" and ticks which services each includes: one tick is
a single service, several ticks a bundle. A customer buys them in the same
basket as stickers (one payment); the plan starts as soon as it is paid.

Vehicle and tag plans can also unlock services (admin ticks them on those plans
too). A vehicle/tag plan that was never given a list keeps unlocking every
service, so nobody who bought before this change loses anything.

Basic SOS (alert family with location and photo) is never behind a plan.
"""
from __future__ import annotations

import math
from datetime import timedelta
from typing import List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.db import db
from app.security import current_user, require_admin
from app.utils import new_id, now_utc

router = APIRouter()

SERVICES = {
    "theft": {"name": "Phone theft protection", "line": "Anti-theft lock, siren, intruder photo, SIM change alert"},
    "family": {"name": "Family and live location", "line": "Your own family circle, live location, check-ins"},
    "zones": {"name": "Safe zones", "line": "Alerts when family reach or leave home, school or office"},
    "sos_plus": {"name": "SOS plus", "line": "Volume-button SOS and SOS video recording"},
    "road": {"name": "Road safety", "line": "Crash alert and over-speed alert"},
}
ServiceKey = Literal["theft", "family", "zones", "sos_plus", "road"]
GRACE_DAYS = 3


def _aware(dt):
    from app.routers.commerce import _aware as a
    return a(dt)


class ServicePlanIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    description: Optional[str] = Field(default=None, max_length=280)
    services: List[ServiceKey] = Field(min_length=1)
    price_cents: int = Field(ge=0, le=10_000_000)
    validity_days: int = Field(default=365, ge=1, le=3650)
    features: List[str] = Field(default_factory=list, max_length=20)
    active: bool = True
    popular: bool = False
    sort: int = 0


def service_plan_out(p: dict) -> dict:
    return {"id": p["id"], "name": p.get("name"), "description": p.get("description"),
            "services": [s for s in (p.get("services") or []) if s in SERVICES],
            "price_cents": int(p.get("price_cents") or 0), "currency": "INR",
            "validity_days": int(p.get("validity_days") or 365),
            "features": [f for f in (p.get("features") or []) if isinstance(f, str) and f.strip()],
            "active": bool(p.get("active", True)), "popular": bool(p.get("popular", False)),
            "sort": int(p.get("sort") or 0), "kind": "service"}


def _clean(body: ServicePlanIn) -> dict:
    d = body.model_dump()
    d["services"] = list(dict.fromkeys(d["services"]))
    d["features"] = [f.strip()[:120] for f in d["features"] if f and f.strip()]
    d["name"] = d["name"].strip()
    return d


# ----------------------------------------------------------------- catalogue
@router.get("/service-plans")
async def list_service_plans():
    out = []
    async for p in db.service_plans.find({"active": True}).sort([("sort", 1), ("price_cents", 1)]):
        out.append(service_plan_out(p))
    return {"items": out, "services": SERVICES}


@router.get("/admin/service-plans")
async def admin_service_plans(_: dict = Depends(require_admin)):
    out = []
    async for p in db.service_plans.find({}).sort([("sort", 1), ("price_cents", 1)]):
        row = service_plan_out(p)
        row["sold"] = await db.service_orders.count_documents({"plan_id": p["id"], "paid": True})
        out.append(row)
    return {"items": out, "services": SERVICES}


@router.post("/admin/service-plans")
async def admin_service_plan_create(body: ServicePlanIn, _: dict = Depends(require_admin)):
    doc = {"id": new_id(), **_clean(body), "created_at": now_utc()}
    await db.service_plans.insert_one(dict(doc))
    return service_plan_out(doc)


@router.put("/admin/service-plans/{plan_id}")
async def admin_service_plan_update(plan_id: str, body: ServicePlanIn, _: dict = Depends(require_admin)):
    r = await db.service_plans.update_one({"id": plan_id}, {"$set": {**_clean(body), "updated_at": now_utc()}})
    if not r.matched_count:
        raise HTTPException(404, "Service plan not found")
    return service_plan_out(await db.service_plans.find_one({"id": plan_id}))


@router.delete("/admin/service-plans/{plan_id}")
async def admin_service_plan_delete(plan_id: str, _: dict = Depends(require_admin)):
    """A plan that was ever bought is only switched off (its buyers keep it)."""
    p = await db.service_plans.find_one({"id": plan_id})
    if not p:
        raise HTTPException(404, "Service plan not found")
    if await db.service_orders.find_one({"plan_id": plan_id}):
        await db.service_plans.update_one({"id": plan_id}, {"$set": {"active": False}})
        return {"deleted": False, "switched_off": True}
    await db.service_plans.delete_one({"id": plan_id})
    return {"deleted": True}


@router.get("/admin/service-orders")
async def admin_service_orders(limit: int = 100, _: dict = Depends(require_admin)):
    out = []
    async for o in db.service_orders.find({"paid": True}).sort("paid_at", -1).limit(max(1, min(500, limit))):
        u = await db.users.find_one({"id": o.get("user_id")}, {"name": 1, "phone": 1}) or {}
        out.append({"id": o["id"], "plan_name": o.get("plan_name"), "services": o.get("services") or [],
                    "amount_paise": int(o.get("amount_paise") or 0), "paid_at": _iso(o.get("paid_at")),
                    "refunded": bool(o.get("refunded")), "customer": u.get("name"), "phone": u.get("phone")})
    return {"items": out}


@router.post("/admin/service-orders/{oid}/refund")
async def admin_service_order_refund(oid: str, admin: dict = Depends(require_admin)):
    """Mark a service purchase refunded (money is returned at the payment
    gateway) and take its days back."""
    o = await db.service_orders.find_one({"id": oid, "paid": True})
    if not o:
        raise HTTPException(404, "Purchase not found")
    if o.get("refunded"):
        return {"ok": True, "already": True}
    await db.service_orders.update_one({"id": oid}, {"$set": {
        "refunded": True, "refunded_at": now_utc(), "refunded_by": admin.get("id")}})
    s = await db.user_services.find_one({"user_id": o["user_id"], "plan_id": o["plan_id"]})
    if s and s.get("expires_at"):
        left = _aware(s["expires_at"]) - timedelta(days=int(o.get("validity_days") or 0))
        if left <= now_utc():          # nothing paid is left: end it now, without the grace days
            left = now_utc() - timedelta(days=GRACE_DAYS + 1)
        await db.user_services.update_one({"id": s["id"]}, {"$set": {"expires_at": left}})
    return {"ok": True}


def _days_left(exp, now) -> int:
    return max(0, math.ceil((exp - now).total_seconds() / 86400)) if exp and exp > now else 0


def _iso(dt):
    d = _aware(dt)
    return d.isoformat() if d else None


# ------------------------------------------------------------- who has what
async def active_services(user_id: str) -> dict:
    """{service: {"expires_at", "source"}} for every service this user can use now
    (a paid service plan, or a vehicle/tag plan that includes it). A few days of
    grace after the end, as for QR plans."""
    from app.routers.commerce import plan_state
    now = now_utc()
    out: dict = {}

    def grant(keys, exp, source):
        for k in keys:
            if k in SERVICES and exp and (k not in out or out[k]["expires_at"] < exp):
                out[k] = {"expires_at": exp, "source": source}

    async for s in db.user_services.find({"user_id": user_id}):
        exp = _aware(s.get("expires_at"))
        if exp and exp + timedelta(days=GRACE_DAYS) > now:
            grant(s.get("services") or [], exp, s.get("plan_name") or "Service plan")
    for coll, plans in ((db.vehicles, db.plans), (db.tags, db.tag_plans), (db.cards, None)):
        try:
            async for d in coll.find({"owner_id": user_id, "plan_expires_at": {"$ne": None}},
                                     {"plan_expires_at": 1, "plan_id": 1, "plan_name": 1}):
                if plan_state(d).get("status") not in ("active", "grace"):
                    continue
                plan = await plans.find_one({"id": d["plan_id"]}, {"services": 1}) if plans is not None and d.get("plan_id") else None
                # A plan never given a list (all plans made before this change) unlocks everything.
                keys = list(SERVICES) if not plan or plan.get("services") is None else plan.get("services")
                grant(keys, _aware(d["plan_expires_at"]), d.get("plan_name") or "QR plan")
        except Exception:
            continue
    return out


async def has_service(user_id: str, key: str) -> bool:
    return key in await active_services(user_id)


@router.get("/me/services")
async def my_services(user: dict = Depends(current_user)):
    now = now_utc()
    act = await active_services(user["id"])
    services = {}
    for k, meta in SERVICES.items():
        a = act.get(k)
        exp = a["expires_at"] if a else None
        services[k] = {**meta, "active": bool(a), "source": (a or {}).get("source"),
                       "expires_at": exp.isoformat() if exp else None, "days_left": _days_left(exp, now)}
    subs = []
    async for s in db.user_services.find({"user_id": user["id"]}).sort("expires_at", -1):
        exp = _aware(s.get("expires_at"))
        left = (exp - now).total_seconds() if exp else -1
        status = "active" if left >= 0 else ("grace" if exp and exp + timedelta(days=GRACE_DAYS) > now else "expired")
        subs.append({"id": s["id"], "plan_id": s.get("plan_id"), "plan_name": s.get("plan_name"),
                     "services": s.get("services") or [], "expires_at": exp.isoformat() if exp else None,
                     "status": status, "days_left": _days_left(exp, now)})
    return {"services": services, "subscriptions": subs}


# ------------------------------------------------------------- paying for one
async def start_service(user_id: str, plan: dict, vendor_id: Optional[str] = None):
    """Start a service plan for a user, or add its days after the current end
    (a running plan loses no day). Used by online purchases and by a
    distributor selling the service. Returns the new end date."""
    now = now_utc()
    days = int(plan.get("validity_days") or 365)
    cur = await db.user_services.find_one({"user_id": user_id, "plan_id": plan.get("id")})
    prev = _aware((cur or {}).get("expires_at"))
    start = prev if prev and prev > now else now
    exp = start + timedelta(days=days)
    fields = {"plan_name": plan.get("name"), "services": [k for k in (plan.get("services") or []) if k in SERVICES],
              "expires_at": exp, "updated_at": now}
    if vendor_id:
        fields["vendor_id"] = vendor_id          # sold by this distributor
    if cur:
        await db.user_services.update_one({"id": cur["id"]}, {"$set": fields})
    else:
        await db.user_services.insert_one({"id": new_id(), "user_id": user_id, "plan_id": plan.get("id"),
                                           "started_at": now, **fields})
    return exp


async def mark_service_paid(order: dict, payment_id: Optional[str]) -> bool:
    """A service purchase was paid: start (or extend) it, once."""
    from app.routers.commerce import _settle_customer_money
    now = now_utc()
    claimed = await db.service_orders.find_one_and_update(
        {"id": order["id"], "paid": {"$ne": True}},
        {"$set": {"paid": True, "paid_at": now, "payment_id": payment_id}})
    if claimed is None:
        return False
    exp = await start_service(order["user_id"], {
        "id": order["plan_id"], "name": order.get("plan_name"), "services": order.get("services") or [],
        "validity_days": order.get("validity_days")})
    await db.service_orders.update_one({"id": order["id"]}, {"$set": {"activated_at": now, "expires_at": exp}})
    await _settle_customer_money(claimed, "service", None, order.get("plan_name"))
    return True


def service_order_out(o: dict, subs: Optional[dict] = None) -> dict:
    exp = _aware(o.get("expires_at"))
    return {"id": o["id"], "product_type": "service", "plan_id": o.get("plan_id"), "plan_name": o.get("plan_name"),
            "services": o.get("services") or [], "amount_paise": int(o.get("amount_paise") or 0),
            "paid": bool(o.get("paid")), "expires_at": exp.isoformat() if exp else None,
            "status": "active" if o.get("paid") and not o.get("refunded") else ("refunded" if o.get("refunded") else "pending")}
