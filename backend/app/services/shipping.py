"""Courier partner behind one small interface.

A QR order is printed, packed and handed to a courier. With a courier partner
connected the print desk books the pickup with one button; the partner returns
the tracking (AWB) number and a label, and then keeps sending tracking updates
(picked up, in transit, out for delivery, delivered). Every update is saved on
the order, moves the order to the right stage and sends the customer a message.

Partners: "shiprocket" (one account, many couriers) or "manual" (no API: the
admin types the courier name and tracking number).

Shiprocket follows its public API:
  * login with an API user (email + password) -> token valid for 240 hours;
  * create the order, assign an AWB, ask for a pickup, get the label;
  * tracking by AWB, and a webhook that carries the token in `x-api-key`.
Docs: https://apidocs.shiprocket.in/  and
https://support.shiprocket.in/support/solutions/articles/43000337456
"""
from __future__ import annotations

import os
import re
import secrets
from datetime import datetime, timedelta, timezone
from typing import List, Optional, Tuple

from app.db import db
from app.utils import now_utc

SHIPROCKET_BASE = "https://apiv2.shiprocket.in/v1/external"
TOKEN_LIFE_HOURS = 200                     # the token lasts 240 hours; renew a little early

PACKAGE_DEFAULTS = {"weight_g": 50, "length_cm": 22, "breadth_cm": 11, "height_cm": 1}

# Our own stages, in the order a parcel normally moves through them.
STAGES = ["booked", "pickup_scheduled", "out_for_pickup", "picked_up", "in_transit", "at_destination",
          "out_for_delivery", "delivered"]
PROBLEM_STAGES = {"failed_attempt", "rto", "cancelled", "lost"}
FINAL_STAGES = {"delivered", "cancelled", "lost", "rto_delivered"}

# What the customer reads at each stage (title, message). {courier} and {awb} are filled in.
STAGE_TEXT = {
    "booked": ("Your QR is packed", "{courier} will collect it soon. Tracking number {awb}."),
    "pickup_scheduled": ("Courier pickup is booked", "{courier} will collect your parcel. Tracking number {awb}."),
    "out_for_pickup": ("Courier is coming to collect your parcel", "{courier} · tracking number {awb}."),
    "picked_up": ("Your Nek Sathi QR is shipped", "Picked up by {courier}. Tracking number {awb}."),
    "in_transit": ("Your parcel is on the way", "{courier} · tracking number {awb}."),
    "at_destination": ("Your parcel has reached your city", "It will be out for delivery soon."),
    "out_for_delivery": ("Out for delivery today", "Please keep your phone on. {courier} will bring your Nek Sathi QR."),
    "delivered": ("Delivered", "Your Nek Sathi QR has reached you. Stick it and scan once to check."),
    "failed_attempt": ("Delivery could not be done", "The courier will try again. Please keep your phone reachable."),
    "rto": ("Your parcel is coming back to us", "The courier could not deliver it. Our team will contact you."),
    "cancelled": ("Shipment cancelled", "This shipment was cancelled. We will send it again."),
    "lost": ("There is a problem with your parcel", "Our team is checking with the courier and will contact you."),
}
# Which order status a stage means (None = the order status does not change).
STAGE_ORDER_STATUS = {"picked_up": "shipped", "in_transit": "shipped", "at_destination": "shipped",
                      "out_for_delivery": "out_for_delivery", "delivered": "delivered"}

# Shiprocket status ids -> our stage. The label text is also read, so a new id still lands sensibly.
_SR_IDS = {1: "booked", 2: "booked", 5: "booked", 52: "booked", 3: "pickup_scheduled", 4: "pickup_scheduled",
           15: "pickup_scheduled", 19: "out_for_pickup", 42: "picked_up", 51: "picked_up", 6: "in_transit",
           18: "in_transit", 22: "in_transit", 39: "in_transit", 48: "in_transit", 38: "at_destination",
           17: "out_for_delivery", 7: "delivered", 21: "failed_attempt", 13: "pickup_scheduled",
           20: "pickup_scheduled", 9: "rto", 14: "rto", 40: "rto", 41: "rto", 46: "rto", 10: "rto_delivered",
           8: "cancelled", 16: "cancelled", 45: "cancelled", 12: "lost", 24: "lost", 25: "lost", 44: "lost"}


