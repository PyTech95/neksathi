from __future__ import annotations

from datetime import datetime, timedelta, timezone
import base64
import hmac
import re
import secrets
from typing import List, Literal, Optional
from fastapi import APIRouter, Depends, File, HTTPException, Request, Response, UploadFile
from app.config import NEK_PORTAL_NUMBER, log
from app.db import db
from app.ratelimit import rate_limit
from app.routers.commerce import plan_blocked
from app.schemas import IncidentCallIn, IncidentCreateIn, IncidentRespondIn
from app.schemas.incidents import (ETA_CHOICES, IncidentExtendIn, IncidentFeedbackIn, IncidentMessageIn,
                                   IncidentPhoneIn, IncidentPublicResolveIn)
from app.security import _prefs, current_user
from app.services.calls import _bridge_masked_call, _call_callee_ids, _incident_recipients
from app.services.alert_sound import push_sound
from app.services.fcm import send_push
from app.services.notify import notify_whatsapp
from app.utils import _aware, _visible_vehicle_ids, new_id, now_utc

router = APIRouter()


# Wrong parking / blocking: the owner has REPLY_WINDOW_MIN minutes to answer.
# "I'm coming in N minutes" then starts an N-minute countdown (N in ETA_CHOICES).
REPLY_WINDOW_MIN = 2
INCIDENT_WINDOW_MIN = REPLY_WINDOW_MIN          # kept for older imports
DEFAULT_ETA_MIN = 10                            # an older app's "I'm coming" (no minutes sent)
MAX_REALERTS = 3                                # "Alert again" per incident
REALERT_GAP_SEC = 60                            # at least this long between two re-alerts
MAX_MESSAGES = 30                               # owner messages per incident
WHATSAPP_MESSAGES = 3                           # of those, the first few also go to the scanner's WhatsApp


INCIDENT_TITLES = {
    "wrong_parking": "🅿️ Wrong parking reported",
    "vehicle_blocking": "🚧 Vehicle blocking reported",
    "headlight_on": "💡 Headlights left ON",
    "door_open": "🚪 Door / window left open",
    "keys_left": "🔑 Keys left in vehicle",
    "bike_fallen": "🏍️ Your bike may have fallen",
    "load_problem": "📦 Load / cargo problem",
    "emergency": "🚨 Emergency reported",
    "vehicle_damage": "⚠️ Vehicle damage reported",
    "other": "📢 New alert about your vehicle",
    "accident": "🚨 Accident reported",
    "theft": "🚨 Theft / suspicious activity",
}


WINDOW_TYPES = {"wrong_parking", "vehicle_blocking"}


URGENT_TYPES = {"emergency", "accident", "theft", "vehicle_damage"}


def _incident_body(kind: str, plate: str) -> str:
    return {
        "wrong_parking": f"Your car {plate} has been reported for wrong parking. Someone is waiting. Please reply within {REPLY_WINDOW_MIN} minutes in Nek Sathi: tap 'I'm coming' and choose the minutes.",
        "vehicle_blocking": f"Your car {plate} is blocking the way. Someone is waiting. Please reply within {REPLY_WINDOW_MIN} minutes in Nek Sathi: tap 'I'm coming' and choose the minutes.",
        "headlight_on": f"Heads up — the headlights on your car {plate} appear to be left ON. Someone alerted you via Nek Sathi.",
        "door_open": f"Heads up — a door or window on your car {plate} appears to be open. Someone alerted you via Nek Sathi.",
        "keys_left": f"Heads up — the keys appear to be left in your vehicle {plate}. Someone alerted you via Nek Sathi.",
        "bike_fallen": f"Your two-wheeler {plate} may have fallen or is about to. Someone alerted you via Nek Sathi.",
        "load_problem": f"A load / cargo problem was reported on your vehicle {plate} via Nek Sathi. Please check.",
        "emergency": f"EMERGENCY reported involving your car {plate} via Nek Sathi. Please respond immediately.",
        "vehicle_damage": f"Damage to your car {plate} was reported via Nek Sathi. Please check as soon as possible.",
        "other": f"Someone left an alert about your car {plate} via Nek Sathi. Please check the details.",
        "accident": f"An accident involving your car {plate} was reported via Nek Sathi. Please respond immediately.",
        "theft": f"Suspicious/theft activity reported on your car {plate} via Nek Sathi. Please check immediately.",
    }.get(kind, f"A new alert was reported about your car {plate} via Nek Sathi.")


