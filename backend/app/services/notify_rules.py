"""Which messages Nek Sathi sends, to whom and where: one list the admin ticks.

Every message the server sends belongs to one EVENT of the list below (a payment
received, a plan about to end, an SOS, a new order for the desk ...). For each
event the admin chooses, under Admin -> Notification settings:

    App        a notification in the Nek Sathi app (push)
    WhatsApp   a WhatsApp message through the gateway set on the same page

The two places every message already passes through ask this module first:

    services/fcm.send_push           -> allow_push(data)      by the message's "type"
    services/notify.notify_whatsapp  -> allow_whatsapp(meta)  by the message's "kind"

so a tick works for the whole app without touching each screen's code. Events
that had no WhatsApp message of their own get one from here when WhatsApp is
ticked (`wa: "engine"`). Messages about a life in danger are never switched off
in the app (`locked`). A message whose type is not in the list is sent as before.

New business messages (payment received, welcome, "your customer activated")
are sent with `emit()`.
"""
from __future__ import annotations

import html
import os
import time
from typing import Iterable, Optional

from app.db import db
from app.utils import now_utc

# wa: "engine"  = this module sends the WhatsApp text when the push goes out
#     "native"  = the screen's own code sends WhatsApp; the tick only allows or stops it
#     None      = no WhatsApp for this event
CATALOG = [
    # ------------------------------------------------------------------ customers: money and plans
    {"key": "payment_received", "group": "Payments and plans", "to": "customer", "name": "Payment received",
     "about": "After every payment in the app: how much was paid, for what, and till when the plan runs.",
     "types": ["payment_received"], "wa": "engine", "app": True, "whatsapp": True},
    {"key": "plan_active", "group": "Payments and plans", "to": "customer", "name": "Sticker approved, activated or not approved",
     "about": "The answer to an activation request, and a sticker activated by a distributor.",
     "types": ["activation"], "wa": "engine", "app": True, "whatsapp": True},
    {"key": "plan_reminder", "group": "Payments and plans", "to": "customer", "name": "Plan is ending or has ended",
     "about": "7, 3 and 1 day before a plan ends, on the day, and every few days after it.",
     "types": ["plan_reminder"], "kinds": ["renew_reminder"], "wa": "native", "app": True, "whatsapp": True},
    {"key": "plan_extended", "group": "Payments and plans", "to": "customer", "name": "Plan days added by the admin",
     "about": "When an admin adds days to a customer's plan.",
     "types": ["plan_extended"], "wa": "engine", "app": True, "whatsapp": False},
    {"key": "paper_reminder", "group": "Payments and plans", "to": "customer", "name": "A paper is ending (PUC, insurance, licence ...)",
     "about": "10, 7, 5, 4, 3, 2 and 1 day before a paper's end date, on the day and once after it.",
     "types": ["doc_reminder"], "wa": "engine", "app": True, "whatsapp": False},
    {"key": "order_updates", "group": "Payments and plans", "to": "customer", "name": "QR order: sent, on the way, delivered",
     "about": "Courier updates for an order of stickers.",
     "types": ["order_tracking"], "wa": "engine", "app": True, "whatsapp": False},
    {"key": "referral", "group": "Payments and plans", "to": "customer", "name": "Referral reward",
     "about": "A reward added to the wallet for a friend who joined, or taken back after a refund.",
     "types": ["referral", "reversal"], "wa": "engine", "app": True, "whatsapp": False},
    # ------------------------------------------------------------------ customers: account
    {"key": "welcome", "group": "Account", "to": "customer", "name": "Welcome to a new user",
     "about": "Once, when a new account is made (in the app, on the website or by a distributor).",
     "types": ["welcome"], "wa": "engine", "app": True, "whatsapp": True},
    {"key": "messages", "group": "Account", "to": "customer", "name": "Messages from Nek Sathi and from a digital card",
     "about": "A message the admin sends to users, and a message left on a customer's digital card.",
     "types": ["broadcast", "card_message"], "wa": None, "app": True, "whatsapp": False},
    # ------------------------------------------------------------------ distributors
    {"key": "dealer_customer", "group": "Distributors", "to": "distributor", "name": "A customer of theirs activated or paid",
     "about": "A sticker of theirs was activated, or one of their customers paid for a plan in the app.",
     "types": ["dealer_customer"], "wa": "engine", "app": True, "whatsapp": True},
    {"key": "dealer_request", "group": "Distributors", "to": "distributor", "name": "A customer asks to activate their stickers",
     "about": "A customer scanned stickers from their box and waits for a yes.",
     "types": ["activation_request"], "wa": "engine", "app": True, "whatsapp": True},
    {"key": "dealer_wallet", "group": "Distributors", "to": "distributor", "name": "Wallet, commission and low balance",
     "about": "Money added or taken, commission earned, a withdraw request answered, the wallet running low.",
     "types": ["wallet", "commission", "admin_credit"], "wa": "engine", "app": True, "whatsapp": False},
    # ------------------------------------------------------------------ admins
    {"key": "admin_payment", "group": "Admins", "to": "admin", "name": "A customer paid",
     "about": "Every payment received in the app, with the customer and the plan.",
     "types": ["admin_payment"], "wa": "engine", "app": True, "whatsapp": False},
    {"key": "admin_new_user", "group": "Admins", "to": "admin", "name": "A new user joined",
     "about": "Every new account, with the name and the mobile number.",
     "types": ["admin_new_user"], "wa": "engine", "app": True, "whatsapp": False},
    {"key": "admin_orders", "group": "Admins", "to": "admin", "name": "A new QR order, or a parcel with a problem",
     "about": "A paid order waits for stickers; a courier reports a delivery problem.",
     "types": ["new_qr_order", "order_problem"], "wa": "engine", "app": True, "whatsapp": False},
    {"key": "admin_approval", "group": "Admins", "to": "admin", "name": "A customer waits for approval (stickers from Nek Sathi)",
     "about": "A request under QR stickers -> Pending approval -> Direct users.",
     "types": ["activation_admin"], "wa": "engine", "app": True, "whatsapp": False},
    {"key": "admin_money", "group": "Admins", "to": "admin", "name": "Distributor wallet recharge and withdraw requests",
     "about": "A distributor paid an advance or asked to withdraw.",
     "types": ["wallet_admin"], "wa": "engine", "app": True, "whatsapp": False},
    {"key": "admin_leads", "group": "Admins", "to": "admin", "name": "Enquiries, partner requests and scan feedback",
     "about": "A new enquiry from the website, a partner request, a rating from someone who scanned a QR.",
     "types": ["enquiry", "enquiry_alert", "partner_lead", "scan_feedback"], "kinds": ["enquiry_alert"],
     "wa": "native", "app": True, "whatsapp": True},
    # ------------------------------------------------------------------ safety (customers and their family)
    {"key": "sos", "group": "Safety", "to": "customer and family", "name": "SOS and crash",
     "about": "An SOS, a crash SOS, its recordings, and when nobody answers.",
     "types": ["sos", "sos_video", "sos_cancel", "accident"], "kinds": ["sos", "sos_escalation"],
     "wa": "native", "app": True, "whatsapp": True, "locked": True},
    {"key": "scan_alerts", "group": "Safety", "to": "customer", "name": "Someone scanned the QR (vehicle or tag)",
     "about": "Wrong parking, an emergency, a found tag, and the updates that follow.",
     "types": ["incident", "incident_resolved", "wrong_parking", "emergency"],
     "kinds": ["scan_alert", "realert", "reporter_update", "incident", "tag"],
     "wa": "native", "app": True, "whatsapp": True, "locked": True},
    {"key": "theft", "group": "Safety", "to": "customer and family", "name": "Phone theft protection",
     "about": "Wrong unlock, a photo of the intruder, a SIM change, the siren.",
     "types": ["theft", "theft_event", "theft_siren", "intruder"], "kinds": ["theft", "theft_family", "theft_event", "sim_swap"],
     "wa": "native", "app": True, "whatsapp": True, "locked": True},
    {"key": "missed_call", "group": "Safety", "to": "customer", "name": "Missed call from someone who scanned",
     "about": "A call through the QR that was not picked up.",
     "types": ["missed_call"], "kinds": ["missed_call"], "wa": "native", "app": True, "whatsapp": True},
    {"key": "speed", "group": "Safety", "to": "customer and family", "name": "Overspeed",
     "about": "A vehicle or a family member crossed the speed limit.",
     "types": ["overspeed", "overspeed_self", "speed_alert"], "wa": None, "app": True, "whatsapp": False},
    {"key": "family", "group": "Safety", "to": "family", "name": "Family: places, battery, check-in, weekly summary",
     "about": "Reached or left a place, low battery, a check-in and its answer, a reminder, the weekly summary.",
     "types": ["geofence", "battery"], "kinds": ["low_battery", "check_in", "check_in_reply", "nudge", "digest"],
     "wa": "native", "app": True, "whatsapp": True},
]
BY_KEY = {e["key"]: e for e in CATALOG}
_BY_TYPE = {t: e for e in CATALOG for t in e.get("types", [])}
_BY_KIND = {k: e for e in CATALOG for k in e.get("kinds", [])}

