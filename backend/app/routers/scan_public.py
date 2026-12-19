from __future__ import annotations

from datetime import timedelta
from urllib.parse import quote_plus
from typing import List, Literal, Optional
from fastapi import APIRouter, Depends, File, HTTPException, Request, Response, UploadFile
from app.services import comms
from app.config import log
from app.db import db
from app.ratelimit import rate_limit
from app.routers.commerce import plan_blocked, plan_state
from app.routers.blocked import is_number_blocked
from app.routers.extras import scan_note_of
from app.schemas import BridgeOut, BridgeReqIn, ClaimIn, PublicVehicleOut, ScanAlertIn
from app.security import current_user
from app.services.first_scan import FirstScanIn, first_scan_answer, first_scan_open
from app.services.fcm import send_push
from app.services.calls import _incident_recipients, family_circle_ids
from app.services.notify import notify_whatsapp, send_sms
from app.utils import _aware, new_id, now_utc

router = APIRouter()


@router.get("/live/{token}")
async def public_live_track(token: str):
    """Public live-location for a share link (no login). The family opens
    /live/<token> and the page polls this every few seconds to follow the person
    in real time. Returns 404 if unknown/ended, 410 if the share has expired."""
    s = await db.live_shares.find_one({"token": token})
    if not s or not s.get("active"):
        raise HTTPException(status_code=404, detail="Live link not found or stopped")
    exp = s.get("expires_at")
    try:
        if exp and _aware(exp) < _aware(now_utc()):
            raise HTTPException(status_code=410, detail="Live link expired")
    except HTTPException:
        raise
    except Exception:
        pass
    owner = await db.users.find_one({"id": s["user_id"]}, {"name": 1})
    loc = await db.user_locations.find_one({"user_id": s["user_id"]})
    return {
        "name": (owner or {}).get("name") or "Nek Sathi user",
        "label": s.get("label"), "active": True,
        "latitude": (loc or {}).get("latitude"),
        "longitude": (loc or {}).get("longitude"),
        "speed_kmh": (loc or {}).get("speed_kmh"),
        "recorded_at": (loc or {}).get("recorded_at"),
        "expires_at": exp,
    }


@router.get("/public/qr/{qr_id}", response_model=PublicVehicleOut)
async def public_qr_lookup(qr_id: str):
    v = await db.vehicles.find_one({"qr_id": qr_id}, {"photo_base64": 0})
    if not v:
        raise HTTPException(status_code=404, detail="QR not found or vehicle removed")
    owner = await db.users.find_one({"id": v["owner_id"]})
    first_name = owner["name"].split()[0] if owner and owner.get("name") else "Owner"
    ps = plan_state(v)
    return PublicVehicleOut(
        qr_id=v["qr_id"],
        number_plate=v["number_plate"],
        vehicle_type=v["vehicle_type"],
        brand=v.get("brand"),
        model=v.get("model"),
        make_model=v.get("make_model"),
        color=v.get("color"),
        photo_base64=None,      # the owner's own photo stays in the owner's app
        owner_first_name=first_name,
        plan_status=ps.get("status", "active"),
        plan_days_left=ps.get("days_left", 0),
        qr_paused=bool(v.get("qr_paused", False)),
        first_scan=first_scan_open(v),
        owner_note=scan_note_of(v),
        blood_group=v.get("emergency_blood_group") or None,
    )


@router.post("/public/qr/{qr_id}/first-scan")
@rate_limit("20/minute")
async def public_qr_first_scan(request: Request, qr_id: str, payload: FirstScanIn):
    return await first_scan_answer(db.vehicles, qr_id, payload.mine)


