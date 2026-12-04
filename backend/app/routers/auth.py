from __future__ import annotations

from datetime import timedelta, timezone
import re
import bcrypt
import random as _random
import secrets
from typing import List, Literal, Optional
from fastapi import APIRouter, Depends, File, HTTPException, Request, Response, UploadFile
from app.services import comms
from app.services.email import email_configured, send_email
from app.services.email import password_reset_otp_html
from app.config import log
from app.db import db
from app.ratelimit import rate_limit
from app.schemas import AccountDeleteIn, ChangePasswordIn, EmailOtpConfirmIn, EmailOtpRequestIn, ForgotPasswordIn, ForgotVerifyIn, LoginIn, OtpRequestIn, OtpVerifyIn, PhoneOtpConfirmIn, PhoneOtpRequestIn, ProfileUpdate, RegisterIn, ResetPasswordIn, TokenOut, UserOut
from app.security import canon_phone, create_access_token, current_session, current_user, hash_password, is_placeholder_email, to_user_out, verify_password
from app.services.phone_accounts import find_user_by_phone, merge_phone_duplicates
from app.services.otp import OTP_TTL_MIN, _consume_email_otp, _consume_phone_otp, _issue_email_otp, _issue_phone_otp, _norm_phone, _otp_live, _otp_provider_mock
from app.utils import clean, new_id, now_utc

from pydantic import BaseModel as _PydModel

router = APIRouter()


async def _assert_signup_available(email: str, phone_norm: str) -> None:
    """Refuse a signup that would duplicate an existing account on EITHER the
    email or the mobile number, with a field-specific message."""
    if await db.users.find_one({"email": email}):
        raise HTTPException(status_code=409, detail="This email is already registered. Please log in instead.")
    if phone_norm and await db.users.find_one({"phone_norm": phone_norm}):
        raise HTTPException(status_code=409, detail="This mobile number is already registered. Please log in instead.")


async def _consume_signup_phone_proof(phone_norm: str) -> bool:
    """If the user verified their number during sign-up (the Verify button), return
    True and consume the one-time proof so the account starts phone-verified."""
    if not phone_norm:
        return False
    verified = False
    rec = await db.signup_verified_phones.find_one({"phone": phone_norm})
    if rec:
        exp = rec.get("expires_at")
        if exp is not None and exp.tzinfo is None:
            exp = exp.replace(tzinfo=timezone.utc)
        verified = bool(exp and exp >= now_utc())
    await db.signup_verified_phones.delete_many({"phone": phone_norm})
    return verified


async def _start_session(user: dict) -> Optional[str]:
    """A new sign-in on this account: every earlier sign-in of it stops working
    (see "one sign-in at a time" in app/security.py). Returns the session id for
    the new token; None for an admin account, which is not held to the rule."""
    if user.get("is_admin"):
        return None
    sid = new_id()
    await db.users.update_one({"id": user["id"]}, {"$set": {"session_id": sid, "session_at": now_utc()}})
    user["session_id"] = sid
    return sid


@router.post("/auth/register", response_model=TokenOut)
@rate_limit("10/hour")
async def register(request: Request, payload: RegisterIn):
    email = payload.email.lower().strip()
    phone_norm = canon_phone(payload.phone)
    # Block duplicates on BOTH email and phone so one person can't end up with two
    # accounts (e.g. one made by email, another by the same mobile).
    await _assert_signup_available(email, phone_norm)
    # OTP is mandatory: the number must have been verified during sign-up
    # (the OTP step records a short-lived proof). No proof → no account.
    phone_verified = await _consume_signup_phone_proof(phone_norm)
    if not phone_verified:
        raise HTTPException(status_code=400, detail="Please verify your mobile number with the OTP before creating your account.")
    user_id = new_id()
    user_doc = {
        "id": user_id,
        "email": email,
        "name": payload.name.strip(),
        "phone": payload.phone.strip(),
        "phone_norm": phone_norm,
        "phone_verified": phone_verified,
        "email_verified": False,
        "password_hash": hash_password(payload.password),
        "is_admin": False,
        "suspended": False,
        "created_at": now_utc(),
        "source": "direct",        # direct online; becomes "referral" when a code is applied
    }
    await db.users.insert_one(dict(user_doc))
    from app.services import notify_rules
    await notify_rules.user_registered(user_doc)
    token = create_access_token(user_id, await _start_session(user_doc))
    return TokenOut(
        access_token=token,
        user=to_user_out(user_doc),
    )