def _minutes_left(expires_at: datetime) -> int:
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    delta = (expires_at - now_utc()).total_seconds() / 60
    return max(0, int(delta + 0.999))


def _seconds_left(expires_at: datetime) -> int:
    return max(0, int((_aware(expires_at) - now_utc()).total_seconds()))


def _phase(inc: dict) -> str:
    """Where a wrong-parking / blocking alert stands, for both screens:
    waiting (owner has 2 min to reply) · coming (owner's countdown runs) ·
    no_reply (2 min passed) · late (owner's time passed) · cant · resolved.
    Other reasons: sent · coming · resolved."""
    if inc.get("resolved"):
        return "resolved"
    left = _seconds_left(inc["expires_at"])
    if inc["type"] not in WINDOW_TYPES:
        return "coming" if inc.get("owner_response") == "coming" else "sent"
    if inc.get("owner_response") == "coming":
        return "coming" if left > 0 else "late"
    if inc.get("owner_response") == "cant":
        return "cant"
    return "waiting" if left > 0 else "no_reply"


def _flow_fields(inc: dict, public: bool = False) -> dict:
    """The parts of an alert both the scanner and the owner see live.
    `public` (the scanner's page): family members' names are left out."""
    used = int(inc.get("realerts_used") or 0)
    last = inc.get("last_realert_at")
    wait = max(0, REALERT_GAP_SEC - int((now_utc() - _aware(last)).total_seconds())) if last else 0
    return {
        "phase": _phase(inc),
        "expires_at": _aware(inc["expires_at"]),
        "seconds_left": _seconds_left(inc["expires_at"]),
        "window_seconds": int(inc.get("window_seconds") or REPLY_WINDOW_MIN * 60),
        "eta_minutes": inc.get("eta_minutes"),
        "messages": [{"from": m.get("from"), "text": m.get("text"), "at": _aware(m.get("at"))}
                     for m in (inc.get("messages") or [])],
        "realerts_used": used,
        "realerts_left": max(0, MAX_REALERTS - used),
        "realert_wait_seconds": wait,
        "resolved_by": inc.get("resolved_by"),
        "resolved_at": _aware(inc.get("resolved_at")) if inc.get("resolved_at") else None,
        "feedback_done": bool(inc.get("feedback_done")),
        "events": [{**({k: v for k, v in e.items() if k != "by" or v in ("owner", "scanner")} if public else e),
                    "at": _aware(e.get("at"))} for e in (inc.get("events") or [])],
    }


def _incident_public(inc: dict) -> dict:
    """Reporter-facing view — NEVER leaks owner/family numbers."""
    return {
        "id": inc["id"],
        "type": inc["type"],
        "number_plate": inc["number_plate"],
        "status": inc["status"],
        "owner_response": inc.get("owner_response"),
        "minutes_left": _minutes_left(inc["expires_at"]),
        "scanner_note": inc.get("scanner_note"),        # their own words, shown back to them
        **_flow_fields(inc, public=True),
        # MongoDB returns datetimes timezone-naive; send them as explicit UTC so a
        # phone in IST doesn't read the expiry as local time (5.5h early) and show
        # the countdown as "window over" straight away.
        "expires_at": _aware(inc["expires_at"]),
        "call_available": inc["type"] in URGENT_TYPES or inc["status"] in ("alert_sent", "no_response", "call_attempted"),
        "portal_number": NEK_PORTAL_NUMBER,
        "created_at": _aware(inc["created_at"]),
    }


