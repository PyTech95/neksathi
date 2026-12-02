"""Small safety and vehicle helpers (December 2026). Each one is its own set of
endpoints and its own fields, so nothing older changes:

  - Safe-trip timer: "alert my family if I do not tap I am safe in time".
  - Where I parked: the place the owner saved for a vehicle.
  - Scan info: a short note the owner leaves for people who scan the sticker,
    and a blood group shown only on the Emergency screen.
  - Lost alert: tells the Nek Sathi community about a stolen vehicle or a
    missing child, pet or thing.
  - Driving week: over-speed alerts of the family in the last 7 days.
"""
from __future__ import annotations

from datetime import timedelta
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.config import log
from app.db import db
from app.security import current_user
from app.services.fcm import send_push
from app.utils import _aware, new_id, now_utc

router = APIRouter()

# ------------------------------------------------------------------ safe-trip timer
GRACE_MIN = 2            # after the time is up, this long to tap "I am safe"
NO_FAMILY = "Choose at least one family member to receive your SOS first (Safety > SOS recipients)."


class SafeTimerIn(BaseModel):
    minutes: int = Field(ge=5, le=480)
    note: Optional[str] = Field(default=None, max_length=120)
    latitude: Optional[float] = Field(default=None, ge=-90, le=90)
    longitude: Optional[float] = Field(default=None, ge=-180, le=180)


class SafeTimerMoreIn(BaseModel):
    minutes: int = Field(default=15, ge=5, le=240)
    latitude: Optional[float] = Field(default=None, ge=-90, le=90)
    longitude: Optional[float] = Field(default=None, ge=-180, le=180)


async def _sos_family(user: dict) -> list:
    """The family members this user's SOS goes to (the same rule as the SOS button)."""
    fam = await db.family_members.find_one({"user_id": user["id"]})
    if not fam:
        return []
    circle = {m["user_id"] async for m in db.family_members.find({"family_id": fam["family_id"]})
              if m.get("user_id") and m["user_id"] != user["id"]}
    return [uid for uid in (user.get("sos_recipient_ids") or []) if uid in circle]


def _timer_out(t: Optional[dict]) -> dict:
    if not t:
        return {"active": False}
    ends = _aware(t["ends_at"])
    left = int((ends - now_utc()).total_seconds())
    return {"active": t.get("status") == "active", "id": t["id"], "status": t.get("status"), "note": t.get("note"),
            "started_at": _aware(t["started_at"]).isoformat(), "ends_at": ends.isoformat(),
            "seconds_left": left, "grace_seconds": GRACE_MIN * 60,
            "alert_in_seconds": left + GRACE_MIN * 60}


@router.get("/me/safe-timer")
async def safe_timer_get(user: dict = Depends(current_user)):
    t = await db.safe_timers.find_one({"user_id": user["id"], "status": "active"})
    out = _timer_out(t)
    if not t:
        last = await db.safe_timers.find_one({"user_id": user["id"]}, sort=[("started_at", -1)])
        if last and last.get("status") == "alerted" and _aware(last["ends_at"]) > now_utc() - timedelta(hours=6):
            out["last_alerted_at"] = _aware(last.get("alerted_at") or last["ends_at"]).isoformat()
    return out


@router.post("/me/safe-timer")
async def safe_timer_start(body: SafeTimerIn, user: dict = Depends(current_user)):
    if not await _sos_family(user):
        raise HTTPException(status_code=400, detail=NO_FAMILY)
    now = now_utc()
    await db.safe_timers.update_many({"user_id": user["id"], "status": "active"},
                                     {"$set": {"status": "replaced", "closed_at": now}})
    t = {"id": new_id(), "user_id": user["id"], "note": (body.note or "").strip() or None,
         "started_at": now, "ends_at": now + timedelta(minutes=body.minutes), "minutes": body.minutes,
         "latitude": body.latitude, "longitude": body.longitude, "status": "active", "warned": False}
    await db.safe_timers.insert_one(dict(t))
    return _timer_out(t)


@router.post("/me/safe-timer/safe")
async def safe_timer_safe(user: dict = Depends(current_user)):
    """ "I am safe": the timer ends and nobody is alerted."""
    r = await db.safe_timers.update_many({"user_id": user["id"], "status": "active"},
                                         {"$set": {"status": "safe", "closed_at": now_utc()}})
    return {"ok": True, "closed": r.modified_count}


