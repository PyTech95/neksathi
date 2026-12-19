from __future__ import annotations

from datetime import timedelta
import secrets
from typing import List, Literal, Optional
from fastapi import APIRouter, Depends, File, HTTPException, Request, Response, UploadFile
from app.config import log
from app.db import db
from app.ratelimit import rate_limit
from app.routers.services import has_service


async def has_active_service(user_id: str) -> bool:
    """May this user CREATE a family circle? (the "Family and live location" service; anyone may join one)"""
    return await has_service(user_id, "family")
from app.schemas import ActivityIn, AlertRulesIn, CheckInIn, CheckInRespondIn, FamilyAddByPhoneIn, FamilyCreateIn, FamilyJoinIn, NudgeIn, SharingIn, StatusIn, ZoneMuteIn
from app.security import current_user, canon_phone
from app.services.background import _build_family_digest, _digest_text, _send_family_digest
from app.services.fcm import send_push
from app.services.alert_engine import dispatch_alert
from app.services.geo import _evaluate_geofences, _ist_now, _haversine_km
from app.services.notify import notify_whatsapp
from app.utils import _aware, clean, new_id, now_utc

router = APIRouter()


FAMILY_MAX = 1000  # effectively unlimited; a sane upper bound to prevent abuse


async def _my_family(user_id: str) -> Optional[dict]:
    fm = await db.family_members.find_one({"user_id": user_id})
    if not fm:
        return None
    return await db.families.find_one({"id": fm["family_id"]})


@router.post("/family")
async def create_family(payload: FamilyCreateIn, user: dict = Depends(current_user)):
    if await db.family_members.find_one({"user_id": user["id"]}):
        raise HTTPException(status_code=400, detail="You are already in a family circle.")
    # Only a user who has bought a Nek Sathi service can CREATE a circle; anyone
    # can still JOIN one with an invite code.
    if not await has_active_service(user["id"]):
        raise HTTPException(status_code=403, detail="Get the \"Family and live location\" service to create your own family circle. You can still join an existing one with an invite code.")
    fam = {"id": new_id(), "name": payload.name, "guardian_id": user["id"],
           "invite_code": secrets.token_hex(3).upper(), "max_members": FAMILY_MAX, "created_at": now_utc()}
    await db.families.insert_one(dict(fam))
    await db.family_members.insert_one({"id": new_id(), "family_id": fam["id"], "user_id": user["id"],
                                        "role": "guardian", "name": user.get("name", "Guardian"),
                                        "share_location": True, "share_activity": True, "joined_at": now_utc()})
    return {"id": fam["id"], "name": fam["name"], "invite_code": fam["invite_code"], "is_guardian": True}


@router.post("/family/join")
async def join_family(payload: FamilyJoinIn, user: dict = Depends(current_user)):
    if await db.family_members.find_one({"user_id": user["id"]}):
        raise HTTPException(status_code=400, detail="You are already in a family circle.")
    fam = await db.families.find_one({"invite_code": payload.invite_code.strip().upper()})
    if not fam:
        raise HTTPException(status_code=404, detail="Invalid invite code.")
    if await db.family_members.count_documents({"family_id": fam["id"]}) >= FAMILY_MAX:
        raise HTTPException(status_code=400, detail="This family circle is full.")
    await db.family_members.insert_one({"id": new_id(), "family_id": fam["id"], "user_id": user["id"],
                                        "role": "member", "name": user.get("name", "Member"),
                                        "share_location": True, "share_activity": True, "joined_at": now_utc()})
    return {"joined": True, "family_name": fam["name"]}


@router.post("/family/add-by-phone")
async def family_add_by_phone(payload: FamilyAddByPhoneIn, user: dict = Depends(current_user)):
    """Guardian adds a family member straight by their mobile number. The number
    must belong to a Nek Sathi account — that's how the app knows which phone to
    push the intruder alert to. (If they're not on Nek Sathi yet, share the
    invite code; they join once they install and sign up with that number.)"""
    fam = await _my_family(user["id"])
    if not fam or fam["guardian_id"] != user["id"]:
        raise HTTPException(status_code=403, detail="Only the guardian can add family members.")
    if await db.family_members.count_documents({"family_id": fam["id"]}) >= FAMILY_MAX:
        raise HTTPException(status_code=400, detail="This family circle is full.")
    raw = payload.phone.strip()
    digits = "".join(ch for ch in raw if ch.isdigit())
    norm = canon_phone(raw)                       # canonical key, e.g. 919812345678
    last10 = digits[-10:] if len(digits) >= 10 else digits
    # Match on the canonical key first (robust to +91 / 0 / spaces), then on a
    # digits-suffix regex. re.escape keeps a leading '+' from breaking the regex.
    import re as _re
    target = (await db.users.find_one({"phone_norm": norm})
              or await db.users.find_one({"phone": raw})
              or (last10 and await db.users.find_one({"phone": {"$regex": _re.escape(last10) + "$"}}))
              or None)
    if not target:
        raise HTTPException(status_code=404, detail="No Nek Sathi account uses this number yet. Ask them to install the app and sign up with this number, or share your invite code — then they can join.")
    if await db.family_members.find_one({"user_id": target["id"]}):
        raise HTTPException(status_code=400, detail="This person is already in a family circle.")
    await db.family_members.insert_one({"id": new_id(), "family_id": fam["id"], "user_id": target["id"],
                                        "role": "member", "name": payload.name or target.get("name", "Member"),
                                        "phone": target.get("phone"),
                                        "share_location": True, "share_activity": True, "joined_at": now_utc()})
    return {"added": True, "name": payload.name or target.get("name"), "user_id": target["id"]}