@router.post("/public/qr/{qr_id}/incident")
@rate_limit("20/minute")
async def create_incident(request: Request, qr_id: str, payload: IncidentCreateIn):
    v = await db.vehicles.find_one({"qr_id": qr_id})
    if not v:
        raise HTTPException(status_code=404, detail="QR not found or vehicle removed")
    # Subscription gate: an expired (past-grace) plan pauses alerts until renewal.
    blocked = plan_blocked(v)
    if blocked:
        raise HTTPException(status_code=403, detail=blocked)
    # Guard photo payload size (base64) — keep each under ~5MB.
    for _p in (payload.evidence_photo_base64, payload.reporter_photo_base64):
        if _p and len(_p) > 5_000_000:
            raise HTTPException(status_code=413, detail="Photo too large")
    now = now_utc()
    inc_id = new_id()
    incident = {
        "id": inc_id,
        "type": payload.type,
        "qr_id": qr_id,
        "vehicle_id": v["id"],
        "number_plate": v["number_plate"],
        "owner_id": v["owner_id"],
        "scanner_note": payload.scanner_note,
        "scanner_phone": payload.scanner_phone,
        "scanner_lat": payload.scanner_lat,
        "scanner_lng": payload.scanner_lng,
        "evidence_photo_base64": payload.evidence_photo_base64,
        "reporter_photo_base64": payload.reporter_photo_base64,
        "status": "alert_sent",
        "owner_response": None,
        "call_attempted": False,
        "resolved": False,
        "created_at": now,
        "expires_at": now + timedelta(minutes=REPLY_WINDOW_MIN),
        "window_seconds": REPLY_WINDOW_MIN * 60,
        # Lets the person who scanned (and only them: it is in their link) mark
        # the problem solved and rate us.
        "feedback_token": secrets.token_urlsafe(12),
        "messages": [], "events": [{"kind": "alert", "at": now}],
    }
    await db.incidents.insert_one(dict(incident))

    # Mirror into the unified alerts feed so owner /alerts + admin see it.
    alert_type = "accident_reported" if payload.type == "accident" else payload.type
    await db.alerts.insert_one({
        "id": new_id(), "vehicle_id": v["id"], "number_plate": v["number_plate"],
        "type": alert_type, "scanner_note": payload.scanner_note,
        "scanner_phone": payload.scanner_phone, "scanner_lat": payload.scanner_lat,
        "scanner_lng": payload.scanner_lng, "created_at": now,
        "evidence_photo_base64": payload.evidence_photo_base64,
        "contact_channels": [], "incident_id": inc_id,
    })

    # Notify owner + family via WhatsApp (mock-ready) + push (owner channel pref-gated).
    recipients = await _incident_recipients(v)
    owner_doc = await db.users.find_one({"id": v["owner_id"]})
    op = _prefs(owner_doc)
    title = INCIDENT_TITLES.get(payload.type, "Vehicle alert")
    body = _incident_body(payload.type, v["number_plate"])
    urgent = payload.type in URGENT_TYPES
    for r in recipients:
        # Family contacts always get alerted; the owner's own channel honours their prefs
        # (urgent reasons bypass prefs so the owner is never left unaware of an emergency).
        if r["role"] == "owner" and not urgent and not (op.get("whatsapp") and op.get("incident_alerts")):
            continue
        await notify_whatsapp(r["phone"], body, meta={"incident_id": inc_id, "role": r["role"]})
    # App push (lock-screen alert): the owner + every family member / shared user
    # who can see this vehicle. Family always gets it; the owner's own push honours
    # their prefs unless the reason is urgent.
    try:
        push_to = await _call_callee_ids(v)
        if not urgent and not (op.get("push") and op.get("incident_alerts")):
            push_to = [i for i in push_to if i != v["owner_id"]]
        if push_to:
            await send_push(recipients=push_to, data={
                "title": title, "message": f"{v['number_plate']} — tap to respond",
                "type": "incident", "incident_id": inc_id, "action_url": "/incidents",
                **push_sound(v, v["owner_id"]),
            }, idempotency_key=inc_id)
    except Exception as _e:
        log.warning("push (incident) failed: %s", _e)

    return {**_incident_public(incident), "feedback_token": incident["feedback_token"]}


@router.get("/incidents/live")
async def live_incidents(user: dict = Depends(current_user)):
    """Lightweight poll for the owner's ACTIVE (unresolved) incidents in the last
    24h — powers the in-portal live alarm (banner + sound + bell)."""
    cutoff = now_utc() - timedelta(hours=24)
    out = []
    async for inc in db.incidents.find({
        "owner_id": user["id"], "resolved": {"$ne": True}, "created_at": {"$gte": cutoff},
    }).sort("created_at", -1).limit(20):
        out.append({
            "id": inc["id"], "type": inc["type"], "number_plate": inc["number_plate"],
            "scanner_note": inc.get("scanner_note"), "created_at": inc["created_at"],
            "minutes_left": _minutes_left(inc["expires_at"]), **_flow_fields(inc),
        })
    return {"count": len(out), "results": out}


