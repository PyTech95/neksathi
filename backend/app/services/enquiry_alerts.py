"""Tell the team about a new website enquiry: by email, by WhatsApp and by a
push message to the admins. The enquiry itself is always saved first (it shows
on the admin Enquiries page); these alerts are extra and never block the visitor.

Where the alerts go is set by the Super Admin (Enquiries page → "Where new
enquiries are sent"), saved in app_settings._id = "enquiry_alerts".

  * Email uses the server's SMTP settings (SMTP_HOST ... in backend/.env).
  * WhatsApp uses the MSG91 WhatsApp setup already used for alerts
    (admin → OTP settings: WhatsApp number + approved template with one
    variable). Each WhatsApp message is a paid template message.
"""
from __future__ import annotations

import html
import os
import re
from typing import Optional

from app.db import db
from app.services import comms
from app.services.email import send_email
from app.services.fcm import send_push
from app.services.notify import notify_whatsapp
from app.utils import new_id, now_utc

DEFAULTS = {"emails": [], "whatsapp": [], "email_on": True, "whatsapp_on": True, "chat_number": ""}
KIND_LABEL = {"general": "General enquiry", "job": "Job enquiry", "contact": "Contact form enquiry", "partner": "Partner enquiry"}
ADMIN_PAGE = {"partner": "/admin/partners"}
_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")

# What each alert result means, for the admin page.
RESULT_TEXT = {
    "sent": "sent", "partly": "sent to some", "failed": "could not be sent",
    "not_set": "no address set", "off": "turned off",
    "no_server_email": "email is not set up on the server",
    "not_live": "WhatsApp sending is not set up (OTP settings)",
}


def _one_line(v) -> str:
    return re.sub(r"\s+", " ", str(v or "")).strip()


def email_ready() -> bool:
    return bool(os.environ.get("SMTP_HOST") and (os.environ.get("EMAIL_FROM") or os.environ.get("SMTP_USER")))


def site_base() -> str:
    return (os.environ.get("FRONTEND_URL") or os.environ.get("PUBLIC_WEB_URL")
            or os.environ.get("PUBLIC_APP_URL") or "https://neksathi.in").rstrip("/")


def digits_phone(v: Optional[str]) -> str:
    d = re.sub(r"\D", "", v or "")
    if len(d) == 12 and d.startswith("91"):
        d = d[2:]
    return d


async def alert_settings(dbh=None) -> dict:
    """`dbh`: the caller's own database handle (a router passes its own)."""
    s = (await (dbh if dbh is not None else db).app_settings.find_one({"_id": "enquiry_alerts"})) or {}
    return {k: s.get(k, v) for k, v in DEFAULTS.items()}


def _rows(kind: str, doc: dict) -> list[tuple[str, str]]:
    rows = [("Name", doc.get("name")), ("Mobile", doc.get("phone")), ("Email", doc.get("email")),
            ("City", doc.get("city"))]
    if kind == "job":
        rows += [("Job", doc.get("position")), ("Experience", doc.get("experience"))]
        if doc.get("resume"):
            rows += [("Résumé", f"{doc['resume'].get('name')} (attached to the email, and on the admin page)")]
    if kind == "partner":
        rows += [("Company", doc.get("company")), ("Partner type", doc.get("partner_type"))]
    if kind == "contact":
        rows += [("Subject", doc.get("subject"))]
    rows += [("Message", doc.get("message"))]
    return [(k, _one_line(v) if k != "Message" else str(v or "").strip()) for k, v in rows if _one_line(v)]


def alert_text(kind: str, doc: dict) -> str:
    """One line (WhatsApp template values cannot hold line breaks)."""
    label = KIND_LABEL.get(kind, "Enquiry")
    parts = [f"{k}: {_one_line(v)}" for k, v in _rows(kind, doc) if k != "Message"]
    msg = _one_line(doc.get("message"))
    if msg:
        parts.append("Message: " + (msg[:300] + "…" if len(msg) > 300 else msg))
    page = site_base() + ADMIN_PAGE.get(kind, "/admin/contacts")
    return _one_line(f"New {label} on Nek Sathi. " + ". ".join(parts) + f". Open: {page}")[:950]


