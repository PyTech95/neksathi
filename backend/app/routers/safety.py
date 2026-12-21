from __future__ import annotations

from datetime import datetime, timedelta, timezone
import asyncio
import base64
import hashlib
import httpx
import os
import time
import uuid
from typing import List, Literal, Optional
from pydantic import BaseModel, Field
from fastapi import APIRouter, Depends, File, HTTPException, Request, Response, UploadFile
from app.config import log
from app.db import db
from app.ratelimit import rate_limit
from app.schemas import AudioEvidenceIn, AudioEvidenceOut, EmergencyContactIn, EmergencyContactOut, LinkCheckIn, LiveShareOut, LiveShareStartIn, SOSEventOut, SOSTriggerIn, UserLocationIn
from app.security import _prefs, current_user, require_admin
from app.services.fcm import send_push
from app.services.geo import _evaluate_geofences, _haversine_km
from app.services.notify import notify_whatsapp, send_sms
from app.services.alert_engine import touch_presence, drain_offline, dispatch_alert
from app.services import sosmedia
from app.utils import _aware, clean, new_id, now_utc

router = APIRouter()


@router.get("/me/emergency-contacts", response_model=List[EmergencyContactOut])
async def list_emergency_contacts(user: dict = Depends(current_user)):
    items = []
    async for c in db.emergency_contacts.find({"user_id": user["id"]}).sort([("is_primary", -1), ("created_at", 1)]):
        items.append(EmergencyContactOut(**clean(c)))
    return items


@router.post("/me/emergency-contacts", response_model=EmergencyContactOut)
async def add_emergency_contact(payload: EmergencyContactIn, user: dict = Depends(current_user)):
    if payload.is_primary:
        await db.emergency_contacts.update_many({"user_id": user["id"]}, {"$set": {"is_primary": False}})
    doc = {"id": new_id(), "user_id": user["id"], "created_at": now_utc(), **payload.model_dump()}
    await db.emergency_contacts.insert_one(dict(doc))
    return EmergencyContactOut(**clean(doc))


@router.put("/me/emergency-contacts/{contact_id}", response_model=EmergencyContactOut)
async def update_emergency_contact(contact_id: str, payload: EmergencyContactIn, user: dict = Depends(current_user)):
    c = await db.emergency_contacts.find_one({"id": contact_id, "user_id": user["id"]})
    if not c:
        raise HTTPException(status_code=404, detail="Contact not found")
    if payload.is_primary:
        await db.emergency_contacts.update_many({"user_id": user["id"]}, {"$set": {"is_primary": False}})
    await db.emergency_contacts.update_one({"id": contact_id}, {"$set": payload.model_dump()})
    c.update(payload.model_dump())
    return EmergencyContactOut(**clean(c))


@router.delete("/me/emergency-contacts/{contact_id}")
async def delete_emergency_contact(contact_id: str, user: dict = Depends(current_user)):
    r = await db.emergency_contacts.delete_one({"id": contact_id, "user_id": user["id"]})
    if not r.deleted_count:
        raise HTTPException(status_code=404, detail="Contact not found")
    return {"deleted": True}


@router.get("/me/sos-recipients")
async def get_sos_recipients(user: dict = Depends(current_user)):
    """The user's family-circle members with a `selected` flag — these are who an
    SOS goes to. SOS is sent only to selected members; none selected = no SOS."""
    fam = await db.family_members.find_one({"user_id": user["id"]})
    if not fam:
        return {"in_family": False, "items": []}
    chosen = set(user.get("sos_recipient_ids") or [])
    items = []
    async for m in db.family_members.find({"family_id": fam["family_id"]}):
        if m.get("user_id") and m["user_id"] != user["id"]:
            items.append({"user_id": m["user_id"], "name": m.get("name") or "Family",
                          "relation": m.get("relation"), "is_guardian": bool(m.get("is_guardian")),
                          "selected": m["user_id"] in chosen})
    return {"in_family": True, "items": items}


class SosRecipientsIn(BaseModel):
    user_ids: List[str] = Field(default_factory=list)


@router.put("/me/sos-recipients")
async def set_sos_recipients(payload: SosRecipientsIn, user: dict = Depends(current_user)):
    """Save which family members receive this user's SOS. Only ids that are
    actually in the user's circle are kept."""
    fam = await db.family_members.find_one({"user_id": user["id"]})
    valid = set()
    if fam:
        async for m in db.family_members.find({"family_id": fam["family_id"]}):
            if m.get("user_id") and m["user_id"] != user["id"]:
                valid.add(m["user_id"])
    ids = [u for u in dict.fromkeys(payload.user_ids) if u in valid]
    await db.users.update_one({"id": user["id"]}, {"$set": {"sos_recipient_ids": ids}})
    return {"ok": True, "user_ids": ids}