@router.get("/public/incident/{incident_id}")
async def public_incident_status(incident_id: str):
    inc = await db.incidents.find_one({"id": incident_id})
    if not inc:
        raise HTTPException(status_code=404, detail="Incident not found")
    # Auto-expire windowed reasons (parking/blocking) to no_response once the window lapses.
    if (not inc.get("resolved") and inc["type"] in WINDOW_TYPES
            and inc["status"] == "alert_sent" and _minutes_left(inc["expires_at"]) == 0):
        await db.incidents.update_one({"id": incident_id}, {"$set": {"status": "no_response"}})
        inc["status"] = "no_response"
    return _incident_public(inc)


@router.post("/public/incident/{incident_id}/call")
@rate_limit("10/minute")
async def public_incident_call(request: Request, incident_id: str, payload: IncidentCallIn):
    """Privacy-safe masked call. Reporter → Nek Sathi portal → owner.
    MOCK unless live telephony creds present. Never returns owner number."""
    inc = await db.incidents.find_one({"id": incident_id})
    if not inc:
        raise HTTPException(status_code=404, detail="Incident not found")
    owner = await db.users.find_one({"id": inc["owner_id"]})
    owner_phone = owner and owner.get("phone")
    # Ring the owner AND their family circle together — whoever answers first
    # connects. (The per-vehicle manual "Family contacts" have been retired.)
    targets = [owner_phone]
    vehicle = await db.vehicles.find_one({"id": inc["vehicle_id"]})
    if vehicle:
        for r in await _incident_recipients(vehicle):
            if r.get("phone") and r["phone"] != owner_phone:
                targets.append(r["phone"])
    reporter_phone = (payload.scanner_phone or inc.get("scanner_phone") or "").strip()
    res = await _bridge_masked_call(reporter_phone, targets, kind="incident", ref_id=incident_id)
    status = res.get("status", "mock_connected")
    notes = {
        "calling": "We're calling you now — pick up and we'll connect you privately to the owner.",
        "connecting": "Connecting you privately to the owner via the Nek Sathi portal — their number stays hidden.",
        "need_phone": "Enter your callback number so we can connect you privately (your number stays hidden).",
        "mock_connected": "Connecting you to the owner through the Nek Sathi portal — their number stays private.",
    }
    note = notes.get(status, notes["mock_connected"])

    rec = {
        "id": new_id(), "incident_id": incident_id, "qr_id": inc["qr_id"],
        "vehicle_id": inc["vehicle_id"], "reporter_phone": reporter_phone or None,
        "owner_phone": owner_phone,  # stored for audit only; NOT returned
        "provider": res.get("provider", "mock"), "portal_number": NEK_PORTAL_NUMBER,
        "call_token": res.get("token"), "number_plate": inc.get("number_plate"),
        "status": status, "duration_sec": 0, "kind": "incident", "created_at": now_utc(),
    }
    await db.call_records.insert_one(dict(rec))
    await db.incidents.update_one({"id": incident_id}, {"$set": {"call_attempted": True}})
    await notify_whatsapp(owner_phone, f"Someone is trying to reach you about your car {inc['number_plate']} via the Nek Sathi portal.", meta={"incident_id": incident_id, "kind": "call"})
    return {
        "status": status,
        "masked": True,
        "portal_number": NEK_PORTAL_NUMBER,
        "note": note,
        "provider": rec["provider"],
    }


@router.get("/incidents")
async def list_incidents(user: dict = Depends(current_user), status: Optional[str] = None, limit: int = 100):
    visible = await _visible_vehicle_ids(user["id"])
    filt: dict = {"vehicle_id": {"$in": visible}} if visible else {"vehicle_id": {"$in": []}}
    if status:
        filt["status"] = status
    out = []
    async for inc in db.incidents.find(filt).sort("created_at", -1).limit(limit):
        out.append({
            "id": inc["id"], "type": inc["type"], "number_plate": inc["number_plate"],
            "status": inc["status"], "owner_response": inc.get("owner_response"),
            "scanner_note": inc.get("scanner_note"), "scanner_phone": inc.get("scanner_phone"),
            "scanner_lat": inc.get("scanner_lat"), "scanner_lng": inc.get("scanner_lng"),
            "evidence_photo_base64": inc.get("evidence_photo_base64"),
            "reporter_photo_base64": inc.get("reporter_photo_base64"),
            "minutes_left": _minutes_left(inc["expires_at"]), "resolved": inc.get("resolved", False),
            "call_attempted": inc.get("call_attempted", False), "created_at": inc["created_at"],
            **_flow_fields(inc),
        })
    return {"count": len(out), "results": out}


