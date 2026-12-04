from __future__ import annotations

from datetime import timedelta
import os
import bcrypt
import jwt
from typing import List, Optional
from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from app.config import ACCESS_TOKEN_EXPIRE_MINUTES, JWT_ALGORITHM, JWT_SECRET
from app.db import db
from app.schemas import NotifyPrefs, UserOut
from app.utils import clean, now_utc

bearer = HTTPBearer(auto_error=False)

# ---- one sign-in at a time ---------------------------------------------------
# A customer or distributor account is signed in on one phone (or browser) at a
# time. Every sign-in gets a new session id: it is kept on the account and put in
# the token. A token whose id is no longer the account's is refused, so signing
# in on a second phone signs the first one out. Admin accounts are not held to
# this (the panel on a computer and the app on a phone are used together).
# SINGLE_LOGIN=0 in backend/.env switches the rule off without a new build.
SINGLE_LOGIN = os.environ.get("SINGLE_LOGIN", "1").strip().lower() not in ("0", "false", "no", "off")
SESSION_REPLACED_CODE = "signed_in_elsewhere"
SESSION_REPLACED_TEXT = "This account was signed in on another phone, so it was signed out here. Sign in again to use it on this phone."


class SessionReplaced(HTTPException):
    """401 for a token of an earlier sign-in. It is an HTTPException, so code that
    treats "not signed in" as a guest keeps working; the app is told the reason
    with `code` next to `detail` (see the handler in app/__init__.py)."""
    def __init__(self):
        super().__init__(status_code=401, detail=SESSION_REPLACED_TEXT)


def one_login_only(user: dict) -> bool:
    return SINGLE_LOGIN and not (user or {}).get("is_admin")



def hash_password(pw: str) -> str:
    return bcrypt.hashpw(pw.encode("utf-8"), bcrypt.gensalt(rounds=12)).decode("utf-8")


def verify_password(pw: str, hashed: str) -> bool:
    # An account created by OTP has no password: that is simply "wrong password",
    # never a server error.
    try:
        return bool(hashed) and bcrypt.checkpw(pw.encode("utf-8"), hashed.encode("utf-8"))
    except Exception:
        return False


def is_placeholder_email(e: Optional[str]) -> bool:
    """True for the stand-in address ("9812345678@phone.…") that an account made
    with only a mobile number gets. It is not a real inbox: never show it to the
    user and never send mail to it."""
    return (e or "").lower().partition("@")[2].startswith("phone.neks")


def canon_phone(p: Optional[str]) -> str:
    """Canonical phone key used for account matching + OTP.

    Digits only, India (+91) assumed. '+91 98123 45678', '098123 45678',
    '9812345678' and '919812345678' all collapse to one key (919812345678),
    so `phone_norm` is stable and mobile-OTP login reliably reconnects to the
    same account no matter how the number was typed.
    """
    digits = "".join(ch for ch in (p or "") if ch.isdigit())
    if not digits:
        return ""
    if len(digits) == 10:                           # 9812345678
        return "91" + digits
    if len(digits) == 11 and digits.startswith("0"):  # 09812345678 (trunk 0)
        return "91" + digits[1:]
    if len(digits) == 12 and digits.startswith("91"):  # 919812345678
        return digits
    if len(digits) == 13 and digits.startswith("910"):  # 9109812345678
        return "91" + digits[3:]
    return digits.lstrip("0") or digits


def create_access_token(user_id: str, sid: Optional[str] = None) -> str:
    payload = {
        "sub": user_id,
        "exp": now_utc() + timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES),
        "iat": now_utc(),
    }
    if sid:
        payload["sid"] = sid            # which sign-in this token belongs to
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM)


async def current_session(
    creds: HTTPAuthorizationCredentials = Depends(bearer),
) -> tuple:
    """(the signed-in user, the session id in their token)."""
    if not creds or creds.scheme.lower() != "bearer":
        raise HTTPException(status_code=401, detail="Missing bearer token")
    try:
        payload = jwt.decode(creds.credentials, JWT_SECRET, algorithms=[JWT_ALGORITHM])
        user_id = payload.get("sub")
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Invalid or expired token")
    if not user_id:
        raise HTTPException(status_code=401, detail="Invalid token")
    user = await db.users.find_one({"id": user_id})
    if not user:
        raise HTTPException(status_code=401, detail="User not found")
    if user.get("suspended"):
        raise HTTPException(status_code=403, detail="Account suspended")
    # Signed in somewhere else since this token was given. An account that has not
    # signed in since this rule came (no session id yet) is left as it is.
    live = user.get("session_id")
    if live and one_login_only(user) and payload.get("sid") != live:
        raise SessionReplaced()
    return clean(user), payload.get("sid")