@router.get("/family/intruder-alerts")
async def family_intruder_alerts(user: dict = Depends(current_user), limit: int = 50):
    """Intruder captures across the whole family circle — each member's stolen /
    locked phone front-camera photo + location. This is the family view the user
    asked for: tap Location to see where the phone is, and see the photo inline."""
    fam = await _my_family(user["id"])
    if not fam:
        return {"in_family": False, "items": []}
    names, ids = {}, []
    async for m in db.family_members.find({"family_id": fam["id"]}):
        if m.get("user_id"):
            names[m["user_id"]] = m.get("name")
            ids.append(m["user_id"])
    items = []
    async for e in db.intruder_events.find({"user_id": {"$in": ids}}).sort("created_at", -1).limit(min(limit, 200)):
        items.append({
            "id": e["id"],
            "owner_name": names.get(e.get("user_id")) or "Family member",
            "is_me": e.get("user_id") == user["id"],
            "device_name": e.get("device_name"),
            "attempt_count": e.get("attempt_count"),
            "triggered_lock": bool(e.get("triggered_lock")),
            "photo_base64": e.get("photo_base64"),
            "has_photo": bool(e.get("photo_base64")),
            "photo_back_base64": e.get("photo_back_base64"),
            "has_photo_back": bool(e.get("photo_back_base64")),
            "latitude": e.get("latitude"), "longitude": e.get("longitude"),
            "created_at": _aware(e.get("created_at")),
        })
    return {"in_family": True, "items": items}


@router.get("/family")
async def get_family(user: dict = Depends(current_user)):
    fam = await _my_family(user["id"])
    if not fam:
        # Only service-holders may CREATE a circle; everyone may JOIN one.
        return {"in_family": False, "can_create": await has_active_service(user["id"])}
    is_guardian = fam["guardian_id"] == user["id"]
    members = []
    async for m in db.family_members.find({"family_id": fam["id"]}):
        loc = await db.user_locations.find_one({"user_id": m["user_id"]})
        # Guardian sees members' location/last-seen only when the member shares it.
        show_loc = m.get("share_location", True) or m["user_id"] == user["id"]
        # The member's vehicle (number + speed limit) — shown ONLY if they have
        # one registered; if several, the most recently added (their "active" one).
        veh = await db.vehicles.find_one({"owner_id": m["user_id"]}, sort=[("created_at", -1)])
        speed = (loc or {}).get("speed_kmh") if (loc and show_loc) else None
        limit = veh.get("speed_limit_kmh") if veh else None
        members.append({
            "member_id": m["id"], "user_id": m["user_id"], "name": m.get("name"), "role": m.get("role"),
            "is_me": m["user_id"] == user["id"],
            "share_location": m.get("share_location", True), "share_activity": m.get("share_activity", True),
            "latitude": (loc or {}).get("latitude") if (loc and show_loc) else None,
            "longitude": (loc or {}).get("longitude") if (loc and show_loc) else None,
            "battery": (loc or {}).get("battery") if (loc and show_loc) else None,
            "last_seen": (loc or {}).get("recorded_at") if (loc and show_loc) else None,
            "speed_kmh": speed,
            "vehicle_number": (veh.get("number_plate") if veh else None),
            "speed_limit_kmh": limit,
            "overspeed": bool(speed is not None and limit is not None and speed > limit),
        })
    return {"in_family": True, "id": fam["id"], "name": fam["name"], "is_guardian": is_guardian,
            "invite_code": fam["invite_code"] if is_guardian else None,
            "max_members": fam.get("max_members", FAMILY_MAX), "members": members}


@router.put("/family/my-sharing")
async def update_my_sharing(payload: SharingIn, user: dict = Depends(current_user)):
    r = await db.family_members.update_one({"user_id": user["id"]}, {"$set": payload.model_dump()})
    if not r.matched_count:
        raise HTTPException(status_code=404, detail="You are not in a family circle.")
    return {"updated": True}