@router.get("/incidents/status")
async def incidents_status(user: dict = Depends(current_user), limit: int = 100):
    """Lightweight live-sync feed — statuses ONLY, no base64 photos. The Incidents
    screen polls this every few seconds so any family member's 'I am coming' /
    resolve / extend shows up on every other member's screen within seconds,
    without re-downloading incident photos on each poll (keeps mobile data low)."""
    visible = await _visible_vehicle_ids(user["id"])
    filt: dict = {"vehicle_id": {"$in": visible}} if visible else {"vehicle_id": {"$in": []}}
    out = []
    async for inc in db.incidents.find(filt).sort("created_at", -1).limit(limit):
        out.append({
            "id": inc["id"],
            "status": inc["status"],
            "owner_response": inc.get("owner_response"),
            "resolved": inc.get("resolved", False),
            "call_attempted": inc.get("call_attempted", False),
            "minutes_left": _minutes_left(inc["expires_at"]),
            **_flow_fields(inc),
        })
    return {"count": len(out), "results": out}


async def _owned_incident(incident_id: str, user: dict) -> dict:
    inc = await db.incidents.find_one({"id": incident_id})
    if not inc:
        raise HTTPException(status_code=404, detail="Incident not found")
    visible = await _visible_vehicle_ids(user["id"])
    if inc["vehicle_id"] not in visible:
        raise HTTPException(status_code=403, detail="Not your vehicle")
    return inc


def _eta(minutes: Optional[int]) -> int:
    if minutes is None:
        return DEFAULT_ETA_MIN
    if minutes not in ETA_CHOICES:
        raise HTTPException(status_code=422, detail="Choose 2, 5, 10, 15 or 30 minutes.")
    return minutes


def _rating_link(inc: dict) -> str:
    from app.services.enquiry_alerts import site_base
    return f"{site_base()}/scan/{inc['qr_id']}?incident={inc['id']}&ft={inc.get('feedback_token') or ''}"


async def _tell_family(inc: dict, data: dict, skip_user: Optional[str] = None, key: str = "") -> None:
    """App push to the owner + family + shared users of this vehicle (except `skip_user`)."""
    try:
        v = await db.vehicles.find_one({"id": inc["vehicle_id"]})
        ids = [i for i in (await _call_callee_ids(v) if v else [inc["owner_id"]]) if i != skip_user]
        if ids:
            await send_push(recipients=ids, data={"incident_id": inc["id"], "action_url": "/incidents", **data},
                            idempotency_key=key or new_id())
    except Exception as _e:
        log.warning("push (incident update) failed: %s", _e)


@router.post("/incidents/{incident_id}/respond")
async def respond_incident(incident_id: str, payload: IncidentRespondIn, user: dict = Depends(current_user)):
    inc = await _owned_incident(incident_id, user)
    if inc.get("resolved"):
        raise HTTPException(status_code=409, detail="This alert is already solved")
    now = now_utc()
    if payload.response == "coming":
        eta = _eta(payload.minutes)
        upd = {"owner_response": "coming", "status": "coming", "acknowledged_at": now, "eta_minutes": eta,
               "coming_at": now, "expires_at": now + timedelta(minutes=eta), "window_seconds": eta * 60}
        event = {"kind": "coming", "minutes": eta, "at": now, "by": user.get("name")}
        msg = f"Update on {inc['number_plate']}: the owner is coming in {eta} minutes. Please wait."
    else:
        upd = {"owner_response": "cant", "status": "no_response", "acknowledged_at": now}
        event = {"kind": "cant", "at": now, "by": user.get("name")}
        msg = f"Update on {inc['number_plate']}: the owner can't come right now. You can alert again or call through the Nek Sathi page."
    await db.incidents.update_one({"id": incident_id}, {"$set": upd, "$push": {"events": event}})
    if inc.get("scanner_phone"):
        await notify_whatsapp(inc["scanner_phone"], msg, meta={"incident_id": incident_id, "kind": "reporter_update"})
    return {"ok": True, "status": upd["status"], "eta_minutes": upd.get("eta_minutes")}