@router.post("/auth/login", response_model=TokenOut)
@rate_limit("10/minute")
async def login(request: Request, payload: LoginIn):
    # Log in with either an email or a mobile number + password.
    ident = (payload.identifier or payload.email or "").strip()
    if not ident:
        raise HTTPException(status_code=422, detail="Enter your email or mobile number")
    if "@" in ident:
        user = await db.users.find_one({"email": ident.lower()})
    else:
        user = await db.users.find_one({"phone_norm": canon_phone(ident)})
    if not user or not verify_password(payload.password, user.get("password_hash") or ""):
        if user and user.get("is_admin"):
            await _log_admin_login(user, request, ok=False)
        raise HTTPException(status_code=401, detail="Incorrect email / mobile or password")
    if user.get("suspended"):
        raise HTTPException(status_code=403, detail="Account suspended")
    if user.get("is_admin"):
        if await admin_login_otp_on() and user.get("email"):
            # Second step for admins: a code sent to their email. The app shows
            # a code box and calls /auth/login/otp.
            ticket = await _start_admin_login_otp(user)
            raise HTTPException(status_code=403, detail={
                "code": "otp_required", "ticket": ticket, "sent_to": _mask_email(user["email"]),
                "message": "Enter the 6-digit code sent to your email."})
        await _log_admin_login(user, request, ok=True)
    # a sign-in here signs this account out everywhere else (not for admin accounts)
    token = create_access_token(user["id"], await _start_session(user))
    return TokenOut(
        access_token=token,
        user=to_user_out(user),
    )


# --------------------------------------------------------------------------- admin login safety
ADMIN_OTP_TICKET_MIN = 10


def _mask_email(e: str) -> str:
    name, _, dom = (e or "").partition("@")
    return (name[:1] + "***" + (name[-1:] if len(name) > 2 else "")) + "@" + dom


async def admin_login_otp_on() -> bool:
    s = await db.app_settings.find_one({"_id": "security"}) or {}
    return bool(s.get("admin_login_otp"))


async def _log_admin_login(user: dict, request, ok: bool, step: str = "password") -> None:
    """Login history for admin accounts (shown to the Super Admin)."""
    try:
        h = request.headers if request is not None else {}
        ip = (h.get("x-forwarded-for") or "").split(",")[0].strip() or (request.client.host if request is not None and request.client else None)
        await db.admin_logins.insert_one({
            "id": new_id(), "user_id": user["id"], "name": user.get("name"), "email": user.get("email"),
            "ok": bool(ok), "step": step, "ip": ip, "agent": (h.get("user-agent") or "")[:160], "created_at": now_utc()})
    except Exception:
        pass


async def _start_admin_login_otp(user: dict) -> str:
    import secrets as _sec
    from app.services.otp import _issue_email_otp
    await _issue_email_otp(user["email"])
    ticket = _sec.token_urlsafe(24)
    await db.login_tickets.insert_one({"ticket": ticket, "user_id": user["id"], "tries": 0,
                                       "expires_at": now_utc() + timedelta(minutes=ADMIN_OTP_TICKET_MIN)})
    return ticket


class LoginOtpIn(_PydModel):
    ticket: str
    code: str


@router.post("/auth/login/otp", response_model=TokenOut)
@rate_limit("10/minute")
async def login_otp(request: Request, payload: LoginOtpIn):
    """Second step of an admin login: the emailed code."""
    from app.services.otp import _consume_email_otp
    row = await db.login_tickets.find_one({"ticket": payload.ticket})
    exp = (row or {}).get("expires_at")
    if exp is not None and exp.tzinfo is None:
        exp = exp.replace(tzinfo=timezone.utc)
    if not row or not exp or exp <= now_utc() or int(row.get("tries") or 0) >= 5:
        raise HTTPException(status_code=401, detail="This code has expired. Sign in again.")
    user = await db.users.find_one({"id": row["user_id"]})
    if not user or user.get("suspended") or not user.get("is_admin"):
        raise HTTPException(status_code=401, detail="Sign in again.")
    if not await _consume_email_otp(user["email"], (payload.code or "").strip()):
        await db.login_tickets.update_one({"ticket": payload.ticket}, {"$inc": {"tries": 1}})
        await _log_admin_login(user, request, ok=False, step="otp")
        raise HTTPException(status_code=401, detail="The code is not correct.")
    await db.login_tickets.delete_many({"user_id": user["id"]})
    await _log_admin_login(user, request, ok=True, step="otp")
    return TokenOut(access_token=create_access_token(user["id"], await _start_session(user)), user=to_user_out(user))