@router.post("/me/safe-timer/more")
async def safe_timer_more(body: SafeTimerMoreIn, user: dict = Depends(current_user)):
    t = await db.safe_timers.find_one({"user_id": user["id"], "status": "active"})
    if not t:
        raise HTTPException(status_code=404, detail="No timer is running.")
    base = max(_aware(t["ends_at"]), now_utc())
    upd = {"ends_at": base + timedelta(minutes=body.minutes), "warned": False}
    if body.latitude is not None and body.longitude is not None:
        upd.update({"latitude": body.latitude, "longitude": body.longitude})
    await db.safe_timers.update_one({"id": t["id"]}, {"$set": upd})
    return _timer_out({**t, **upd})


async def safe_timer_scan(now=None) -> dict:
    """One pass of the background job: remind the person when the time is up,
    and alert the family when the grace time has passed too."""
    now = now or now_utc()
    warned = alerted = 0
    async for t in db.safe_timers.find({"status": "active", "warned": {"$ne": True}, "ends_at": {"$lte": now}}):
        await db.safe_timers.update_one({"id": t["id"]}, {"$set": {"warned": True, "warned_at": now}})
        warned += 1
        try:
            await send_push(recipients=[t["user_id"]], data={
                "title": "⏰ Are you safe?",
                "message": f"Your timer has ended. Open Nek Sathi and tap \"I am safe\" within {GRACE_MIN} minutes, or your family is alerted.",
                "action_url": "/safety"}, idempotency_key="safetimer-warn-" + t["id"] + str(int(_aware(t["ends_at"]).timestamp())))
        except Exception as e:
            log.warning("safe timer reminder push failed: %s", e)
    async for t in db.safe_timers.find({"status": "active", "ends_at": {"$lte": now - timedelta(minutes=GRACE_MIN)}}):
        claimed = await db.safe_timers.find_one_and_update(
            {"id": t["id"], "status": "active"}, {"$set": {"status": "alerted", "alerted_at": now}})
        if claimed is None:
            continue
        user = await db.users.find_one({"id": t["user_id"]})
        try:
            from app.routers.safety import trigger_sos
            from app.schemas import SOSTriggerIn
            fire = getattr(trigger_sos, "__wrapped__", trigger_sos)
            msg = "Safe-trip timer ended and they did not tap \"I am safe\"." + (f" Note: {t['note']}" if t.get("note") else "")
            ev = await fire(request=None, user=user, payload=SOSTriggerIn(
                latitude=t.get("latitude"), longitude=t.get("longitude"), message=msg[:280], source="timer"))
            await db.safe_timers.update_one({"id": t["id"]}, {"$set": {"sos_id": ev.id}})
            alerted += 1
        except Exception as e:
            await db.safe_timers.update_one({"id": t["id"]}, {"$set": {"status": "failed", "error": str(e)[:200]}})
            log.warning("safe timer alert failed: %s", e)
    return {"warned": warned, "alerted": alerted}


# ------------------------------------------------------------------ a vehicle's extras
BLOOD_GROUPS = ("A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-")


class ParkedIn(BaseModel):
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    note: Optional[str] = Field(default=None, max_length=80)      # "Level 2, pillar B4"


class ScanInfoIn(BaseModel):
    note: Optional[str] = Field(default=None, max_length=120)     # "" or None removes it
    hours: Optional[int] = Field(default=None, ge=1, le=72)       # how long the note shows; None = until removed
    blood_group: Optional[str] = Field(default=None, max_length=3)


async def _own_vehicle(vehicle_id: str, user: dict) -> dict:
    v = await db.vehicles.find_one({"id": vehicle_id, "owner_id": user["id"]})
    if not v:
        raise HTTPException(status_code=404, detail="Vehicle not found")
    return v


def scan_note_of(v: dict) -> Optional[str]:
    """The owner's note, while it is still meant to show."""
    note = (v.get("scan_note") or "").strip()
    until = v.get("scan_note_until")
    if not note or (until and _aware(until) < now_utc()):
        return None
    return note