@router.post("/family/leave")
async def leave_family(user: dict = Depends(current_user)):
    fam = await _my_family(user["id"])
    if not fam:
        raise HTTPException(status_code=400, detail="You are not in a family circle.")
    if fam["guardian_id"] == user["id"]:
        # Guardian leaving dissolves the circle (cascade activity for privacy).
        await db.family_members.delete_many({"family_id": fam["id"]})
        await db.activity_reports.delete_many({"family_id": fam["id"]})
        await db.families.delete_one({"id": fam["id"]})
        return {"left": True, "dissolved": True}
    await db.family_members.delete_one({"user_id": user["id"], "family_id": fam["id"]})
    await db.activity_reports.delete_many({"family_id": fam["id"], "user_id": user["id"]})
    return {"left": True}


@router.delete("/family/members/{member_id}")
async def remove_member(member_id: str, user: dict = Depends(current_user)):
    fam = await _my_family(user["id"])
    if not fam or fam["guardian_id"] != user["id"]:
        raise HTTPException(status_code=403, detail="Only the guardian can remove members.")
    m = await db.family_members.find_one({"id": member_id, "family_id": fam["id"]})
    if not m or m["role"] == "guardian":
        raise HTTPException(status_code=400, detail="Cannot remove this member.")
    await db.family_members.delete_one({"id": member_id})
    await db.activity_reports.delete_many({"family_id": fam["id"], "user_id": m["user_id"]})
    return {"removed": True}


async def _record_vehicle_track(user_id: str, lat: float, lng: float, speed_kmh: Optional[float]) -> None:
    """Feed the phone's live location into the owner's vehicle track, so the
    "Live tracking & speed" page shows the REAL drive — not only the simulated
    demo data. Attaches to the owner's primary (first) vehicle. When the GPS fix
    carries no speed (common when stationary / on network location), speed is
    derived from the distance to the last point so it isn't stuck at 0."""
    v = await db.vehicles.find_one({"owner_id": user_id}, sort=[("created_at", 1)])
    if not v:
        return
    sp = speed_kmh
    if sp is None:
        last = await db.locations.find_one({"vehicle_id": v["id"]}, sort=[("recorded_at", -1)])
        if last and last.get("latitude") is not None and last.get("recorded_at"):
            dt = (now_utc() - _aware(last["recorded_at"])).total_seconds()
            if dt > 0:
                km = _haversine_km(last["latitude"], last["longitude"], lat, lng)
                sp = (km / dt) * 3600.0          # km/h
                if sp < 1.5:                      # GPS jitter while parked -> treat as stopped
                    sp = 0.0
    await db.locations.insert_one({
        "id": new_id(), "vehicle_id": v["id"], "recorded_at": now_utc(),
        "latitude": lat, "longitude": lng,
        # 0.0 when it cannot be known (the first point of a vehicle, with a fix that
        # carries no speed): the track's reader needs a number, never None
        "speed_kmh": round(sp, 1) if sp is not None else 0.0, "heading": None,
    })


@router.post("/me/status")
async def push_status(payload: StatusIn, user: dict = Depends(current_user)):
    upd = {"user_id": user["id"], "recorded_at": now_utc()}
    if payload.battery is not None:
        upd["battery"] = payload.battery
    if payload.speed_kmh is not None:
        upd["speed_kmh"] = payload.speed_kmh
    transitions = []
    if payload.latitude is not None and payload.longitude is not None:
        upd["latitude"] = payload.latitude
        upd["longitude"] = payload.longitude
    await db.user_locations.update_one({"user_id": user["id"]}, {"$set": upd}, upsert=True)
    await _maybe_low_battery_alert(user, payload.battery)
    if payload.speed_kmh is not None:
        await _maybe_overspeed_family_alert(user, payload.speed_kmh)
    if payload.latitude is not None and payload.longitude is not None:
        await record_location_history(user["id"], payload.latitude, payload.longitude,
                                      getattr(payload, "speed_kmh", None), getattr(payload, "battery", None))
        transitions = await _evaluate_geofences(user, payload.latitude, payload.longitude)
        # Live tracking: mirror the phone's location into the owner's vehicle track.
        try:
            await _record_vehicle_track(user["id"], payload.latitude, payload.longitude,
                                        getattr(payload, "speed_kmh", None))
        except Exception as _e:
            log.warning("vehicle-track feed failed: %s", _e)
    return {"ok": True, "transitions": transitions}


# A trail point is stored at most once every 30 minutes, so a day's history is a
# clean "9:00 here, 9:30 there, 10:00 there" timeline — a handful of points — not
# a flood of near-identical pings. (Was 2 min, which produced far too many.)
_TRAIL_MIN_GAP_S = 1800  # 30 minutes


async def record_location_history(user_id: str, lat: Optional[float], lng: Optional[float],
                                  speed_kmh: Optional[float] = None, battery: Optional[int] = None) -> bool:
    """Append a point to the member's location trail (throttled to one per 30 min).
    Returns True if a point was stored. Used by both /me/status and /me/location so
    the family history fills whenever the phone reports a location."""
    if lat is None or lng is None:
        return False
    now = now_utc()
    last = await db.location_history.find_one({"user_id": user_id}, sort=[("recorded_at", -1)])
    if last:
        gap = (now - _aware(last["recorded_at"])).total_seconds()
        if gap < _TRAIL_MIN_GAP_S:
            return False
    await db.location_history.insert_one({
        "id": new_id(), "user_id": user_id, "latitude": lat, "longitude": lng,
        "speed_kmh": speed_kmh, "battery": battery, "recorded_at": now,
    })
    return True


