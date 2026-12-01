"""Sending QR orders: courier partner settings, booking a pickup, tracking.

  * Super Admin connects a courier partner once (Integrations).
  * The print desk books the pickup for a printed order with one button.
  * Tracking updates arrive by webhook (and a slow background check); each one
    is saved on the order, moves the order to the right stage and sends the
    customer a message.
"""
from __future__ import annotations

import hmac
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from app.db import db
from app.security import admin_perms, require_admin, require_super_admin
from app.services import shipping as S
from app.utils import now_utc

router = APIRouter()

WEBHOOK_PATH = "/api/courier/updates"       # the partner does not allow its own name in this address


def _aware(d):
    return d.replace(tzinfo=timezone.utc) if isinstance(d, datetime) and d.tzinfo is None else d


async def _push(recipients, data: dict) -> None:
    try:
        from app.services.fcm import send_push
        await send_push(recipients, data, ttl_seconds=86400)     # a parcel message is still useful a day later
    except Exception:
        pass


async def _order_desk_ids() -> list:
    return [a["id"] async for a in db.users.find({"is_admin": True, "suspended": {"$ne": True}})
            if "orders" in admin_perms(a)]


def _merge_events(old: list, new: list) -> list:
    seen, out = set(), []
    for e in list(new or []) + list(old or []):
        at = _aware(e.get("at"))
        if not isinstance(at, datetime) or not e.get("text"):
            continue
        key = (at.strftime("%Y%m%d%H%M"), e["text"].lower())
        if key in seen:
            continue
        seen.add(key)
        out.append({**e, "at": at})
    out.sort(key=lambda e: e["at"], reverse=True)
    return out[:60]


async def apply_tracking(order: dict, info: dict) -> dict:
    """Save one tracking update on the order. When the parcel reaches a new
    stage the order moves with it and the customer gets one message."""
    from app.routers import commerce as cm
    ship = dict(order.get("shipment") or {})
    old, stage = ship.get("stage"), info.get("stage") or "unknown"
    if stage == "unknown":
        stage = old or "booked"
    rank = lambda s: S.STAGES.index(s) if s in S.STAGES else -1
    if old == "delivered" or (stage in S.STAGES and old in S.STAGES and rank(stage) < rank(old)):
        stage = old                                   # an older update that arrived late
    problem = stage in S.PROBLEM_STAGES or stage.startswith("rto")
    ship.update({
        "stage": stage, "label": info.get("label") or ship.get("label"),
        "events": _merge_events(ship.get("events"), info.get("events")),
        "etd": info.get("etd") or ship.get("etd"), "last_sync_at": now_utc(), "attention": problem,
    })
    if info.get("courier") and not ship.get("courier"):
        ship["courier"] = info["courier"]
    if info.get("track_url"):
        ship["track_url"] = info["track_url"]
    if ship.get("awb") and not ship.get("track_url") and ship.get("provider") == "shiprocket":
        ship["track_url"] = f"https://shiprocket.co/tracking/{ship['awb']}"
    notified = list(ship.get("notified") or [])
    tell = stage != old and stage not in notified
    if tell:
        notified.append(stage)
        ship["notified"] = notified
    upd = {"shipment": ship}
    if ship.get("awb"):
        upd.update({"courier": ship.get("courier"), "tracking_no": ship["awb"], "tracking_url": ship.get("track_url")})
    await db.qr_orders.update_one({"id": order["id"]}, {"$set": upd})

    target = S.STAGE_ORDER_STATUS.get(stage)
    cur = order.get("status")
    if target and cur in cm.ORDER_FLOW and cm.ORDER_FLOW.index(target) > cm.ORDER_FLOW.index(cur) and order.get("paid"):
        fresh = await db.qr_orders.find_one({"id": order["id"]})
        await cm.advance_order(fresh, target)
    if tell:
        key = "rto" if stage.startswith("rto") else stage
        if key in S.STAGE_TEXT:
            title, msg = S.STAGE_TEXT[key]
            fill = {"courier": ship.get("courier") or "The courier", "awb": ship.get("awb") or ""}
            await _push([order["user_id"]], {"type": "order_tracking", "title": title, "message": msg.format(**fill),
                                            "event_id": f"{order['id']}-{stage}", "action_url": f"/orders/{order['id']}"})
        if problem:
            await _push(await _order_desk_ids(), {
                "type": "order_problem", "title": "A parcel needs attention",
                "message": f"{order.get('number_plate') or 'QR order'} · {ship.get('label') or stage.replace('_', ' ')}",
                "event_id": f"{order['id']}-{stage}-desk", "action_url": "/admin/orders?status=attention"})
    return ship