def _extras_out(v: dict) -> dict:
    p = v.get("parked") or None
    until = v.get("scan_note_until")
    return {
        "parked": {"latitude": p["latitude"], "longitude": p["longitude"], "note": p.get("note"),
                   "at": _aware(p["at"]).isoformat()} if p else None,
        "scan_note": scan_note_of(v),
        "scan_note_until": _aware(until).isoformat() if (until and scan_note_of(v)) else None,
        "blood_group": v.get("emergency_blood_group") or None,
    }


@router.get("/vehicles/{vehicle_id}/extras")
async def vehicle_extras(vehicle_id: str, user: dict = Depends(current_user)):
    return _extras_out(await _own_vehicle(vehicle_id, user))


@router.put("/vehicles/{vehicle_id}/parked")
async def vehicle_parked(vehicle_id: str, body: ParkedIn, user: dict = Depends(current_user)):
    v = await _own_vehicle(vehicle_id, user)
    v["parked"] = {"latitude": body.latitude, "longitude": body.longitude,
                   "note": (body.note or "").strip() or None, "at": now_utc()}
    await db.vehicles.update_one({"id": vehicle_id}, {"$set": {"parked": v["parked"]}})
    return _extras_out(v)


@router.delete("/vehicles/{vehicle_id}/parked")
async def vehicle_parked_clear(vehicle_id: str, user: dict = Depends(current_user)):
    v = await _own_vehicle(vehicle_id, user)
    await db.vehicles.update_one({"id": vehicle_id}, {"$unset": {"parked": ""}})
    v.pop("parked", None)
    return _extras_out(v)


@router.put("/vehicles/{vehicle_id}/scan-info")
async def vehicle_scan_info(vehicle_id: str, body: ScanInfoIn, user: dict = Depends(current_user)):
    v = await _own_vehicle(vehicle_id, user)
    sent = body.model_fields_set
    upd, unset = {}, {}
    if "note" in sent:
        note = (body.note or "").strip()
        if note:
            upd["scan_note"] = note
            if body.hours:
                upd["scan_note_until"] = now_utc() + timedelta(hours=body.hours)
            else:
                unset["scan_note_until"] = ""
        else:
            unset.update({"scan_note": "", "scan_note_until": ""})
    if "blood_group" in sent:
        bg = (body.blood_group or "").strip().upper()
        if bg and bg not in BLOOD_GROUPS:
            raise HTTPException(status_code=422, detail="Choose a blood group from the list.")
        if bg:
            upd["emergency_blood_group"] = bg
        else:
            unset["emergency_blood_group"] = ""
    ops = {k: val for k, val in (("$set", upd), ("$unset", unset)) if val}
    if ops:
        await db.vehicles.update_one({"id": vehicle_id}, ops)
    return _extras_out(await _own_vehicle(vehicle_id, user))


# ------------------------------------------------------------------ lost alert
LOST_ALERT_GAP_H = 12
TAG_PEOPLE = ("person", "kid", "patient", "staff")


class LostAlertIn(BaseModel):
    kind: Literal["vehicle", "tag"]
    id: str = Field(min_length=1, max_length=64)
    text: Optional[str] = Field(default=None, max_length=300)     # "Last seen near …"


def lost_alert_text(kind: str, doc: dict, extra: Optional[str], link: str) -> tuple:
    """(title, text) of a lost alert."""
    if kind == "vehicle":
        what = " ".join(x for x in [doc.get("color"), doc.get("brand"), doc.get("model") or doc.get("make_model")] if x)
        title = f"Stolen or missing: {doc.get('number_plate')}"
        head = f"🚨 STOLEN OR MISSING VEHICLE: {doc.get('number_plate')}" + (f" ({what})" if what else "")
    else:
        word = "MISSING" if doc.get("tag_type") in TAG_PEOPLE + ("pet",) else "LOST"
        title = f"{word.capitalize()}: {doc.get('name')}"
        head = f"🚨 {word}: {doc.get('name')}" + (f" ({doc.get('description')})" if doc.get("description") else "")
    lines = [head]
    if (extra or "").strip():
        lines.append(extra.strip())
    lines.append(f"Seen it? Scan its Nek Sathi QR, or open {link} to tell the owner. Your number stays private.")
    return title, "\n".join(lines)