@router.post("/public/qr/{qr_id}/alert")
@rate_limit("20/minute")
async def public_qr_alert(request: Request, qr_id: str, payload: ScanAlertIn):
    v = await db.vehicles.find_one({"qr_id": qr_id})
    if not v:
        raise HTTPException(status_code=404, detail="QR not found")
    if v.get("qr_paused"):
        raise HTTPException(status_code=403, detail="This QR is paused by the owner and isn't accepting alerts right now.")
    blocked = plan_blocked(v)
    if blocked:
        raise HTTPException(status_code=403, detail=blocked)
    # Owner-blocked scanner number: silently drop (no alert, no notify) and return
    # a benign success so the blocked scanner isn't told they're blocked.
    if payload.scanner_phone and await is_number_blocked(v["owner_id"], payload.scanner_phone):
        return {"id": None, "type": payload.type, "ok": True}
    # Alert the owner + their family circle (the per-vehicle manual "Family
    # contacts" have been retired — the family circle receives every vehicle alert).
    recipients = await _incident_recipients(v)        # owner first, then family circle
    channels = [r["phone"] for r in recipients if r.get("phone")]

    alert = {
        "id": new_id(),
        "vehicle_id": v["id"],
        "number_plate": v["number_plate"],
        "type": payload.type,
        "scanner_note": payload.scanner_note,
        "scanner_phone": payload.scanner_phone,
        "scanner_lat": payload.scanner_lat,
        "scanner_lng": payload.scanner_lng,
        "evidence_photo_base64": payload.evidence_photo_base64,
        "created_at": now_utc(),
        "contact_channels": channels,
    }
    await db.alerts.insert_one(dict(alert))
    # WhatsApp + SMS fan-out to owner & vehicle contacts so they are reached even
    # when the app is closed (mirrors the tag-alert flow). Gated by provider config:
    # runs live only if MSG91_WHATSAPP_TEMPLATE / MSG91_SMS_FLOW_ID are set, else mock.
    titles_msg = {
        "emergency": "🚨 EMERGENCY", "wrong_parking": "🅿️ Wrong parking",
        "theft": "🔒 Theft alert", "fire": "🔥 Fire alert", "towing": "🚛 Being towed",
    }
    body = f"{titles_msg.get(payload.type, 'Alert')}: Your vehicle {v.get('number_plate','')} was reported via a Nek Sathi QR scan."
    if payload.scanner_note:
        body += f" Note: {payload.scanner_note[:100]}"
    if payload.scanner_lat is not None and payload.scanner_lng is not None:
        body += f" Location: https://maps.google.com/?q={payload.scanner_lat},{payload.scanner_lng}"
    for phone in list(dict.fromkeys([comms.e164(p) for p in channels if p])):
        try:
            wa = await notify_whatsapp(phone, body, meta={"vehicle_id": v["id"], "kind": "scan_alert"})
            if wa.get("status") == "failed":
                await send_sms(phone, body, meta={"vehicle_id": v["id"], "kind": "scan_alert_fallback"})
        except Exception as _e:
            log.warning("vehicle alert whatsapp/sms failed: %s", _e)
    # Fire-and-forget push to the owner. Never blocks the primary op.
    try:
        if v.get("owner_id"):
            titles = {
                "emergency": "🚨 Emergency alert",
                "wrong_parking": "🅿️ Wrong parking",
                "theft": "🔒 Theft alert",
                "fire": "🔥 Fire alert",
                "towing": "🚛 Being towed",
            }
            title = titles.get(payload.type, "Vehicle alert")
            msg_bits = [v.get("number_plate", "Your vehicle")]
            if payload.scanner_note:
                msg_bits.append(payload.scanner_note[:100])
            await send_push(
                recipients=await family_circle_ids(v["owner_id"]),
                data={
                    "title": title,
                    "message": " · ".join(msg_bits),
                    "action_url": f"/alerts",
                },
                idempotency_key=alert["id"],
            )
    except Exception as _e:
        log.warning("push (vehicle alert) failed: %s", _e)
    # Public-facing response never leaks contact_channels or owner phone.
    return {"id": alert["id"], "type": alert["type"], "ok": True}


@router.get("/public/resolve/{qr_id}")
async def resolve_qr(qr_id: str):
    v = await db.vehicles.find_one({"qr_id": qr_id})
    if v:
        return {"entity_type": "vehicle", "qr_id": qr_id}
    t = await db.tags.find_one({"qr_id": qr_id})
    if t:
        return {"entity_type": "tag", "qr_id": qr_id}
    c = await db.cards.find_one({"qr_id": qr_id})
    if c:
        return {"entity_type": "card", "qr_id": qr_id}
    raise HTTPException(status_code=404, detail="QR not recognised")


MASK_TTL_MIN = 30


def _telco_provider() -> str:
    return "msg91" if comms.voice_live() else "mock"