@router.post("/me/sos", response_model=SOSEventOut)
@rate_limit("6/minute")
async def trigger_sos(request: Request, payload: SOSTriggerIn, user: dict = Depends(current_user)):
    # Recipients = the family-circle members the user chose (sos_recipient_ids).
    # SOS always goes to family, never to a separate "emergency contact" list, and
    # if the user has selected nobody it is NOT sent (explicit product rule).
    fam = await db.family_members.find_one({"user_id": user["id"]})
    circle = {}
    if fam:
        async for m in db.family_members.find({"family_id": fam["family_id"]}):
            if m.get("user_id") and m["user_id"] != user["id"]:
                circle[m["user_id"]] = m
    chosen = [uid for uid in (user.get("sos_recipient_ids") or []) if uid in circle]
    if not chosen:
        raise HTTPException(status_code=400,
            detail="Choose at least one family member to receive your SOS (Safety > SOS recipients).")
    if payload.photo_base64 and len(payload.photo_base64) > 5_000_000:
        raise HTTPException(status_code=413, detail="Photo too large")
    # The chosen members get BOTH a lock-screen push (app) and WhatsApp/SMS (phone).
    # Members who joined with an invite code have no phone on their circle entry,
    # so it is taken from their account (before, they got no WhatsApp / SMS at all
    # and the sender saw "SOS sent to 0 contacts").
    contacts = []
    for uid in chosen:
        m = circle[uid]
        phone = m.get("phone")
        if not phone:
            u = await db.users.find_one({"id": uid}, {"phone": 1})
            phone = (u or {}).get("phone")
        if phone:
            contacts.append({"name": m.get("name") or "Family", "phone": phone})
    loc_link = ""
    if payload.latitude is not None and payload.longitude is not None:
        loc_link = f" Location: https://maps.google.com/?q={payload.latitude},{payload.longitude}"
    who = user.get("name") or "A Nek Sathi user"
    extra = f" Message: {payload.message}" if payload.message else ""
    # A live-tracking link that keeps updating (D3) — family can follow in real time.
    live_url = await _ensure_live_share_link(user["id"], "SOS")
    live_txt = f" Live tracking: {live_url}" if live_url else ""
    # For a crash, fill the vehicle number + limit from the user's vehicle if the
    # app didn't send it, so the crash alert actually shows the गाड़ी number.
    if (payload.source or "").lower().strip() == "crash":
        _t = dict(payload.telemetry or {})
        if not _t.get("vehicle_no"):
            veh = await db.vehicles.find_one({"owner_id": user["id"]}, sort=[("created_at", -1)])
            if veh:
                if veh.get("number_plate"):
                    _t["vehicle_no"] = veh["number_plate"]
                if veh.get("speed_limit_kmh") is not None:
                    _t["limit_kmh"] = veh["speed_limit_kmh"]
        payload.telemetry = _t
    # Crash telemetry summary for the alert text (speed / impact / vehicle / battery).
    _tele = payload.telemetry or {}
    _tbits = []
    if _tele.get("speed_kmh") is not None:
        _tbits.append(f"{round(_tele['speed_kmh'])} km/h")
    if _tele.get("impact_g") is not None:
        _tbits.append(f"impact {_tele['impact_g']}g")
    if _tele.get("vehicle_no"):
        _tbits.append(f"vehicle {_tele['vehicle_no']}")
    if _tele.get("battery") is not None:
        _tbits.append(f"battery {_tele['battery']}%")
    tele_txt = (" [" + ", ".join(_tbits) + "]") if _tbits else ""
    body = f"🆘 SOS! {who} needs urgent help.{loc_link}{live_txt}{tele_txt}{extra} — sent via Nek Sathi."
    # Every chosen member gets the app alert (lock-screen push + alert feed), so
    # that is the count the sender sees; WhatsApp / SMS are shown only when they
    # really went out (not when the provider is not set up).
    channels: set[str] = {"app"}
    notified = len(chosen)
    prefs = _prefs(user)
    for c in contacts:
        phone = c.get("phone")
        if not phone:
            continue
        try:
            wa = await notify_whatsapp(phone, body, meta={"kind": "sos", "user_id": user["id"]})
            if wa.get("status") == "sent":
                channels.add("whatsapp")
        except Exception as _e:
            log.warning("sos whatsapp failed: %s", _e)
        try:
            sm = await send_sms(phone, body, meta={"kind": "sos", "user_id": user["id"]})
            if sm.get("status") == "sent":
                channels.add("sms")
        except Exception as _e:
            log.warning("sos sms failed: %s", _e)
    # No push to the sender's own phone: the person in trouble must not get a
    # sound/popup (a volume-button SOS gives only a short vibration natively).
    # "app" = SOS button inside the app; anything else is a one-tap SOS from
    # outside the app (Quick Settings tile / lock screen) sent by native code.
    source = (payload.source or "app").lower().strip()
    if source not in ("app", "quick_tile", "volume_button", "notification", "crash", "button", "timer"):
        source = "app"
    # Human label by HOW the SOS was triggered, so the family can tell a crash from
    # a manual SOS from a quick/volume SOS instead of a generic "raised an SOS".
    if source == "crash":
        _sos_title = f"🆘 Crash detected — {who} may need help"
        _sos_note = f"{who} — crash detected, auto SOS sent."
    elif source == "timer":      # the safe-trip timer ended without "I am safe"
        _sos_title = f"🆘 {who} did not check in — may need help"
        _sos_note = f"{who} did not tap \"I am safe\" when the safe-trip timer ended."
    elif source in ("volume_button", "quick_tile", "button", "notification"):
        _sos_title = f"🆘 {who} raised a quick SOS"
        _sos_note = f"{who} raised a quick SOS."
    else:
        _sos_title = f"🆘 {who} raised an SOS"
        _sos_note = f"{who} raised an SOS."
    doc = {
        "id": new_id(), "user_id": user["id"],
        "latitude": payload.latitude, "longitude": payload.longitude,
        "message": payload.message, "notified": notified,
        "channels": sorted(channels), "created_at": now_utc(),
        "photo_base64": payload.photo_base64, "has_photo": bool(payload.photo_base64),
        "acknowledged": False, "escalated": False, "source": source,
        "telemetry": payload.telemetry or None,
    }
    await db.sos_events.insert_one(dict(doc))
    # Unified record in the Common Alert Engine timeline (the SOS push itself is
    # fully migrated to the engine in P3, when the 5-sec cancel + escalation land).
    try:
        from app.services.alert_engine import record_event
        await record_event(doc["id"], user["id"], "crash" if source == "crash" else "sos",
                           {"latitude": payload.latitude, "longitude": payload.longitude,
                            "source": source, "has_photo": bool(payload.photo_base64),
                            "telemetry": payload.telemetry or None})
    except Exception:
        pass
    # Wake the family circle on their LOCK SCREEN (high-priority push) — they
    # must learn about an SOS even when their app is closed. Tapping opens the
    # Family page with the member's live location and Navigate.
    try:
        loc_q = (f"{payload.latitude},{payload.longitude}"
                 if payload.latitude is not None and payload.longitude is not None else "")
        await send_push(recipients=chosen, data={
            "title": _sos_title,
            "message": (f"{payload.message} — " if payload.message else "") + "tap to see their location, call police or ambulance",
            "type": "sos", "sos_id": doc["id"], "action_url": "/family",
            "sender_name": who, "location": loc_q, "source": source,
            "has_photo": "1" if payload.photo_base64 else "",
            "live_url": live_url or "",
        }, idempotency_key="sos-" + doc["id"], data_only=True)
    except Exception as _e:
        log.warning("sos family push failed: %s", _e)
    # Mirror the SOS into the alert feed (bell + Alerts page) for the sender + the
    # chosen recipients, so a crash/volume/button SOS also shows in notifications. (pt 8/9)
    try:
        note = _sos_note + (f" {payload.message}" if payload.message else "")
        now2 = now_utc()
        feed = [{"id": new_id(), "user_id": uid, "type": "sos", "number_plate": "",
                 "scanner_note": note, "scanner_lat": payload.latitude, "scanner_lng": payload.longitude,
                 "sos_id": doc["id"], "has_photo": bool(payload.photo_base64),
                 "actor_id": user["id"], "created_at": now2}
                for uid in ([user["id"]] + chosen)]
        if feed:
            await db.alerts.insert_many(feed)
    except Exception as _e:
        log.warning("sos feed insert failed: %s", _e)
    out = {k: v for k, v in clean(doc).items() if k != "photo_base64"}
    # Hand the app the chosen numbers + text so it can also send a device-SMS from
    # the user's own SIM (instant, from their number). Server already did push +
    # gateway + email, so this is an extra channel, not the only one.
    out["sms_targets"] = contacts
    out["sms_text"] = body
    return SOSEventOut(**out)


async def _family_circle_ids(member_id: str) -> list[str]:
    """Every OTHER user in member_id's family circle (the phones that may be
    ringing for this member's SOS). Empty if they have no family."""
    fam = await db.family_members.find_one({"user_id": member_id})
    if not fam:
        return []
    ids = []
    async for m in db.family_members.find({"family_id": fam["family_id"]}):
        if m.get("user_id") and m["user_id"] != member_id:
            ids.append(m["user_id"])
    return ids


async def _stop_family_sirens(sender_id: str, sos_id: str):
    """Tell the family's phones to stop the SOS siren (data-only push handled by
    the native CallMessagingService -> stopSos). Best-effort."""
    try:
        ids = await _family_circle_ids(sender_id)
        if ids:
            await send_push(recipients=ids, data={"type": "sos_cancel", "sos_id": sos_id},
                            idempotency_key="soscancel-" + sos_id, data_only=True)
    except Exception as _e:
        log.warning("sos_cancel push failed: %s", _e)


# SOS/crash lifecycle: pending -> help_coming -> safe / resolved / false_alarm.
_SOS_STATUSES = ("pending", "help_coming", "safe", "resolved", "false_alarm")


def _sos_status(e: dict) -> str:
    """The status to show. Falls back for events saved before this field existed."""
    s = e.get("status")
    if s in _SOS_STATUSES:
        return s
    if e.get("acknowledged"):
        return "safe"
    if e.get("responders"):
        return "help_coming"
    return "pending"


