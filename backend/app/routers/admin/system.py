"""System tools for the Super Admin:

  * app settings: a maintenance banner, pausing purchases, and telling old
    app versions to update (none of these ever blocks SOS or scanning);
  * coupons;
  * a message (push) to a group of users;
  * a health page: database, push, SMS, email, payment gateway, courier,
    unfinished payments and whether every wallet matches its ledger;
  * sub-distributors: move one to another distributor, or make it independent.
"""
from __future__ import annotations

import asyncio
import os
import re
from datetime import datetime, timedelta, timezone
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.db import db
from app.security import require_admin, require_super_admin
from app.services import wallet as W
from app.services import enquiry_alerts as EA
from app.utils import new_id, now_utc

router = APIRouter()

APP_DEFAULTS = {
    "maintenance_on": False, "maintenance_message": "", "pause_purchases": False,
    "min_version": "", "latest_version": "", "update_message": "",
    "store_url": "https://play.google.com/store/apps/details?id=com.neksathi.app",
}


def _aware(d):
    return d.replace(tzinfo=timezone.utc) if isinstance(d, datetime) and d.tzinfo is None else d


def _iso(d):
    d = _aware(d)
    return d.isoformat() if isinstance(d, datetime) else d


# ---------------------------------------------------------------- app settings
async def app_settings() -> dict:
    s = (await db.app_settings.find_one({"_id": "app"})) or {}
    return {k: s.get(k, v) for k, v in APP_DEFAULTS.items()}


@router.get("/public/app-config")
async def public_app_config():
    """Read by the app at launch. Nothing here can stop SOS, scanning or calls."""
    s = await app_settings()
    ea = await EA.alert_settings(db)
    return {"maintenance": {"on": bool(s["maintenance_on"]), "message": s["maintenance_message"] or ""},
            # the website's "Chat on WhatsApp" number (empty = the number built into the website, if any)
            # (not set: the first number that gets the enquiry alerts)
            "whatsapp_chat": EA.digits_phone(ea.get("chat_number")) or EA.digits_phone((ea.get("whatsapp") or [""])[0]),
            "purchases_paused": bool(s["pause_purchases"]),
            "update": {"min_version": s["min_version"] or "", "latest_version": s["latest_version"] or "",
                       "message": s["update_message"] or "", "store_url": s["store_url"] or APP_DEFAULTS["store_url"]}}


# ------------------------------------------------------- where website enquiries are sent
class EnquiryAlertsIn(BaseModel):
    emails: list[str] = Field(default_factory=list, max_length=5)
    whatsapp: list[str] = Field(default_factory=list, max_length=3)
    email_on: bool = True
    whatsapp_on: bool = True
    chat_number: Optional[str] = Field(default="", max_length=20)


_EMAIL_RX = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _alerts_view(st: dict) -> dict:
    from app.services import comms
    return {**st, "email_ready": EA.email_ready(), "whatsapp_ready": comms.whatsapp_live()}


@router.get("/admin/settings/enquiry-alerts")
async def admin_enquiry_alerts(_: dict = Depends(require_super_admin)):
    return _alerts_view(await EA.alert_settings(db))


@router.put("/admin/settings/enquiry-alerts")
async def admin_set_enquiry_alerts(body: EnquiryAlertsIn, admin: dict = Depends(require_super_admin)):
    emails = []
    for e in body.emails:
        e = (e or "").strip().lower()
        if not e:
            continue
        if not _EMAIL_RX.match(e) or len(e) > 254:
            raise HTTPException(422, f"This is not an email address: {e}")
        if e not in emails:
            emails.append(e)
    numbers = []
    for n in body.whatsapp:
        d = EA.digits_phone(n)
        if not d:
            continue
        if len(d) != 10 or d[0] not in "6789":
            raise HTTPException(422, f"Enter a 10-digit Indian mobile number for WhatsApp: {n}")
        if d not in numbers:
            numbers.append(d)
    chat = EA.digits_phone(body.chat_number)
    if chat and (len(chat) != 10 or chat[0] not in "6789"):
        raise HTTPException(422, "Enter a 10-digit Indian mobile number for the website's WhatsApp chat.")
    doc = {"emails": emails, "whatsapp": numbers, "email_on": body.email_on, "whatsapp_on": body.whatsapp_on,
           "chat_number": chat, "updated_at": now_utc(), "updated_by": admin.get("id")}
    await db.app_settings.update_one({"_id": "enquiry_alerts"}, {"$set": doc}, upsert=True)
    return _alerts_view(await EA.alert_settings(db))