@router.get("/family/member/{member_id}/history")
async def member_history(member_id: str, since: Optional[str] = None, until: Optional[str] = None,
                         skip: int = 0, limit: int = 4, user: dict = Depends(current_user)):
    """The day's location trail for one family member — the '9:00 here, 9:30 there'
    timeline. Returned a page at a time (default 4 points) so the app shows a few
    with a 'Next' button instead of loading a whole day at once. Everyone in the
    circle may view everyone (per the product decision), but only members who share
    their location, and only within our own circle."""
    fam = await _my_family(user["id"])
    if not fam:
        raise HTTPException(status_code=400, detail="You are not in a family circle.")
    m = await db.family_members.find_one({"id": member_id, "family_id": fam["id"]})
    if not m:
        raise HTTPException(status_code=404, detail="Member not found.")
    if not (m.get("share_location", True) or m["user_id"] == user["id"]):
        return {"shared": False, "name": m.get("name"), "points": [], "total": 0, "skip": 0, "limit": limit}
    start = _parse_iso(since) or (now_utc() - timedelta(hours=24))
    end = _parse_iso(until) or now_utc()
    skip = max(0, skip)
    limit = max(1, min(50, limit))
    filt = {"user_id": m["user_id"], "recorded_at": {"$gte": start, "$lte": end}}
    total = await db.location_history.count_documents(filt)
    points = []
    cursor = db.location_history.find(filt).sort("recorded_at", 1).skip(skip).limit(limit)
    async for p in cursor:
        points.append({"lat": p.get("latitude"), "lng": p.get("longitude"),
                       "speed_kmh": p.get("speed_kmh"), "at": p.get("recorded_at")})
    return {"shared": True, "name": m.get("name"), "points": points,
            "total": total, "skip": skip, "limit": limit}


def _parse_iso(s: Optional[str]):
    if not s:
        return None
    try:
        from datetime import datetime
        return _aware(datetime.fromisoformat(s.replace("Z", "+00:00")))
    except Exception:
        return None


async def _maybe_overspeed_family_alert(user: dict, speed_kmh: Optional[float]):
    """On a real over-limit event, alert BOTH the driver/owner (on their own
    phone) and — when they're in a family circle — the rest of the circle.
    Throttled: one alert per over-limit stretch, re-armed once they drop back
    under the limit (pt 13)."""
    if speed_kmh is None:
        return
    veh = await db.vehicles.find_one({"owner_id": user["id"]}, sort=[("created_at", -1)])
    if not veh:
        return
    limit = veh.get("speed_limit_kmh")
    if not limit:
        return
    prior = await db.user_locations.find_one({"user_id": user["id"]})
    was = bool((prior or {}).get("overspeed_notified"))
    if speed_kmh <= limit:
        if was:
            await db.user_locations.update_one({"user_id": user["id"]}, {"$set": {"overspeed_notified": False}})
        return
    if was:
        return  # already alerted for this over-limit stretch
    # Arm the throttle first so concurrent pings can't double-fire.
    await db.user_locations.update_one({"user_id": user["id"]}, {"$set": {"overspeed_notified": True}})
    plate = veh.get("number_plate") or "your vehicle"
    spid = new_id()
    try:      # for the weekly driving report
        await db.speed_events.insert_one({"id": spid, "user_id": user["id"], "vehicle_id": veh.get("id"),
                                          "number_plate": veh.get("number_plate"), "speed_kmh": float(speed_kmh),
                                          "limit_kmh": limit, "created_at": now_utc()})
    except Exception:
        pass

    # (pt 13) Over-speed alert through the Common Alert Engine: the driver/owner on
    # their own phone (even with no family) + the rest of the circle (driver
    # excluded). Keeps the per-stretch idempotency keys so the throttle holds.
    who = user.get("name") or "A family member"
    try:
        await dispatch_alert(
            user_id=user["id"], kind="overspeed", event_id=spid,
            owner_push={
                "type": "overspeed_self", "title": "⚡ Slow down",
                "message": f"You're driving {plate} at {speed_kmh:.0f} km/h — over your {limit} km/h limit.",
                "action_url": "/family"},
            owner_idem=f"ovrself-{user['id']}-{int(speed_kmh)}",
            family_push={
                "type": "overspeed", "title": "⚡ Over the speed limit",
                "message": f"{who} is driving {plate} at {speed_kmh:.0f} km/h (limit {limit}).",
                "action_url": "/family"},
            family_idem=f"ovr-{user['id']}-{int(speed_kmh)}",
            data_only_family=False,
            record_extra={"status": "info", "number_plate": veh.get("number_plate"),
                          "speed_kmh": float(speed_kmh), "limit_kmh": limit},
        )
    except Exception:
        pass