def _responders_out(e: dict) -> list:
    return [{"name": r.get("name") or "Family", "at": r.get("at")} for r in (e.get("responders") or [])]


@router.post("/me/sos-events/{event_id}/ack")
async def acknowledge_sos(event_id: str, user: dict = Depends(current_user)):
    """Owner marks an SOS as handled ("I'm safe") — cancels auto-escalation and
    silences the siren on the family's phones."""
    r = await db.sos_events.update_one({"id": event_id, "user_id": user["id"]},
                                       {"$set": {"acknowledged": True, "acknowledged_at": now_utc(), "status": "safe"}})
    if not r.matched_count:
        raise HTTPException(status_code=404, detail="SOS event not found")
    await _stop_family_sirens(user["id"], event_id)
    return {"acknowledged": True, "status": "safe"}


@router.post("/me/sos-events/{event_id}/respond")
async def respond_sos(event_id: str, user: dict = Depends(current_user)):
    """A FAMILY member taps "I'm coming". Records them as a responder, moves the
    SOS to "help_coming", and tells the person in trouble and the rest of the
    circle that someone is on the way (so they don't all rush or duplicate)."""
    e = await db.sos_events.find_one({"id": event_id})
    if not e:
        raise HTTPException(status_code=404, detail="SOS event not found")
    owner_id = e["user_id"]
    if owner_id == user["id"]:
        raise HTTPException(status_code=400, detail="This is your own SOS.")
    circle = await _family_circle_ids(owner_id)
    if user["id"] not in circle:
        raise HTTPException(status_code=403, detail="Only the person's family circle can respond.")
    already = any(r.get("user_id") == user["id"] for r in (e.get("responders") or []))
    if not already:
        entry = {"user_id": user["id"], "name": user.get("name") or "Family", "at": now_utc()}
        new_status = "help_coming" if _sos_status(e) in ("pending", "help_coming") else _sos_status(e)
        await db.sos_events.update_one({"id": event_id}, {"$push": {"responders": entry}, "$set": {"status": new_status}})
        # Tell the person in trouble + the rest of the circle that help is coming.
        who = user.get("name") or "A family member"
        others = [uid for uid in circle if uid != user["id"]]
        try:
            await send_push(recipients=[owner_id] + others, data={
                "title": f"🚶 {who} is coming to help", "message": f"{who} responded to the SOS and is on the way.",
                "type": "sos", "sos_id": event_id, "action_url": "/family"},
                idempotency_key=f"sosresp-{event_id}-{user['id']}", data_only=False)
        except Exception as _e:
            log.warning("sos respond push failed: %s", _e)
    e = await db.sos_events.find_one({"id": event_id})
    return {"status": _sos_status(e), "responders": _responders_out(e), "responder_count": len(e.get("responders") or [])}


@router.get("/me/sos-events/{event_id}/status")
async def sos_status(event_id: str, user: dict = Depends(current_user)):
    """The owner or any family-circle member reads where an SOS stands: its status,
    who has said they are coming, the location and how it was triggered. Used by the
    Family screen to show "help is coming" and the "I'm coming" button."""
    e = await db.sos_events.find_one({"id": event_id}, {"photo_base64": 0})
    if not e:
        raise HTTPException(status_code=404, detail="SOS event not found")
    owner_id = e["user_id"]
    if owner_id != user["id"] and user["id"] not in await _family_circle_ids(owner_id):
        raise HTTPException(status_code=403, detail="Not allowed.")
    owner = await db.users.find_one({"id": owner_id}, {"name": 1})
    return {
        "id": e["id"], "status": _sos_status(e), "source": e.get("source"),
        "sender_name": (owner or {}).get("name") or "A Nek Sathi user",
        "latitude": e.get("latitude"), "longitude": e.get("longitude"),
        "created_at": e.get("created_at"),
        "responders": _responders_out(e), "responder_count": len(e.get("responders") or []),
        "i_responded": any(r.get("user_id") == user["id"] for r in (e.get("responders") or [])),
        "is_owner": owner_id == user["id"],
    }


@router.post("/me/sos-events/{event_id}/resolve")
async def resolve_sos(event_id: str, user: dict = Depends(current_user)):
    """The owner or a responding family member marks the SOS resolved (help done).
    Silences the family sirens."""
    e = await db.sos_events.find_one({"id": event_id})
    if not e:
        raise HTTPException(status_code=404, detail="SOS event not found")
    owner_id = e["user_id"]
    if owner_id != user["id"] and user["id"] not in await _family_circle_ids(owner_id):
        raise HTTPException(status_code=403, detail="Only the person or their family circle can resolve this.")
    await db.sos_events.update_one({"id": event_id}, {"$set": {"status": "resolved", "resolved_at": now_utc(), "acknowledged": True}})
    await _stop_family_sirens(owner_id, event_id)
    return {"status": "resolved"}


@router.post("/me/sos-events/{event_id}/false-alarm")
async def false_alarm_sos(event_id: str, user: dict = Depends(current_user)):
    """The owner marks their own SOS a false alarm (sent by mistake). Silences the
    sirens and tells the circle it was a false alarm."""
    r = await db.sos_events.update_one({"id": event_id, "user_id": user["id"]},
                                       {"$set": {"status": "false_alarm", "acknowledged": True, "resolved_at": now_utc()}})
    if not r.matched_count:
        raise HTTPException(status_code=404, detail="SOS event not found")
    await _stop_family_sirens(user["id"], event_id)
    try:
        who = user.get("name") or "The user"
        await send_push(recipients=await _family_circle_ids(user["id"]), data={
            "title": f"✅ False alarm — {who} is OK", "message": f"The earlier SOS from {who} was a false alarm.",
            "type": "sos", "sos_id": event_id, "action_url": "/family"},
            idempotency_key=f"sosfalse-{event_id}", data_only=False)
    except Exception as _e:
        log.warning("sos false-alarm push failed: %s", _e)
    return {"status": "false_alarm"}


@router.get("/me/timeline")
async def family_timeline(user: dict = Depends(current_user), limit: int = 60):
    """One combined safety timeline for the whole family circle (P6) — every
    member's events (theft / SIM / power-off / offline / SOS / crash / overspeed)
    newest first, from the unified alert_events, with who it was about + status."""
    ids = [user["id"]] + await _family_circle_ids(user["id"])
    names = {}
    async for u in db.users.find({"id": {"$in": ids}}, {"name": 1, "id": 1}):
        names[u.get("id")] = u.get("name")
    out = []
    async for e in db.alert_events.find({"user_id": {"$in": ids}}).sort("created_at", -1).limit(min(limit, 150)):
        out.append({
            "id": e.get("id"), "kind": e.get("kind"), "status": e.get("status") or "pending",
            "user_id": e.get("user_id"),
            "owner_name": "You" if e.get("user_id") == user["id"] else (names.get(e.get("user_id")) or "Family"),
            "is_me": e.get("user_id") == user["id"],
            "latitude": e.get("latitude"), "longitude": e.get("longitude"),
            "created_at": e.get("created_at"),
            "telemetry": e.get("telemetry") or None,
        })
    return out