@router.post("/admin/settings/enquiry-alerts/test")
async def admin_test_enquiry_alerts(_: dict = Depends(require_super_admin)):
    """Send a sample enquiry alert to the saved email and WhatsApp numbers (nothing is saved)."""
    sample = {"id": "test-" + new_id(), "name": "Test from the admin panel", "phone": "+919800000000",
              "email": None, "city": "Gurugram", "message": "This is a test of the enquiry alerts. You can ignore it."}
    out = await EA.deliver("general", sample, await EA.alert_settings(db))
    return {"email": out["email"], "whatsapp": out["whatsapp"],
            "email_text": EA.RESULT_TEXT.get(out["email"], out["email"]),
            "whatsapp_text": EA.RESULT_TEXT.get(out["whatsapp"], out["whatsapp"])}


class AppSettingsIn(BaseModel):
    maintenance_on: Optional[bool] = None
    maintenance_message: Optional[str] = Field(default=None, max_length=200)
    pause_purchases: Optional[bool] = None
    min_version: Optional[str] = Field(default=None, max_length=20)
    latest_version: Optional[str] = Field(default=None, max_length=20)
    update_message: Optional[str] = Field(default=None, max_length=200)
    store_url: Optional[str] = Field(default=None, max_length=300)


@router.get("/admin/settings/app")
async def admin_app_settings(_: dict = Depends(require_super_admin)):
    return await app_settings()


@router.put("/admin/settings/app")
async def admin_app_settings_save(body: AppSettingsIn, admin: dict = Depends(require_super_admin)):
    upd = {k: v for k, v in body.model_dump().items() if v is not None}
    for k in ("min_version", "latest_version"):
        if k in upd:
            upd[k] = upd[k].strip()
            if upd[k] and not re.fullmatch(r"\d+(\.\d+){0,3}", upd[k]):
                raise HTTPException(400, "A version looks like 1.10.2 (numbers and dots only).")
    if upd.get("store_url") and not upd["store_url"].lower().startswith("https://"):
        raise HTTPException(400, "The store link must start with https://")
    if upd.get("maintenance_on") and not (upd.get("maintenance_message") or (await app_settings())["maintenance_message"]).strip():
        raise HTTPException(400, "Write the message people will see before switching the banner on.")
    if upd:
        upd.update({"updated_at": now_utc(), "updated_by_name": admin.get("name")})
        await db.app_settings.update_one({"_id": "app"}, {"$set": upd}, upsert=True)
    return await app_settings()


# ---------------------------------------------------------------- coupons
class CouponIn(BaseModel):
    code: str = Field(min_length=3, max_length=20)
    kind: Literal["percent", "flat"]
    value: float = Field(gt=0, le=100000)                      # percent (1-100; 100 = free) or rupees
    max_discount_rupees: float = Field(default=0, ge=0, le=100000)   # for a percent coupon; 0 = no upper limit
    min_amount_rupees: float = Field(default=0, ge=0, le=1000000)
    applies_to: Literal["all", "new", "renewal"] = "all"
    starts_on: Optional[str] = None                             # YYYY-MM-DD (India time)
    ends_on: Optional[str] = None
    max_uses: int = Field(default=0, ge=0, le=10_000_000)      # 0 = no limit
    per_customer: Literal["once", "many"] = "once"             # "many": one customer may use it again and again (a demo code)
    active: bool = True
    note: Optional[str] = Field(default=None, max_length=120)


def _day(v: Optional[str], end: bool = False):
    if not (v or "").strip():
        return None
    try:
        d = datetime.strptime(v.strip(), "%Y-%m-%d").replace(tzinfo=timezone.utc) - timedelta(hours=5, minutes=30)
    except ValueError:
        raise HTTPException(400, "Dates look like 2026-12-31.")
    return d + timedelta(days=1) if end else d