@router.post("/public/qr/{qr_id}/bridge", response_model=BridgeOut)
@rate_limit("10/minute")
async def public_bridge(request: Request, qr_id: str, payload: BridgeReqIn):
    owner_phone: Optional[str] = None
    label = ""
    if payload.entity == "vehicle":
        v = await db.vehicles.find_one({"qr_id": qr_id})
        if not v:
            raise HTTPException(status_code=404, detail="Not found")
        blocked = plan_blocked(v)
        if blocked:
            raise HTTPException(status_code=403, detail=blocked)
        owner = await db.users.find_one({"id": v["owner_id"]})
        owner_phone = owner and owner.get("phone")
        label = v["number_plate"]
    elif payload.entity == "tag":
        t = await db.tags.find_one({"qr_id": qr_id})
        if not t:
            raise HTTPException(status_code=404, detail="Not found")
        blocked = plan_blocked(t)
        if blocked:
            raise HTTPException(status_code=403, detail=blocked)
        owner = await db.users.find_one({"id": t["owner_id"]})
        owner_phone = owner and owner.get("phone")
        label = t["name"]
    else:  # card
        c = await db.cards.find_one({"qr_id": qr_id})
        if not c:
            raise HTTPException(status_code=404, detail="Not found")
        owner_phone = c.get("phone") or None
        if not owner_phone:
            owner = await db.users.find_one({"id": c["owner_id"]})
            owner_phone = owner and owner.get("phone")
        label = c.get("display_name") or "Card"

    if not owner_phone:
        return BridgeOut(kind="unavailable", note="Owner has no phone on file")

    provider = _telco_provider()
    session_id = new_id()
    expires = now_utc() + timedelta(minutes=MASK_TTL_MIN)
    # Persist the mapping so admin can audit the bridge later.
    await db.bridge_sessions.insert_one({
        "id": session_id,
        "qr_id": qr_id,
        "entity": payload.entity,
        "scanner_phone": payload.scanner_phone,
        "owner_phone": owner_phone,
        "provider": provider,
        "expires_at": expires,
        "created_at": now_utc(),
    })

    if provider == "msg91":
        res = await comms.masked_call(payload.scanner_phone, owner_phone)
        return BridgeOut(
            kind="msg91",
            masked_from="Nek Sathi bridge",
            masked_to=label,
            expires_at=expires,
            note="We'll connect you privately via MSG91 — the owner's number stays hidden.",
        )
    # Mock fallback (no live voice creds) — WhatsApp deep-link is the safest zero-config bridge.
    text = f"Hi, I scanned your Nek Sathi QR ({label}). Session {session_id[:8]}."
    dial = f"https://wa.me/{owner_phone.replace('+', '').replace(' ', '')}?text={quote_plus(text)}"
    return BridgeOut(
        kind="mock",
        dial_url=dial,
        masked_from="via WhatsApp",
        masked_to=label,
        expires_at=expires,
        note="Chat opens directly with the owner. Your number is only shared if you press 'send'.",
    )


@router.get("/public/claim/{serial_no}")
async def public_claim_preview(serial_no: str):
    d = await db.qr_inventory.find_one({"serial_no": serial_no})
    if not d:
        raise HTTPException(status_code=404, detail="Serial not found")
    if d["status"] == "assigned":
        # A vehicle or tag has several stickers, each with its own QR: all of them open the same item.
        return {"status": "assigned", "product_type": d.get("product_type"), "qr_id": d.get("linked_qr_id") or d["qr_id"]}
    if d["status"] == "printing":
        # Not received from the press yet: to the person scanning it is a sticker that cannot be used.
        return {"status": "blocked", "serial_no": d["serial_no"], "not_ready": True}
    from app.services.stock_qr import approval_source, sticker_owner
    return {
        "status": d["status"], "serial_no": d["serial_no"],
        "batch_label": d.get("batch_label"),
        "intended_type": d.get("intended_type"),
        "org_name": d.get("org_name"),
        # a vehicle or tag sticker from stock: it is sent for approval in "Activate my QR", not claimed here
        "needs_approval": bool(approval_source(d, await sticker_owner(db, d))),
    }