def _crash_row(e: dict, owner_name: str = "") -> dict:
    """Shape a crash sos_event for the crash list (status + telemetry + who)."""
    return {
        "id": e["id"], "user_id": e.get("user_id"), "owner_name": owner_name,
        "latitude": e.get("latitude"), "longitude": e.get("longitude"),
        "message": e.get("message"), "created_at": e.get("created_at"),
        "status": _sos_status(e), "telemetry": e.get("telemetry") or {},
        "responders": _responders_out(e), "responder_count": len(e.get("responders") or []),
        "has_photo": bool(e.get("has_photo")), "source": e.get("source"),
    }


@router.get("/me/crash-events")
async def list_crash_events(user: dict = Depends(current_user), limit: int = 40):
    """Crash list for the user AND their family circle (P4) — so family can see a
    member's crash with status (pending / help coming / safe / resolved / false
    alarm), the map location and the crash telemetry."""
    ids = [user["id"]] + await _family_circle_ids(user["id"])
    names = {}
    async for u in db.users.find({"id": {"$in": ids}}, {"name": 1, "id": 1}):
        names[u.get("id")] = u.get("name")
    rows = []
    async for e in db.sos_events.find(
            {"user_id": {"$in": ids}, "source": "crash"}, {"photo_base64": 0}
    ).sort("created_at", -1).limit(min(limit, 100)):
        rows.append(_crash_row(e, names.get(e.get("user_id")) or "Family"))
    return rows


@router.get("/admin/crash-events")
async def admin_crash_events(user: dict = Depends(require_admin), limit: int = 100,
                             status: Optional[str] = None):
    """All crashes for the Super Admin, newest first, optionally filtered by status."""
    q = {"source": "crash"}
    rows = []
    owner_ids = set()
    async for e in db.sos_events.find(q, {"photo_base64": 0}).sort("created_at", -1).limit(min(limit, 300)):
        if status and _sos_status(e) != status:
            continue
        rows.append(e)
        owner_ids.add(e.get("user_id"))
    names = {}
    async for u in db.users.find({"id": {"$in": list(owner_ids)}}, {"name": 1, "id": 1, "phone": 1}):
        names[u.get("id")] = u
    out = []
    for e in rows:
        u = names.get(e.get("user_id")) or {}
        row = _crash_row(e, u.get("name") or "User")
        row["owner_phone"] = u.get("phone")
        out.append(row)
    return out


@router.get("/me/sos-events", response_model=List[SOSEventOut])
async def list_sos_events(user: dict = Depends(current_user), limit: int = 30):
    # The photos themselves are not read for the list (each can be 100s of KB);
    # one is fetched when it is opened, from /family/sos/{id}/photo.
    events = [clean(e) async for e in db.sos_events.find({"user_id": user["id"]}, {"photo_base64": 0})
              .sort("created_at", -1).limit(min(limit, 100))]
    photos = await sosmedia.with_photo(db, [e["id"] for e in events])
    items = []
    for e in events:
        e["has_photo"] = e["id"] in photos
        e["videos"] = sosmedia.clips_of(e)
        e["status"] = _sos_status(e)
        e["responders"] = _responders_out(e)
        e["responder_count"] = len(e.get("responders") or [])
        items.append(SOSEventOut(**e))
    return items


@router.get("/me/story")
async def my_story(user: dict = Depends(current_user), limit: int = 40):
    """My Story: one chronological timeline of everything this user has captured
    — SOS front-camera photos, audio evidence and SOS videos — newest first.
    Media bytes are NOT included; each item carries the URL to fetch them."""
    uid = user["id"]
    limit = max(1, min(limit, 100))
    items = []
    events = [e async for e in db.sos_events.find({"user_id": uid}, {"photo_base64": 0}).sort("created_at", -1).limit(60)]
    photos = await sosmedia.with_photo(db, [e.get("id") for e in events])
    for e in events:
        has_photo = e.get("id") in photos
        items.append({
            "kind": "sos", "id": e.get("id"), "created_at": e.get("created_at"),
            "has_photo": has_photo,
            "latitude": e.get("latitude"), "longitude": e.get("longitude"),
            "media_url": f"/me/sos-events/{e.get('id')}/photo" if has_photo else None,
        })
    async for a in db.audio_evidence.find({"user_id": uid}).sort("created_at", -1).limit(60):
        items.append({
            "kind": "audio", "id": a.get("id"), "created_at": a.get("created_at"),
            "duration_ms": a.get("duration_ms"),
            "media_url": f"/me/audio-evidence/{a.get('id')}/play",
        })
    async for v in db.sos_videos.find({"user_id": uid}, {"video_base64": 0}).sort("created_at", -1).limit(60):
        items.append({
            "kind": "video", "id": v.get("id"), "created_at": v.get("created_at"),
            "media_url": f"/sos-video/{v.get('id')}",
        })
    epoch = datetime(1970, 1, 1, tzinfo=timezone.utc)
    items.sort(key=lambda x: _aware(x.get("created_at")) or epoch, reverse=True)
    return {"items": items[:limit], "total": len(items)}


@router.get("/me/sos-events/{event_id}/photo")
async def get_sos_photo(event_id: str, user: dict = Depends(current_user)):
    e = await db.sos_events.find_one({"id": event_id, "user_id": user["id"]})
    if not e or not e.get("photo_base64"):
        raise HTTPException(status_code=404, detail="No photo for this SOS.")
    return {"photo_base64": e["photo_base64"]}


class SosPhotoIn(BaseModel):
    photo_base64: str


class SosPlaceIn(BaseModel):
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)


@router.post("/me/sos-events/{event_id}/location")
async def sos_add_place(event_id: str, body: SosPlaceIn, user: dict = Depends(current_user)):
    """An SOS goes out at once, even when the phone has not found its place yet
    (a crash, GPS still searching). The place is added here when it is found:
    only on the sender's own SOS, and only if that SOS has no place yet."""
    r = await db.sos_events.update_one({"id": event_id, "user_id": user["id"], "latitude": None},
                                       {"$set": {"latitude": body.latitude, "longitude": body.longitude}})
    if r.modified_count:
        await db.alerts.update_many({"sos_id": event_id, "type": "sos", "scanner_lat": None},
                                    {"$set": {"scanner_lat": body.latitude, "scanner_lng": body.longitude}})
    elif not await db.sos_events.find_one({"id": event_id, "user_id": user["id"]}, {"id": 1}):
        raise HTTPException(status_code=404, detail="SOS not found")
    return {"ok": True, "added": bool(r.modified_count)}


@router.post("/me/sos-events/{event_id}/photo")
@rate_limit("6/minute")
async def attach_sos_photo(request: Request, event_id: str, payload: SosPhotoIn, user: dict = Depends(current_user)):
    """Attach a front-camera photo to an SOS that was already sent (used by the
    volume-button SOS: the alert + location go out first, then the native camera
    captures the sender's photo and attaches it here so the family can see it).
    Kept separate from /me/sos so the SOS is never delayed or lost waiting on the
    camera, and a blocked camera (Android 12+ background) simply means no photo."""
    if not payload.photo_base64 or len(payload.photo_base64) > 5_000_000:
        raise HTTPException(status_code=413, detail="Photo missing or too large")
    if not await _attach_sos_photo(user["id"], event_id, payload.photo_base64):
        raise HTTPException(status_code=404, detail="SOS event not found")
    # Family sees it the moment their active-SOS poll next flips has_photo=True.
    return {"ok": True, "has_photo": True}


