from __future__ import annotations

from datetime import datetime, timedelta
import math
from app.config import log
from app.db import db
from app.services.alert_sound import push_sound
from app.services.fcm import send_push
from app.utils import new_id, now_utc


def _ist_now() -> datetime:
    return now_utc() + timedelta(hours=5, minutes=30)


def _in_quiet_hours(fam: dict) -> bool:
    qs, qe = fam.get("quiet_start"), fam.get("quiet_end")
    if qs is None or qe is None or qs == qe:
        return False
    h = _ist_now().hour
    return (qs <= h < qe) if qs < qe else (h >= qs or h < qe)


def _parse_hhmm(s) -> "int | None":
    try:
        hh, mm = str(s).split(":")
        return int(hh) * 60 + int(mm)
    except Exception:
        return None


def _zone_schedule_active(z: dict) -> bool:
    """Office zones can restrict alerts to chosen weekdays + a daily time window
    (IST). A home zone, or an office zone without a schedule, is always active.
    Days are 0=Sun .. 6=Sat. The window wraps past midnight (e.g. 22:00->06:00)."""
    if not z.get("schedule_enabled"):
        return True
    ist = _ist_now()
    dow = (ist.weekday() + 1) % 7          # Mon=0..Sun=6  ->  Sun=0..Sat=6
    days = z.get("schedule_days") or []
    if days and dow not in days:
        return False
    start = _parse_hhmm(z.get("schedule_start"))
    end = _parse_hhmm(z.get("schedule_end"))
    if start is None or end is None or start == end:
        return True                        # no/invalid window -> all day on the chosen days
    mins = ist.hour * 60 + ist.minute
    return (start <= mins < end) if start < end else (mins >= start or mins < end)


async def _evaluate_geofences(user: dict, lat: float, lng: float) -> list:
    """Membership-based geofencing. For every safe zone this user is a MEMBER of
    (home/office groups they created or joined by code), compare the current
    position to the zone and, on any enter/exit transition, log a timeline event
    and notify that zone's ADMIN. Each member carries their own last_inside, so
    two members of the same zone transition independently. Returns the
    transitions detected this ping."""
    transitions = []
    async for m in db.zone_members.find({"user_id": user["id"]}):
        z = await db.safe_zones.find_one({"id": m["zone_id"]})
        if not z:
            # Zone was deleted — tidy up the orphan membership and skip.
            await db.zone_members.delete_one({"id": m["id"]})
            continue
        inside = _haversine_km(lat, lng, z["latitude"], z["longitude"]) * 1000 <= z["radius_m"]
        was_inside = bool(m.get("last_inside"))
        if inside == was_inside:
            continue
        kind = "enter" if inside else "exit"
        await db.zone_members.update_one({"id": m["id"]}, {"$set": {"last_inside": inside}})
        member_name = m.get("name") or user.get("name") or "A member"
        ev = {"id": new_id(), "user_id": user["id"], "zone_id": z["id"],
              "zone_name": z.get("name", "Safe zone"), "member_name": member_name,
              "type": kind, "latitude": lat, "longitude": lng, "created_at": now_utc()}
        await db.geofence_events.insert_one(dict(ev))
        transitions.append({"zone_name": ev["zone_name"], "type": kind})
        if z.get("notify", True) and _zone_schedule_active(z):
            await _notify_zone_admin(z, member_name, user["id"], kind, inside, lat, lng, ev)
    return transitions


def _haversine_km(a_lat, a_lng, b_lat, b_lng) -> float:
    from math import radians, sin, cos, asin, sqrt
    dlat = radians(b_lat - a_lat); dlng = radians(b_lng - a_lng)
    h = sin(dlat / 2) ** 2 + cos(radians(a_lat)) * cos(radians(b_lat)) * sin(dlng / 2) ** 2
    return round(2 * 6371 * asin(sqrt(h)), 2)


async def _notify_zone_admin(z: dict, member_name: str, member_id: str, kind: str,
                             inside: bool, lat: float, lng: float, ev: dict):
    """A member entered or left a safe zone -> tell ONLY that zone's admin (owner).
    The admin gets a push + an alert-feed row (bell + Alerts). The admin's own
    movements never notify them (they're skipped here). Members other than the
    admin are not notified about each other."""
    admin_id = z.get("owner_id") or z.get("user_id")
    if not admin_id or admin_id == member_id:
        return  # don't ping the admin about their own in/out
    verb = "entered" if inside else "left"
    zone_name = z.get("name", "a safe zone")
    msg = f"{member_name} {verb} the safe zone '{zone_name}'."

    # 1) Alert-feed row for the admin -> shows in /alerts + the bell.
    try:
        await db.alerts.insert_one({
            "id": new_id(), "user_id": admin_id, "type": "geofence", "number_plate": "",
            "scanner_note": msg, "scanner_lat": lat, "scanner_lng": lng,
            "zone_name": zone_name, "direction": kind,
            "actor_id": member_id, "actor_name": member_name, "created_at": now_utc()})
    except Exception as _e:
        log.warning("geofence alert-feed insert failed: %s", _e)

    # 2) Push the admin.
    try:
        await send_push(recipients=[admin_id], data={
            "type": "geofence", "title": f"\U0001F4CD {member_name} {verb} {zone_name}",
            "message": msg, "sender_name": member_name, "location": f"{lat},{lng}",
            **push_sound(z, admin_id),
            "action_url": "/safe-zones"}, idempotency_key=ev["id"] + "-adm")
    except Exception as _e:
        log.warning("geofence admin push failed: %s", _e)