@router.post("/incidents/{incident_id}/resolve")
async def resolve_incident(incident_id: str, user: dict = Depends(current_user)):
    inc = await _owned_incident(incident_id, user)
    if inc.get("resolved"):
        return {"ok": True, "status": "resolved"}
    now = now_utc()
    await db.incidents.update_one({"id": incident_id}, {
        "$set": {"status": "resolved", "resolved": True, "resolved_at": now, "resolved_by": "owner"},
        "$push": {"events": {"kind": "resolved", "by": "owner", "at": now}}})
    # The person who scanned: their open page shows it at once; WhatsApp (if they
    # left a number) brings them back to rate us.
    if inc.get("scanner_phone"):
        await notify_whatsapp(
            inc["scanner_phone"],
            f"Update on the alert you sent for {inc['number_plate']}: the problem is solved. Thank you for helping! "
            f"How was Nek Sathi? Please rate us: {_rating_link(inc)}",
            meta={"incident_id": incident_id, "kind": "reporter_resolved"},
        )
    await _tell_family(inc, {"type": "incident_resolved", "title": f"Solved: {inc['number_plate']}",
                             "message": f"{user.get('name') or 'The owner'} marked the alert as solved."},
                       skip_user=user["id"], key=f"resolved-{incident_id}")
    return {"ok": True, "status": "resolved"}


@router.post("/incidents/{incident_id}/extend")
async def extend_incident(incident_id: str, payload: Optional[IncidentExtendIn] = None, user: dict = Depends(current_user)):
    """Owner: "Take more time" (+2 / 5 / 10 / 15 / 30 minutes). The scanner's countdown grows on the next poll."""
    inc = await _owned_incident(incident_id, user)
    if inc.get("resolved"):
        raise HTTPException(status_code=409, detail="Incident already resolved")
    more = _eta(payload.minutes if payload else None)
    now = now_utc()
    base = _aware(inc["expires_at"])
    new_expiry = (base if base > now else now) + timedelta(minutes=more)
    total = int((new_expiry - (_aware(inc.get("coming_at")) if inc.get("coming_at") else now)).total_seconds())
    upd = {"expires_at": new_expiry, "window_seconds": max(total, more * 60),
           "eta_minutes": int(inc.get("eta_minutes") or 0) + more}
    if inc.get("owner_response") != "coming":
        # Asking for more time also means "I'm coming".
        upd.update({"owner_response": "coming", "status": "coming", "coming_at": now, "acknowledged_at": now,
                    "eta_minutes": more, "window_seconds": int((new_expiry - now).total_seconds())})
    else:
        upd["status"] = "coming"
    await db.incidents.update_one({"id": incident_id}, {"$set": upd, "$push": {"events": {"kind": "more_time", "minutes": more, "at": now, "by": user.get("name")}}})
    if inc.get("scanner_phone"):
        await notify_whatsapp(
            inc["scanner_phone"],
            f"The owner of {inc['number_plate']} needs {more} more minutes. Please wait.",
            meta={"incident_id": incident_id, "kind": "reporter_extended"},
        )
    return {"ok": True, "expires_at": new_expiry.isoformat(), "minutes_left": _minutes_left(new_expiry),
            "seconds_left": _seconds_left(new_expiry)}


@router.post("/incidents/{incident_id}/message")
async def owner_message(incident_id: str, payload: IncidentMessageIn, user: dict = Depends(current_user)):
    """Owner (or family) writes to the person who scanned: shown live on their page."""
    inc = await _owned_incident(incident_id, user)
    text = " ".join(payload.text.split())[:300]
    if not text:
        raise HTTPException(status_code=422, detail="Write a message first.")
    sent = [m for m in (inc.get("messages") or []) if m.get("from") == "owner"]
    if len(sent) >= MAX_MESSAGES:
        raise HTTPException(status_code=429, detail="Too many messages on this alert.")
    msg = {"from": "owner", "text": text, "at": now_utc()}
    await db.incidents.update_one({"id": incident_id}, {"$push": {"messages": msg}})
    if inc.get("scanner_phone") and len(sent) < WHATSAPP_MESSAGES and not inc.get("resolved"):
        await notify_whatsapp(inc["scanner_phone"], f"Message from the owner of {inc['number_plate']}: {text}",
                              meta={"incident_id": incident_id, "kind": "reporter_message"})
    return {"ok": True, "message": {**msg, "at": msg["at"].isoformat()}}


# ------------------------------------------------- the person who scanned (no login)
_PHONE = re.compile(r"^[6-9]\d{9}$")