async def _attach_sos_photo(user_id: str, event_id: str, photo_base64: str) -> bool:
    """Set the front-camera photo on an already-sent SOS event. Returns False
    when the event is not this user's (so the caller can 404)."""
    r = await db.sos_events.update_one(
        {"id": event_id, "user_id": user_id},
        {"$set": {"photo_base64": photo_base64, "has_photo": True}})
    if r.matched_count:
        # The alert-feed rows were written when the SOS went out (before the photo
        # arrived): mark them too, or the feed keeps saying "Photo not available".
        await db.alerts.update_many({"sos_id": event_id}, {"$set": {"has_photo": True}})
    return bool(r.matched_count)


def _web_base() -> str:
    """Public website origin for building share links (falls back across envs)."""
    return (os.environ.get("FRONTEND_URL") or os.environ.get("PUBLIC_WEB_URL")
            or os.environ.get("PUBLIC_APP_URL") or "").rstrip("/")


async def _ensure_live_share_link(user_id: str, label: str = "Live", minutes: int = 120) -> str:
    """Return a public live-tracking URL for this user, reusing an active,
    non-expired share or creating one. Empty string if no public base is set."""
    base = _web_base()
    if not base:
        return ""
    now = now_utc()
    token = None
    try:
        s = await db.live_shares.find_one({"user_id": user_id, "active": True})
        if s and s.get("token"):
            exp = s.get("expires_at")
            if not exp or _aware(exp) > _aware(now):
                token = s["token"]
                # keep it alive at least `minutes` more so the link doesn't die mid-SOS
                await db.live_shares.update_one(
                    {"id": s["id"]}, {"$set": {"expires_at": now + timedelta(minutes=minutes)}})
    except Exception:
        token = None
    if not token:
        token = uuid.uuid4().hex
        try:
            await db.live_shares.insert_one({
                "id": new_id(), "user_id": user_id, "token": token, "label": label,
                "active": True, "expires_at": now + timedelta(minutes=minutes), "created_at": now})
        except Exception:
            return ""
    return f"{base}/live/{token}"


@router.post("/me/live-share", response_model=LiveShareOut)
async def start_live_share(payload: LiveShareStartIn, user: dict = Depends(current_user)):
    doc = {
        "id": new_id(), "user_id": user["id"], "token": uuid.uuid4().hex,
        "label": payload.label, "active": True,
        "expires_at": now_utc() + timedelta(minutes=payload.duration_min),
        "created_at": now_utc(),
    }
    await db.live_shares.insert_one(dict(doc))
    return LiveShareOut(**clean(doc))


@router.get("/me/live-shares", response_model=List[LiveShareOut])
async def list_live_shares(user: dict = Depends(current_user)):
    items = []
    async for s in db.live_shares.find({"user_id": user["id"], "active": True}).sort("created_at", -1):
        items.append(LiveShareOut(**clean(s)))
    return items


@router.post("/me/live-share/{share_id}/stop")
async def stop_live_share(share_id: str, user: dict = Depends(current_user)):
    r = await db.live_shares.update_one({"id": share_id, "user_id": user["id"]}, {"$set": {"active": False}})
    if not r.matched_count:
        raise HTTPException(status_code=404, detail="Share not found")
    return {"stopped": True}


class PowerOffIn(BaseModel):
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    battery: Optional[int] = None
    reason: Optional[str] = None  # "shutdown" | "airplane" | "low_battery"


@router.post("/me/heartbeat")
async def heartbeat(user: dict = Depends(current_user)):
    """The app pings this every 1–2 min while alive. It (a) marks the phone online
    for presence (so the engine knows who needs the SMS fallback) and (b) drains
    any alerts that were queued while this phone was offline, so the app can show
    them even if the push was dropped."""
    await touch_presence(user["id"], "heartbeat")
    queued = await drain_offline(user["id"])
    return {"ok": True, "queued": queued, "count": len(queued)}


@router.post("/me/power-off")
async def power_off_alert(payload: PowerOffIn, user: dict = Depends(current_user)):
    """Native sends this the moment the phone is shutting down / airplane mode /
    battery about to die (A5). Fire a family alert with the last known location
    BEFORE the OS kills the app. Best-effort — some phones don't give us time."""
    reason = (payload.reason or "shutdown").lower()
    who = user.get("name") or "A family member"
    label = {"airplane": "turned on airplane mode", "low_battery": "is about to run out of battery"}.get(
        reason, "phone is being switched off")
    loc = ""
    loc_q = ""
    if payload.latitude is not None and payload.longitude is not None:
        loc = f" Last location: https://maps.google.com/?q={payload.latitude},{payload.longitude}"
        loc_q = f"{payload.latitude},{payload.longitude}"
    eid = new_id()
    batt = f" Battery {payload.battery}%." if payload.battery is not None else ""
    try:
        await dispatch_alert(
            user_id=user["id"], kind="power_off", event_id=eid,
            family_push={
                "type": "theft", "title": f"⚠️ {who}'s {label}",
                "message": f"{who}'s {label}.{batt} Tap to see the last location.",
                "location": loc_q, "action_url": "/family"},
            data_only_family=False,
            sms_text=f"⚠️ Nek Sathi: {who}'s {label}.{batt}{loc} — sent via Nek Sathi.",
            record_extra={"reason": reason, "battery": payload.battery,
                          "latitude": payload.latitude, "longitude": payload.longitude,
                          "status": "info"},
        )
    except Exception as _e:
        log.warning("power-off alert failed: %s", _e)
    return {"ok": True, "event_id": eid}


@router.post("/me/location")
async def push_user_location(payload: UserLocationIn, user: dict = Depends(current_user)):
    await touch_presence(user["id"], "location")
    await db.user_locations.update_one(
        {"user_id": user["id"]},
        {"$set": {"user_id": user["id"], "latitude": payload.latitude, "longitude": payload.longitude,
                  "accuracy": payload.accuracy, "speed_kmh": payload.speed_kmh, "recorded_at": now_utc()}},
        upsert=True,
    )
    # Overspeed → family alert + location trail (same helpers the Family status
    # endpoint uses, so this continuous path also feeds the history timeline).
    if payload.speed_kmh is not None:
        try:
            from app.routers.family import _maybe_overspeed_family_alert
            await _maybe_overspeed_family_alert(user, payload.speed_kmh)
        except Exception:
            pass
    try:
        from app.routers.family import record_location_history
        await record_location_history(user["id"], payload.latitude, payload.longitude, payload.speed_kmh)
    except Exception:
        pass
    transitions = await _evaluate_geofences(user, payload.latitude, payload.longitude)
    return {"ok": True, "transitions": transitions}


@router.post("/me/audio-evidence", response_model=AudioEvidenceOut)
@rate_limit("12/minute")
async def add_audio_evidence(request: Request, payload: AudioEvidenceIn, user: dict = Depends(current_user)):
    if len(payload.audio_base64) > 14_000_000:
        raise HTTPException(status_code=400, detail="Recording too large (max ~10MB).")
    doc = {"id": new_id(), "user_id": user["id"], "audio_base64": payload.audio_base64,
           "duration_ms": payload.duration_ms, "mime": payload.mime or "audio/webm",
           "sos_event_id": payload.sos_event_id, "created_at": now_utc()}
    await db.audio_evidence.insert_one(dict(doc))
    return AudioEvidenceOut(**{k: v for k, v in clean(doc).items() if k != "audio_base64"})


@router.get("/me/audio-evidence", response_model=List[AudioEvidenceOut])
async def list_audio_evidence(user: dict = Depends(current_user), limit: int = 30):
    items = []
    async for a in db.audio_evidence.find({"user_id": user["id"]}).sort("created_at", -1).limit(min(limit, 100)):
        a = clean(a); a.pop("audio_base64", None)
        items.append(AudioEvidenceOut(**a))
    return items


