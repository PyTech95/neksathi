"""Activity log for the admin panel: who did what, and when.

Every successful change made through an admin API (anything except reading) is
recorded automatically by a small middleware, so a new admin screen is covered
without extra code. Secrets, passwords, OTPs and photos are never stored.
"""
from __future__ import annotations

import re
from typing import Optional

import jwt

from app.config import JWT_ALGORITHM, JWT_SECRET
from app.db import db
from app.utils import new_id, now_utc

_ID = r"([^/]+)"
# (method, path pattern after /api, what to show, kind of thing the id is)
_LABELS = [
    ("POST", rf"/admin/users/{_ID}/suspend", "Suspended or reactivated an account", "user"),
    ("PATCH", rf"/admin/users/{_ID}", "Changed a customer's details", "user"),
    ("DELETE", rf"/admin/users/{_ID}", None, "user"),            # logged by its own code (the name is gone afterwards)
    ("POST", rf"/admin/users/{_ID}/plan", "Extended a customer's plan", "user"),
    ("POST", rf"/admin/users/{_ID}/wallet", "Adjusted a customer's wallet", "user"),
    ("POST", r"/admin/qr/generate-bulk", "Generated QR codes", None),
    ("POST", r"/admin/qr/assign-dealer", "Gave QR stock to a distributor", None),
    ("POST", rf"/admin/qr/batch/{_ID}/print-ticket", "Opened a sticker print sheet", "batch"),
    ("POST", rf"/admin/qr/activations/{_ID}/accept", "Accepted a customer's activation request", "activation"),
    ("POST", rf"/admin/qr/activations/{_ID}/reject", "Rejected a customer's activation request", "activation"),
    ("POST", rf"/admin/qr/{_ID}/block", "Blocked or unblocked a QR", "qr"),
    ("POST", rf"/admin/orders/{_ID}/advance", "Moved an order to the next stage", "order"),
    ("POST", rf"/admin/orders/{_ID}/refund", "Marked an order as refunded", "order"),
    ("PATCH", rf"/admin/orders/{_ID}/tracking", "Saved courier details for an order", "order"),
    ("POST", rf"/admin/orders/{_ID}/shipment/book", "Booked a courier pickup", "order"),
    ("POST", rf"/admin/orders/{_ID}/shipment/cancel", "Cancelled a courier booking", "order"),
    ("POST", rf"/admin/orders/{_ID}/shipment/refresh", None, "order"),                 # only reads the latest tracking
    ("PUT", r"/admin/integrations/courier", "Changed the courier partner settings", None),
    ("POST", r"/admin/integrations/courier/test", None, None),
    ("POST", rf"/admin/recharges/{_ID}/refund", "Marked a renewal as refunded", "renewal"),
    ("POST", r"/admin/plans", "Added a vehicle plan", None),
    ("PUT", rf"/admin/plans/{_ID}", "Changed a vehicle plan", "plan"),
    ("DELETE", rf"/admin/plans/{_ID}", "Deleted a vehicle plan", "plan"),
    ("POST", r"/admin/tag-plans", "Added a tag plan", None),
    ("PUT", rf"/admin/tag-plans/{_ID}", "Changed a tag plan", "plan"),
    ("DELETE", rf"/admin/tag-plans/{_ID}", "Deleted a tag plan", "plan"),
    ("POST", r"/admin/vendors", "Added a distributor", None),
    ("PATCH", rf"/admin/vendors/{_ID}/active", "Switched a distributor on or off", "vendor"),
    ("PATCH", rf"/admin/vendors/{_ID}/parent", "Moved a sub-distributor", "vendor"),
    ("PATCH", rf"/admin/vendors/{_ID}", "Changed a distributor's details", "vendor"),
    ("DELETE", rf"/admin/vendors/{_ID}", "Deleted a distributor", "vendor"),
    ("POST", rf"/admin/vendors/{_ID}/account", "Created a distributor login", "vendor"),
    ("POST", rf"/admin/wallets/dealer/{_ID}/credit", "Added money to a distributor wallet", "vendor"),
    ("POST", rf"/admin/wallets/dealer/{_ID}/debit", "Removed money from a distributor wallet", "vendor"),
    ("PATCH", rf"/admin/wallets/dealer/{_ID}/terms", "Changed a distributor's commission terms", "vendor"),
    ("POST", rf"/admin/withdrawals/{_ID}/pay", "Marked a withdraw request as paid", "withdrawal"),
    ("POST", rf"/admin/withdrawals/{_ID}/reject", "Rejected a withdraw request", "withdrawal"),
    ("PUT", r"/admin/settings/money", "Changed commission, wallet or referral settings", None),
    ("PUT", r"/admin/settings/app", "Changed app settings (maintenance or update)", None),
    ("POST", r"/admin/integrations/payments/active", "Switched the active payment gateway", None),
    ("POST", r"/admin/integrations/razorpay", "Saved Razorpay keys", None),
    ("POST", r"/admin/integrations/cashfree", "Saved Cashfree keys", None),
    ("PUT", r"/admin/integrations/google-drive", "Changed Google Drive settings", None),
    ("PUT", r"/admin/telco-config", "Changed the OTP / SMS gateway", None),
    ("POST", rf"/admin/intruder-events/{_ID}/share", "Shared an intruder capture with the customer", "capture"),
    ("POST", rf"/admin/intruder-shares/{_ID}/revoke", "Switched off an intruder share link", "share"),
    ("POST", r"/admin/blog/posts", "Wrote a blog post", None),
    ("PUT", rf"/admin/blog/posts/{_ID}", "Changed a blog post", "post"),
    ("DELETE", rf"/admin/blog/posts/{_ID}", "Deleted a blog post", "post"),
    ("PUT", r"/admin/social", "Changed the social media links", None),
    ("POST", r"/admin/faqs", "Added an FAQ", None),
    ("PUT", rf"/admin/faqs/{_ID}", "Changed an FAQ", "faq"),
    ("DELETE", rf"/admin/faqs/{_ID}", "Deleted an FAQ", "faq"),
    ("PATCH", rf"/admin/support/tickets/{_ID}", "Replied to a support ticket", "ticket"),
    ("PATCH", rf"/admin/contacts/{_ID}", "Updated an enquiry", "enquiry"),
    ("PATCH", rf"/admin/partners/{_ID}", "Updated a partner enquiry", "partner"),
    ("POST", r"/admin/orgs", "Added an organization", None),
    ("PATCH", rf"/admin/orgs/{_ID}/active", "Switched an organization on or off", "org"),
    ("POST", rf"/admin/orgs/{_ID}/account", "Created an organization login", "org"),
    ("PUT", r"/admin/emergency-numbers", "Changed the helpline numbers", None),
    ("POST", r"/admin/blackspots", "Added a blackspot", None),
    ("DELETE", rf"/admin/blackspots/{_ID}", "Deleted a blackspot", "blackspot"),
    ("POST", r"/admin/broadcast", "Sent a message to users", None),
    ("POST", r"/admin/health/recheck-payments", "Checked unfinished payments with the gateway", None),
    ("POST", r"/admin/coupons", "Added a coupon", None),
    ("PUT", rf"/admin/coupons/{_ID}", "Changed a coupon", "coupon"),
    ("DELETE", rf"/admin/coupons/{_ID}", "Deleted a coupon", "coupon"),
    ("PUT", r"/admin/notify-rules", "Changed which notifications are sent", None),
    ("PUT", r"/admin/notify-rules/whatsapp", "Changed the WhatsApp gateway settings", None),
    ("POST", r"/admin/notify-rules/test", "Sent a test WhatsApp message", None),
    ("POST", r"/admin/home-banners", "Added a Home banner", None),
    ("PUT", r"/admin/home-banners/settings", "Changed whether the app's own Home slides show", None),
    ("POST", r"/admin/home-banners/order", "Changed the order of the Home banners", None),
    ("PUT", rf"/admin/home-banners/{_ID}/picture/{_ID}", "Changed a Home banner's tablet or computer picture", "banner"),
    ("DELETE", rf"/admin/home-banners/{_ID}/picture/{_ID}", "Removed a Home banner's tablet or computer picture", "banner"),
    ("PUT", rf"/admin/home-banners/{_ID}", "Changed a Home banner", "banner"),
    ("DELETE", rf"/admin/home-banners/{_ID}", "Deleted a Home banner", "banner"),
    ("POST", r"/admin/security/login-otp/enable", "Switched ON the OTP for admin login", None),
    ("POST", r"/admin/security/login-otp/disable", "Switched OFF the OTP for admin login", None),
]
_COMPILED = [(m, re.compile("^" + p + "$"), label, kind) for m, p, label, kind in _LABELS]

