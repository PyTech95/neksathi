from __future__ import annotations

import secrets
from typing import List
from fastapi import APIRouter, Depends, HTTPException
from app.db import db
from app.routers.services import has_service


async def has_active_service(user_id: str) -> bool:
    """May this user CREATE a safe zone? (the "Safe zones" service; anyone may join one)"""
    return await has_service(user_id, "zones")
from app.schemas import GeofenceEventOut, SafeZoneIn, SafeZoneJoinIn, SafeZoneOut, ZoneMemberOut
from app.security import current_user
from app.services.alert_sound import sound_fields, sound_out
from app.utils import clean, new_id, now_utc

router = APIRouter()


def _zone_code() -> str:
    # 6 hex chars, upper — short + easy to share, like the family invite code.
    return secrets.token_hex(3).upper()


def _zone_out(z: dict, is_admin: bool, member_count: int) -> SafeZoneOut:
    return SafeZoneOut(
        id=z["id"], name=z.get("name", "Safe zone"), zone_type=z.get("zone_type", "home"),
        latitude=z["latitude"], longitude=z["longitude"], radius_m=z["radius_m"],
        notify=z.get("notify", True),
        schedule_enabled=bool(z.get("schedule_enabled", False)),
        schedule_days=list(z.get("schedule_days") or []),
        schedule_start=z.get("schedule_start"), schedule_end=z.get("schedule_end"),
        **sound_out(z),
        last_inside=z.get("last_inside"),
        created_at=z["created_at"],
        join_code=z.get("join_code") if is_admin else None,  # only the admin sees the code
        is_admin=is_admin, member_count=member_count,
    )


def _schedule_fields(payload, ztype: str) -> dict:
    """Normalise the office-zone schedule from a SafeZoneIn. Home zones never
    carry a schedule (they stay 24/7)."""
    enabled = bool(payload.schedule_enabled) and ztype == "office"
    return {
        "schedule_enabled": enabled,
        "schedule_days": sorted({d for d in (payload.schedule_days or []) if isinstance(d, int) and 0 <= d <= 6}),
        "schedule_start": (payload.schedule_start or "09:00"),
        "schedule_end": (payload.schedule_end or "17:00"),
        **sound_fields(payload.ringtone, payload.ringtone_channel, payload.ringtone_name),
    }


@router.get("/me/safe-zones", response_model=List[SafeZoneOut])
async def list_safe_zones(user: dict = Depends(current_user)):
    """Zones I administer (I created) + zones I've joined with a code."""
    uid = user["id"]
    out: List[SafeZoneOut] = []
    async for z in db.safe_zones.find({"owner_id": uid}).sort("created_at", -1):
        mc = await db.zone_members.count_documents({"zone_id": z["id"]})
        out.append(_zone_out(z, is_admin=True, member_count=mc))
    my_zone_ids = [m["zone_id"] async for m in db.zone_members.find({"user_id": uid})]
    if my_zone_ids:
        async for z in db.safe_zones.find({"id": {"$in": my_zone_ids}, "owner_id": {"$ne": uid}}).sort("created_at", -1):
            out.append(_zone_out(z, is_admin=False, member_count=0))
    return out


@router.get("/me/safe-zones/eligibility")
async def safe_zone_eligibility(user: dict = Depends(current_user)):
    """Whether this user may CREATE a zone (needs an active Nek Sathi service).
    Joining a zone with a code never needs a service."""
    return {"can_create": await has_active_service(user["id"])}


@router.post("/me/safe-zones", response_model=SafeZoneOut)
async def add_safe_zone(payload: SafeZoneIn, user: dict = Depends(current_user)):
    # Only a user who has bought a Nek Sathi service can CREATE a zone; anyone can JOIN.
    if not await has_active_service(user["id"]):
        raise HTTPException(status_code=403, detail="Get the \"Safe zones\" service to create a safe zone. You can still join one with a code.")
    ztype = payload.zone_type if payload.zone_type in ("home", "office") else "home"
    doc = {
        "id": new_id(), "owner_id": user["id"], "user_id": user["id"],  # user_id kept for back-compat
        "name": payload.name, "zone_type": ztype,
        "latitude": payload.latitude, "longitude": payload.longitude, "radius_m": payload.radius_m,
        "notify": payload.notify, **_schedule_fields(payload, ztype),
        "join_code": _zone_code(), "last_inside": None, "created_at": now_utc(),
    }
    await db.safe_zones.insert_one(dict(doc))
    # The admin is auto-added as a member so their own in/out is tracked + listed
    # (they are never notified about their own movement — see geo._notify_zone_admin).
    await db.zone_members.insert_one({"id": new_id(), "zone_id": doc["id"], "user_id": user["id"],
                                      "name": user.get("name", "You"), "last_inside": None, "joined_at": now_utc()})
    return _zone_out(doc, is_admin=True, member_count=1)