async def book_for_order(order: dict, admin: Optional[dict], state: Optional[str] = None, package: Optional[dict] = None) -> dict:
    cfg = await S.courier_cfg()
    if not cfg["ready"]:
        raise HTTPException(400, "No courier partner is connected. Ask the Super Admin to connect one in Integrations.")
    if not order.get("paid"):
        raise HTTPException(400, "This order is not paid yet.")
    if order.get("status") == "delivered":
        raise HTTPException(400, "This order is already delivered.")
    if (order.get("shipment") or {}).get("awb") and (order.get("shipment") or {}).get("pickup_requested"):
        raise HTTPException(400, "The courier is already booked for this order.")
    if not order.get("address"):
        raise HTTPException(400, "This order has no delivery address.")
    pkg = {k: int((package or {}).get(k) or cfg[k]) for k in S.PACKAGE_DEFAULTS}
    st = (state or "").strip() or S.state_from_pin((order.get("address") or {}).get("pincode"))
    customer = await db.users.find_one({"id": order["user_id"]}) or {}
    try:
        ship = await S.sr_book(order, customer, pkg, st)
    except ValueError as e:
        raise HTTPException(400, str(e))
    except RuntimeError as e:
        raise HTTPException(502, str(e))
    ship["booked_by_name"] = (admin or {}).get("name")
    await db.qr_orders.update_one({"id": order["id"]}, {"$set": {"shipment": ship}})
    fresh = await db.qr_orders.find_one({"id": order["id"]})
    stage = "pickup_scheduled" if ship.get("pickup_requested") else "booked"
    text = f"Pickup booked with {ship.get('courier')}" if ship.get("pickup_requested") else f"Courier assigned: {ship.get('courier')}"
    return await apply_tracking(fresh, {"stage": stage, "label": text, "events": [{"at": now_utc(), "text": text, "place": None, "stage": stage}]})


async def auto_book(oid: str, admin: Optional[dict]):
    """Book the courier right after "Printed" when that switch is on."""
    cfg = await S.courier_cfg()
    if not (cfg["ready"] and cfg["auto_book"]):
        return None
    order = await db.qr_orders.find_one({"id": oid})
    if not order or (order.get("shipment") or {}).get("awb"):
        return None
    try:
        return await book_for_order(order, admin)
    except HTTPException as e:
        await db.qr_orders.update_one({"id": oid}, {"$set": {"shipment_error": str(e.detail)[:300]}})
        return None


# ---------------------------------------------------------------- settings (Super Admin)
class CourierSettingsIn(BaseModel):
    provider: Optional[str] = None                      # "shiprocket" or "manual"
    email: Optional[str] = Field(default=None, max_length=254)
    password: Optional[str] = Field(default=None, max_length=200)     # empty = keep the saved one
    pickup_location: Optional[str] = Field(default=None, max_length=80)
    auto_book: Optional[bool] = None
    weight_g: Optional[int] = Field(default=None, ge=10, le=20000)
    length_cm: Optional[int] = Field(default=None, ge=1, le=150)
    breadth_cm: Optional[int] = Field(default=None, ge=1, le=150)
    height_cm: Optional[int] = Field(default=None, ge=1, le=150)


def _hook_url(request: Optional[Request]) -> str:
    from app.routers.commerce import _api_base
    base = _api_base() or (str(request.base_url).rstrip("/") if request is not None else "")
    return base + WEBHOOK_PATH