@router.get("/auth/me", response_model=UserOut)
async def me(user: dict = Depends(current_user)):
    return to_user_out(user)


@router.post("/auth/refresh", response_model=TokenOut)
async def refresh(session: tuple = Depends(current_session)):
    """Sliding session: exchange a still-valid token for a fresh one. The app
    calls this on every launch, so a user who keeps opening the app within the
    token window is never silently logged out. The new token belongs to the same
    sign-in: it is not a new one, and signs nobody out."""
    user, sid = session
    token = create_access_token(user["id"], sid)
    return TokenOut(access_token=token, user=to_user_out(user))


@router.get("/auth/me/export")
async def export_my_data(user: dict = Depends(current_user)):
    async def _all(collection, filt):
        return [clean(row) async for row in collection.find(filt)]

    vehicles = await _all(db.vehicles, {"owner_id": user["id"]})
    tags = await _all(db.tags, {"owner_id": user["id"]})
    cards = await _all(db.cards, {"owner_id": user["id"]})
    vehicle_ids = [v["id"] for v in vehicles]
    contacts = await _all(db.contacts, {"vehicle_id": {"$in": vehicle_ids}}) if vehicle_ids else []
    alerts = await _all(db.alerts, {"vehicle_id": {"$in": vehicle_ids}}) if vehicle_ids else []
    tag_alerts = await _all(db.alerts, {"tag_id": {"$in": [t["id"] for t in tags]}}) if tags else []
    subscriptions = await _all(db.subscriptions, {"user_id": user["id"]})
    tickets = await _all(db.tickets, {"user_id": user["id"]})
    location_pings = await _all(db.locations, {"vehicle_id": {"$in": vehicle_ids}}) if vehicle_ids else []
    return {
        "generated_at": now_utc().isoformat(),
        "notice": "This bundle contains every document Nek Sathi holds about your account.",
        "user": clean(user),
        "vehicles": vehicles,
        "tags": tags,
        "cards": cards,
        "contacts": contacts,
        "alerts": alerts + tag_alerts,
        "subscriptions": subscriptions,
        "tickets": tickets,
        "location_pings": location_pings,
    }


@router.delete("/auth/me")
async def delete_my_account(payload: AccountDeleteIn, user: dict = Depends(current_user)):
    from passlib.hash import bcrypt as _bcrypt  # local import to avoid cost at boot
    stored = user.get("password_hash", "")
    try:
        if not _bcrypt.verify(payload.password, stored):
            raise HTTPException(status_code=401, detail="Password does not match")
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=401, detail="Password does not match")

    # The same clean-up is used when the Super Admin deletes an account for a
    # customer; it also keeps one small record with the contact details masked.
    from app.services.account import purge_account
    await purge_account(user)
    return {"deleted": True, "notice": "Account and all related data permanently removed."}


@router.post("/auth/me/consent")
async def record_consent(payload: dict, user: dict = Depends(current_user)):
    """DPDP notice-and-consent audit trail — persists the user's acceptance of
    the current privacy policy version so admins can prove consent."""
    version = str(payload.get("version") or "v1")
    channels = list(payload.get("channels") or [])
    await db.users.update_one(
        {"id": user["id"]},
        {"$set": {
            "consent": {
                "version": version,
                "channels": channels,
                "accepted_at": now_utc(),
            }
        }},
    )
    return {"ok": True, "version": version}