# Email is a third channel, alongside App and WhatsApp. Unlike WhatsApp it can
# carry ANY event (every recipient may have an email), so it needs no per-event
# "possible" flag — only a default tick. Email suits events a person wants a
# written record of; high-frequency internal / dealer pings default off. The
# admin can tick any event's Email on or off under Notification settings, and a
# message is emailed only to recipients whose email is VERIFIED and who have not
# turned email off in their own Settings.
_EMAIL_DEFAULT = {
    "payment_received": True, "plan_active": True, "plan_reminder": True,
    "paper_reminder": True, "order_updates": True, "welcome": True,
    "admin_leads": True, "sos": True, "scan_alerts": True, "theft": True, "speed": True,
}


def _email_default(key: str) -> bool:
    return _EMAIL_DEFAULT.get(key, False)

_cache = {"at": 0.0, "rules": None}
_TTL = 20.0        # seconds a read of the admin's ticks is kept


def clear_cache() -> None:
    _cache["rules"] = None


async def rules() -> dict:
    """{event key: {"app": bool, "whatsapp": bool}} with the admin's ticks over the defaults."""
    if _cache["rules"] is not None and time.monotonic() - _cache["at"] < _TTL:
        return _cache["rules"]
    saved = {}
    try:
        doc = await db.system_config.find_one({"id": "notify_rules"})
        saved = (doc or {}).get("rules") or {}
    except Exception:
        saved = {}
    out = {}
    for e in CATALOG:
        s = saved.get(e["key"]) or {}
        out[e["key"]] = {"app": True if e.get("locked") else bool(s.get("app", e["app"])),
                         "whatsapp": bool(s.get("whatsapp", e["whatsapp"])) if e.get("wa") else False,
                         "email": bool(s.get("email", _email_default(e["key"])))}
    _cache["rules"], _cache["at"] = out, time.monotonic()
    return out