async def _maybe_low_battery_alert(user: dict, battery: Optional[int]):
    """Alert the family guardian once when a member's battery drops below the
    guardian's chosen threshold. Re-arms after charging back to threshold+5%."""
    if battery is None:
        return
    fm = await db.family_members.find_one({"user_id": user["id"]})
    if not fm:
        return
    fam = await db.families.find_one({"id": fm["family_id"]})
    if not fam or not fam.get("guardian_id") or fam["guardian_id"] == user["id"]:
        return
    threshold = int(fam.get("low_battery_threshold", 15))
    rearm = threshold + 5
    prior = await db.user_locations.find_one({"user_id": user["id"]})
    was = bool((prior or {}).get("low_batt_notified"))
    if battery >= rearm and was:
        await db.user_locations.update_one({"user_id": user["id"]}, {"$set": {"low_batt_notified": False}})
        return
    if battery >= threshold or was:
        return
    await db.user_locations.update_one({"user_id": user["id"]}, {"$set": {"low_batt_notified": True}})
    who = user.get("name") or "Your family member"
    msg = f"{who}'s phone battery is low ({battery}%). You may want to check in."
    try:
        await send_push(recipients=[fam["guardian_id"]], data={
            "title": "🔋 Low battery", "message": msg, "action_url": "/family"}, idempotency_key=new_id())
    except Exception:
        pass
    guardian = await db.users.find_one({"id": fam["guardian_id"]})
    if guardian and guardian.get("phone"):
        try:
            await notify_whatsapp(guardian["phone"], f"🔋 Nek Sathi: {msg}", meta={"kind": "low_battery", "user_id": user["id"]})
        except Exception:
            pass


@router.post("/family/activity")
@rate_limit("60/minute")
async def report_activity(request: Request, payload: ActivityIn, user: dict = Depends(current_user)):
    fm = await db.family_members.find_one({"user_id": user["id"]})
    if not fm:
        raise HTTPException(status_code=400, detail="Join a family circle first.")
    if not fm.get("share_activity", True):
        return {"stored": False, "reason": "activity sharing off"}
    doc = {"id": new_id(), "family_id": fm["family_id"], "user_id": user["id"],
           "type": payload.type, "app_name": payload.app_name, "seconds": payload.seconds,
           "note": payload.note, "battery": payload.battery, "created_at": now_utc()}
    await db.activity_reports.insert_one(dict(doc))
    return {"stored": True}


@router.get("/family/members/{member_id}/activity")
async def member_activity(member_id: str, user: dict = Depends(current_user), limit: int = 50):
    fam = await _my_family(user["id"])
    if not fam:
        raise HTTPException(status_code=404, detail="Not in a family circle.")
    m = await db.family_members.find_one({"id": member_id, "family_id": fam["id"]})
    if not m:
        raise HTTPException(status_code=404, detail="Member not found.")
    # Only the guardian (or the member themselves) may read, and only if shared.
    if user["id"] != m["user_id"] and fam["guardian_id"] != user["id"]:
        raise HTTPException(status_code=403, detail="Not allowed.")
    if not m.get("share_activity", True) and user["id"] != m["user_id"]:
        return {"shared": False, "items": []}
    items = []
    async for a in db.activity_reports.find({"user_id": m["user_id"]}).sort("created_at", -1).limit(min(limit, 200)):
        items.append(clean(a))
    # Aggregate screen-time / app-usage totals for today.
    today = now_utc().replace(hour=0, minute=0, second=0, microsecond=0)
    totals = {}
    async for a in db.activity_reports.find({"user_id": m["user_id"], "type": {"$in": ["app_usage", "screen_time"]}, "created_at": {"$gte": today}}):
        key = a.get("app_name") or a.get("type")
        totals[key] = totals.get(key, 0) + (a.get("seconds") or 0)
    return {"shared": True, "member_name": m.get("name"), "items": items, "today_totals": totals}


@router.get("/family/place-events")
async def family_place_events(user: dict = Depends(current_user), limit: int = 60):
    """Timeline of who arrived at / left each safe place across the circle.
    Guardian sees all location-sharing members; a member sees only their own."""
    fam = await _my_family(user["id"])
    if not fam:
        return {"in_family": False, "items": []}
    is_guardian = fam["guardian_id"] == user["id"]
    names, allowed = {}, []
    async for m in db.family_members.find({"family_id": fam["id"]}):
        names[m["user_id"]] = m.get("name")
        if m["user_id"] == user["id"] or (is_guardian and m.get("share_location", True)):
            allowed.append(m["user_id"])
    items = []
    async for e in db.geofence_events.find({"user_id": {"$in": allowed}}).sort("created_at", -1).limit(min(limit, 200)):
        items.append({"id": e["id"], "member_name": names.get(e.get("user_id")) or "Member",
                      "zone_name": e.get("zone_name"), "type": e.get("type"), "created_at": e.get("created_at")})
    return {"in_family": True, "is_guardian": is_guardian, "items": items}


