"""Security and activity (Super Admin): the activity log, admin login history,
warnings about weak set-ups, and the switch for an OTP at admin login."""
from __future__ import annotations

import os
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app.config import ACCESS_TOKEN_EXPIRE_MINUTES
from app.db import db
from app.security import require_super_admin, verify_password
from app.utils import now_utc, safe_regex

router = APIRouter()


@router.get("/admin/audit")
async def activity_log(q: Optional[str] = None, actor_id: Optional[str] = None, skip: int = 0, limit: int = 50,
                       _: dict = Depends(require_super_admin)):
    """Who did what in the admin panel, newest first."""
    filt: dict = {}
    if actor_id:
        filt["actor_id"] = actor_id
    if q:
        rx = {"$regex": safe_regex(q), "$options": "i"}
        filt["$or"] = [{"action": rx}, {"actor_name": rx}, {"target_name": rx}, {"target_id": rx}]
    total = await db.admin_audit.count_documents(filt)
    items = []
    async for a in db.admin_audit.find(filt, {"_id": 0}).sort("created_at", -1).skip(max(0, skip)).limit(max(1, min(limit, 200))):
        items.append(a)
    actors = []
    async for u in db.users.find({"is_admin": True}, {"id": 1, "name": 1}):
        actors.append({"id": u["id"], "name": u.get("name")})
    return {"total": total, "items": items, "actors": actors}


@router.get("/admin/security/logins")
async def login_history(limit: int = 100, _: dict = Depends(require_super_admin)):
    items = []
    async for r in db.admin_logins.find({}, {"_id": 0}).sort("created_at", -1).limit(max(1, min(limit, 300))):
        items.append(r)
    return {"count": len(items), "items": items}


async def _warnings() -> list:
    out = []
    waiting = [u.get("name") or u.get("email") async for u in db.users.find({"is_admin": True, "must_change_password": True, "suspended": {"$ne": True}})]
    if waiting:
        out.append({"level": "danger", "code": "password",
                    "text": f"{len(waiting)} admin account(s) still use a password set by someone else: {', '.join(waiting[:5])}. "
                            "They are asked to set their own at the next login."})
    demo_email = os.environ.get("DEMO_EMAIL", "demo@neksathi.app")
    demo = await db.users.find_one({"email": demo_email})
    if demo and not demo.get("suspended") and verify_password(os.environ.get("DEMO_PASSWORD", "demo1234"), demo.get("password_hash") or ""):
        out.append({"level": "warn", "code": "demo", "user_id": demo["id"],
                    "text": f"The demo account ({demo_email}) can sign in with a simple, known password. Switch it off if you do not need it."})
    s = await db.app_settings.find_one({"_id": "security"}) or {}
    if not s.get("admin_login_otp"):
        out.append({"level": "warn", "code": "otp", "text": "OTP at admin login is OFF. With it ON, a stolen password alone cannot open the admin panel."})
    if ACCESS_TOKEN_EXPIRE_MINUTES > 60 * 24 * 30:
        out.append({"level": "info", "code": "session",
                    "text": f"A login stays valid for {ACCESS_TOKEN_EXPIRE_MINUTES // 1440} days. A shorter time is safer for admin accounts."})
    return out


@router.get("/admin/security/overview")
async def security_overview(admin: dict = Depends(require_super_admin)):
    s = await db.app_settings.find_one({"_id": "security"}) or {}
    since = now_utc().replace(hour=0, minute=0, second=0, microsecond=0)
    return {"warnings": await _warnings(), "login_otp": bool(s.get("admin_login_otp")),
            "my_email": admin.get("email"),
            "failed_logins_today": await db.admin_logins.count_documents({"ok": False, "created_at": {"$gte": since}})}


class OtpCodeIn(BaseModel):
    code: str


@router.post("/admin/security/login-otp/start")
async def login_otp_start(admin: dict = Depends(require_super_admin)):
    """Before switching the OTP on, prove that the email really arrives: a
    test code is sent to the Super Admin's own email."""
    from app.services.otp import _issue_email_otp
    if not admin.get("email"):
        raise HTTPException(400, "Your account has no email address.")
    res = await _issue_email_otp(admin["email"])
    if not res.get("email_sent"):
        # No email service on the server: the code would only show on screen,
        # which protects nothing, and could lock everybody out.
        raise HTTPException(400, "Email sending is not set up on the server, so the OTP cannot be switched on yet. Set up SMTP first.")
    return {"ok": True, "sent_to": admin["email"]}


@router.post("/admin/security/login-otp/enable")
async def login_otp_enable(body: OtpCodeIn, admin: dict = Depends(require_super_admin)):
    from app.services.otp import _consume_email_otp
    if not await _consume_email_otp(admin["email"], (body.code or "").strip()):
        raise HTTPException(400, "The code is not correct or has expired.")
    await db.app_settings.update_one({"_id": "security"}, {"$set": {
        "admin_login_otp": True, "updated_at": now_utc(), "updated_by": admin["id"]}}, upsert=True)
    return {"ok": True, "login_otp": True}


@router.post("/admin/security/login-otp/disable")
async def login_otp_disable(admin: dict = Depends(require_super_admin)):
    await db.app_settings.update_one({"_id": "security"}, {"$set": {
        "admin_login_otp": False, "updated_at": now_utc(), "updated_by": admin["id"]}}, upsert=True)
    return {"ok": True, "login_otp": False}