# Never written to the log, whatever the screen sends.
_HIDE = ("password", "secret", "key", "token", "otp", "code", "photo", "image", "base64", "account_no", "signature")
_SKIP = ("/admin/team", "/admin/security/login-otp/start")     # logged by their own code, or nothing to log


def _admin_path(path: str) -> str:
    i = path.find("/admin/")
    return path[i:] if i >= 0 else path


def describe(method: str, path: str):
    """(text, kind of target, target id) for an admin request."""
    sub = _admin_path(path)
    for m, rx, label, kind in _COMPILED:
        if m == method:
            hit = rx.match(sub)
            if hit:
                return label, kind, (hit.group(1) if hit.groups() else None)
    return f"{method} {sub}", None, None


def safe_detail(body) -> dict:
    """A short, safe copy of what was sent: no secrets, no photos, no long text."""
    out: dict = {}
    if not isinstance(body, dict):
        return out
    for k, v in body.items():
        if any(h in str(k).lower() for h in _HIDE):
            continue
        if isinstance(v, (bool, int, float)) or v is None:
            out[k] = v
        elif isinstance(v, str):
            out[k] = v if len(v) <= 120 else v[:117] + "..."
        elif isinstance(v, list):
            out[k] = v[:12] if all(isinstance(x, (str, int, float, bool)) for x in v[:12]) and len(str(v[:12])) < 300 else f"{len(v)} items"
        if len(out) >= 14:
            break
    return out