@router.get("/family/alert-rules")
async def get_alert_rules(user: dict = Depends(current_user)):
    fam = await _my_family(user["id"])
    if not fam:
        raise HTTPException(status_code=404, detail="Not in a family circle.")
    return {"is_guardian": fam["guardian_id"] == user["id"],
            "place_alerts_enabled": fam.get("place_alerts_enabled", True),
            "place_alert_direction": fam.get("place_alert_direction", "both"),
            "quiet_start": fam.get("quiet_start"), "quiet_end": fam.get("quiet_end"),
            "low_battery_threshold": fam.get("low_battery_threshold", 15),
            "sos_escalation_min": fam.get("sos_escalation_min", 3),
            "digest_day": fam.get("digest_day", 6), "digest_hour": fam.get("digest_hour", 9)}


@router.put("/family/alert-rules")
async def put_alert_rules(payload: AlertRulesIn, user: dict = Depends(current_user)):
    fam = await _my_family(user["id"])
    if not fam or fam["guardian_id"] != user["id"]:
        raise HTTPException(status_code=403, detail="Only the guardian can change alert rules.")
    await db.families.update_one({"id": fam["id"]}, {"$set": payload.model_dump()})
    return {"updated": True, **payload.model_dump()}


@router.get("/family/zones")
async def family_zones(user: dict = Depends(current_user)):
    """List safe zones across the circle so the guardian can mute alerts for
    specific places (e.g. the member's own home)."""
    fam = await _my_family(user["id"])
    if not fam:
        raise HTTPException(status_code=404, detail="Not in a family circle.")
    is_guardian = fam["guardian_id"] == user["id"]
    names, ids = {}, []
    async for m in db.family_members.find({"family_id": fam["id"]}):
        names[m["user_id"]] = m.get("name")
        if m["user_id"] == user["id"] or (is_guardian and m.get("share_location", True)):
            ids.append(m["user_id"])
    muted = set(fam.get("muted_zones", []))
    items = []
    async for z in db.safe_zones.find({"user_id": {"$in": ids}}):
        items.append({"id": z["id"], "name": z.get("name"), "member_name": names.get(z["user_id"]),
                      "muted": z["id"] in muted})
    return {"is_guardian": is_guardian, "items": items}


@router.put("/family/zones/{zone_id}/mute")
async def mute_family_zone(zone_id: str, payload: ZoneMuteIn, user: dict = Depends(current_user)):
    fam = await _my_family(user["id"])
    if not fam or fam["guardian_id"] != user["id"]:
        raise HTTPException(status_code=403, detail="Only the guardian can mute places.")
    op = "$addToSet" if payload.muted else "$pull"
    await db.families.update_one({"id": fam["id"]}, {op: {"muted_zones": zone_id}})
    return {"zone_id": zone_id, "muted": payload.muted}


@router.post("/family/check-in")
async def request_check_in(payload: CheckInIn, user: dict = Depends(current_user)):
    fam = await _my_family(user["id"])
    if not fam or fam["guardian_id"] != user["id"]:
        raise HTTPException(status_code=403, detail="Only the guardian can request a check-in.")
    m = await db.family_members.find_one({"id": payload.member_id, "family_id": fam["id"]})
    if not m or m["user_id"] == user["id"]:
        raise HTTPException(status_code=400, detail="Pick a family member.")
    doc = {"id": new_id(), "family_id": fam["id"], "guardian_id": user["id"],
           "member_user_id": m["user_id"], "member_name": m.get("name"),
           "guardian_name": user.get("name"), "status": "pending", "created_at": now_utc()}
    await db.check_ins.insert_one(dict(doc))
    msg = f"{user.get('name','Your guardian')} is checking in — are you okay? Open Nek Sathi to reply."
    try:
        await send_push(recipients=[m["user_id"]], data={"title": "👋 Are you okay?", "message": msg, "action_url": "/family"}, idempotency_key=doc["id"])
    except Exception:
        pass
    mu = await db.users.find_one({"id": m["user_id"]})
    if mu and mu.get("phone"):
        try:
            await notify_whatsapp(mu["phone"], f"👋 Nek Sathi check-in: {msg}", meta={"kind": "check_in", "user_id": m["user_id"]})
        except Exception:
            pass
    return {"requested": True, "id": doc["id"]}


@router.get("/family/check-ins")
async def list_check_ins(user: dict = Depends(current_user)):
    fam = await _my_family(user["id"])
    if not fam:
        return {"incoming": [], "outgoing": []}
    incoming, outgoing = [], []
    async for c in db.check_ins.find({"member_user_id": user["id"], "status": "pending"}).sort("created_at", -1).limit(10):
        incoming.append(clean(c))
    if fam["guardian_id"] == user["id"]:
        async for c in db.check_ins.find({"guardian_id": user["id"]}).sort("created_at", -1).limit(20):
            outgoing.append(clean(c))
    return {"incoming": incoming, "outgoing": outgoing}