@router.put("/auth/me", response_model=UserOut)
async def update_me(payload: ProfileUpdate, user: dict = Depends(current_user)):
    update: dict = {}
    if payload.name is not None:
        update["name"] = payload.name.strip()
    # NOTE: email is intentionally NOT changed here — a new email must be
    # verified via /auth/email/verify/* before it is accepted.
    if payload.phone is not None:
        new_phone = payload.phone.strip()
        update["phone"] = new_phone
        new_norm = canon_phone(new_phone)
        # If the number actually changed, it must be re-verified before it is
        # trusted again (keeps phone_verified honest for cross-login).
        if new_norm != (user.get("phone_norm") or canon_phone(user.get("phone"))):
            update["phone_norm"] = new_norm
            update["phone_verified"] = False
    if payload.notify_prefs is not None:
        update["notify_prefs"] = payload.notify_prefs.model_dump()
    if payload.avatar_base64 is not None:
        update["avatar_base64"] = payload.avatar_base64 or None
    if payload.lang is not None:
        update["lang"] = "hi" if payload.lang == "hi" else "en"
    if update:
        await db.users.update_one({"id": user["id"]}, {"$set": update})
        user.update(update)
    return to_user_out(user)


@router.post("/auth/change-password")
async def change_password(payload: ChangePasswordIn, user: dict = Depends(current_user)):
    row = await db.users.find_one({"id": user["id"]})
    if not row or not verify_password(payload.old_password, row.get("password_hash") or ""):
        raise HTTPException(status_code=400, detail="Old password is incorrect")
    if row.get("is_admin"):
        if len(payload.new_password) < 8:
            raise HTTPException(status_code=400, detail="An admin password must have at least 8 characters.")
        if payload.new_password == payload.old_password:
            raise HTTPException(status_code=400, detail="Choose a new password, different from the old one.")
    await db.users.update_one(
        {"id": user["id"]},
        {"$set": {"password_hash": hash_password(payload.new_password), "must_change_password": False,
                  "password_changed_at": now_utc()}},
    )
    return {"ok": True}


FORGOT_CODE_TTL_MIN = 5       # how long the reset code is valid


FORGOT_TICKET_TTL_MIN = 10    # how long the post-verify reset ticket is valid


FORGOT_MAX_ATTEMPTS = 5

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _reset_key(payload) -> tuple:
    """What the person typed on "Reset password": ("email", address) or
    ("phone", canonical number)."""
    raw = (payload.identifier or payload.email or "").strip()
    if "@" in raw:
        email = raw.lower()
        if not _EMAIL_RE.match(email):
            raise HTTPException(status_code=400, detail="Enter a valid email address.")
        return "email", email
    if not _valid_in_phone(raw):
        raise HTTPException(status_code=400, detail="Enter your email address or your 10-digit mobile number.")
    return "phone", _norm_phone(raw)


@router.post("/auth/forgot-password")
@rate_limit("5/hour")
async def forgot_password(request: Request, payload: ForgotPasswordIn):
    """Step 1: send a 6-digit reset CODE (valid 5 min).

    The person gives the email or the mobile number of the account. The code
    goes to what they typed and also to the other one when the account has it
    (a real email, a verified mobile number), so it reaches them either way.

    DEMO mode (no email server, no SMS gateway) returns the code in ``dev_code``
    so it shows on screen; when a real channel is set up ``dev_code`` is null,
    also when the sending failed. The reply is the same whether or not the
    account exists (anti-enumeration).
    """
    kind, key = _reset_key(payload)
    reply = {"ok": True, "email": key, "sent_to": kind, "dev_code": None,
             "expires_in_minutes": FORGOT_CODE_TTL_MIN, "email_sent": False}
    if kind == "email":
        user = await db.users.find_one({"email": key})
    else:   # the same match as the OTP login: a verified number first
        user = await db.users.find_one({"phone_norm": key, "phone_verified": True}) or await db.users.find_one({"phone_norm": key})
    if not user:
        return reply

    email_to = None if is_placeholder_email(user.get("email")) else (user.get("email") or None)
    if kind == "phone":
        phone_to = key
    else:
        phone_to = (user.get("phone_norm") or None) if user.get("phone_verified") else None

    # One active reset per account: clear any older unused ones.
    await db.password_resets.delete_many({"user_id": user["id"], "used": False})
    await db.password_resets.delete_many({"email": key, "used": False})

    code = f"{secrets.randbelow(1000000):06d}"
    ticket = secrets.token_urlsafe(24)  # handed out only AFTER the code is verified
    await db.password_resets.insert_one({
        "id": new_id(),
        "user_id": user["id"],
        "key": key,                 # what was typed; the verify step finds the row by it
        "email": key,               # the same, under the name older rows used
        "phone": phone_to,          # where the SMS / WhatsApp code went (None = email only)
        "code": code,
        "code_expires_at": now_utc() + timedelta(minutes=FORGOT_CODE_TTL_MIN),
        "attempts": 0,
        "verified": False,
        "token": ticket,
        "used": False,
        "expires_at": now_utc() + timedelta(minutes=FORGOT_CODE_TTL_MIN + FORGOT_TICKET_TTL_MIN),  # TTL cleanup
        "created_at": now_utc(),
    })
    log.info("Password reset code requested for %s", key)

    email_sent = False
    if email_to:
        try:
            message_id = await send_email(
                to=email_to,
                subject="Your Nek Sathi password reset code",
                html=password_reset_otp_html(code, expires_minutes=FORGOT_CODE_TTL_MIN),
            )
            email_sent = message_id is not None
        except Exception as _e:  # pragma: no cover
            log.warning("password reset email send crashed: %s", _e)
    sms = None
    if phone_to:
        try:
            sms = await _issue_phone_otp(phone_to, code=code)
        except Exception as _e:
            log.warning("password reset SMS send failed: %s", _e)

    # On screen only when nothing real is set up for this account's channels.
    email_demo = not email_to or not email_configured()
    phone_demo = not phone_to or (sms is not None and not sms["live"])
    live_sent = email_sent or bool(sms and sms["live"])
    reply["dev_code"] = code if (email_demo and phone_demo and not live_sent) else None
    reply["email_sent"] = email_sent
    return reply