def _coupon_doc(body: CouponIn) -> dict:
    code = re.sub(r"[^A-Z0-9]", "", body.code.upper())
    if len(code) < 3:
        raise HTTPException(400, "A coupon code needs at least 3 letters or digits.")
    if body.kind == "percent" and not (1 <= body.value <= 100):
        raise HTTPException(400, "A percent coupon is between 1 and 100. 100 means free.")
    a, b = _day(body.starts_on), _day(body.ends_on, end=True)
    if a and b and b <= a:
        raise HTTPException(400, "The last day is before the first day.")
    return {"code": code, "kind": body.kind, "value": float(body.value),
            "max_discount_paise": W.rupees_to_paise(body.max_discount_rupees), "min_amount_paise": W.rupees_to_paise(body.min_amount_rupees),
            "applies_to": body.applies_to, "starts_at": a, "ends_at": b, "starts_on": (body.starts_on or "").strip() or None,
            "ends_on": (body.ends_on or "").strip() or None, "max_uses": int(body.max_uses), "per_customer": body.per_customer, "active": bool(body.active),
            "note": (body.note or "").strip() or None}


def _coupon_out(c: dict) -> dict:
    now = now_utc()
    state = ("off" if not c.get("active") else "not_started" if c.get("starts_at") and _aware(c["starts_at"]) > now
             else "ended" if c.get("ends_at") and _aware(c["ends_at"]) <= now
             else "used_up" if c.get("max_uses") and int(c.get("used") or 0) >= int(c["max_uses"]) else "live")
    return {"id": c["id"], "code": c["code"], "kind": c["kind"], "value": c["value"],
            "max_discount_rupees": int(c.get("max_discount_paise") or 0) / 100, "min_amount_rupees": int(c.get("min_amount_paise") or 0) / 100,
            "applies_to": c.get("applies_to") or "all", "starts_on": c.get("starts_on"), "ends_on": c.get("ends_on"),
            "max_uses": int(c.get("max_uses") or 0), "used": int(c.get("used") or 0), "given_paise": int(c.get("given_paise") or 0),
            "per_customer": c.get("per_customer") or "once", "free": is_free_coupon(c),
            "active": bool(c.get("active")), "note": c.get("note"), "state": state, "created_at": _iso(c.get("created_at"))}


@router.get("/admin/coupons")
async def admin_coupons(_: dict = Depends(require_super_admin)):
    return {"items": [_coupon_out(c) async for c in db.coupons.find({}).sort("created_at", -1).limit(300)]}


@router.post("/admin/coupons")
async def admin_coupon_create(body: CouponIn, admin: dict = Depends(require_super_admin)):
    doc = _coupon_doc(body)
    if await db.coupons.find_one({"code": doc["code"]}):
        raise HTTPException(400, "This code is already used by another coupon.")
    doc.update({"id": new_id(), "used": 0, "given_paise": 0, "created_at": now_utc(), "created_by_name": admin.get("name")})
    await db.coupons.insert_one(dict(doc))
    return _coupon_out(doc)


@router.put("/admin/coupons/{coupon_id}")
async def admin_coupon_update(coupon_id: str, body: CouponIn, _: dict = Depends(require_super_admin)):
    c = await db.coupons.find_one({"id": coupon_id})
    if not c:
        raise HTTPException(404, "Coupon not found")
    doc = _coupon_doc(body)
    if doc["code"] != c["code"] and await db.coupons.find_one({"code": doc["code"]}):
        raise HTTPException(400, "This code is already used by another coupon.")
    await db.coupons.update_one({"id": coupon_id}, {"$set": doc})
    return _coupon_out({**c, **doc})


@router.delete("/admin/coupons/{coupon_id}")
async def admin_coupon_delete(coupon_id: str, _: dict = Depends(require_super_admin)):
    c = await db.coupons.find_one({"id": coupon_id})
    if not c:
        raise HTTPException(404, "Coupon not found")
    if int(c.get("used") or 0) > 0:      # keep the record of a coupon people have used
        await db.coupons.update_one({"id": coupon_id}, {"$set": {"active": False}})
        return {"ok": True, "switched_off": True}
    await db.coupons.delete_one({"id": coupon_id})
    return {"ok": True, "deleted": True}