def alert_email(kind: str, doc: dict) -> tuple[str, str]:
    label = KIND_LABEL.get(kind, "Enquiry")
    who = _one_line(doc.get("name"))[:60] or "Someone"
    subject = _one_line(f"New {label.lower()}: {who} ({_one_line(doc.get('phone'))[:20]})")
    trs = "".join(
        f'<tr><td style="padding:8px 12px;color:#666;font-size:13px;vertical-align:top;white-space:nowrap">{html.escape(k)}</td>'
        f'<td style="padding:8px 12px;font-size:14px;color:#111;white-space:pre-wrap">{html.escape(v)}</td></tr>'
        for k, v in _rows(kind, doc))
    page = site_base() + ADMIN_PAGE.get(kind, "/admin/contacts")
    phone = digits_phone(doc.get("phone"))
    wa = f'<a href="https://wa.me/91{phone}" style="color:#128C7E;font-weight:700">Reply on WhatsApp</a> &nbsp;·&nbsp; ' if len(phone) == 10 else ""
    body = f"""<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;border:1px solid #eee;border-radius:12px;overflow:hidden">
<div style="background:#e92546;color:#fff;padding:14px 18px;font-size:17px;font-weight:700">{html.escape(label)}</div>
<table style="border-collapse:collapse;width:100%">{trs}</table>
<div style="padding:14px 18px;font-size:14px">{wa}<a href="{html.escape(page)}" style="color:#e92546;font-weight:700">Open in the admin panel</a></div>
<div style="padding:0 18px 14px;color:#999;font-size:12px">Sent by the Nek Sathi website. Reply to this email to answer the person directly (when they gave an email).</div>
</div>"""
    return subject, body


async def deliver(kind: str, doc: dict, settings: Optional[dict] = None) -> dict:
    """Send the email and WhatsApp alerts. Returns what happened on each channel."""
    s = settings or await alert_settings()
    out = {"email": "off", "whatsapp": "off"}
    if s["email_on"]:
        emails = [e for e in s["emails"] if _EMAIL.match(e or "")]
        if not emails:
            out["email"] = "not_set"
        elif not email_ready():
            out["email"] = "no_server_email"
        else:
            subject, body = alert_email(kind, doc)
            reply_to = doc.get("email") if _EMAIL.match(str(doc.get("email") or "")) else None
            files = []
            if (doc.get("resume") or {}).get("id"):
                f = await db.enquiry_files.find_one({"id": doc["resume"]["id"]})
                if f and f.get("data"):
                    files.append((f["name"], bytes(f["data"]), f["mime"]))
            ok = 0
            for to in emails:
                if await send_email(to=to, subject=subject, html=body, reply_to=reply_to, attachments=files or None):
                    ok += 1
            out["email"] = "sent" if ok == len(emails) else "partly" if ok else "failed"
    if s["whatsapp_on"]:
        numbers = [n for n in s["whatsapp"] if len(digits_phone(n)) >= 10]
        if not numbers:
            out["whatsapp"] = "not_set"
        elif not comms.whatsapp_live():
            out["whatsapp"] = "not_live"
        else:
            text = alert_text(kind, doc)
            ok = 0
            for n in numbers:
                r = await notify_whatsapp(n, text, meta={"type": "enquiry_alert", "kind": kind, "id": doc.get("id")})
                if r.get("status") == "sent":
                    ok += 1
            out["whatsapp"] = "sent" if ok == len(numbers) else "partly" if ok else "failed"
    return out


async def _push_admins(kind: str, doc: dict) -> None:
    need = {"dealers", "support"} if kind == "partner" else {"support"}
    ids = []
    async for a in db.users.find({"is_admin": True, "suspended": {"$ne": True}}):
        if (a.get("admin_role") or "super") == "super" or need & set(a.get("admin_perms") or []):
            ids.append(a["id"])
    if ids:
        who = _one_line(doc.get("name"))[:60]
        await send_push(recipients=ids, data={
            "type": "enquiry", "title": f"📩 New {KIND_LABEL.get(kind, 'enquiry').lower()}",
            "message": f"{who} — {_one_line(doc.get('phone'))}", "action_url": ADMIN_PAGE.get(kind, "/admin/contacts"),
            "event_id": new_id()}, idempotency_key=f"enquiry-{doc.get('id')}")


async def send_enquiry_alerts(kind: str, doc: dict, collection: str = "contact_enquiries", push: bool = True) -> dict:
    """Run after an enquiry is saved (in the background). Records the result on the enquiry."""
    try:
        out = await deliver(kind, doc)
    except Exception:
        out = {"email": "failed", "whatsapp": "failed"}
    if push:
        try:
            await _push_admins(kind, doc)
        except Exception:
            pass
    out["at"] = now_utc()
    try:
        await db[collection].update_one({"id": doc["id"]}, {"$set": {"alerts": out}})
    except Exception:
        pass
    return out