def event_of_push(data: Optional[dict]) -> Optional[dict]:
    return _BY_TYPE.get(str((data or {}).get("type") or ""))


def event_of_whatsapp(meta: Optional[dict]) -> Optional[dict]:
    meta = meta or {}
    kind = meta.get("kind") or meta.get("type")
    if kind in _BY_KIND:
        return _BY_KIND[kind]
    if meta.get("incident_id"):
        return _BY_KIND["incident"]
    if meta.get("tag_id"):
        return _BY_KIND["tag"]
    return None


async def allow_push(data: Optional[dict]) -> bool:
    """False only when the admin unticked "App" for the event this push belongs to."""
    e = event_of_push(data)
    return True if e is None else (await rules())[e["key"]]["app"]


async def allow_whatsapp(meta: Optional[dict]) -> bool:
    """False only when the admin unticked "WhatsApp" for the event this message belongs to."""
    e = event_of_whatsapp(meta)
    return True if e is None else (await rules())[e["key"]]["whatsapp"]


async def whatsapp_for_push(recipients: Iterable[str], data: dict) -> int:
    """The WhatsApp copy of a push for events that have no WhatsApp message of
    their own. Sent to each recipient's own number, unless that person switched
    WhatsApp off in their Settings. Returns how many were handed to the gateway."""
    e = event_of_push(data)
    if e is None or e.get("wa") != "engine" or not (await rules())[e["key"]]["whatsapp"]:
        return 0
    from app.services.notify import notify_whatsapp
    title, message = str(data.get("title") or "").strip(), str(data.get("message") or "").strip()
    text = "Nek Sathi: " + (f"{title}. {message}" if title and message and title not in message else (message or title))
    sent = 0
    for uid in recipients or []:
        try:
            u = await db.users.find_one({"id": uid}, {"phone": 1, "notify_prefs": 1, "suspended": 1})
            if not u or not u.get("phone") or u.get("suspended") or (u.get("notify_prefs") or {}).get("whatsapp") is False:
                continue
            await notify_whatsapp(u["phone"], text, meta={"event": e["key"], "user_id": uid, "by": "rules"})
            sent += 1
        except Exception:
            pass
    return sent