@router.get("/me/audio-evidence/{audio_id}/play")
async def play_audio_evidence(audio_id: str, user: dict = Depends(current_user)):
    a = await db.audio_evidence.find_one({"id": audio_id, "user_id": user["id"]})
    if not a:
        raise HTTPException(status_code=404, detail="Recording not found")
    return {"audio_base64": a["audio_base64"], "mime": a.get("mime", "audio/webm")}


@router.delete("/me/audio-evidence/{audio_id}")
async def delete_audio_evidence(audio_id: str, user: dict = Depends(current_user)):
    r = await db.audio_evidence.delete_one({"id": audio_id, "user_id": user["id"]})
    if not r.deleted_count:
        raise HTTPException(status_code=404, detail="Recording not found")
    return {"deleted": True}


@router.get("/public/live/{token}")
async def public_live_location(token: str):
    s = await db.live_shares.find_one({"token": token})
    if not s:
        raise HTTPException(status_code=404, detail="Link not found")
    exp = s.get("expires_at")
    if exp and exp.tzinfo is None:
        exp = exp.replace(tzinfo=timezone.utc)
    expired = bool(exp and exp < now_utc())
    active = bool(s.get("active")) and not expired
    owner = await db.users.find_one({"id": s["user_id"]})
    last = await db.user_locations.find_one({"user_id": s["user_id"]})
    out = {
        "label": s.get("label"),
        "name": ((owner or {}).get("name") or "Nek Sathi user").split(" ")[0],
        "active": active, "expired": expired,
        "expires_at": s.get("expires_at"),
        "last": None,
    }
    if active and last:
        out["last"] = {"latitude": last["latitude"], "longitude": last["longitude"],
                       "recorded_at": last["recorded_at"], "speed_kmh": last.get("speed_kmh")}
    return out


VT_BASE = "https://www.virustotal.com/api/v3"


def _vt_key() -> Optional[str]:
    return os.environ.get("VIRUSTOTAL_API_KEY")


def _vt_url_id(url: str) -> str:
    return base64.urlsafe_b64encode(url.encode()).decode().rstrip("=")


@router.post("/safety/link-check")
@rate_limit("10/minute")
async def link_check(request: Request, payload: LinkCheckIn, user: dict = Depends(current_user)):
    url = payload.url.strip()
    if not (url.startswith("http://") or url.startswith("https://")):
        url = "http://" + url
    if not _vt_key():
        return {"configured": False, "message": "Safe Link Checker is not configured yet."}
    url_id = _vt_url_id(url)
    # 24h cache
    cached = await db.url_checks.find_one({"url_id": url_id})
    if cached:
        ts = cached.get("checked_at")
        if ts and (ts.replace(tzinfo=timezone.utc) if ts.tzinfo is None else ts) > now_utc() - timedelta(hours=24):
            return {"configured": True, "url": url, "verdict": cached["verdict"], "stats": cached["stats"], "cached": True}
    headers = {"x-apikey": _vt_key(), "Accept": "application/json"}
    try:
        async with httpx.AsyncClient(timeout=30) as c:
            r = await c.post(f"{VT_BASE}/urls", data={"url": url}, headers=headers)
            if r.status_code == 429:
                raise HTTPException(status_code=503, detail="Scanner is busy (rate limit). Try again shortly.")
            if r.status_code >= 400:
                raise HTTPException(status_code=502, detail="Scanner request failed.")
            analysis_id = r.json()["data"]["id"]
            attrs = {}
            for i in range(3):
                await asyncio.sleep(2 if i == 0 else 6)
                ar = await c.get(f"{VT_BASE}/analyses/{analysis_id}", headers=headers)
                attrs = ar.json().get("data", {}).get("attributes", {})
                if attrs.get("status") == "completed":
                    break
    except HTTPException:
        raise
    except Exception as e:
        log.warning("link-check failed: %s", e)
        raise HTTPException(status_code=502, detail="Could not scan this link right now.")
    if attrs.get("status") != "completed":
        return {"configured": True, "url": url, "verdict": "pending", "status": attrs.get("status", "unknown")}
    stats = {k: int(v) for k, v in attrs.get("stats", {}).items()}
    verdict = "unsafe" if (stats.get("malicious", 0) > 0 or stats.get("suspicious", 0) > 0) else "safe"
    await db.url_checks.update_one(
        {"url_id": url_id},
        {"$set": {"url": url, "url_id": url_id, "verdict": verdict, "stats": stats, "checked_at": now_utc()}},
        upsert=True,
    )
    return {"configured": True, "url": url, "verdict": verdict, "stats": stats, "cached": False}


def _vt_verdict(stats: dict) -> str:
    return "unsafe" if (int(stats.get("malicious", 0)) > 0 or int(stats.get("suspicious", 0)) > 0) else "safe"


@router.post("/safety/file-check")
@rate_limit("6/minute")
async def file_check(request: Request, file: UploadFile = File(...), user: dict = Depends(current_user)):
    if not _vt_key():
        return {"configured": False, "message": "Unsafe File Checker is not configured yet."}
    contents = await file.read()
    size = len(contents)
    if size == 0:
        raise HTTPException(status_code=400, detail="Empty file.")
    if size > 30 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="File too large (max 30 MB).")
    sha = hashlib.sha256(contents).hexdigest()
    headers = {"x-apikey": _vt_key(), "Accept": "application/json"}
    stats = None
    try:
        async with httpx.AsyncClient(timeout=60) as c:
            rep = await c.get(f"{VT_BASE}/files/{sha}", headers=headers)
            if rep.status_code == 200:
                stats = rep.json().get("data", {}).get("attributes", {}).get("last_analysis_stats")
            if stats is None:
                files = {"file": (file.filename or "upload.bin", contents, file.content_type or "application/octet-stream")}
                up = await c.post(f"{VT_BASE}/files", headers=headers, files=files)
                if up.status_code == 429:
                    raise HTTPException(status_code=503, detail="Scanner busy (rate limit). Try again shortly.")
                if up.status_code >= 400:
                    raise HTTPException(status_code=502, detail="Scanner upload failed.")
                analysis_id = up.json()["data"]["id"]
                attrs = {}
                for i in range(3):
                    await asyncio.sleep(3 if i == 0 else 8)
                    ar = await c.get(f"{VT_BASE}/analyses/{analysis_id}", headers=headers)
                    attrs = ar.json().get("data", {}).get("attributes", {})
                    if attrs.get("status") == "completed":
                        stats = attrs.get("stats"); break
    except HTTPException:
        raise
    except Exception as e:
        log.warning("file-check failed: %s", e)
        raise HTTPException(status_code=502, detail="Could not scan this file right now.")
    if stats is None:
        return {"configured": True, "filename": file.filename, "sha256": sha, "verdict": "pending"}
    stats = {k: int(v) for k, v in stats.items()}
    return {"configured": True, "filename": file.filename, "size": size, "sha256": sha, "verdict": _vt_verdict(stats), "stats": stats}