async def current_user(
    creds: HTTPAuthorizationCredentials = Depends(bearer),
) -> dict:
    return (await current_session(creds))[0]


# --------------------------------------------------------------------------- admin roles
# A Super Admin can create more admins and give each one only some sections.
# An admin account with no `admin_role` (every admin created before roles
# existed) is a Super Admin, so nothing changes for them.
ADMIN_PERMS = [
    {"key": "dashboard", "label": "Dashboard", "hint": "Numbers, charts and the alerts table"},
    {"key": "users", "label": "Users", "hint": "See all customers, suspend or reactivate an account"},
    {"key": "qr", "label": "QR codes", "hint": "Generate QR codes, see stock, give stock to a distributor"},
    {"key": "orders", "label": "QR orders", "hint": "Print, ship and track customer QR orders"},
    {"key": "dealers", "label": "Distributors", "hint": "Add and manage distributors, their logins and customers"},
    {"key": "plans", "label": "Plans and prices", "hint": "Vehicle plans, tag plans and safety service plans"},
    {"key": "orgs", "label": "Organizations", "hint": "Schools, societies and companies"},
    {"key": "safety", "label": "Safety", "hint": "Incidents, intruder captures, call logs and delivery reports"},
    {"key": "support", "label": "Support", "hint": "Support tickets, enquiries and FAQs"},
    {"key": "content", "label": "Content", "hint": "Blog posts, social media links and FAQs"},
    {"key": "finance", "label": "Wallets and payouts", "hint": "Wallet reports, withdraw requests and the referral report"},
]
ADMIN_PERM_KEYS = [p["key"] for p in ADMIN_PERMS]

# Which right each admin API needs. A staff admin with ANY of the listed rights
# may call it. An admin API that is not listed here is Super Admin only, so a
# new endpoint is locked by default.
_PERM_RULES = [
    ("/admin/inbox", None),                      # menu badges: every admin
    ("/admin/search", None),                     # the search box: results are limited to the admin's own sections
    ("/admin/revenue", {"finance", "dashboard"}), ("/admin/recharges", {"orders", "finance"}),
    ("/admin/dashboard", {"dashboard"}), ("/admin/stats", {"dashboard"}),
    ("/admin/live-users", {"dashboard"}), ("/admin/sos-events", {"dashboard"}),
    ("/admin/alerts", {"dashboard", "safety"}),
    ("/admin/users", {"users"}), ("/admin/account-deletions", {"users"}),
    ("/admin/partners", {"support", "dealers"}),
    ("/admin/qr/assign-dealer", {"qr", "dealers"}),   # give stock from the QR page or the distributor page
    ("/admin/qr/batch", {"qr", "orgs"}),              # print / export one batch
    ("/admin/qr", {"qr"}),
    ("/admin/orders", {"orders"}),
    ("/admin/vendors", {"dealers"}),
    ("/admin/plans", {"plans"}), ("/admin/tag-plans", {"plans"}), ("/admin/service-plans", {"plans"}), ("/admin/packs", {"plans"}), ("/admin/service-orders", {"plans", "orders"}), ("/admin/subscriptions", {"plans"}),
    ("/admin/orgs", {"orgs"}),
    ("/admin/incidents", {"safety"}), ("/admin/intruder-events", {"safety"}), ("/admin/intruder-shares", {"safety"}),
    ("/admin/vehicles", {"safety"}), ("/admin/blackspots", {"safety"}),
    ("/admin/call-records", {"safety"}), ("/admin/emergency-numbers", {"safety"}),
    ("/admin/notifications", {"safety", "support"}),
    ("/admin/support", {"support"}), ("/admin/contacts", {"support"}),
    ("/admin/feedback", {"support", "safety"}),     # ratings from people who scanned a QR
    ("/admin/faqs", {"support", "content"}),
    ("/admin/blog", {"content"}), ("/admin/social", {"content"}),
    ("/admin/wallets", {"finance", "dealers"}), ("/admin/withdrawals", {"finance"}),
    ("/admin/referrals", {"finance"}),
]
# Read-only extras: a list another section needs to do its own job.
_PERM_READ_EXTRA = [
    ("/admin/vendors", {"qr", "finance"}),       # pick a distributor when giving stock / paying out
    ("/admin/qr/batches", {"dealers"}),          # choose a batch on the distributor page
    ("/admin/orgs", {"qr"}),                     # choose an organization when generating tags
    ("/admin/plans", {"dealers", "orders"}),
]


def is_super_admin(user: Optional[dict]) -> bool:
    return bool(user and user.get("is_admin")) and (user.get("admin_role") or "super") == "super"