async def allow_email(data: Optional[dict]) -> bool:
    """True only when the admin ticked "Email" for the event this push belongs to."""
    e = event_of_push(data)
    return False if e is None else (await rules())[e["key"]]["email"]


def _abs_url(path: str) -> str:
    base = os.environ.get("PUBLIC_APP_URL", "").rstrip("/")
    if not path:
        return base or ""
    if path.startswith("http"):
        return path
    return (base + path) if base else ""


def _email_html(title: str, message: str, url: str = "") -> str:
    link = _abs_url(url)
    safe_title = html.escape(title or "Nek Sathi")
    safe_msg = html.escape(message or "")
    btn = (f'<a href="{html.escape(link)}" style="display:inline-block;margin-top:18px;padding:11px 22px;'
           f'background:#e92546;color:#fff;text-decoration:none;border-radius:8px;font-weight:600">Open Nek Sathi</a>'
           ) if link else ""
    return (f'<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:auto;padding:24px;color:#1a1a2e">'
            f'<div style="font-weight:800;font-size:18px;color:#e92546">Nek Sathi</div>'
            f'<h2 style="font-size:20px;margin:16px 0 8px">{safe_title}</h2>'
            f'<p style="font-size:15px;line-height:1.5;color:#333;white-space:pre-line">{safe_msg}</p>'
            f'{btn}'
            f'<hr style="border:none;border-top:1px solid #eee;margin:24px 0 12px">'
            f'<p style="font-size:12px;color:#999">You receive this because email alerts are on for your Nek Sathi '
            f'account. You can turn them off in the app under Settings.</p></div>')


async def email_for_push(recipients: Iterable[str], data: dict) -> int:
    """The email copy of a push, for events whose Email is ticked. Sent only to
    recipients whose email is VERIFIED and who have not switched email off in
    their Settings. Skipped entirely when no SMTP is configured. Returns how many
    emails were handed to the mailer. Never raises."""
    try:
        e = event_of_push(data)
        if e is None or not (await rules())[e["key"]]["email"]:
            return 0
        from app.services.email import email_configured, send_email
        if not email_configured():
            return 0
        title = str(data.get("title") or "Nek Sathi").strip()
        message = str(data.get("message") or "").strip()
        url = str(data.get("action_url") or "").strip()
        body = _email_html(title, message, url)
        sent = 0
        for uid in recipients or []:
            try:
                u = await db.users.find_one({"id": uid}, {"email": 1, "email_verified": 1, "notify_prefs": 1, "suspended": 1})
                if not u or u.get("suspended"):
                    continue
                if not u.get("email") or not u.get("email_verified"):
                    continue
                if (u.get("notify_prefs") or {}).get("email") is False:
                    continue
                await send_email(u["email"], title or "Nek Sathi", body)
                sent += 1
            except Exception:
                pass
        return sent
    except Exception:
        return 0


async def emit(key: str, recipients: Iterable[str], title: str, message: str, url: str = "/dashboard",
               event_id: Optional[str] = None) -> None:
    """Send one business message of the list: the app notification and, when
    ticked, the WhatsApp message. Never raises: a message must not undo the work
    it tells about."""
    try:
        from app.services.fcm import send_push
        ids = [r for r in (recipients or []) if r]
        if not ids or key not in BY_KEY:
            return
        await send_push(ids, {"type": BY_KEY[key]["types"][0], "title": title, "message": message, "action_url": url,
                              **({"event_id": event_id} if event_id else {})}, ttl_seconds=86400)
    except Exception:
        pass


# ------------------------------------------------------------------------------ who is told
async def admin_ids(*perms: str) -> list:
    """The Super Admin and the admins who hold one of these rights."""
    out = []
    async for a in db.users.find({"is_admin": True, "suspended": {"$ne": True}}):
        if (a.get("admin_role") or "super") == "super" or (set(a.get("admin_perms") or []) & set(perms)):
            out.append(a["id"])
    return out