@router.post("/me/lost-alert")
async def lost_alert(body: LostAlertIn, user: dict = Depends(current_user)):
    """Post a stolen vehicle / missing child, pet or thing to the community
    feed and tell the community members. Once in 12 hours for one item."""
    coll = db.vehicles if body.kind == "vehicle" else db.tags
    doc = await coll.find_one({"id": body.id, "owner_id": user["id"]})
    if not doc:
        raise HTTPException(status_code=404, detail="Not found")
    last = doc.get("lost_alert_at")
    if last and _aware(last) > now_utc() - timedelta(hours=LOST_ALERT_GAP_H):
        raise HTTPException(status_code=429, detail=f"You already told the community. You can do it again after {LOST_ALERT_GAP_H} hours.")
    from app.services.enquiry_alerts import site_base
    link = f"{site_base()}/{'scan' if body.kind == 'vehicle' else 't'}/{doc.get('qr_id')}"
    title, text = lost_alert_text(body.kind, doc, body.text, link)
    photo = doc.get("photo_base64")
    post = {"id": new_id(), "user_id": user["id"], "author_name": user.get("name", "Member"), "text": text,
            "photo_base64": photo if (photo and len(photo) <= 3_500_000) else None, "likes": [],
            "created_at": now_utc(), "kind": "lost", "item_kind": body.kind, "item_id": doc["id"]}
    await db.community_posts.insert_one(dict(post))
    await coll.update_one({"id": doc["id"]}, {"$set": {"lost_alert_at": now_utc(), "lost_mode": True}})
    told = 0
    try:
        ids = [m["user_id"] async for m in db.community_members.find({"user_id": {"$ne": user["id"]}}, {"user_id": 1}).limit(500)]
        told = len(ids)
        if ids:
            await send_push(recipients=ids, data={"title": "🚨 " + title, "message": "Seen it? Open Community to help.",
                                                  "action_url": "/community"}, idempotency_key="lost-" + post["id"])
    except Exception as e:
        log.warning("lost alert push failed: %s", e)
    return {"ok": True, "post_id": post["id"], "told": told, "text": text}


@router.get("/me/public-link")
async def public_link(kind: Literal["vehicle", "tag"], id: str, user: dict = Depends(current_user)):
    """The link in an item's QR (for a "missing" poster the owner shares)."""
    coll = db.vehicles if kind == "vehicle" else db.tags
    doc = await coll.find_one({"id": id, "owner_id": user["id"]}, {"qr_id": 1})
    if not doc or not doc.get("qr_id"):
        raise HTTPException(status_code=404, detail="Not found")
    from app.services.enquiry_alerts import site_base
    return {"url": f"{site_base()}/{'scan' if kind == 'vehicle' else 't'}/{doc['qr_id']}"}


# ------------------------------------------------------------------ driving week
async def speed_week(member_ids: list, days: int = 7) -> list:
    """Over-speed alerts of these users in the last `days` days, most first."""
    since = now_utc() - timedelta(days=days)
    rows: dict = {}
    async for e in db.speed_events.find({"user_id": {"$in": member_ids}, "created_at": {"$gte": since}}):
        r = rows.setdefault(e["user_id"], {"user_id": e["user_id"], "count": 0, "top_kmh": 0})
        r["count"] += 1
        r["top_kmh"] = max(r["top_kmh"], int(e.get("speed_kmh") or 0))
    out = []
    for uid in member_ids:
        u = await db.users.find_one({"id": uid}, {"name": 1}) or {}
        r = rows.get(uid, {"user_id": uid, "count": 0, "top_kmh": 0})
        out.append({**r, "name": u.get("name") or "Member"})
    return sorted(out, key=lambda r: (-r["count"], r["name"]))


@router.get("/me/driving-week")
async def driving_week(user: dict = Depends(current_user)):
    fam = await db.family_members.find_one({"user_id": user["id"]})
    ids = [user["id"]]
    if fam:
        ids = [m["user_id"] async for m in db.family_members.find({"family_id": fam["family_id"]}) if m.get("user_id")] or ids
    rows = await speed_week(ids)
    return {"days": 7, "members": rows, "total": sum(r["count"] for r in rows)}