def stage_of(label: Optional[str], status_id=None) -> str:
    """Our stage for a courier status (by id first, then by the words)."""
    try:
        sid = int(status_id)
    except (TypeError, ValueError):
        sid = None
    if sid in _SR_IDS:
        return _SR_IDS[sid]
    t = (label or "").lower()
    if "rto" in t or "return" in t:
        return "rto_delivered" if "deliver" in t else "rto"
    if "undeliver" in t or "not deliver" in t or "attempt" in t or "ndr" in t:
        return "failed_attempt"
    if "cancel" in t:
        return "cancelled"
    if "lost" in t or "damage" in t or "destroy" in t:
        return "lost"
    if "out for delivery" in t:
        return "out_for_delivery"
    if "deliver" in t:
        return "delivered"
    if "out for pickup" in t:
        return "out_for_pickup"
    if "picked" in t or "handover" in t:
        return "picked_up"
    if "destination" in t or "reached" in t:
        return "at_destination"
    if "transit" in t or "shipped" in t or "dispatch" in t:
        return "in_transit"
    if "pickup" in t:
        return "pickup_scheduled"
    if "awb" in t or "label" in t or "manifest" in t or "book" in t or t.strip() == "new":
        return "booked"
    return "unknown"


# First digits of an Indian PIN code -> state (most specific match wins).
_PIN_STATE = {
    "11": "Delhi", "12": "Haryana", "13": "Haryana", "14": "Punjab", "15": "Punjab", "16": "Punjab",
    "160": "Chandigarh", "17": "Himachal Pradesh", "18": "Jammu and Kashmir", "19": "Jammu and Kashmir", "194": "Ladakh",
    "20": "Uttar Pradesh", "21": "Uttar Pradesh", "22": "Uttar Pradesh", "23": "Uttar Pradesh", "24": "Uttar Pradesh",
    "25": "Uttar Pradesh", "26": "Uttar Pradesh", "27": "Uttar Pradesh", "28": "Uttar Pradesh",
    "248": "Uttarakhand", "249": "Uttarakhand", "263": "Uttarakhand",
    "30": "Rajasthan", "31": "Rajasthan", "32": "Rajasthan", "33": "Rajasthan", "34": "Rajasthan",
    "36": "Gujarat", "37": "Gujarat", "38": "Gujarat", "39": "Gujarat",
    "3962": "Dadra and Nagar Haveli and Daman and Diu", "362520": "Dadra and Nagar Haveli and Daman and Diu",
    "40": "Maharashtra", "41": "Maharashtra", "42": "Maharashtra", "43": "Maharashtra", "44": "Maharashtra", "403": "Goa",
    "45": "Madhya Pradesh", "46": "Madhya Pradesh", "47": "Madhya Pradesh", "48": "Madhya Pradesh", "49": "Chhattisgarh",
    "50": "Telangana", "51": "Andhra Pradesh", "52": "Andhra Pradesh", "53": "Andhra Pradesh",
    "56": "Karnataka", "57": "Karnataka", "58": "Karnataka", "59": "Karnataka",
    "60": "Tamil Nadu", "61": "Tamil Nadu", "62": "Tamil Nadu", "63": "Tamil Nadu", "64": "Tamil Nadu",
    "605": "Puducherry", "67": "Kerala", "68": "Kerala", "69": "Kerala", "682": "Kerala", "6825": "Lakshadweep",
    "70": "West Bengal", "71": "West Bengal", "72": "West Bengal", "73": "West Bengal", "74": "West Bengal",
    "737": "Sikkim", "744": "Andaman and Nicobar Islands",
    "75": "Odisha", "76": "Odisha", "77": "Odisha", "78": "Assam",
    "790": "Arunachal Pradesh", "791": "Arunachal Pradesh", "792": "Arunachal Pradesh", "793": "Meghalaya", "794": "Meghalaya",
    "795": "Manipur", "796": "Mizoram", "797": "Nagaland", "798": "Nagaland", "799": "Tripura",
    "80": "Bihar", "81": "Bihar", "82": "Bihar", "83": "Jharkhand", "84": "Bihar", "85": "Bihar",
    "814": "Jharkhand", "815": "Jharkhand", "816": "Jharkhand", "822": "Jharkhand", "825": "Jharkhand", "826": "Jharkhand",
    "827": "Jharkhand", "828": "Jharkhand", "829": "Jharkhand",
}


def state_from_pin(pin: Optional[str]) -> str:
    """Best guess of the state from a PIN code (the admin can correct it before booking)."""
    d = "".join(ch for ch in str(pin or "") if ch.isdigit())
    for n in (6, 4, 3, 2):
        if len(d) >= n and d[:n] in _PIN_STATE:
            return _PIN_STATE[d[:n]]
    return ""