async def dealer_ids(vendor_id: Optional[str]) -> list:
    if not vendor_id:
        return []
    return [u["id"] async for u in db.users.find({"vendor_id": vendor_id, "is_dealer": True, "suspended": {"$ne": True}}, {"id": 1})]


def rs(paise) -> str:
    v = int(paise or 0) / 100
    return f"₹{v:,.0f}" if float(v).is_integer() else f"₹{v:,.2f}"


_MON_HI = ("जनवरी", "फ़रवरी", "मार्च", "अप्रैल", "मई", "जून", "जुलाई", "अगस्त", "सितंबर", "अक्टूबर", "नवंबर", "दिसंबर")


def day(dt, hi: bool = False) -> str:
    if not dt:
        return ""
    return f"{dt.day} {_MON_HI[dt.month - 1]} {dt.year}" if hi else f"{dt.day} {dt.strftime('%b')} {dt.year}"


# ------------------------------------------------------------------------------ the business messages
async def payment_received(rec: dict, kind: str, doc: Optional[dict], plan_name: Optional[str]) -> None:
    """A customer's payment in the app is complete (an order, a renewal or a
    safety service): the customer is told what they paid and till when the plan
    runs, the admins are told, and so is the distributor whose customer it is."""
    try:
        uid = rec.get("user_id")
        user = await db.users.find_one({"id": uid}) if uid else None
        if not user:
            return
        if doc and doc.get("id"):       # read again: the plan was started or extended after `doc` was read
            doc = await db.vehicles.find_one({"id": doc["id"]}) or await db.tags.find_one({"id": doc["id"]}) or doc
        hi = (user.get("lang") or "en") == "hi"
        amount = int(rec.get("amount_paise") or 0)
        plan = (plan_name or rec.get("plan_name") or "your plan").replace("Renewal · ", "")
        item = (doc or {}).get("number_plate") or (doc or {}).get("name") or rec.get("number_plate") or ""
        till = (doc or {}).get("plan_expires_at") or rec.get("expires_at")
        what = f"{plan} ({item})" if item else plan
        if hi:
            head = "भुगतान मिल गया" if amount else "प्लान चालू हो गया"
            body = (f"{what} के लिए {rs(amount)} का भुगतान मिल गया।" if amount else f"{what} चालू हो गया।") + \
                   (f" आपका प्लान {day(till, True)} तक चालू है।" if till else " आपका प्लान चालू है।")
        else:
            head = "Payment received" if amount else "Your plan is active"
            body = (f"We received {rs(amount)} for {what}." if amount else f"{what} is active.") + \
                   (f" Your plan is active till {day(till)}." if till else " Your plan is active.")
        target = "/my-plans"
        await emit("payment_received", [uid], head, body, target, event_id=f"paid-{kind}-{rec.get('id')}")
        who = f'{user.get("name") or "A customer"}{(" (" + user["phone"] + ")") if user.get("phone") else ""}'
        if amount:
            await emit("admin_payment", await admin_ids("finance", "orders"), "Payment received",
                       f"{rs(amount)} from {who} for {what}.", f"/admin/users/{uid}", event_id=f"adm-paid-{kind}-{rec.get('id')}")
        vendor_id = (doc or {}).get("vendor_id")
        if vendor_id:
            await emit("dealer_customer", await dealer_ids(vendor_id), "Your customer paid",
                       f'{user.get("name") or "Your customer"} paid {rs(amount)} in the app for {what}.' if amount
                       else f'{user.get("name") or "Your customer"} started {what} in the app.',
                       "/dealer", event_id=f"dlr-paid-{kind}-{rec.get('id')}")
    except Exception:
        pass