async def _settings_out(request: Optional[Request]) -> dict:
    cfg = await S.courier_cfg()
    url = _hook_url(request)
    low = url.lower()
    return {
        "provider": cfg["provider"], "ready": cfg["ready"], "from_server": cfg["from_server"],
        "email": cfg["email"], "has_password": bool(cfg["password"]), "password_masked": S.mask_secret(cfg["password"]),
        "pickup_location": cfg["pickup_location"], "auto_book": cfg["auto_book"],
        **{k: cfg[k] for k in S.PACKAGE_DEFAULTS},
        "webhook_url": url, "webhook_token": await S.ensure_webhook_token(),
        # the partner refuses an address that has its own short names in it
        "webhook_url_ok": not any(w in low for w in ("shiprocket", "kartrocket", "sr", "kr")),
    }


@router.get("/admin/integrations/courier")
async def courier_settings(request: Request, _: dict = Depends(require_super_admin)):
    return await _settings_out(request)


@router.put("/admin/integrations/courier")
async def courier_settings_save(body: CourierSettingsIn, request: Request, _: dict = Depends(require_super_admin)):
    upd: dict = {}
    if body.provider is not None:
        upd["provider"] = "shiprocket" if body.provider == "shiprocket" else "manual"
    if body.email is not None:
        upd["email"] = body.email.strip().lower()
    if body.password:
        upd["password"] = body.password
    if body.pickup_location is not None:
        upd["pickup_location"] = body.pickup_location.strip()
    if body.auto_book is not None:
        upd["auto_book"] = bool(body.auto_book)
    for k in S.PACKAGE_DEFAULTS:
        v = getattr(body, k)
        if v is not None:
            upd[k] = int(v)
    if upd:
        upd["updated_at"] = now_utc()
        await db.app_settings.update_one({"_id": "courier"}, {"$set": upd}, upsert=True)
        if "email" in upd or "password" in upd:
            await db.app_settings.delete_one({"_id": "courier_token"})       # sign in again with the new details
    return await _settings_out(request)


@router.post("/admin/integrations/courier/test")
async def courier_settings_test(_: dict = Depends(require_super_admin)):
    """Sign in to the partner and read the pickup addresses saved there."""
    cfg = await S.courier_cfg()
    if not (cfg["email"] and cfg["password"]):
        raise HTTPException(400, "Enter the API user email and password first, then save.")
    try:
        await S._sr_token(force=True)
        places = await S.sr_pickup_locations()
    except RuntimeError as e:
        raise HTTPException(400, str(e))
    except Exception:
        raise HTTPException(502, "Could not reach the courier partner. Try again in a minute.")
    names = [p["name"] for p in places]
    return {"ok": True, "pickup_locations": places,
            "pickup_ok": bool(cfg["pickup_location"]) and cfg["pickup_location"] in names}


# ---------------------------------------------------------------- one order (print desk)
async def _order(oid: str) -> dict:
    o = await db.qr_orders.find_one({"id": oid})
    if not o:
        raise HTTPException(404, "Order not found")
    return o


@router.get("/admin/orders/{oid}/shipment")
async def order_shipment(oid: str, _: dict = Depends(require_admin)):
    o = await _order(oid)
    cfg = await S.courier_cfg()
    a = o.get("address") or {}
    return {"shipment": S.ship_public(o, admin=True), "error": o.get("shipment_error"),
            "courier_ready": cfg["ready"], "provider": cfg["provider"],
            "suggest": {"state": S.state_from_pin(a.get("pincode")), **{k: cfg[k] for k in S.PACKAGE_DEFAULTS}},
            "address": a, "status": o.get("status"), "paid": bool(o.get("paid"))}


class BookIn(BaseModel):
    state: Optional[str] = Field(default=None, max_length=60)
    weight_g: Optional[int] = Field(default=None, ge=10, le=20000)
    length_cm: Optional[int] = Field(default=None, ge=1, le=150)
    breadth_cm: Optional[int] = Field(default=None, ge=1, le=150)
    height_cm: Optional[int] = Field(default=None, ge=1, le=150)