@router.post("/family/check-in/{check_id}/respond")
async def respond_check_in(check_id: str, payload: CheckInRespondIn, user: dict = Depends(current_user)):
    c = await db.check_ins.find_one({"id": check_id, "member_user_id": user["id"]})
    if not c:
        raise HTTPException(status_code=404, detail="Check-in not found.")
    await db.check_ins.update_one({"id": check_id}, {"$set": {"status": payload.status, "responded_at": now_utc()}})
    who = user.get("name") or "Your family member"
    verb = "is safe ✅" if payload.status == "safe" else "needs help ‼️"
    msg = f"{who} replied to your check-in: {who} {verb}."
    try:
        await send_push(recipients=[c["guardian_id"]], data={"title": "Check-in reply", "message": msg, "action_url": "/family"}, idempotency_key=new_id())
    except Exception:
        pass
    g = await db.users.find_one({"id": c["guardian_id"]})
    if g and g.get("phone"):
        try:
            await notify_whatsapp(g["phone"], f"Nek Sathi: {msg}", meta={"kind": "check_in_reply", "user_id": c["guardian_id"]})
        except Exception:
            pass
    return {"responded": True, "status": payload.status}


@router.get("/family/active-sos")
async def family_active_sos(user: dict = Depends(current_user)):
    """Live pins of any member's active (unacknowledged, last 2h) SOS so the
    guardian can head over."""
    fam = await _my_family(user["id"])
    if not fam:
        return {"items": []}
    # Every member of the circle sees every member's active SOS (not only the
    # guardian): an SOS is for the whole family. The sender's own SOS is flagged
    # is_me so their phone stays silent (no siren / popup, just "I'm safe").
    names, ids = {}, []
    async for m in db.family_members.find({"family_id": fam["id"]}):
        names[m["user_id"]] = m.get("name")
        if m.get("user_id"):
            ids.append(m["user_id"])
    since = now_utc() - timedelta(hours=2)
    items = []
    async for s in db.sos_events.find({"user_id": {"$in": ids}, "acknowledged": {"$ne": True},
                                       "created_at": {"$gte": since}}).sort("created_at", -1):
        items.append({"id": s["id"], "member_name": names.get(s["user_id"]) or "Member",
                      "member_user_id": s["user_id"], "is_me": s["user_id"] == user["id"],
                      "latitude": s.get("latitude"), "longitude": s.get("longitude"),
                      "message": s.get("message"), "escalated": bool(s.get("escalated")),
                      "source": s.get("source") or "app",
                      # whether the sender's phone captured a photo with this SOS
                      # (fetched on demand via GET /family/sos/{id}/photo)
                      "has_photo": bool(s.get("photo_base64")),
                      # short clips the phone recorded with this SOS (a detected crash:
                      # back camera, then front), fetched one at a time on demand via
                      # GET /family/sos/{id}/video/{video_id}
                      "videos": _sos_clips(s),
                      # explicit UTC so phones show local time, not the raw UTC clock
                      "created_at": _aware(s.get("created_at")),
                      # any member of the circle may mark it handled
                      "can_resolve": True})
    return {"items": items}


@router.post("/family/sos/{sos_id}/resolve")
async def family_resolve_sos(sos_id: str, user: dict = Depends(current_user)):
    """Mark a member's SOS handled. Allowed for the member themselves or ANY
    member of their family circle — so an alert never stays stuck for 2 hours
    just because the member closed the app before tapping "I'm safe"."""
    s = await db.sos_events.find_one({"id": sos_id})
    if not s:
        raise HTTPException(status_code=404, detail="SOS not found.")
    allowed = s["user_id"] == user["id"]
    if not allowed:
        fam = await _my_family(user["id"])
        if fam:
            m = await db.family_members.find_one({"family_id": fam["id"], "user_id": s["user_id"]})
            allowed = m is not None
    if not allowed:
        raise HTTPException(status_code=403, detail="Only the member or their family can mark this SOS handled.")
    await db.sos_events.update_one({"id": sos_id}, {"$set": {"acknowledged": True, "acknowledged_at": now_utc(), "acknowledged_by": user["id"]}})
    # Silence the siren on every family phone ringing for this SOS.
    try:
        from app.routers.safety import _stop_family_sirens
        await _stop_family_sirens(s["user_id"], sos_id)
    except Exception:
        pass
    return {"ok": True, "acknowledged": True}


def _sos_clips(s: dict) -> list:
    return [{"id": v.get("id"), "camera": v.get("camera"), "duration_ms": int(v.get("duration_ms") or 0)}
            for v in (s.get("videos") or []) if v.get("id")]


async def _may_see_sos(s: dict, user: dict) -> bool:
    """The sender, or any member of the sender's family circle."""
    if s["user_id"] == user["id"]:
        return True
    fam = await _my_family(user["id"])
    return bool(fam and await db.family_members.find_one({"family_id": fam["id"], "user_id": s["user_id"]}))