@router.post("/auth/forgot-password/verify")
@rate_limit("10/hour")
async def forgot_password_verify(request: Request, payload: ForgotVerifyIn):
    """Step 2: check the code (the value and the 5-min window).

    On success returns a one-time ``reset_ticket`` that the new-password step
    uses in /auth/reset-password. The code itself is single-use.
    """
    _, key = _reset_key(payload)
    row = await db.password_resets.find_one({"$or": [{"key": key}, {"email": key}], "used": False, "verified": False})
    if not row:
        raise HTTPException(status_code=400, detail="Invalid or expired code")
    if row.get("attempts", 0) >= FORGOT_MAX_ATTEMPTS:
        await db.password_resets.delete_one({"id": row["id"]})
        raise HTTPException(status_code=429, detail="Too many attempts. Ask for a new code.")
    code_exp = row["code_expires_at"]
    if code_exp.tzinfo is None:
        code_exp = code_exp.replace(tzinfo=timezone.utc)
    if code_exp < now_utc():
        raise HTTPException(status_code=400, detail="Code expired. Ask for a new code.")
    code = (payload.code or "").strip()
    ok = code == row.get("code")
    if not ok and row.get("phone"):
        # An SMS gateway that makes its own code (MSG91) checks it on its side.
        ok = await _consume_phone_otp(row["phone"], code)
    if not ok:
        await db.password_resets.update_one({"id": row["id"]}, {"$inc": {"attempts": 1}})
        raise HTTPException(status_code=400, detail="Incorrect code")
    if row.get("phone"):
        await db.phone_verify_otps.delete_many({"phone": row["phone"]})
    # Verified: issue the reset ticket (valid 10 min).
    ticket_exp = now_utc() + timedelta(minutes=FORGOT_TICKET_TTL_MIN)
    await db.password_resets.update_one(
        {"id": row["id"]},
        {"$set": {"verified": True, "verified_at": now_utc(), "ticket_expires_at": ticket_exp, "expires_at": ticket_exp}},
    )
    return {"ok": True, "reset_ticket": row["token"], "expires_in_minutes": FORGOT_TICKET_TTL_MIN}


@router.post("/auth/reset-password")
@rate_limit("10/hour")
async def reset_password(request: Request, payload: ResetPasswordIn):
    """Step 3 — set the new password using the verified one-time reset ticket."""
    row = await db.password_resets.find_one({"token": payload.token, "verified": True, "used": False})
    if not row:
        raise HTTPException(status_code=400, detail="Invalid or expired reset session")
    ticket_exp = row.get("ticket_expires_at") or row.get("expires_at")
    if ticket_exp.tzinfo is None:
        ticket_exp = ticket_exp.replace(tzinfo=timezone.utc)
    if ticket_exp < now_utc():
        raise HTTPException(status_code=400, detail="Reset session expired — start again")
    await db.users.update_one(
        {"id": row["user_id"]},
        {"$set": {"password_hash": hash_password(payload.new_password)}},
    )
    await db.password_resets.update_one({"id": row["id"]}, {"$set": {"used": True, "used_at": now_utc()}})
    return {"ok": True}