def _clean_phone(raw: Optional[str]) -> str:
    d = re.sub(r"\D", "", raw or "")
    if len(d) == 12 and d.startswith("91"):
        d = d[2:]
    if len(d) == 11 and d.startswith("0"):
        d = d[1:]
    if not _PHONE.match(d):
        raise HTTPException(status_code=422, detail="Please enter a valid 10-digit mobile number.")
    return "+91" + d


def _check_token(inc: dict, ft: str) -> None:
    if not inc.get("feedback_token") or not hmac.compare_digest(str(inc["feedback_token"]), str(ft or "")):
        raise HTTPException(status_code=403, detail="This link is not valid for this alert.")


@router.post("/public/incident/{incident_id}/phone")
@rate_limit("20/minute")
async def public_incident_phone(request: Request, incident_id: str, payload: IncidentPhoneIn):
    """Saves the scanner's mobile number before a call (required for calls)."""
    inc = await db.incidents.find_one({"id": incident_id})
    if not inc:
        raise HTTPException(status_code=404, detail="Incident not found")
    phone = _clean_phone(payload.scanner_phone)
    await db.incidents.update_one({"id": incident_id}, {"$set": {"scanner_phone": phone}})
    return {"ok": True}


@router.post("/public/incident/{incident_id}/realert")
@rate_limit("10/minute")
async def public_incident_realert(request: Request, incident_id: str, payload: IncidentPhoneIn):
    """"Alert again" once the owner did not reply in time or did not come in the
    minutes they gave. Needs the scanner's mobile number; at most 3 times, a
    minute apart. Starts a new 2-minute reply window."""
    inc = await db.incidents.find_one({"id": incident_id})
    if not inc:
        raise HTTPException(status_code=404, detail="Incident not found")
    if inc["type"] not in WINDOW_TYPES:
        raise HTTPException(status_code=409, detail="This alert can't be sent again.")
    phase = _phase(inc)
    if phase == "resolved":
        raise HTTPException(status_code=409, detail="This alert is already solved.")
    if phase in ("waiting", "coming"):
        raise HTTPException(status_code=409, detail="Please wait until the timer ends.")
    phone = _clean_phone(payload.scanner_phone)
    used = int(inc.get("realerts_used") or 0)
    if used >= MAX_REALERTS:
        raise HTTPException(status_code=429, detail="You have already alerted the owner 3 times. Please call the owner.")
    last = inc.get("last_realert_at")
    if last and (now_utc() - _aware(last)).total_seconds() < REALERT_GAP_SEC:
        wait = REALERT_GAP_SEC - int((now_utc() - _aware(last)).total_seconds())
        raise HTTPException(status_code=429, detail=f"Please wait {wait} seconds before alerting again.")
    now = now_utc()
    upd = {"scanner_phone": phone, "status": "alert_sent", "owner_response": None,
           "eta_minutes": None, "coming_at": None,
           "expires_at": now + timedelta(minutes=REPLY_WINDOW_MIN), "window_seconds": REPLY_WINDOW_MIN * 60,
           "realerts_used": used + 1, "last_realert_at": now}
    res = await db.incidents.update_one(
        {"id": incident_id, "realerts_used": inc.get("realerts_used")},      # no double count on two quick taps
        {"$set": upd, "$push": {"events": {"kind": "realert", "at": now, "n": used + 1}}})
    if res.modified_count == 0:
        raise HTTPException(status_code=409, detail="Already alerted. Please wait a moment.")
    plate = inc["number_plate"]
    body = (f"Reminder {used + 1} of {MAX_REALERTS}: someone is still waiting at your vehicle {plate}. "
            f"Please reply within {REPLY_WINDOW_MIN} minutes in Nek Sathi.")
    v = await db.vehicles.find_one({"id": inc["vehicle_id"]})
    if v:
        # Same rule as the first alert: family always; the owner's own channels follow their settings.
        op = _prefs(await db.users.find_one({"id": v["owner_id"]}))
        for r in await _incident_recipients(v):
            if r["role"] == "owner" and not (op.get("whatsapp") and op.get("incident_alerts")):
                continue
            await notify_whatsapp(r["phone"], body, meta={"incident_id": incident_id, "role": r["role"], "kind": "realert"})
        try:
            push_to = await _call_callee_ids(v)
            if not (op.get("push") and op.get("incident_alerts")):
                push_to = [i for i in push_to if i != v["owner_id"]]
            if push_to:
                await send_push(recipients=push_to, data={
                    "title": f"Still waiting: {INCIDENT_TITLES.get(inc['type'], 'Vehicle alert')}",
                    "message": f"{plate} — tap to respond ({used + 1}/{MAX_REALERTS})",
                    "type": "incident", "incident_id": incident_id, "action_url": "/incidents",
                    **push_sound(v, v["owner_id"]),
                }, idempotency_key=f"realert-{incident_id}-{used + 1}")
        except Exception as _e:
            log.warning("push (re-alert) failed: %s", _e)
    fresh = await db.incidents.find_one({"id": incident_id})
    return _incident_public(fresh)