def is_free_coupon(c: Optional[dict]) -> bool:
    """A 100 percent coupon with no upper limit: the customer pays nothing."""
    return bool(c) and c.get("kind") == "percent" and float(c.get("value") or 0) >= 100 and not int(c.get("max_discount_paise") or 0)


def cart_wide_percent(c: Optional[dict]):
    """The percent a coupon takes off EVERY item of a cart, or None. A percent
    coupon with no upper limit works on the whole cart; a flat coupon or a
    capped one works on the most expensive item only."""
    if c and c.get("kind") == "percent" and not int(c.get("max_discount_paise") or 0):
        return float(c["value"])
    return None


async def coupon_discount(user: dict, code: Optional[str], plan_price: int, *, kind: str, referral_discount: int = 0):
    """(discount in paise, coupon) for a checkout, or a clear error. `kind` is
    "new" (a QR order) or "renewal". A coupon is not added on top of the
    referral discount (a free coupon simply covers what is left), and one
    customer uses a coupon once unless the coupon says "many"."""
    code = re.sub(r"[^A-Z0-9]", "", (code or "").upper())
    if not code:
        return 0, None
    c = await db.coupons.find_one({"code": code})
    now = now_utc()
    if not c or not c.get("active"):
        raise HTTPException(400, "This coupon code is not valid.")
    if c.get("starts_at") and _aware(c["starts_at"]) > now:
        raise HTTPException(400, "This coupon has not started yet.")
    if c.get("ends_at") and _aware(c["ends_at"]) <= now:
        raise HTTPException(400, "This coupon has ended.")
    if c.get("max_uses") and int(c.get("used") or 0) >= int(c["max_uses"]):
        raise HTTPException(400, "This coupon has been used up.")
    if (c.get("applies_to") or "all") not in ("all", kind):
        raise HTTPException(400, "This coupon is only for " + ("a new QR order." if c["applies_to"] == "new" else "a renewal."))
    if int(plan_price) < int(c.get("min_amount_paise") or 0):
        raise HTTPException(400, f"This coupon works on plans of ₹{int(c['min_amount_paise']) // 100} or more.")
    free = is_free_coupon(c)
    if referral_discount > 0 and not free:
        raise HTTPException(400, "You already get the referral discount on this purchase. A coupon cannot be added to it.")
    if (c.get("per_customer") or "once") != "many" and await db.coupon_uses.find_one({"coupon_id": c["id"], "user_id": user["id"]}):
        raise HTTPException(400, "You have already used this coupon.")
    disc = W.pct_of(plan_price, c["value"]) if c["kind"] == "percent" else W.rupees_to_paise(c["value"])
    if c["kind"] == "percent" and int(c.get("max_discount_paise") or 0) > 0:
        disc = min(disc, int(c["max_discount_paise"]))
    # never more than what is left to pay; a coupon may bring the amount to zero (then no payment is asked)
    disc = max(0, min(disc, int(plan_price) - int(referral_discount or 0)))
    return disc, c


async def record_coupon_use(rec: dict) -> None:
    """Count a coupon once, when the purchase it was used on is paid."""
    try:
        if not rec.get("coupon_id") or await db.coupon_uses.find_one({"record_id": rec["id"]}):
            return
        d = int(rec.get("coupon_discount_paise") or 0)
        first = int(rec.get("cart_position") or 0) == 0      # a cart of several items counts as one use
        await db.coupon_uses.insert_one({"id": new_id(), "coupon_id": rec["coupon_id"], "code": rec.get("coupon_code"),
                                         "user_id": rec.get("user_id"), "record_id": rec["id"], "discount_paise": d, "created_at": now_utc()})
        await db.coupons.update_one({"id": rec["coupon_id"]}, {"$inc": {"used": 1 if first else 0, "given_paise": d}})
    except Exception:
        pass


# ---------------------------------------------------------------- broadcast
AUDIENCES = {
    "customers": "All customers", "active": "Customers with an active plan", "expiring": "Plan ends within 30 days",
    "expired": "Plan has ended", "no_plan": "Customers without any plan", "dealers": "Distributors",
}