@router.post("/qr/claim")
async def qr_claim(body: ClaimIn, user: dict = Depends(current_user)):
    d = await db.qr_inventory.find_one({"serial_no": body.serial_no})
    if not d:
        raise HTTPException(status_code=404, detail="Serial not found")
    if d["status"] == "assigned":
        raise HTTPException(status_code=409, detail="This QR is already claimed")
    if d["status"] == "blocked":
        raise HTTPException(status_code=409, detail="This sticker is blocked. Please contact the shop or Nek Sathi support.")
    if d["status"] == "printing":
        raise HTTPException(status_code=409, detail="This sticker is not ready to use yet. Please contact the shop or Nek Sathi support.")
    if d.get("org_id"):
        org = await db.organizations.find_one({"id": d["org_id"]})
        if org is not None and org.get("active") is False:
            raise HTTPException(status_code=403, detail="This organization's tags are deactivated. Please contact the organization.")
    if d.get("void"):
        raise HTTPException(status_code=409, detail="This sticker cannot be used. Please contact the shop or Nek Sathi support.")
    if d.get("hold_request_id"):
        raise HTTPException(status_code=409, detail="This sticker is already waiting for approval.")
    from app.services.stock_qr import approval_source, sticker_owner
    if approval_source(d, await sticker_owner(db, d)):
        # A vehicle or tag sticker from stock is activated only after a yes: from the
        # distributor whose box it came in, or from the admin for Nek Sathi's own stock
        # (POST /me/activations). Nothing is set up here. Digital cards and stickers
        # made for an organisation's members are still claimed at once.
        raise HTTPException(status_code=409, detail="This sticker is activated after approval. Update the Nek Sathi app, open \"Activate my QR\" and send it for approval.")
    p = body.payload or {}
    new_qr = d["qr_id"]
    new_doc_id = new_id()
    now = now_utc()
    # The other stickers of the same vehicle or tag (company stock only, each used once).
    extras, seen = [], {d["id"]}
    for raw in body.extra_serials or []:
        if not (raw or "").strip():
            continue
        from app.services.stock_qr import read_value
        _k, _v = read_value(raw[:300])
        x = (await db.qr_inventory.find_one({"serial_no": _v}) or await db.qr_inventory.find_one({"serial_no": _v.upper()})) if _k == "serial" else None
        if not x or x["id"] in seen or x.get("status") != "unclaimed" or x.get("sold_vendor_id") or x.get("void") \
                or x.get("hold_request_id") or x.get("org_id") != d.get("org_id"):
            raise HTTPException(status_code=409, detail="One of the other stickers cannot be used here. Scan a different one.")
        seen.add(x["id"])
        extras.append(x)
    # Take the stickers first, each only if it is still free: one sticker can never go to two people.
    taken = []
    for n, x in enumerate([d, *extras]):
        res = await db.qr_inventory.update_one(
            {"id": x["id"], "status": x["status"], "hold_request_id": None},
            {"$set": {"status": "assigned", "assigned_to_user_id": user["id"], "assigned_at": now, "product_type": body.product_type,
                      "item_id": new_doc_id, **({"linked_qr_id": new_qr} if n else {})}})
        if res.modified_count != 1:
            for t in taken:
                await db.qr_inventory.update_one({"id": t["id"]}, {"$set": {"status": t["status"]},
                                                 "$unset": {"assigned_to_user_id": "", "assigned_at": "", "item_id": "", "linked_qr_id": ""}})
            raise HTTPException(status_code=409, detail="This QR is already claimed")
        taken.append(x)
    if body.product_type == "vehicle":
        _brand = (p.get("brand") or "").strip() or None
        _model = (p.get("model") or "").strip() or None
        await db.vehicles.insert_one({
            "id": new_doc_id, "owner_id": user["id"], "qr_id": new_qr,
            "number_plate": (p.get("number_plate") or "").strip().upper() or "UNSET",
            "vehicle_type": p.get("vehicle_type", "car"),
            "brand": _brand, "model": _model,
            "make_model": p.get("make_model") or (" ".join(x for x in [_brand, _model] if x) or None),
            "color": (p.get("color") or "").strip() or None,
            "speed_limit_kmh": int(p.get("speed_limit_kmh", 80)),
            "lost_mode": False, "created_at": now,
            # A sticker from a distributor's stock: the customer stays linked to that distributor.
            **({"vendor_id": d["sold_vendor_id"]} if d.get("sold_vendor_id") else {}),
        })
    elif body.product_type == "tag":
        await db.tags.insert_one({
            "id": new_doc_id, "owner_id": user["id"], "qr_id": new_qr,
            "name": p.get("name", "My Tag"), "tag_type": p.get("tag_type") or p.get("type_", "pet"),
            "description": p.get("description"),
            "blood_group": (p.get("blood_group") or "").strip() or None,
            "medical_notes": p.get("medical_notes"),
            "reward_text": p.get("reward_text"),
            "guardian_name": (p.get("guardian_name") or "").strip() or None,
            "guardian_phone": (p.get("guardian_phone") or "").strip() or None,
            "org_id": d.get("org_id"),
            "lost_mode": bool(p.get("lost_mode", False)),
            "metadata": p.get("metadata", {}), "created_at": now,
        })
    else:
        await db.cards.insert_one({
            "id": new_doc_id, "owner_id": user["id"], "qr_id": new_qr,
            "display_name": p.get("display_name", user.get("name", "Card")),
            "title": p.get("title"), "company": p.get("company"),
            "phone": p.get("phone"), "email": p.get("email"),
            "website": p.get("website"), "bio": p.get("bio"),
            "address": p.get("address"), "socials": p.get("socials", {}),
            "accent": p.get("accent"), "photo_base64": p.get("photo_base64"),
            "created_at": now,
        })
    return {"ok": True, "product_type": body.product_type, "qr_id": new_qr, "id": new_doc_id, "stickers": len(taken)}