def mask_secret(v: Optional[str]) -> Optional[str]:
    v = (v or "").strip()
    return ("••••" + v[-2:]) if len(v) >= 6 else ("••••" if v else None)


async def courier_cfg() -> dict:
    """Courier settings. Values set on the server (environment) win over the
    ones saved from the admin panel."""
    s = (await db.app_settings.find_one({"_id": "courier"})) or {}
    env_email, env_pw = os.environ.get("SHIPROCKET_EMAIL", "").strip(), os.environ.get("SHIPROCKET_PASSWORD", "").strip()
    email = env_email or (s.get("email") or "").strip()
    password = env_pw or (s.get("password") or "")
    provider = "shiprocket" if s.get("provider") == "shiprocket" else "manual"
    pkg = {k: int(s.get(k) or v) for k, v in PACKAGE_DEFAULTS.items()}
    ready = provider == "shiprocket" and bool(email and password and (s.get("pickup_location") or "").strip())
    return {"provider": provider, "email": email, "password": password, "from_server": bool(env_email and env_pw),
            "pickup_location": (s.get("pickup_location") or "").strip(), "auto_book": bool(s.get("auto_book")),
            "webhook_token": s.get("webhook_token") or "", "ready": ready, **pkg}


async def ensure_webhook_token() -> str:
    s = (await db.app_settings.find_one({"_id": "courier"})) or {}
    if s.get("webhook_token"):
        return s["webhook_token"]
    tok = secrets.token_urlsafe(24)
    await db.app_settings.update_one({"_id": "courier"}, {"$set": {"webhook_token": tok}}, upsert=True)
    return tok


# ---------------------------------------------------------------- Shiprocket HTTP
async def _http(method: str, url: str, *, json=None, params=None, headers=None) -> Tuple[int, dict]:
    """One HTTP call. Tests replace this function."""
    import httpx
    async with httpx.AsyncClient(timeout=25) as client:
        r = await client.request(method, url, json=json, params=params, headers=headers)
    try:
        body = r.json()
    except Exception:
        body = {}
    return r.status_code, body if isinstance(body, dict) else {"items": body}


async def _sr_token(force: bool = False) -> str:
    cfg = await courier_cfg()
    if not (cfg["email"] and cfg["password"]):
        raise RuntimeError("The courier partner is not set up yet.")
    saved = (await db.app_settings.find_one({"_id": "courier_token"})) or {}
    at = saved.get("at")
    if at is not None and at.tzinfo is None:
        at = at.replace(tzinfo=timezone.utc)
    if (not force and saved.get("token") and saved.get("email") == cfg["email"] and at
            and now_utc() - at < timedelta(hours=TOKEN_LIFE_HOURS)):
        return saved["token"]
    status, data = await _http("POST", SHIPROCKET_BASE + "/auth/login", json={"email": cfg["email"], "password": cfg["password"]})
    token = data.get("token")
    if status >= 300 or not token:
        raise RuntimeError(data.get("message") or "Shiprocket did not accept the API user email or password.")
    await db.app_settings.update_one({"_id": "courier_token"}, {"$set": {"token": token, "email": cfg["email"], "at": now_utc()}}, upsert=True)
    return token