async def _audience_ids(audience: str) -> list:
    now = now_utc()
    base = {"suspended": {"$ne": True}, "is_admin": {"$ne": True}}
    if audience == "dealers":
        return [u["id"] async for u in db.users.find({**base, "is_dealer": True}, {"id": 1})]
    cust = {**base, "is_dealer": {"$ne": True}, "is_org": {"$ne": True}}
    if audience == "customers":
        return [u["id"] async for u in db.users.find(cust, {"id": 1})]

    async def owners(filt: dict) -> set:
        out: set = set()
        for coll in (db.vehicles, db.tags):
            out.update(x for x in await coll.distinct("owner_id", filt) if x)
        return out
    active = await owners({"plan_expires_at": {"$gt": now}})
    if audience == "active":
        ids = active
    elif audience == "expiring":
        ids = await owners({"plan_expires_at": {"$gt": now, "$lte": now + timedelta(days=30)}})
    elif audience == "expired":
        ids = (await owners({"plan_expires_at": {"$lte": now}})) - active
    elif audience == "no_plan":
        ever = await owners({"plan_expires_at": {"$ne": None}})
        return [u["id"] async for u in db.users.find(cust, {"id": 1}) if u["id"] not in ever]
    else:
        raise HTTPException(400, "Choose who should get the message.")
    return [u["id"] async for u in db.users.find({**cust, "id": {"$in": list(ids)}}, {"id": 1})]


class BroadcastIn(BaseModel):
    audience: str
    title: str = Field(min_length=3, max_length=60)
    message: str = Field(min_length=5, max_length=240)
    action_url: Optional[str] = Field(default=None, max_length=120)      # a page inside the app, like /subscription


async def _deliver(bid: str, ids: list, data: dict) -> None:
    from app.services.fcm import send_push
    sent = 0
    for i in range(0, len(ids), 50):
        try:
            await send_push(ids[i:i + 50], data, ttl_seconds=86400)
            sent += len(ids[i:i + 50])
            await db.broadcasts.update_one({"id": bid}, {"$set": {"sent": sent}})
        except Exception:
            pass
    await db.broadcasts.update_one({"id": bid}, {"$set": {"status": "done", "sent": sent, "done_at": now_utc()}})


@router.get("/admin/broadcast/audience")
async def broadcast_audience(audience: str, _: dict = Depends(require_super_admin)):
    return {"audience": audience, "count": len(await _audience_ids(audience))}


@router.get("/admin/broadcasts")
async def broadcasts(_: dict = Depends(require_super_admin)):
    items = []
    async for b in db.broadcasts.find({}, {"_id": 0}).sort("created_at", -1).limit(30):
        items.append({**b, "created_at": _iso(b.get("created_at")), "done_at": _iso(b.get("done_at")),
                      "audience_name": AUDIENCES.get(b.get("audience"), b.get("audience"))})
    return {"items": items, "audiences": [{"key": k, "name": v} for k, v in AUDIENCES.items()]}


@router.post("/admin/broadcast")
async def broadcast_send(body: BroadcastIn, admin: dict = Depends(require_super_admin)):
    """Send one push message to a group. People only get it on a phone where
    they allowed notifications."""
    url = (body.action_url or "").strip() or "/dashboard"
    if not url.startswith("/") or url.startswith("//"):
        raise HTTPException(400, "The page to open must be inside the app, for example /subscription.")
    last = await db.broadcasts.find_one({}, sort=[("created_at", -1)])
    if last and now_utc() - _aware(last["created_at"]) < timedelta(minutes=5):
        raise HTTPException(429, "A message was sent less than 5 minutes ago. Wait a little so nobody gets two in a row.")
    ids = await _audience_ids(body.audience)
    if not ids:
        raise HTTPException(400, "Nobody is in this group right now.")
    bid = new_id()
    doc = {"id": bid, "audience": body.audience, "title": body.title.strip(), "message": body.message.strip(), "action_url": url,
           "count": len(ids), "sent": 0, "status": "sending", "sent_by_name": admin.get("name"), "created_at": now_utc()}
    await db.broadcasts.insert_one(dict(doc))
    data = {"type": "broadcast", "title": doc["title"], "message": doc["message"], "action_url": url, "event_id": bid}
    asyncio.create_task(_deliver(bid, ids, data))
    return {"ok": True, "id": bid, "count": len(ids)}