async def _target_name(kind: Optional[str], _id: Optional[str]) -> Optional[str]:
    try:
        if kind == "user":
            u = await db.users.find_one({"id": _id}, {"name": 1, "phone": 1})
            return (u or {}).get("name")
        if kind == "vendor":
            return ((await db.vendors.find_one({"id": _id}, {"name": 1})) or {}).get("name")
        if kind == "org":
            return ((await db.organizations.find_one({"id": _id}, {"name": 1})) or {}).get("name")
        if kind == "withdrawal":
            return ((await db.withdrawals.find_one({"id": _id}, {"vendor_name": 1})) or {}).get("vendor_name")
        if kind == "activation":
            r = (await db.activation_requests.find_one({"id": _id}, {"number_plate": 1, "item_name": 1, "user_name": 1})) or {}
            return " \u00b7 ".join(x for x in (r.get("number_plate") or r.get("item_name"), r.get("user_name")) if x) or None
    except Exception:
        return None
    return None


async def audit(actor: Optional[dict], action: str, *, target_type=None, target_id=None, target_name=None,
                detail: Optional[dict] = None) -> None:
    """Write one line to the activity log. Never raises."""
    try:
        a = actor or {}
        await db.admin_audit.insert_one({
            "id": new_id(), "actor_id": a.get("id"), "actor_name": a.get("name") or "System",
            "actor_title": ("Super Admin" if a.get("is_admin") and (a.get("admin_role") or "super") == "super"
                            else a.get("admin_title") or ("Admin" if a.get("is_admin") else None)),
            "action": action, "target_type": target_type, "target_id": target_id, "target_name": target_name,
            "detail": detail or {}, "created_at": now_utc()})
    except Exception:
        pass


def should_track(method: str, path: str) -> bool:
    if method not in ("POST", "PUT", "PATCH", "DELETE") or "/admin/" not in path:
        return False
    sub = _admin_path(path)
    return not any(sub == s or sub.startswith(s + "/") for s in _SKIP)


async def record_request(authorization: Optional[str], method: str, path: str, body) -> None:
    """Called after an admin change succeeded."""
    try:
        token = (authorization or "").split(" ", 1)[1] if (authorization or "").lower().startswith("bearer ") else ""
        uid = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM]).get("sub") if token else None
        actor = await db.users.find_one({"id": uid}) if uid else None
        if not actor or not actor.get("is_admin"):
            return
        label, kind, tid = describe(method, path)
        if label is None:
            return
        await audit(actor, label, target_type=kind, target_id=tid, target_name=await _target_name(kind, tid),
                    detail=safe_detail(body))
    except Exception:
        pass