@router.put("/me/safe-zones/{zone_id}", response_model=SafeZoneOut)
async def update_safe_zone(zone_id: str, payload: SafeZoneIn, user: dict = Depends(current_user)):
    """Edit a zone you administer — rename, move/resize, toggle alerts, and set an
    office zone's day/time schedule. Home zones stay 24/7."""
    z = await db.safe_zones.find_one({"id": zone_id, "owner_id": user["id"]})
    if not z:
        raise HTTPException(status_code=404, detail="Safe zone not found")
    ztype = payload.zone_type if payload.zone_type in ("home", "office") else z.get("zone_type", "home")
    upd = {
        "name": payload.name, "zone_type": ztype,
        "latitude": payload.latitude, "longitude": payload.longitude, "radius_m": payload.radius_m,
        "notify": payload.notify, **_schedule_fields(payload, ztype),
    }
    await db.safe_zones.update_one({"id": zone_id}, {"$set": upd})
    z.update(upd)
    mc = await db.zone_members.count_documents({"zone_id": zone_id})
    return _zone_out(z, is_admin=True, member_count=mc)


@router.post("/me/safe-zones/join")
async def join_safe_zone(payload: SafeZoneJoinIn, user: dict = Depends(current_user)):
    code = payload.code.upper().strip()
    z = await db.safe_zones.find_one({"join_code": code})
    if not z:
        raise HTTPException(status_code=404, detail="Invalid safe-zone code.")
    if not await db.zone_members.find_one({"zone_id": z["id"], "user_id": user["id"]}):
        await db.zone_members.insert_one({"id": new_id(), "zone_id": z["id"], "user_id": user["id"],
                                          "name": user.get("name", "Member"), "last_inside": None, "joined_at": now_utc()})
    return {"ok": True, "zone_id": z["id"], "zone_name": z.get("name", "Safe zone"), "zone_type": z.get("zone_type", "home")}


@router.post("/me/safe-zones/{zone_id}/leave")
async def leave_safe_zone(zone_id: str, user: dict = Depends(current_user)):
    await db.zone_members.delete_one({"zone_id": zone_id, "user_id": user["id"]})
    return {"left": True}


@router.get("/me/safe-zones/{zone_id}/members", response_model=List[ZoneMemberOut])
async def zone_members(zone_id: str, user: dict = Depends(current_user)):
    z = await db.safe_zones.find_one({"id": zone_id, "owner_id": user["id"]})
    if not z:
        raise HTTPException(status_code=404, detail="Zone not found")
    out = []
    async for m in db.zone_members.find({"zone_id": zone_id}).sort("joined_at", 1):
        out.append(ZoneMemberOut(user_id=m["user_id"], name=m.get("name", "Member"),
                                 inside=m.get("last_inside"), joined_at=m.get("joined_at")))
    return out


@router.get("/me/safe-zones/{zone_id}/events", response_model=List[GeofenceEventOut])
async def zone_events(zone_id: str, user: dict = Depends(current_user), limit: int = 50):
    z = await db.safe_zones.find_one({"id": zone_id})
    if not z:
        raise HTTPException(status_code=404, detail="Zone not found")
    is_admin = z.get("owner_id") == user["id"]
    is_member = await db.zone_members.find_one({"zone_id": zone_id, "user_id": user["id"]})
    if not (is_admin or is_member):
        raise HTTPException(status_code=403, detail="Not allowed")
    out = []
    async for e in db.geofence_events.find({"zone_id": zone_id}).sort("created_at", -1).limit(min(limit, 100)):
        out.append(GeofenceEventOut(**clean(e)))
    return out


@router.delete("/me/safe-zones/{zone_id}")
async def delete_safe_zone(zone_id: str, user: dict = Depends(current_user)):
    r = await db.safe_zones.delete_one({"id": zone_id, "owner_id": user["id"]})
    if not r.deleted_count:
        raise HTTPException(status_code=404, detail="Zone not found")
    await db.zone_members.delete_many({"zone_id": zone_id})
    await db.geofence_events.delete_many({"zone_id": zone_id})
    return {"deleted": True}


@router.get("/me/geofence-events", response_model=List[GeofenceEventOut])
async def list_geofence_events(user: dict = Depends(current_user), limit: int = 30):
    """This user's own enter/exit events across every zone they belong to."""
    items = []
    async for e in db.geofence_events.find({"user_id": user["id"]}).sort("created_at", -1).limit(min(limit, 100)):
        items.append(GeofenceEventOut(**clean(e)))
    return items