@router.get("/family/sos/{sos_id}/video/{video_id}")
async def family_sos_video(sos_id: str, video_id: str, user: dict = Depends(current_user)):
    """One clip recorded with a member's SOS, for the member and their family circle."""
    s = await db.sos_events.find_one({"id": sos_id})
    clip = next((v for v in ((s or {}).get("videos") or []) if v.get("id") == video_id), None)
    if not s or not clip:
        raise HTTPException(status_code=404, detail="No such video for this SOS.")
    if not await _may_see_sos(s, user):
        raise HTTPException(status_code=403, detail="Not allowed to view this SOS video.")
    doc = await db.sos_videos.find_one({"id": video_id, "user_id": s["user_id"]})
    if not doc:
        raise HTTPException(status_code=404, detail="This video is no longer kept.")
    return {"id": video_id, "camera": clip.get("camera"), "duration_ms": int(clip.get("duration_ms") or 0),
            "video_base64": doc["video_base64"]}


@router.get("/family/sos/{sos_id}/photo")
async def family_sos_photo(sos_id: str, user: dict = Depends(current_user)):
    """The selfie captured with a member's SOS, for the family to see who/where.
    Allowed for the member themselves or any member of their family circle."""
    s = await db.sos_events.find_one({"id": sos_id})
    if not s or not s.get("photo_base64"):
        raise HTTPException(status_code=404, detail="No photo for this SOS.")
    if s["user_id"] != user["id"]:
        fam = await _my_family(user["id"])
        ok = False
        if fam:
            m = await db.family_members.find_one({"family_id": fam["id"], "user_id": s["user_id"]})
            ok = m is not None
        if not ok:
            raise HTTPException(status_code=403, detail="Not allowed to view this SOS photo.")
    return {"photo_base64": s["photo_base64"]}


@router.post("/family/nudge")
async def nudge_member(payload: NudgeIn, user: dict = Depends(current_user)):
    fam = await _my_family(user["id"])
    if not fam or fam["guardian_id"] != user["id"]:
        raise HTTPException(status_code=403, detail="Only the guardian can nudge a member.")
    m = await db.family_members.find_one({"id": payload.member_id, "family_id": fam["id"]})
    if not m or m["user_id"] == user["id"]:
        raise HTTPException(status_code=400, detail="Pick a family member.")
    await db.nudges.update_many({"member_user_id": m["user_id"], "active": True}, {"$set": {"active": False}})
    doc = {"id": new_id(), "family_id": fam["id"], "guardian_id": user["id"], "guardian_name": user.get("name"),
           "member_user_id": m["user_id"], "active": True, "created_at": now_utc()}
    await db.nudges.insert_one(dict(doc))
    msg = f"{user.get('name','Your guardian')} is trying to reach you — please open Nek Sathi now."
    try:
        await send_push(recipients=[m["user_id"]], data={"title": "🔔 Please respond", "message": msg, "action_url": "/family"}, idempotency_key=doc["id"])
    except Exception:
        pass
    mu = await db.users.find_one({"id": m["user_id"]})
    if mu and mu.get("phone"):
        try:
            await notify_whatsapp(mu["phone"], f"🔔 Nek Sathi: {msg}", meta={"kind": "nudge", "user_id": m["user_id"]})
        except Exception:
            pass
    return {"nudged": True, "id": doc["id"]}


@router.get("/family/nudge-state")
async def nudge_state(user: dict = Depends(current_user)):
    n = await db.nudges.find_one({"member_user_id": user["id"], "active": True}, sort=[("created_at", -1)])
    if not n:
        return {"active": False}
    return {"active": True, "id": n["id"], "guardian_name": n.get("guardian_name"), "created_at": n.get("created_at")}


@router.post("/family/nudge/clear")
async def nudge_clear(user: dict = Depends(current_user)):
    await db.nudges.update_many({"member_user_id": user["id"], "active": True}, {"$set": {"active": False, "cleared_at": now_utc()}})
    return {"cleared": True}


@router.get("/family/digest")
async def family_digest(user: dict = Depends(current_user)):
    fam = await _my_family(user["id"])
    if not fam:
        return {"in_family": False}
    d = await _build_family_digest(fam)
    log_row = await db.digest_log.find_one({"family_id": fam["id"]}, sort=[("sent_at", -1)])
    return {"in_family": True, "is_guardian": fam["guardian_id"] == user["id"],
            "last_sent_at": (log_row or {}).get("sent_at"), "preview_text": _digest_text(d), **d}


@router.post("/family/digest/send")
async def family_digest_send(user: dict = Depends(current_user)):
    fam = await _my_family(user["id"])
    if not fam or fam["guardian_id"] != user["id"]:
        raise HTTPException(status_code=403, detail="Only the guardian can send the digest.")
    res = await _send_family_digest(fam)
    week = _ist_now().strftime("%G-W%V")
    await db.digest_log.update_one({"family_id": fam["id"], "week": week},
                                   {"$set": {"sent_at": now_utc(), "manual": True}}, upsert=True)
    return res