def _valid_in_phone(raw: str) -> bool:
    """A valid Indian mobile: exactly 10 digits (optionally with +91 / 91 / 0
    prefix). Rejects anything shorter or longer so junk numbers can't register."""
    d = "".join(ch for ch in (raw or "") if ch.isdigit())
    if len(d) == 10:
        return d[0] in "6789"
    if len(d) == 11 and d.startswith("0"):
        return d[1] in "6789"
    if len(d) == 12 and d.startswith("91"):
        return d[2] in "6789"
    return False


@router.post("/auth/signup/otp/request")
@rate_limit("5/minute")
async def signup_otp_request(request: Request, payload: OtpRequestIn):
    """Send a verification OTP while CREATING an account (the Verify button next to
    the phone field). Refuses straight away if the number already has an account,
    so the user is told before wasting an OTP."""
    if not _valid_in_phone(payload.phone):
        raise HTTPException(status_code=400, detail="Enter a valid 10-digit mobile number.")
    norm = canon_phone(payload.phone)
    if await db.users.find_one({"phone_norm": norm}):
        raise HTTPException(status_code=409, detail="This mobile number is already registered. Please log in instead.")
    res = await _issue_phone_otp(norm)
    return {"ok": True, "channel": res["channel"], "dev_code": res["dev_code"], "live": res["live"]}


@router.post("/auth/signup/otp/verify")
@rate_limit("10/minute")
async def signup_otp_verify(request: Request, payload: OtpVerifyIn):
    """Verify the sign-up OTP. On success we DON'T create/log in anyone — we just
    record a short-lived proof that this number is owned, which /auth/register
    consumes to mark the new account phone-verified."""
    if not _valid_in_phone(payload.phone):
        raise HTTPException(status_code=400, detail="Enter a valid 10-digit mobile number.")
    norm = canon_phone(payload.phone)
    if await db.users.find_one({"phone_norm": norm}):
        raise HTTPException(status_code=409, detail="This mobile number is already registered. Please log in instead.")
    if not await _consume_phone_otp(norm, payload.code.strip()):
        raise HTTPException(status_code=400, detail="Invalid or expired code")
    await db.signup_verified_phones.update_one(
        {"phone": norm},
        {"$set": {"phone": norm, "expires_at": now_utc() + timedelta(minutes=20), "created_at": now_utc()}},
        upsert=True)
    return {"verified": True}


@router.post("/auth/otp/request")
@rate_limit("5/minute")
async def otp_request(request: Request, payload: OtpRequestIn):
    if not _valid_in_phone(payload.phone):
        raise HTTPException(status_code=400, detail="Enter a valid 10-digit mobile number.")
    phone = _norm_phone(payload.phone)
    demo = await _otp_provider_mock()   # admin Demo toggle forces on-screen codes
    # WhatsApp OTP: we generate + store the code locally and deliver it over
    # WhatsApp via an approved template; verification is done locally.
    if not demo and comms.whatsapp_otp_live():
        code = f"{_random.randint(0, 999999):06d}"
        await db.otp_codes.update_one(
            {"phone": phone},
            {"$set": {"phone": phone, "code": code, "expires_at": now_utc() + timedelta(minutes=OTP_TTL_MIN), "created_at": now_utc()}},
            upsert=True,
        )
        try:  # pragma: no cover - live path
            await comms.send_whatsapp_otp(phone, code)
            return {"ok": True, "channel": "whatsapp", "dev_code": None, "live": True}
        except Exception as e:
            await db.otp_codes.delete_one({"phone": phone})
            raise HTTPException(status_code=400, detail=f"Could not send WhatsApp OTP: {e}")
    if not demo and _otp_live():
        try:  # pragma: no cover - live path
            await comms.send_otp(phone)
            return {"ok": True, "channel": "sms", "dev_code": None, "live": True}
        except Exception as e:
            raise HTTPException(status_code=400, detail=f"Could not send OTP: {e}")
    # alots.in SMS OTP: generate + store the code locally, deliver it as a DLT SMS
    # and verify locally (the verify endpoint's local path handles it).
    if not demo and comms.alots_live():
        code = f"{_random.randint(0, 999999):06d}"
        await db.otp_codes.update_one(
            {"phone": phone},
            {"$set": {"phone": phone, "code": code, "expires_at": now_utc() + timedelta(minutes=OTP_TTL_MIN), "created_at": now_utc()}},
            upsert=True,
        )
        try:  # pragma: no cover - live path
            await comms.send_otp_sms_alots(phone, code)
            return {"ok": True, "channel": "sms", "dev_code": None, "live": True}
        except Exception as e:
            await db.otp_codes.delete_one({"phone": phone})
            raise HTTPException(status_code=400, detail=f"Could not send OTP: {e}")
    # DEV / MOCK fallback
    code = f"{_random.randint(0, 999999):06d}"
    await db.otp_codes.update_one(
        {"phone": phone},
        {"$set": {"phone": phone, "code": code, "expires_at": now_utc() + timedelta(minutes=OTP_TTL_MIN), "created_at": now_utc()}},
        upsert=True,
    )
    log.info("[OTP MOCK] %s -> %s", phone, code)
    return {"ok": True, "channel": "mock", "dev_code": code, "live": False}