@router.get("/safety/file-status/{sha}")
async def file_status(sha: str, user: dict = Depends(current_user)):
    if not _vt_key():
        return {"configured": False}
    try:
        async with httpx.AsyncClient(timeout=30) as c:
            rep = await c.get(f"{VT_BASE}/files/{sha}", headers={"x-apikey": _vt_key(), "Accept": "application/json"})
    except Exception:
        return {"verdict": "pending"}
    if rep.status_code != 200:
        return {"verdict": "pending"}
    stats = rep.json().get("data", {}).get("attributes", {}).get("last_analysis_stats")
    if not stats:
        return {"verdict": "pending"}
    stats = {k: int(v) for k, v in stats.items()}
    return {"verdict": _vt_verdict(stats), "stats": stats}


# ---- Nearby police stations and hospitals ------------------------------------
# The places come from OpenStreetMap, through public "Overpass" servers. Those
# servers are free, often busy, and now and then down for hours (on 4 Dec 2026
# two of the three below were down at the same time). So:
#   1. three servers run by different people are asked: the next one at once
#      when one fails, and alongside it when one is slow. A server that has just
#      failed goes to the back of the line for a few minutes;
#   2. one question covers a wide circle (what was asked for, plus 6 km) and the
#      answer is kept for a month: hospitals and police stations do not move.
#      Anyone standing inside that circle is answered from it, measured from
#      where they stand, with no trip to a map server;
#   3. when no server answers, an older answer for a place nearby is given, not an error.
# overpass-api.de is left out on purpose: its rules do not allow apps, and it
# blocks callers that keep asking.
OVERPASS_SERVERS = [
    "https://ovp.dresel.systems/api-as/interpreter",          # has the map of Asia only: see OVERPASS_REGION
    "https://overpass.private.coffee/api/interpreter",
    "https://maps.vk.com/osm/tools/overpass/api/interpreter",
]
# A server that has one part of the world only is asked only about places inside
# its box (south, west, north, east). Elsewhere it would say "nothing here".
OVERPASS_REGION = {
    "https://ovp.dresel.systems/api-as/interpreter": (5.0, 60.0, 37.5, 98.0),     # India and its neighbours
}
OVERPASS_HEADERS = {"User-Agent": "NekSathi/1.0 (+https://neksathi.in; nearby police stations and hospitals)"}
OVERPASS_HEDGE_S = 3                       # a server gets this long before the next is asked too
OVERPASS_REST_S = 300                      # a server that failed is asked last for this long
_RESTING: dict = {}                        # server -> time.monotonic() until which it is asked last
POLICE_FRESH = timedelta(days=30)
POLICE_FRESH_EMPTY = timedelta(hours=6)    # "none found" is asked again sooner
PLACE_MARGIN_M = 6000                      # asked for this much beyond what the person wants
PLACE_SLACK_M = 300                        # places are kept by a spot rounded to about 100 m
PLACE_REACH_DEG = 0.09                     # kept answers this near (about 9 km) are looked at
POLICE_STALE_DEG = 0.09                    # an old answer this near is good enough when no server answers
POLICE_ASK = 5000                          # places asked for; the nearest are picked here
POLICE_KEEP = 1500                         # places kept with one answer
POLICE_SHOW = 20                           # places sent to the app
# What can be looked up: the OpenStreetMap "amenity", where answers are kept, and
# the name given to a place that has none on the map.
PLACES = {
    "police": {"amenity": "police", "kept": "police_cache", "name": "Police Station", "what": "police stations"},
    "hospital": {"amenity": "hospital", "kept": "hospital_cache", "name": "Hospital", "what": "hospitals"},
}


async def _overpass_ask(url: str, q: str) -> list:
    """What one server found. Raises when it did not give a usable answer."""
    async with httpx.AsyncClient(timeout=httpx.Timeout(10.0, connect=4.0), follow_redirects=True) as c:
        r = await c.post(url, data={"data": q}, headers=OVERPASS_HEADERS)
    if r.status_code != 200 or not r.headers.get("content-type", "").startswith("application/json"):
        raise RuntimeError(f"HTTP {r.status_code} {r.headers.get('content-type', '')}".strip())
    data = r.json()
    # a server that ran out of time says so in "remark" and still answers 200
    if data.get("remark") and not data.get("elements"):
        raise RuntimeError(str(data["remark"])[:160])
    return data.get("elements", [])


def _servers_for(lat: float, lng: float) -> list:
    """The servers to ask about this place, in order: those that failed a moment ago come last."""
    def knows(url):
        box = OVERPASS_REGION.get(url)
        return box is None or (box[0] <= lat <= box[2] and box[1] <= lng <= box[3])
    use = [u for u in OVERPASS_SERVERS if knows(u)]
    now = time.monotonic()
    return sorted(use, key=lambda u: (_RESTING.get(u, 0) > now, use.index(u)))


async def _map_note(url: Optional[str], errors: dict) -> None:
    """Remember how the last question to the map servers went, for Admin -> Health."""
    try:
        now = now_utc()
        host = lambda u: u.split("/")[2]                                    # noqa: E731
        change = {"failed": [{"host": host(u), "at": now, "why": (str(e) or type(e).__name__)[:160]} for u, e in errors.items()]} if errors else {}
        if url:
            change.update({"ok_at": now, "ok_by": host(url)})
        else:
            change.update({"fail_at": now})
        await db.system_config.update_one({"id": "map_servers"}, {"$set": {"id": "map_servers", **change}}, upsert=True)
    except Exception:                                                       # never let the note break a search
        pass


async def _overpass(q: str, lat: float = 0.0, lng: float = 0.0) -> Optional[list]:
    """What the first server to answer found, or None when none of them answered."""
    left = _servers_for(lat, lng)
    running: dict = {}
    errors: dict = {}
    try:
        while left or running:
            if left:
                url = left.pop(0)
                running[asyncio.ensure_future(_overpass_ask(url, q))] = url
            done, _ = await asyncio.wait(list(running), timeout=OVERPASS_HEDGE_S if left else None,
                                         return_when=asyncio.FIRST_COMPLETED)
            for task in done:
                url = running.pop(task)
                if task.exception() is None:
                    _RESTING.pop(url, None)
                    await _map_note(url, errors)
                    return task.result()
                errors[url] = task.exception()
                _RESTING[url] = time.monotonic() + OVERPASS_REST_S
                log.warning("nearby places: %s gave no answer: %r", url, task.exception())
        await _map_note(None, errors)
        return None
    finally:
        for task in running:
            task.cancel()


def _police_from_elements(elements: list, lat: float, lng: float, no_name: str = "Police Station") -> list:
    """Map data -> our rows (stations or hospitals), nearest first."""
    stations, seen = [], set()
    for el in elements:
        node = el.get("type") == "node"
        p = el if node else (el.get("center") or {})
        plat, plng = p.get("lat"), p.get("lon")
        sid = f"{el.get('type')}/{el.get('id')}"
        if plat is None or plng is None or sid in seen:
            continue
        seen.add(sid)
        tags = el.get("tags", {})
        stations.append({
            "id": sid,
            "name": tags.get("name") or tags.get("name:en") or no_name,
            "phone": tags.get("phone") or tags.get("contact:phone") or tags.get("emergency:phone"),
            "address": tags.get("addr:full") or ", ".join(filter(None, [tags.get("addr:street"), tags.get("addr:city")])) or None,
            "latitude": plat, "longitude": plng,
            "distance_km": _haversine_km(lat, lng, plat, plng),
        })
    stations.sort(key=lambda s: s["distance_km"])
    return stations