async def dealer_sale_done(ar: dict, done: dict, plan_name: Optional[str], price_paise: int) -> None:
    """A distributor's sticker was activated for a customer (sold over the
    counter, or the customer's request was accepted)."""
    try:
        label = ar.get("item_name") if ar.get("kind") == "tag" else ar.get("number_plate")
        label = label or ("Safety service" if ar.get("kind") == "service" else "A sticker")
        cust = await db.users.find_one({"id": done.get("customer_id")}) or {}
        name = cust.get("name") or ar.get("customer_name") or "the customer"
        cash = (ar.get("payment_mode") or "cash") == "cash"
        await emit("dealer_customer", await dealer_ids(ar.get("vendor_id")), "Activated",
                   f"{label} is activated for {name}: {plan_name or 'plan'}."
                   + (f" {rs(price_paise)} was taken from your wallet." if cash and price_paise and done.get("wallet_balance_paise") is not None else ""),
                   "/dealer", event_id=f"dlr-sale-{ar.get('id')}")
        if ar.get("source") != "customer_request" and cust.get("id"):      # a request has its own "Your QR is active"
            hi = (cust.get("lang") or "en") == "hi"
            await emit("plan_active", [cust["id"]],
                       "आपका QR चालू है" if hi else "Your QR is active",
                       (f"{label} अब Nek Sathi से सुरक्षित है: {plan_name or ''}।" if hi
                        else f"{label} is now protected by Nek Sathi: {plan_name or 'plan'}."),
                       "/dashboard", event_id=f"sale-{ar.get('id')}")
    except Exception:
        pass


async def user_registered(user: dict, by: str = "app") -> None:
    """A new account was made: a welcome to the user, a line to the admins."""
    try:
        hi = (user.get("lang") or "en") == "hi"
        name = user.get("name") if (user.get("name") or "") not in ("", "Nek Sathi User") else ""
        await emit("welcome", [user["id"]],
                   "Nek Sathi में स्वागत है" if hi else "Welcome to Nek Sathi",
                   (f"{name + ', ' if name else ''}आपका खाता बन गया है। ऐप में अपनी गाड़ी जोड़ें और QR चालू करें।" if hi
                    else f"{'Hello ' + name + '. ' if name else ''}Your account is ready. Add your vehicle in the app and activate your QR."),
                   "/dashboard", event_id=f"welcome-{user['id']}")
        how = {"dealer": "by a distributor", "app": "in the app or on the website"}.get(by, by)
        await emit("admin_new_user", await admin_ids("users"), "New user",
                   f'{user.get("name") or "A new user"}{(" (" + user["phone"] + ")") if user.get("phone") else ""} joined {how}.',
                   f"/admin/users/{user['id']}", event_id=f"adm-user-{user['id']}")
    except Exception:
        pass


# ------------------------------------------------------------------------------ the admin page
async def admin_view() -> dict:
    from app.services import comms
    r = await rules()
    groups: dict = {}
    for e in CATALOG:
        groups.setdefault(e["group"], []).append({
            "key": e["key"], "name": e["name"], "about": e["about"], "to": e["to"],
            "app": r[e["key"]]["app"], "whatsapp": r[e["key"]]["whatsapp"], "email": r[e["key"]]["email"],
            "locked": bool(e.get("locked")), "whatsapp_possible": bool(e.get("wa")), "email_possible": True})
    doc = await db.system_config.find_one({"id": "notify_rules"}) or {}
    return {"groups": [{"title": g, "items": items} for g, items in groups.items()],
            "whatsapp_live": comms.whatsapp_live(), "updated_at": doc.get("updated_at"), "updated_by": doc.get("updated_by_name")}


async def save(new: dict, admin: dict) -> dict:
    # Read current ticks first and merge per field: the page saves one toggle at a
    # time (e.g. {"email": true}), so a field the admin did NOT send must keep its
    # saved value, not fall back to the default (which would silently reset the
    # other channels).
    cur = (await db.system_config.find_one({"id": "notify_rules"}) or {}).get("rules") or {}
    clean = {}
    for key, v in (new or {}).items():
        e = BY_KEY.get(key)
        if not e or not isinstance(v, dict):
            continue
        prev = cur.get(key) or {}
        clean[key] = {
            "app": True if e.get("locked") else bool(v.get("app", prev.get("app", e["app"]))),
            "whatsapp": (bool(v.get("whatsapp", prev.get("whatsapp", e["whatsapp"]))) if e.get("wa") else False),
            "email": bool(v.get("email", prev.get("email", _email_default(key)))),
        }
    await db.system_config.update_one({"id": "notify_rules"}, {"$set": {
        "id": "notify_rules", "rules": {**cur, **clean}, "updated_at": now_utc(),
        "updated_by": admin.get("id"), "updated_by_name": admin.get("name")}}, upsert=True)
    clear_cache()
    return await admin_view()