@router.post("/public/incident/{incident_id}/resolve")
@rate_limit("20/minute")
async def public_incident_resolve(request: Request, incident_id: str, payload: IncidentPublicResolveIn):
    """The person who scanned taps "Problem solved"."""
    inc = await db.incidents.find_one({"id": incident_id})
    if not inc:
        raise HTTPException(status_code=404, detail="Incident not found")
    _check_token(inc, payload.ft)
    if not inc.get("resolved"):
        now = now_utc()
        await db.incidents.update_one({"id": incident_id, "resolved": {"$ne": True}}, {
            "$set": {"status": "resolved", "resolved": True, "resolved_at": now, "resolved_by": "scanner"},
            "$push": {"events": {"kind": "resolved", "by": "scanner", "at": now}}})
        await _tell_family(inc, {"type": "incident_resolved", "title": f"Solved: {inc['number_plate']}",
                                 "message": "The person who scanned marked the alert as solved."},
                           key=f"resolved-{incident_id}")
    return _incident_public(await db.incidents.find_one({"id": incident_id}))


@router.post("/public/incident/{incident_id}/feedback")
@rate_limit("10/minute")
async def public_incident_feedback(request: Request, incident_id: str, payload: IncidentFeedbackIn):
    """Satisfied? Yes → 1 to 5 stars. No → what went wrong. One answer per alert (it can be changed)."""
    inc = await db.incidents.find_one({"id": incident_id})
    if not inc:
        raise HTTPException(status_code=404, detail="Incident not found")
    _check_token(inc, payload.ft)
    if not inc.get("resolved"):
        raise HTTPException(status_code=409, detail="You can rate us once the problem is solved.")
    if payload.satisfied and not payload.stars:
        raise HTTPException(status_code=422, detail="Please choose 1 to 5 stars.")
    comment = " ".join((payload.comment or "").split())[:500] or None
    created, resolved_at = _aware(inc["created_at"]), inc.get("resolved_at")
    took = int((_aware(resolved_at) - created).total_seconds() // 60) if resolved_at else None
    first = await db.scan_feedback.find_one({"incident_id": incident_id})
    now = now_utc()
    doc = {
        "incident_id": incident_id, "vehicle_id": inc["vehicle_id"], "number_plate": inc["number_plate"],
        "owner_id": inc.get("owner_id"), "type": inc["type"], "satisfied": payload.satisfied,
        "stars": payload.stars, "comment": comment, "scanner_phone": inc.get("scanner_phone"),
        "eta_minutes": inc.get("eta_minutes"), "solved_in_minutes": took, "resolved_by": inc.get("resolved_by"),
        "realerts_used": int(inc.get("realerts_used") or 0), "updated_at": now,
    }
    if first:
        await db.scan_feedback.update_one({"id": first["id"]}, {"$set": doc})
    else:
        await db.scan_feedback.insert_one({"id": new_id(), "created_at": now, "seen": False, **doc})
    await db.incidents.update_one({"id": incident_id}, {"$set": {"feedback_done": True}})
    if not first:
        try:
            admins = []
            async for a in db.users.find({"is_admin": True, "suspended": {"$ne": True}}):
                if (a.get("admin_role") or "super") == "super" or {"support", "safety"} & set(a.get("admin_perms") or []):
                    admins.append(a["id"])
            if admins:
                title = (f"New feedback: {payload.stars} out of 5 stars" if payload.satisfied
                         else "New feedback: not satisfied")
                await send_push(recipients=admins, data={"type": "scan_feedback", "title": title,
                                                         "message": f"Alert for {inc['number_plate']}",
                                                         "action_url": "/admin/feedback"},
                                idempotency_key=f"feedback-{incident_id}")
        except Exception as _e:
            log.warning("push (feedback) failed: %s", _e)
    return {"ok": True}