@router.post("/admin/orders/{oid}/shipment/book")
async def order_shipment_book(oid: str, body: BookIn, admin: dict = Depends(require_admin)):
    o = await _order(oid)
    await book_for_order(o, admin, state=body.state, package=body.model_dump())
    await db.qr_orders.update_one({"id": oid}, {"$unset": {"shipment_error": ""}})
    return {"ok": True, "shipment": S.ship_public(await _order(oid), admin=True)}


@router.post("/admin/orders/{oid}/shipment/refresh")
async def order_shipment_refresh(oid: str, _: dict = Depends(require_admin)):
    o = await _order(oid)
    ship = o.get("shipment") or {}
    if ship.get("provider") != "shiprocket" or not ship.get("awb"):
        raise HTTPException(400, "This order was not booked through the courier partner.")
    try:
        info = await S.sr_track(ship["awb"])
    except Exception:
        raise HTTPException(502, "Could not reach the courier partner. Try again in a minute.")
    if info:
        await apply_tracking(o, info)
    return {"ok": True, "updated": bool(info), "shipment": S.ship_public(await _order(oid), admin=True)}


@router.post("/admin/orders/{oid}/shipment/cancel")
async def order_shipment_cancel(oid: str, admin: dict = Depends(require_admin)):
    """Cancel a booking before the courier has collected the parcel."""
    o = await _order(oid)
    ship = o.get("shipment") or {}
    if not ship.get("shipment_id"):
        raise HTTPException(400, "No courier is booked for this order.")
    if ship.get("stage") in ("picked_up", "in_transit", "at_destination", "out_for_delivery", "delivered"):
        raise HTTPException(400, "The courier already has the parcel, so the booking cannot be cancelled here.")
    try:
        ok = await S.sr_cancel(ship.get("partner_order_id"))
    except Exception:
        ok = False
    if not ok:
        raise HTTPException(502, "The courier partner did not cancel the booking. Cancel it in their panel, then try again.")
    await db.qr_orders.update_one({"id": oid}, {
        "$set": {"shipment_cancelled": {**ship, "cancelled_at": now_utc(), "cancelled_by_name": admin.get("name")},
                 "courier": None, "tracking_no": None, "tracking_url": None},
        "$unset": {"shipment": ""}, "$inc": {"ship_attempts": 1}})
    return {"ok": True}


# ---------------------------------------------------------------- tracking updates from the partner
@router.post("/courier/updates")
async def courier_updates(request: Request):
    """Tracking webhook. Always answers 200 (the partner asks for that); an
    update without the right token is ignored."""
    cfg = await S.courier_cfg()
    token = request.headers.get("x-api-key") or ""
    if not cfg["webhook_token"] or not hmac.compare_digest(token, cfg["webhook_token"]):
        return {"ok": True}
    try:
        body = await request.json()
    except Exception:
        return {"ok": True}
    if not isinstance(body, dict):
        return {"ok": True}
    info = S.parse_webhook(body)
    if not info["awb"]:
        return {"ok": True}
    order = await db.qr_orders.find_one({"shipment.awb": info["awb"]})
    if order:
        try:
            await apply_tracking(order, info)
        except Exception:
            pass
    return {"ok": True}


async def sync_active_shipments(limit: int = 40) -> int:
    """Background safety net: ask the partner about parcels still on the way
    (in case a webhook was missed). Oldest check first."""
    cfg = await S.courier_cfg()
    if not cfg["ready"]:
        return 0
    since = now_utc() - timedelta(days=30)
    q = {"shipment.provider": "shiprocket", "shipment.awb": {"$nin": [None, ""]},
         "shipment.stage": {"$nin": list(S.FINAL_STAGES)}, "shipment.booked_at": {"$gte": since}}
    n = 0
    async for o in db.qr_orders.find(q).sort("shipment.last_sync_at", 1).limit(limit):
        try:
            info = await S.sr_track(o["shipment"]["awb"])
            if info:
                await apply_tracking(o, info)
                n += 1
            else:
                await db.qr_orders.update_one({"id": o["id"]}, {"$set": {"shipment.last_sync_at": now_utc()}})
        except Exception:
            continue
    return n