@router.post("/auth/otp/verify", response_model=TokenOut)
@rate_limit("10/minute")
async def otp_verify(request: Request, payload: OtpVerifyIn):
    if not _valid_in_phone(payload.phone):
        raise HTTPException(status_code=400, detail="Enter a valid 10-digit mobile number.")
    phone = _norm_phone(payload.phone)
    demo = await _otp_provider_mock()
    ok = False
    # Verify against the channel that ISSUED the code. WhatsApp OTP is
    # self-generated + stored locally, so it must be verified locally even when
    # MSG91 SMS-OTP (otp_live) is also configured. Only SMS-OTP uses MSG91 verify.
    if not demo and comms.whatsapp_otp_live():
        row = await db.otp_codes.find_one({"phone": phone})
        if row:
            exp = row["expires_at"]
            if exp.tzinfo is None:
                exp = exp.replace(tzinfo=timezone.utc)
            ok = row.get("code") == payload.code and exp >= now_utc()
    elif not demo and _otp_live():
        try:  # pragma: no cover - live path
            ok = await comms.verify_otp(phone, payload.code)
        except Exception as e:
            raise HTTPException(status_code=400, detail=f"OTP verify failed: {e}")
    else:
        row = await db.otp_codes.find_one({"phone": phone})
        if row:
            exp = row["expires_at"]
            if exp.tzinfo is None:
                exp = exp.replace(tzinfo=timezone.utc)
            ok = row.get("code") == payload.code and exp >= now_utc()
    if not ok:
        raise HTTPException(status_code=400, detail="Invalid or expired code")
    await db.otp_codes.delete_many({"phone": phone})
    # Match by canonical phone key so a returning user (whether they first signed
    # up by email+phone or earlier by OTP) lands on their SAME account with all
    # their past data — no duplicate empty account. Fall back to legacy raw-phone
    # match for any pre-migration doc that still lacks phone_norm.
    user = await find_user_by_phone(phone, db)      # whatever spelling the number was saved in
    is_new = user is None
    if not user:
        # Store the number in +91XXXXXXXXXX form; keep phone_norm (digits) as the
        # match key. Give a synthetic phone-based email (same shape as the vendor
        # activation path) so every user doc has an email — the admin console and
        # any email-keyed lookup stay consistent. The user can add a real email
        # later on the Profile page.
        digits = "".join(ch for ch in phone if ch.isdigit())
        last10 = digits[-10:] if len(digits) >= 10 else digits
        user = {
            "id": new_id(),
            "email": f"{last10}@phone.neksathi.app",
            "name": "Nek Sathi User",
            "phone": "+91" + last10, "phone_norm": phone, "phone_verified": True,
            "password_hash": "", "is_admin": False,
            "suspended": False, "auth": "otp", "created_at": now_utc(), "source": "direct",
        }
        await db.users.insert_one(dict(user))
        from app.services import notify_rules
        await notify_rules.user_registered(user)
    elif not user.get("phone_verified") or not user.get("phone_norm"):
        # Receiving the OTP on this number proves ownership -> mark verified.
        await db.users.update_one({"id": user["id"]}, {"$set": {"phone_norm": phone, "phone_verified": True}})
        user["phone_norm"] = phone
        user["phone_verified"] = True
    if user.get("suspended"):
        raise HTTPException(status_code=403, detail="Account suspended")
    if not is_new:
        # A second phone-only account of this number (made by an older
        # distributor sale): its stickers and plans come to this account.
        try:
            await merge_phone_duplicates(user, db)
        except Exception as _e:
            log.warning("merging duplicate phone accounts failed: %s", _e)
    # signing in with the OTP here signs this account out on any other phone
    token = create_access_token(user["id"], await _start_session(user))
    return TokenOut(access_token=token, user=to_user_out(user), is_new=is_new)


