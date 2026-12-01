"""Share an intruder capture with the customer on WhatsApp (Part D).

When a customer contacts support after a theft, the Super Admin verifies them
and sends the capture details. The photo is never sent as an open file: the
message carries a private link that shows the photo, time and map, stops
working after 72 hours and can be revoked.
"""
from __future__ import annotations

import secrets
from datetime import timedelta, timezone
from typing import Literal, Optional
from urllib.parse import quote
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.db import db
from app.security import require_admin, require_super_admin
from app.services import comms
from app.utils import new_id, now_utc

router = APIRouter()

SHARE_HOURS = 72
MAX_SHARES = 5
IST = ZoneInfo("Asia/Kolkata")
HOW = {"phone_call": "Phone call", "id_checked": "ID checked", "other": "Other"}


def _aware(dt):
    if dt is not None and getattr(dt, "tzinfo", None) is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def mask_number(n: Optional[str]) -> str:
    """Only the last 4 digits are visible in lists and logs."""
    d = "".join(ch for ch in (n or "") if ch.isdigit())[-10:]
    return ("•" * max(0, len(d) - 4) + d[-4:]) if d else "—"


def clean_number(n: Optional[str]) -> str:
    """A 10-digit Indian mobile number, or "" when it is not valid."""
    d = "".join(ch for ch in (n or "") if ch.isdigit())
    if len(d) == 12 and d.startswith("91"):
        d = d[2:]
    elif len(d) == 11 and d.startswith("0"):
        d = d[1:]
    return d if len(d) == 10 and d[0] in "6789" else ""


def _when(dt) -> str:
    if not dt:
        return ""
    t = _aware(dt).astimezone(IST)
    return f"{t.day} {t.strftime('%b %Y')}, {t.strftime('%I:%M %p').lstrip('0').lower()}"


def _web_base() -> str:
    import os
    return (os.environ.get("FRONTEND_URL") or os.environ.get("PUBLIC_WEB_URL") or os.environ.get("PUBLIC_APP_URL") or "").rstrip("/")


def build_message(ev: dict, link: Optional[str]) -> str:
    """The WhatsApp text. A line is left out when the capture has no photo or
    no location."""
    n = int(ev.get("attempt_count") or 0)
    lines = ["Nek Sathi theft-protection alert",
             f"Device: {ev.get('device_name') or 'your phone'}",
             f"Failed unlock attempts: {n}",
             f"Date and time: {_when(ev.get('created_at'))}"]
    if ev.get("latitude") is not None and ev.get("longitude") is not None:
        lines.append(f"Location: https://maps.google.com/?q={ev['latitude']},{ev['longitude']}")
    if ev.get("photo_base64") and link:
        lines.append(f"Photo (private link, works for {SHARE_HOURS} hours): {link}")
    return "\n".join(lines)


def _share_out(s: dict) -> dict:
    exp = _aware(s.get("expires_at"))
    return {"id": s["id"], "event_id": s["event_id"], "to_masked": mask_number(s.get("to_number")),
            "how_verified": HOW.get(s.get("how_verified"), s.get("how_verified")), "note": s.get("note"),
            "result": s.get("result"), "admin_name": s.get("admin_name"),
            "created_at": _aware(s.get("created_at")), "expires_at": exp,
            "revoked": bool(s.get("revoked")),
            "active": not s.get("revoked") and bool(exp) and exp > now_utc()}


class ShareIn(BaseModel):
    verified: bool = False                 # "I have verified that this person is the owner"
    how_verified: Literal["phone_call", "id_checked", "other"] = "phone_call"
    note: Optional[str] = Field(default=None, max_length=300)
    number: str = Field(min_length=10, max_length=16)


async def _event(event_id: str) -> dict:
    ev = await db.intruder_events.find_one({"id": event_id})
    if not ev:
        raise HTTPException(404, "Capture not found")
    return ev


@router.get("/admin/intruder-events/{event_id}/share-preview")
async def share_preview(event_id: str, _: dict = Depends(require_admin)):
    """The message the customer will get, and how it will be sent."""
    ev = await _event(event_id)
    owner = await db.users.find_one({"id": ev.get("user_id")}) or {}
    used = await db.intruder_shares.count_documents({"event_id": event_id})
    return {"message": build_message(ev, "(private link added when you send)"),
            "owner_name": owner.get("name"), "owner_number": clean_number(owner.get("phone")),
            "whatsapp_live": comms.whatsapp_live(), "shares_used": used, "shares_left": max(0, MAX_SHARES - used),
            "has_photo": bool(ev.get("photo_base64")), "has_location": ev.get("latitude") is not None}


@router.post("/admin/intruder-events/{event_id}/share")
async def share_capture(event_id: str, body: ShareIn, admin: dict = Depends(require_super_admin)):
    ev = await _event(event_id)
    if not body.verified:
        raise HTTPException(400, "Tick the box to confirm you have verified that this person is the owner.")
    number = clean_number(body.number)
    if not number:
        raise HTTPException(400, "Enter a valid 10-digit WhatsApp number.")
    if await db.intruder_shares.count_documents({"event_id": event_id}) >= MAX_SHARES:
        raise HTTPException(400, f"This capture has already been shared {MAX_SHARES} times.")
    token = secrets.token_hex(20)
    link = f"{_web_base()}/intruder/{token}"
    text = build_message(ev, link)
    live = comms.whatsapp_live()
    wa_url = None
    if live:
        res = await comms.send_whatsapp("91" + number, text)
        result = "sent" if res.get("status") == "sent" else "failed"
    else:
        # The WhatsApp provider is not live: the admin's own WhatsApp opens with
        # the message ready to send, so the feature works today.
        result = "opened"
        wa_url = f"https://wa.me/91{number}?text={quote(text)}"
    share = {"id": new_id(), "event_id": event_id, "owner_id": ev.get("user_id"), "token": token,
             "to_number": number, "how_verified": body.how_verified, "note": (body.note or "").strip() or None,
             "result": result, "admin_id": admin.get("id"), "admin_name": admin.get("name"),
             "created_at": now_utc(), "expires_at": now_utc() + timedelta(hours=SHARE_HOURS), "revoked": False}
    await db.intruder_shares.insert_one(dict(share))
    return {"result": result, "wa_url": wa_url, "message": text, "share": _share_out(share)}


@router.get("/admin/intruder-shares")
async def share_log(event_id: Optional[str] = None, limit: int = 200, _: dict = Depends(require_admin)):
    """Every share: capture, admin, number (masked), how verified, time, result."""
    q = {"event_id": event_id} if event_id else {}
    items = []
    async for s in db.intruder_shares.find(q).sort("created_at", -1).limit(max(1, min(limit, 500))):
        items.append(_share_out(s))
    return {"count": len(items), "items": items}


@router.post("/admin/intruder-shares/{share_id}/revoke")
async def share_revoke(share_id: str, admin: dict = Depends(require_super_admin)):
    """Switch a private link off before its 72 hours are over."""
    r = await db.intruder_shares.update_one({"id": share_id}, {"$set": {
        "revoked": True, "revoked_at": now_utc(), "revoked_by": admin.get("id")}})
    if r.matched_count == 0:
        raise HTTPException(404, "Share not found")
    return {"ok": True}


async def event_for_share_token(token: str) -> Optional[dict]:
    """The capture a private share link points to, or None when the link is
    unknown, revoked or older than 72 hours."""
    s = await db.intruder_shares.find_one({"token": token})
    if not s or s.get("revoked"):
        return None
    exp = _aware(s.get("expires_at"))
    if not exp or exp <= now_utc():
        return None
    return await db.intruder_events.find_one({"id": s["event_id"]})