def admin_perms(user: Optional[dict]) -> List[str]:
    """The sections this admin may open (all of them for a Super Admin)."""
    if not user or not user.get("is_admin"):
        return []
    if is_super_admin(user):
        return list(ADMIN_PERM_KEYS)
    return [k for k in ADMIN_PERM_KEYS if k in (user.get("admin_perms") or [])]


def _admin_path(path: str) -> str:
    i = (path or "").find("/admin/")
    return path[i:] if i >= 0 else (path or "")


def _match(rules, sub: str):
    for prefix, perms in rules:
        if sub == prefix or sub.startswith(prefix + "/"):
            return True, perms
    return False, None


def admin_can_call(user: dict, path: str, method: str = "GET") -> bool:
    """Whether this admin may call the admin API at `path`."""
    if not user.get("is_admin"):
        return False
    if is_super_admin(user):
        return True
    have = set(admin_perms(user))
    sub = _admin_path(path)
    found, need = _match(_PERM_RULES, sub)
    if found and (need is None or have & need):
        return True
    if (method or "GET").upper() == "GET":
        found, need = _match(_PERM_READ_EXTRA, sub)
        if found and have & need:
            return True
    return False


async def require_admin(request: Request = None, user: dict = Depends(current_user)) -> dict:
    if not user.get("is_admin"):
        raise HTTPException(status_code=403, detail="Admin only")
    if request is not None and not admin_can_call(user, request.url.path, request.method):
        raise HTTPException(status_code=403, detail="You do not have access to this section. Ask the Super Admin to give you this right.")
    return user


async def require_super_admin(user: dict = Depends(current_user)) -> dict:
    if not is_super_admin(user):
        raise HTTPException(status_code=403, detail="Only the Super Admin can do this.")
    return user


def require_perm(*perms: str):
    """Dependency for an endpoint outside /admin/... that needs an admin right."""
    async def _dep(user: dict = Depends(current_user)) -> dict:
        if not user.get("is_admin"):
            raise HTTPException(status_code=403, detail="Admin only")
        if not is_super_admin(user) and not (set(admin_perms(user)) & set(perms)):
            raise HTTPException(status_code=403, detail="You do not have access to this section. Ask the Super Admin to give you this right.")
        return user
    return _dep


def _prefs(u: Optional[dict]) -> dict:
    """Notification preferences for a user doc, merged with defaults."""
    base = NotifyPrefs().model_dump()
    if u:
        base.update(u.get("notify_prefs") or {})
    return base


def display_phone(p: Optional[str]) -> Optional[str]:
    """Canonical/stored phone -> '+91XXXXXXXXXX' for display."""
    d = "".join(ch for ch in (p or "") if ch.isdigit())
    if len(d) == 12 and d.startswith("91"):
        return "+" + d
    if len(d) == 10:
        return "+91" + d
    return ("+" + d) if d else (p or None)


def to_user_out(u: dict) -> UserOut:
    return UserOut(
        id=u["id"],
        email=(None if is_placeholder_email(u.get("email")) else (u.get("email") or None)),
        name=u["name"],
        email_verified=bool(u.get("email_verified", False)),
        phone=(display_phone(u.get("phone")) or u.get("phone") or ""),
        phone_verified=bool(u.get("phone_verified", False)),
        is_admin=bool(u.get("is_admin", False)),
        is_super_admin=is_super_admin(u),
        admin_perms=admin_perms(u),
        admin_title=(u.get("admin_title") or None) if u.get("is_admin") else None,
        must_change_password=bool(u.get("must_change_password")) and bool(u.get("is_admin")),
        is_dealer=bool(u.get("is_dealer", False)),
        vendor_id=u.get("vendor_id"),
        is_org=bool(u.get("is_org", False)),
        org_id=u.get("org_id"),
        suspended=bool(u.get("suspended", False)),
        notify_prefs=NotifyPrefs(**{**NotifyPrefs().model_dump(), **(u.get("notify_prefs") or {})}),
        avatar_base64=u.get("avatar_base64"),
        lang=(u.get("lang") or "en"),
    )


async def require_dealer(user: dict = Depends(current_user)) -> dict:
    if not user.get("is_dealer") or not user.get("vendor_id"):
        raise HTTPException(status_code=403, detail="Dealer access only")
    vendor = await db.vendors.find_one({"id": user["vendor_id"]})
    if vendor is not None and vendor.get("active") is False:
        raise HTTPException(status_code=403, detail="Your account has been deactivated. Please contact the admin.")
    if vendor is not None and vendor.get("parent_vendor_id"):
        parent = await db.vendors.find_one({"id": vendor["parent_vendor_id"]})
        if parent is not None and parent.get("active") is False:
            raise HTTPException(status_code=403, detail="Your distributor's account has been deactivated. Please contact them.")
    return user