@router.post("/auth/phone/verify/request")
@rate_limit("5/minute")
async def phone_verify_request(request: Request, payload: PhoneOtpRequestIn, user: dict = Depends(current_user)):
    raw = (payload.phone or user.get("phone") or "").strip()
    norm = canon_phone(raw)
    if len(norm) < 10:
        raise HTTPException(status_code=400, detail="Enter a valid mobile number")
    # A number can be verified on only ONE account (prevents the dup-account /
    # cross-login confusion this whole feature is meant to kill).
    other = await db.users.find_one({"phone_norm": norm, "phone_verified": True, "id": {"$ne": user["id"]}})
    if other:
        raise HTTPException(status_code=409, detail="This mobile number is already verified on another account")
    res = await _issue_phone_otp(norm)
    await db.users.update_one({"id": user["id"]}, {"$set": {"phone_pending": raw, "phone_pending_norm": norm}})
    return {"ok": True, "channel": res["channel"], "dev_code": res["dev_code"], "live": res["live"]}


@router.post("/auth/phone/verify/confirm", response_model=UserOut)
@rate_limit("10/minute")
async def phone_verify_confirm(request: Request, payload: PhoneOtpConfirmIn, user: dict = Depends(current_user)):
    row = await db.users.find_one({"id": user["id"]})
    raw = (payload.phone or (row or {}).get("phone_pending") or (row or {}).get("phone") or "").strip()
    norm = canon_phone(raw)
    if not await _consume_phone_otp(norm, payload.code.strip()):
        raise HTTPException(status_code=400, detail="Invalid or expired code")
    other = await db.users.find_one({"phone_norm": norm, "phone_verified": True, "id": {"$ne": user["id"]}})
    if other:
        raise HTTPException(status_code=409, detail="This mobile number is already verified on another account")
    await db.users.update_one(
        {"id": user["id"]},
        {"$set": {"phone": raw, "phone_norm": norm, "phone_verified": True},
         "$unset": {"phone_pending": "", "phone_pending_norm": ""}},
    )
    fresh = await db.users.find_one({"id": user["id"]})
    return to_user_out(fresh)


@router.post("/auth/email/verify/request")
@rate_limit("5/minute")
async def email_verify_request(request: Request, payload: EmailOtpRequestIn, user: dict = Depends(current_user)):
    new_email = payload.email.lower().strip()
    # must not already belong to another account
    taken = await db.users.find_one({"email": new_email, "id": {"$ne": user["id"]}})
    if taken:
        raise HTTPException(status_code=409, detail="That email is already in use")
    res = await _issue_email_otp(new_email)
    await db.users.update_one({"id": user["id"]}, {"$set": {"email_pending": new_email}})
    return {"ok": True, "dev_code": res["dev_code"], "email_sent": res["email_sent"]}


@router.post("/auth/email/verify/confirm", response_model=UserOut)
@rate_limit("10/minute")
async def email_verify_confirm(request: Request, payload: EmailOtpConfirmIn, user: dict = Depends(current_user)):
    new_email = payload.email.lower().strip()
    if not await _consume_email_otp(new_email, payload.code.strip()):
        raise HTTPException(status_code=400, detail="Invalid or expired code")
    taken = await db.users.find_one({"email": new_email, "id": {"$ne": user["id"]}})
    if taken:
        raise HTTPException(status_code=409, detail="That email is already in use")
    await db.users.update_one(
        {"id": user["id"]},
        {"$set": {"email": new_email, "email_verified": True}, "$unset": {"email_pending": ""}},
    )
    fresh = await db.users.find_one({"id": user["id"]})
    return to_user_out(fresh)