# ---------------------------------------------------------------- health
def _backup_status_file() -> str:
    """Where deploy/backup-db.sh writes when the last backup ran (backend/.backup-status.json)."""
    here = os.path.dirname(os.path.abspath(__file__))                  # .../backend/app/routers/admin
    default = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(here))), ".backup-status.json")
    return os.environ.get("BACKUP_STATUS_FILE", "").strip() or default


def _ago(seconds: float) -> str:
    h = int(seconds // 3600)
    if h < 1:
        return "less than an hour ago"
    if h < 48:
        return f"{h} hour{'s' if h != 1 else ''} ago"
    return f"{h // 24} days ago"


def backup_check() -> tuple:
    """(status, text) for the Health page. Red when a backup that was set up
    has failed or stopped; a warning when nothing is set up yet or the copy
    stays on the same server."""
    import json
    try:
        with open(_backup_status_file(), "r", encoding="utf-8") as f:
            st = json.load(f)
        at = datetime.strptime(str(st.get("at")), "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    except FileNotFoundError:
        return "warn", "No automatic database backup is set up yet. If the server disk fails, wallets, orders and customers are lost. Set it up with deploy/BACKUP.md."
    except Exception:
        return "warn", "The backup status could not be read. Run the backup once by hand (deploy/BACKUP.md)."
    age = (now_utc() - at).total_seconds()
    if not st.get("ok"):
        return "bad", f"The last backup FAILED ({_ago(age)}): {str(st.get('message') or 'unknown reason')[:120]}. Fix it today."
    if age > 48 * 3600:
        return "bad", f"The last good backup was {_ago(age)}. The nightly backup has stopped; check the schedule on the server."
    size = int(st.get("bytes") or 0)
    size_txt = f"{size / 1_048_576:.1f} MB" if size >= 1_048_576 else f"{max(1, size // 1024)} KB"
    if not st.get("copied"):
        return "warn", f"Last backup {_ago(age)} ({size_txt}), kept on this server only. Add a copy to another place so a disk failure cannot take both (deploy/BACKUP.md, step 3)."
    return "ok", f"Last backup {_ago(age)} ({size_txt}), and a copy is kept off the server."


def maps_check(note: dict) -> tuple:
    """Health line for the free map servers behind "Nearby police stations" and
    "Nearby hospitals" (routers/safety.py keeps the note). They are outside our
    control, so a failure is a warning, with what each server said."""
    def when(d):
        return (_aware(d) + timedelta(hours=5, minutes=30)).strftime("%d %b, %I:%M %p").lstrip("0") + " India time"
    ok_at, fail_at = note.get("ok_at"), note.get("fail_at")
    if not ok_at and not fail_at:
        return "ok", "No search has needed an outside map server yet."
    if ok_at and (not fail_at or _aware(ok_at) >= _aware(fail_at)):
        return "ok", f"The last search that needed an outside map server was answered by {note.get('ok_by') or 'one of them'} on {when(ok_at)}."
    why = "; ".join(f"{f.get('host')}: {str(f.get('why') or 'no answer')[:70]}" for f in (note.get("failed") or []))
    return "warn", (f"No outside map server answered on {when(fail_at)}. Places near a spot searched before still show; a new spot shows "
                    f"\"Could not fetch\" until a server is back. These are free public servers." + (f" They said: {why}." if why else ""))


@router.get("/admin/health")
async def admin_health(_: dict = Depends(require_super_admin)):
    from app.routers.commerce import pay_cfg
    from app.services import shipping as S
    checks = []

    def add(key, name, status, text, to=None):
        checks.append({"key": key, "name": name, "status": status, "text": text, "to": to})
    try:
        await db.users.find_one({}, {"_id": 1})
        add("db", "Database", "ok", "Connected.")
    except Exception:
        add("db", "Database", "bad", "The database did not answer. Tell your developer now.")

    fcm = os.environ.get("FCM_CREDENTIALS_FILE", "").strip()
    add("push", "Push notifications", "ok" if fcm and os.path.exists(fcm) else "bad",
        "Ready." if fcm and os.path.exists(fcm) else "The Firebase file is missing on the server, so NO push message is sent (SOS alerts, order messages, calls).")

    telco = (await db.system_config.find_one({"id": "telco"})) or {}
    sms = bool(os.environ.get("MSG91_AUTHKEY") or telco.get("msg91_authkey"))
    day = now_utc() - timedelta(days=1)
    failed = await db.notifications.count_documents({"status": "failed", "created_at": {"$gte": day}})
    sent = await db.notifications.count_documents({"status": "sent", "created_at": {"$gte": day}})
    add("sms", "SMS / OTP gateway", "bad" if not sms else "warn" if failed > max(5, sent) else "ok",
        ("No SMS key is saved, so OTP cannot be sent." if not sms else f"Last 24 hours: {sent} sent, {failed} failed."), "/admin/otp-settings")

    smtp = bool(os.environ.get("SMTP_HOST") and (os.environ.get("EMAIL_FROM") or os.environ.get("SMTP_USER")))
    add("email", "Email", "ok" if smtp else "warn", "Ready." if smtp else "Email is not set up. The OTP at admin login and password-reset emails need it.")

    try:
        pc = await pay_cfg()
        name = str(pc.get("provider") or "").capitalize()
        dry = bool(pc.get("dry_run"))
        add("pay", "Payment gateway", "bad" if dry else "warn" if "TEST" in str(pc.get("status") or "").upper() else "ok",
            f"{name}: no keys, so no money is taken." if dry else f"{name}: {pc.get('status') or 'ready'}.", "/admin/orders")
    except Exception:
        add("pay", "Payment gateway", "warn", "Could not read the gateway settings.", "/admin/orders")

    cc = await S.courier_cfg()
    attention = await db.qr_orders.count_documents({"shipment.attention": True, "status": {"$ne": "delivered"}})
    add("courier", "Courier partner", "warn" if attention else "ok",
        (f"{attention} parcel(s) need attention." if attention else "Shiprocket connected." if cc["ready"] else "No partner connected (courier details are typed by hand)."),
        "/admin/orders?status=attention" if attention else "/admin/orders")

    a, b = now_utc() - timedelta(days=2), now_utc() - timedelta(minutes=30)
    open_pay = 0
    for coll in (db.qr_orders, db.recharges, db.wallet_recharges, db.service_orders):
        open_pay += await coll.count_documents({"paid": {"$ne": True}, "superseded": {"$ne": True}, "provider": {"$in": ["razorpay", "cashfree"]},
                                                "created_at": {"$gte": a, "$lte": b}})
    add("checkouts", "Payments started but not finished", "ok" if open_pay == 0 else "warn",
        "None in the last 2 days." if open_pay == 0 else f"{open_pay} in the last 2 days. Most are people who closed the payment page. "
        "If a customer says money was cut, press Check payments.")

    sums: dict = {}
    async for g in db.wallet_ledger.aggregate([{"$group": {"_id": "$wallet_id", "sum": {"$sum": "$amount_paise"}}}]):
        sums[g["_id"]] = int(g["sum"])
    wrong = 0
    async for w in db.wallets.find({}).limit(5000):
        if int(w.get("balance_paise") or 0) != sums.get(w["_id"], 0):
            wrong += 1
    add("books", "Wallet books", "ok" if wrong == 0 else "bad",
        "Every wallet balance matches its entries." if wrong == 0 else f"{wrong} wallet(s) do not match their entries. Tell your developer.", "/admin/wallets")

    add("backup", "Database backup", *backup_check())
    add("maps", "Nearby police stations and hospitals", *maps_check((await db.system_config.find_one({"id": "map_servers"})) or {}))

    ea = await EA.alert_settings(db)
    from app.services import comms as _comms
    mail_ok = bool(ea["email_on"] and ea["emails"] and EA.email_ready())
    wa_ok = bool(ea["whatsapp_on"] and ea["whatsapp"] and _comms.whatsapp_live())
    if mail_ok or wa_ok:
        where = " and ".join(x for x in (f"{len(ea['emails'])} email address(es)" if mail_ok else "",
                                         f"{len(ea['whatsapp'])} WhatsApp number(s)" if wa_ok else "") if x)
        add("enquiries", "Website enquiry alerts", "ok", f"New enquiries are sent to {where}.", "/admin/contacts")
    elif ea["emails"] and ea["email_on"] and not EA.email_ready():
        add("enquiries", "Website enquiry alerts", "warn", "An email address is set, but email is not set up on the server, so no alert email goes out.", "/admin/contacts")
    else:
        add("enquiries", "Website enquiry alerts", "warn", "No email or WhatsApp number is set. New website enquiries only show on the Enquiries page.", "/admin/contacts")

    app = await app_settings()
    if app["maintenance_on"] or app["pause_purchases"]:
        add("app", "App notices", "warn", " ".join(x for x in ("The maintenance banner is ON." if app["maintenance_on"] else "",
                                                              "Purchases are PAUSED." if app["pause_purchases"] else "") if x), "/admin/system")
    worst = "bad" if any(c["status"] == "bad" for c in checks) else "warn" if any(c["status"] == "warn" for c in checks) else "ok"
    return {"status": worst, "checks": checks, "checked_at": now_utc().isoformat()}


@router.post("/admin/health/recheck-payments")
async def recheck_payments(_: dict = Depends(require_super_admin)):
    """Ask Cashfree again about payments started in the last 2 days that we
    never saw finish. A paid one is completed now (a missed webhook)."""
    from app.routers.commerce import _complete_by_gateway_order
    from app.services import payments as PAY
    a = now_utc() - timedelta(days=2)
    checked = fixed = 0
    for coll in (db.qr_orders, db.recharges, db.wallet_recharges, db.service_orders):
        async for r in coll.find({"paid": {"$ne": True}, "provider": "cashfree", "created_at": {"$gte": a}}).limit(200):
            checked += 1
            try:
                state, pid = await PAY.cashfree_order_state(r["provider_order_id"], expect_paise=int(r.get("amount_paise") or 0))
                if state == "paid" and await _complete_by_gateway_order(r["provider_order_id"], pid):
                    fixed += 1
            except Exception:
                continue
    return {"ok": True, "checked": checked, "completed": fixed,
            "note": "Razorpay payments are confirmed by Razorpay itself (webhook); check one in the Razorpay dashboard."}


# ---------------------------------------------------------------- sub-distributors
class MoveSubIn(BaseModel):
    parent_id: Optional[str] = None           # None = make it an independent distributor


@router.patch("/admin/vendors/{vendor_id}/parent")
async def admin_move_sub(vendor_id: str, body: MoveSubIn, _: dict = Depends(require_admin)):
    """Move a sub-distributor under another distributor, or make it independent.
    Stock and wallet balance stay with it; commission follows the new
    distributor from the next sale."""
    v = await db.vendors.find_one({"id": vendor_id})
    if not v:
        raise HTTPException(404, "Distributor not found")
    if await db.vendors.count_documents({"parent_vendor_id": vendor_id}):
        raise HTTPException(400, "This distributor has sub-distributors of its own, so it cannot be placed under another one.")
    upd: dict = {"parent_vendor_id": None, "moved_at": now_utc()}
    parent = None
    if body.parent_id:
        if body.parent_id == vendor_id:
            raise HTTPException(400, "Choose a different distributor.")
        parent = await db.vendors.find_one({"id": body.parent_id})
        if not parent:
            raise HTTPException(404, "The distributor to move under was not found.")
        if parent.get("parent_vendor_id"):
            raise HTTPException(400, "A sub-distributor cannot have sub-distributors. Choose a main distributor.")
        s = await W.money_settings()
        limit = parent.get("max_subs")
        limit = int(s["max_subs_per_dealer"]) if limit is None else int(limit)
        if limit and await db.vendors.count_documents({"parent_vendor_id": parent["id"]}) >= limit and v.get("parent_vendor_id") != parent["id"]:
            raise HTTPException(400, f"{parent.get('name')} already has the maximum of {limit} sub-distributors.")
        upd["parent_vendor_id"] = parent["id"]
        top = await W.dealer_pct(parent, s)
        if v.get("commission_pct") is not None and float(v["commission_pct"]) > top:
            upd["commission_pct"] = top          # a sub never earns more than its distributor
    await db.vendors.update_one({"id": vendor_id}, {"$set": upd})
    return {"ok": True, "parent_id": upd["parent_vendor_id"], "parent_name": (parent or {}).get("name"),
            "commission_pct": upd.get("commission_pct", v.get("commission_pct"))}