async def _sr(method: str, path: str, *, json=None, params=None) -> Tuple[int, dict]:
    """A Shiprocket call with the login token (renewed once if it was refused)."""
    for attempt in (0, 1):
        token = await _sr_token(force=attempt == 1)
        status, data = await _http(method, SHIPROCKET_BASE + path, json=json, params=params,
                                   headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"})
        if status != 401:
            return status, data
    return status, data


def _err(data: dict, fallback: str) -> str:
    msg = data.get("message") or data.get("error") or ""
    errs = data.get("errors")
    if isinstance(errs, dict):
        parts = []
        for v in errs.values():
            parts.extend(v if isinstance(v, list) else [v])
        msg = (msg + " " + "; ".join(str(p) for p in parts[:4])).strip()
    return (str(msg).strip() or fallback)[:300]


async def sr_pickup_locations() -> List[dict]:
    status, data = await _sr("GET", "/settings/company/pickup")
    if status >= 300:
        raise RuntimeError(_err(data, f"Shiprocket error (HTTP {status})"))
    rows = ((data.get("data") or {}).get("shipping_address")) or []
    return [{"name": r.get("pickup_location"), "city": r.get("city"), "pin": str(r.get("pin_code") or "")}
            for r in rows if r.get("pickup_location")]


def _phone10(p: Optional[str]) -> str:
    d = "".join(ch for ch in (p or "") if ch.isdigit())
    return d[-10:] if len(d) >= 10 else ""


async def sr_book(order: dict, customer: dict, package: dict, state: str) -> dict:
    """Create the shipment, get the AWB, ask for the pickup and fetch the label.
    Each step that worked is kept, so a second try continues where the first stopped."""
    cfg = await courier_cfg()
    a = order.get("address") or {}
    ship = dict(order.get("shipment") or {})
    name = " ".join(str(a.get("name") or customer.get("name") or "Customer").split())
    first, _, last = name.partition(" ")
    phone = _phone10(a.get("phone")) or _phone10(customer.get("phone"))
    pin = "".join(ch for ch in str(a.get("pincode") or "") if ch.isdigit())
    if len(pin) != 6 or not phone or not a.get("line1") or not a.get("city") or not state:
        raise ValueError("The address needs a 6-digit PIN code, a 10-digit mobile number, the city and the state.")
    amount = max(1, round(int(order.get("amount_paise") or 0) / 100)) or 1
    if not ship.get("shipment_id"):
        created = (order.get("created_at") or now_utc()) + timedelta(hours=5, minutes=30)      # India time
        tries = int(order.get("ship_attempts") or 0)       # a cancelled booking needs a new number at the partner
        body = {
            "order_id": "NS-" + order["id"].replace("-", "")[:20] + (f"-{tries + 1}" if tries else ""),
            "order_date": created.strftime("%Y-%m-%d %H:%M"),
            "pickup_location": cfg["pickup_location"],
            "billing_customer_name": first[:50], "billing_last_name": last[:50],
            "billing_address": str(a.get("line1"))[:190],
            "billing_address_2": ", ".join(x for x in (a.get("line2"), a.get("landmark")) if x)[:190],
            "billing_city": str(a.get("city"))[:50], "billing_pincode": pin, "billing_state": state, "billing_country": "India",
            "billing_email": customer.get("email") or "orders@neksathi.in", "billing_phone": phone,
            "shipping_is_billing": True,
            "order_items": [{"name": "Nek Sathi QR sticker", "sku": "NKS-QR-" + (order.get("product_type") or "vehicle"),
                             "units": 1, "selling_price": amount}],
            "payment_method": "Prepaid", "sub_total": amount,
            "length": package["length_cm"], "breadth": package["breadth_cm"], "height": package["height_cm"],
            "weight": round(package["weight_g"] / 1000, 3),
        }
        status, data = await _sr("POST", "/orders/create/adhoc", json=body)
        if status >= 300 or not data.get("shipment_id"):
            raise RuntimeError(_err(data, f"Shiprocket could not create the shipment (HTTP {status})"))
        ship.update({"provider": "shiprocket", "partner_order_id": str(data.get("order_id") or ""),
                     "shipment_id": data["shipment_id"], "booked_at": now_utc()})
        await db.qr_orders.update_one({"id": order["id"]}, {"$set": {"shipment": ship}})
    if not ship.get("awb"):
        status, data = await _sr("POST", "/courier/assign/awb", json={"shipment_id": ship["shipment_id"]})
        d = ((data.get("response") or {}).get("data")) or {}
        if status >= 300 or not d.get("awb_code"):
            raise RuntimeError(_err(data if data.get("message") else (data.get("response") or data),
                                    "No courier could be assigned for this PIN code. Check the address or your Shiprocket wallet."))
        ship.update({"awb": str(d["awb_code"]), "courier": d.get("courier_name") or "Courier"})
        await db.qr_orders.update_one({"id": order["id"]}, {"$set": {"shipment": ship}})
    if not ship.get("pickup_requested"):
        status, data = await _sr("POST", "/courier/generate/pickup", json={"shipment_id": [ship["shipment_id"]]})
        r = data.get("response") or {}
        ok = status < 300 and (data.get("pickup_status") in (1, "1", True) or r)
        # "already scheduled" is fine: the courier knows about the parcel
        if ok or "already" in str(data.get("message") or "").lower():
            ship.update({"pickup_requested": True, "pickup_text": (r.get("data") if isinstance(r.get("data"), str) else None),
                         "pickup_scheduled": r.get("pickup_scheduled_date") if isinstance(r, dict) else None})
        else:
            ship["pickup_error"] = _err(data, "The pickup could not be booked. Book it from the Shiprocket panel.")
    if not ship.get("label_url"):
        try:
            status, data = await _sr("POST", "/courier/generate/label", json={"shipment_id": [ship["shipment_id"]]})
            if status < 300 and data.get("label_url"):
                ship["label_url"] = data["label_url"]
        except Exception:
            pass
    return ship


def _parse_time(v) -> Optional[datetime]:
    """Courier times come as text in India time ("2026-12-02 10:20:00" or "02 12 2026 10:20:00")."""
    if isinstance(v, datetime):
        return v if v.tzinfo else v.replace(tzinfo=timezone.utc)
    t = str(v or "").strip()
    if not t:
        return None
    ist = timezone(timedelta(hours=5, minutes=30))
    for fmt in ("%Y-%m-%d %H:%M:%S", "%d %m %Y %H:%M:%S", "%Y-%m-%dT%H:%M:%S", "%d-%m-%Y %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d"):
        try:
            return datetime.strptime(t[:19] if "T" in t or len(t) >= 19 else t, fmt).replace(tzinfo=ist).astimezone(timezone.utc)
        except ValueError:
            continue
    return None


def _events(scans) -> List[dict]:
    out = []
    for s in scans or []:
        if not isinstance(s, dict):
            continue
        label = s.get("sr-status-label") or s.get("status") or ""
        text = re.sub(r"\s+", " ", str(s.get("activity") or label or "")).strip()[:160]
        at = _parse_time(s.get("date"))
        if not text or not at:
            continue
        out.append({"at": at, "text": text, "place": re.sub(r"\s+", " ", str(s.get("location") or "")).strip()[:80] or None,
                    "stage": stage_of(str(label), s.get("sr-status"))})
    out.sort(key=lambda e: e["at"], reverse=True)
    return out[:60]


def parse_webhook(body: dict) -> dict:
    """A Shiprocket tracking webhook -> {awb, label, stage, events, etd, courier}."""
    label = str(body.get("current_status") or body.get("shipment_status") or "")
    return {"awb": str(body.get("awb") or "").strip(), "label": label,
            "stage": stage_of(label, body.get("current_status_id") or body.get("shipment_status_id")),
            "events": _events(body.get("scans")), "etd": _parse_time(body.get("etd")),
            "courier": body.get("courier_name") or None}


async def sr_track(awb: str) -> Optional[dict]:
    """Ask Shiprocket where a parcel is. None when it has no news yet."""
    status, data = await _sr("GET", f"/courier/track/awb/{awb}")
    td = data.get("tracking_data") or {}
    if status >= 300 or not td:
        return None
    first = (td.get("shipment_track") or [{}])[0] or {}
    label = str(first.get("current_status") or "")
    events = _events(td.get("shipment_track_activities"))
    if not label and not events:
        return None
    return {"awb": awb, "label": label, "stage": stage_of(label, td.get("shipment_status")), "events": events,
            "etd": _parse_time(td.get("etd") or first.get("edd")), "courier": None, "track_url": td.get("track_url") or None}


async def sr_cancel(partner_order_id: str) -> bool:
    try:
        ids = [int(partner_order_id)]
    except (TypeError, ValueError):
        return False
    status, _ = await _sr("POST", "/orders/cancel", json={"ids": ids})
    return status < 300


def _aware(d):
    return d.replace(tzinfo=timezone.utc) if isinstance(d, datetime) and d.tzinfo is None else d


def stage_title(stage: Optional[str]) -> Optional[str]:
    key = "rto" if (stage or "").startswith("rto") else stage
    return STAGE_TEXT[key][0] if key in STAGE_TEXT else None


def ship_public(order: dict, admin: bool = False) -> Optional[dict]:
    """What the customer (and the admin) sees about the parcel."""
    ship = order.get("shipment") or {}
    if not ship.get("awb") and not ship.get("shipment_id"):
        return None
    iso = lambda d: _aware(d).isoformat() if isinstance(d, datetime) else d
    out = {
        "stage": ship.get("stage"), "title": stage_title(ship.get("stage")), "label": ship.get("label"),
        "courier": ship.get("courier"), "awb": ship.get("awb"), "etd": iso(ship.get("etd")),
        "track_url": ship.get("track_url"), "attention": bool(ship.get("attention")),
        "events": [{"at": iso(e.get("at")), "text": e.get("text"), "place": e.get("place")} for e in (ship.get("events") or [])[:40]],
    }
    if admin:
        out.update({"provider": ship.get("provider"), "label_url": ship.get("label_url"),
                    "pickup_requested": bool(ship.get("pickup_requested")), "pickup_text": ship.get("pickup_text"),
                    "pickup_error": ship.get("pickup_error"), "booked_at": iso(ship.get("booked_at")),
                    "last_sync_at": iso(ship.get("last_sync_at")), "booked_by_name": ship.get("booked_by_name")})
    return out