def _police_for(stations: list, lat: float, lng: float, radius: int) -> list:
    """Kept stations, measured again from where this person stands."""
    out = [{**s, "distance_km": _haversine_km(lat, lng, s["latitude"], s["longitude"])}
           for s in stations if s.get("latitude") is not None and s.get("longitude") is not None]
    out = [s for s in out if s["distance_km"] <= radius / 1000]
    out.sort(key=lambda s: s["distance_km"])
    return out[:POLICE_SHOW]


def _near(lat: float, lng: float, reach: float) -> dict:
    return {"lat": {"$gte": lat - reach, "$lte": lat + reach}, "lng": {"$gte": lng - reach, "$lte": lng + reach}}


async def _police_kept(lat: float, lng: float, radius: int, kept: str = "police_cache") -> Optional[dict]:
    """A kept answer that is new enough and whose circle holds this person's whole circle."""
    best = None
    # looked at without their lists first: a list can hold hundreds of places
    for row in await db[kept].find({"v": 2, **_near(lat, lng, PLACE_REACH_DEG)}, {"_id": 0, "stations": 0}).to_list(300):
        at = _aware(row.get("checked_at"))
        if not at or at < now_utc() - (POLICE_FRESH if row.get("count") else POLICE_FRESH_EMPTY):
            continue
        away_m = _haversine_km(lat, lng, row["lat"], row["lng"]) * 1000
        if away_m + radius > int(row.get("radius") or 0) + PLACE_SLACK_M:
            continue
        if best is None or at > best[0]:
            best = (at, row["key"])
    return await db[kept].find_one({"key": best[1]}, {"_id": 0}) if best else None


async def _police_old(lat: float, lng: float, radius: int, kept: str = "police_cache") -> list:
    """Places from the nearest older answers, however old, for when no server answers."""
    rows = await db[kept].find(_near(lat, lng, POLICE_STALE_DEG), {"_id": 0, "stations": 0}).to_list(300)
    rows.sort(key=lambda r: _haversine_km(lat, lng, r["lat"], r["lng"]))
    for row in rows[:6]:
        full = await db[kept].find_one({"key": row["key"]}, {"_id": 0}) or {}
        found = _police_for(full.get("stations") or [], lat, lng, radius)
        if found:
            return found
    return []


async def _nearby(kind: str, lat: float, lng: float, radius: int) -> dict:
    place = PLACES[kind]
    radius = max(1000, min(radius, 25000))
    kept = await _police_kept(lat, lng, radius, kept=place["kept"])
    if kept is not None:
        found = _police_for(kept.get("stations") or [], lat, lng, radius)
        return {"count": len(found), "stations": found, "cached": True}
    spot = (round(lat, 3), round(lng, 3))                   # about 100 m: the middle of the kept circle
    wide = radius + PLACE_MARGIN_M
    q = (f"[out:json][timeout:9];"
         f'nwr["amenity"="{place["amenity"]}"](around:{wide},{spot[0]},{spot[1]});'
         f"out center {POLICE_ASK};")
    elements = await _overpass(q, lat, lng)
    if elements is None:
        found = await _police_old(lat, lng, radius, kept=place["kept"])
        if found:
            return {"count": len(found), "stations": found, "cached": True, "stale": True}
        raise HTTPException(status_code=502, detail=f"Could not fetch nearby {place['what']}. Try again.")
    stations = _police_from_elements(elements, spot[0], spot[1], place["name"])
    covers = wide                                           # how far from the spot the kept list is complete
    if len(elements) >= POLICE_ASK:                         # the server cut its list: only the asked circle is trusted
        covers = radius
        log.warning("nearby places: more than %s %s within %s m of %s", POLICE_ASK, place["what"], wide, spot)
    if len(stations) > POLICE_KEEP:
        stations = stations[:POLICE_KEEP]
        covers = min(covers, int(stations[-1]["distance_km"] * 1000))
    now = now_utc()
    key = f"{spot[0]},{spot[1]}"
    await db[place["kept"]].update_one({"key": key}, {"$set": {
        "key": key, "v": 2, "lat": spot[0], "lng": spot[1], "radius": covers, "asked": radius,
        "count": len(stations), "stations": stations, "checked_at": now}}, upsert=True)
    # older answers for the same neighbourhood are no longer needed
    await db[place["kept"]].delete_many({"key": {"$ne": key}, **_near(spot[0], spot[1], 0.03), "checked_at": {"$lt": now - POLICE_FRESH}})
    found = _police_for(stations, lat, lng, radius)
    return {"count": len(found), "stations": found, "cached": False}


@router.get("/safety/nearby-police")
@rate_limit("20/minute")
async def nearby_police(request: Request, lat: float, lng: float, radius: int = 6000, user: dict = Depends(current_user)):
    return await _nearby("police", lat, lng, radius)


@router.get("/safety/nearby-hospitals")
@rate_limit("20/minute")
async def nearby_hospitals(request: Request, lat: float, lng: float, radius: int = 6000, user: dict = Depends(current_user)):
    """Hospitals around a place, nearest first. Same answer shape as nearby-police."""
    return await _nearby("hospital", lat, lng, radius)


# ---- Emergency numbers (shown as Call Police / Call Ambulance on an SOS) -----
# Defaults are India's unified numbers; the admin can change them without a
# deploy (stored in system_config, id "emergency_numbers").
# India's national helpline defaults. All admin-configurable (system_config,
# id "emergency_numbers"). police/ambulance kept first for backward compatibility
# with older app builds that only read those two.
DEFAULT_EMERGENCY_NUMBERS = {
    "police": os.environ.get("POLICE_NUMBER", "112").strip() or "112",
    "ambulance": os.environ.get("AMBULANCE_NUMBER", "108").strip() or "108",
    "fire": os.environ.get("FIRE_NUMBER", "101").strip() or "101",
    "women": os.environ.get("WOMEN_HELPLINE", "1091").strip() or "1091",
    "child": os.environ.get("CHILD_HELPLINE", "1098").strip() or "1098",
}
_EMERGENCY_KEYS = ("police", "ambulance", "fire", "women", "child")


async def get_emergency_numbers() -> dict:
    doc = await db.system_config.find_one({"id": "emergency_numbers"}) or {}
    return {k: (doc.get(k) or DEFAULT_EMERGENCY_NUMBERS[k]) for k in _EMERGENCY_KEYS}


@router.get("/public/emergency-numbers")
async def public_emergency_numbers():
    return await get_emergency_numbers()


class EmergencyNumbersIn(BaseModel):
    police: str = Field(min_length=2, max_length=20)
    ambulance: str = Field(min_length=2, max_length=20)
    # Added helplines are optional so an older admin client sending only
    # police+ambulance still succeeds; unset ones keep their current/default value.
    fire: Optional[str] = Field(default=None, max_length=20)
    women: Optional[str] = Field(default=None, max_length=20)
    child: Optional[str] = Field(default=None, max_length=20)


@router.put("/admin/emergency-numbers")
async def set_emergency_numbers(payload: EmergencyNumbersIn, user: dict = Depends(require_admin)):
    def _clean(v):
        return "".join(ch for ch in (v or "") if ch.isdigit() or ch == "+")
    update = {"id": "emergency_numbers", "updated_at": now_utc(), "updated_by": user["id"]}
    for key in _EMERGENCY_KEYS:
        raw = getattr(payload, key, None)
        if raw is None:
            continue
        c = _clean(raw)
        if len(c) < 2:
            raise HTTPException(status_code=400, detail=f"Enter a valid {key} number.")
        update[key] = c
    await db.system_config.update_one({"id": "emergency_numbers"}, {"$set": update}, upsert=True)
    return await get_emergency_numbers()
