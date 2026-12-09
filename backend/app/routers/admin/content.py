from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import List, Literal, Optional
from fastapi import APIRouter, Depends, File, HTTPException, Request, Response, UploadFile
from app.db import db
from app.schemas import ContactStatusIn, FAQIn, PlanIn, PlanOut, SupportReplyIn, VendorIn, VendorActiveIn, VendorOrderIn, VendorPaymentIn
from app.security import require_admin
from app.services import sosmedia
from app.utils import clean, new_id, now_utc, plan_out, safe_regex
from app.routers.admin.intruder_share import mask_number

router = APIRouter()


@router.get("/admin/intruder-events")
async def admin_intruder_events(_: dict = Depends(require_admin), limit: int = 100, skip: int = 0, photos: int = 1):
    """`photos=0` leaves the pictures out (the page then loads each one when it
    is needed), so a long list opens quickly."""
    items = []
    proj = {"photo_base64": 0, "photo_back_base64": 0} if not photos else None
    total = await db.intruder_events.count_documents({})
    with_photo, with_photo_back = set(), set()
    if not photos:
        async for x in db.intruder_events.find({"photo_base64": {"$nin": [None, ""]}}, {"id": 1}).sort("created_at", -1).skip(max(0, skip)).limit(min(limit, 300)):
            with_photo.add(x.get("id"))
        async for x in db.intruder_events.find({"photo_back_base64": {"$nin": [None, ""]}}, {"id": 1}).sort("created_at", -1).skip(max(0, skip)).limit(min(limit, 300)):
            with_photo_back.add(x.get("id"))
    async for e in db.intruder_events.find({}, proj).sort("created_at", -1).skip(max(0, skip)).limit(min(limit, 300)):
        e = clean(e)
        owner = await db.users.find_one({"id": e.get("user_id")})
        e["owner_name"] = (owner or {}).get("name")
        e["owner_phone"] = (owner or {}).get("phone")
        e["has_photo"] = bool(e.get("photo_base64")) or e.get("id") in with_photo
        e["has_photo_back"] = bool(e.get("photo_back_base64")) or e.get("id") in with_photo_back
        e.pop("view_token", None)
        # "Shared on 1 Dec 2026, 6:45 pm to ••••••2500" on the card.
        e["shares_count"] = await db.intruder_shares.count_documents({"event_id": e.get("id")})
        last = await db.intruder_shares.find_one({"event_id": e.get("id")}, sort=[("created_at", -1)])
        e["last_share"] = ({"at": last.get("created_at"), "to_masked": mask_number(last.get("to_number")),
                            "result": last.get("result")} if last else None)
        items.append(e)
    return {"count": len(items), "total": total, "items": items}


@router.get("/admin/intruder-events/{event_id}/photo")
async def admin_intruder_photo(event_id: str, _: dict = Depends(require_admin)):
    e = await db.intruder_events.find_one({"id": event_id}, {"photo_base64": 1})
    if not e or not e.get("photo_base64"):
        raise HTTPException(status_code=404, detail="No photo")
    return {"photo_base64": e["photo_base64"]}


@router.get("/admin/intruder-events/{event_id}/photo-back")
async def admin_intruder_photo_back(event_id: str, _: dict = Depends(require_admin)):
    e = await db.intruder_events.find_one({"id": event_id}, {"photo_back_base64": 1})
    if not e or not e.get("photo_back_base64"):
        raise HTTPException(status_code=404, detail="No back-camera photo")
    return {"photo_base64": e["photo_back_base64"]}


def _vendor_out(v: dict) -> dict:
    return {
        "id": v["id"], "name": v["name"],
        "contact_name": v.get("contact_name"),
        "phone": v.get("phone"), "email": v.get("email"),
        "address": v.get("address"), "city": v.get("city"),
        "state": v.get("state"), "gstin": v.get("gstin"),
        "notes": v.get("notes"),
        "active": v.get("active", True),
        "created_at": v.get("created_at"),
        # A sub-distributor was added by a distributor and sells under them.
        "parent_vendor_id": v.get("parent_vendor_id"),
        "commission_pct": v.get("commission_pct"),
    }


async def _vendor_totals(vendor_id: str) -> dict:
    pipe_orders = [
        {"$match": {"vendor_id": vendor_id}},
        {"$group": {
            "_id": None,
            "orders_count": {"$sum": 1},
            "total_billed": {"$sum": "$total_paise"},
            "total_qty": {"$sum": "$qty"},
        }},
    ]
    pipe_pay = [
        {"$match": {"vendor_id": vendor_id}},
        {"$group": {"_id": None, "total_paid": {"$sum": "$amount_paise"}}},
    ]
    o = await db.vendor_orders.aggregate(pipe_orders).to_list(1)
    p = await db.vendor_payments.aggregate(pipe_pay).to_list(1)
    billed = int(o[0]["total_billed"]) if o else 0
    paid = int(p[0]["total_paid"]) if p else 0
    return {
        "orders_count": int(o[0]["orders_count"]) if o else 0,
        "total_qty": int(o[0]["total_qty"]) if o else 0,
        "total_billed_paise": billed,
        "total_paid_paise": paid,
        "outstanding_paise": max(0, billed - paid),
    }


@router.post("/admin/vendors")
async def admin_vendor_create(body: VendorIn, admin: dict = Depends(require_admin)):
    doc = {
        "id": new_id(), **body.model_dump(),
        "active": True,
        "created_at": now_utc(), "created_by": admin["id"],
    }
    await db.vendors.insert_one(doc)
    return _vendor_out(doc)


@router.get("/admin/vendors")
async def admin_vendors_list(_: dict = Depends(require_admin), q: Optional[str] = None, limit: int = 200):
    filt: dict = {}
    if q:
        filt = {"$or": [
            {"name": {"$regex": safe_regex(q), "$options": "i"}},
            {"phone": {"$regex": safe_regex(q), "$options": "i"}},
            {"city": {"$regex": safe_regex(q), "$options": "i"}},
        ]}
    items = []
    async for v in db.vendors.find(filt).sort("created_at", -1).limit(limit):
        t = await _vendor_totals(v["id"])
        # Actual QR this dealer holds (from inventory) — the assign-to-dealer
        # flow hands QRs over without creating a billing order, so this, not
        # the orders' total_qty, is the real "QR given" number.
        qr_assigned = await db.qr_inventory.count_documents({"sold_to_vendor": v["name"]})
        parent = await db.vendors.find_one({"id": v["parent_vendor_id"]}, {"name": 1}) if v.get("parent_vendor_id") else None
        items.append({**_vendor_out(v), **t, "qr_assigned": qr_assigned, "parent_name": (parent or {}).get("name")})
    return {"count": len(items), "items": items}


@router.get("/admin/vendors/summary")
async def admin_vendors_summary(_: dict = Depends(require_admin)):
    """Global tally across every vendor — used on admin dashboard cards."""
    pipe_orders = [{"$group": {
        "_id": None,
        "billed": {"$sum": "$total_paise"},
        "qty": {"$sum": "$qty"},
        "orders": {"$sum": 1},
    }}]
    pipe_pay = [{"$group": {"_id": None, "paid": {"$sum": "$amount_paise"}}}]
    o = await db.vendor_orders.aggregate(pipe_orders).to_list(1)
    p = await db.vendor_payments.aggregate(pipe_pay).to_list(1)
    v_count = await db.vendors.count_documents({})
    billed = int(o[0]["billed"]) if o else 0
    paid = int(p[0]["paid"]) if p else 0
    qr_assigned_total = await db.qr_inventory.count_documents({"sold_to_vendor": {"$ne": None}})
    return {
        "vendors": v_count,
        "orders": int(o[0]["orders"]) if o else 0,
        "total_qty": int(o[0]["qty"]) if o else 0,
        "qr_assigned_total": qr_assigned_total,
        "total_billed_paise": billed,
        "total_paid_paise": paid,
        "outstanding_paise": max(0, billed - paid),
    }


@router.get("/admin/vendors/{vendor_id}")
async def admin_vendor_detail(vendor_id: str, _: dict = Depends(require_admin)):
    v = await db.vendors.find_one({"id": vendor_id})
    if not v:
        raise HTTPException(404, "Vendor not found")
    totals = await _vendor_totals(vendor_id)
    orders = []
    async for o in db.vendor_orders.find({"vendor_id": vendor_id}).sort("created_at", -1):
        paid = 0
        async for p in db.vendor_payments.find({"order_id": o["id"]}):
            paid += p["amount_paise"]
        orders.append({
            "id": o["id"], "batch_id": o.get("batch_id"),
            "serial_from": o.get("serial_from"), "serial_to": o.get("serial_to"),
            "qty": o["qty"], "unit_price_paise": o["unit_price_paise"],
            "total_paise": o["total_paise"], "notes": o.get("notes"),
            "paid_paise": paid,
            "outstanding_paise": max(0, o["total_paise"] - paid),
            "payment_status": "paid" if paid >= o["total_paise"] else ("partial" if paid > 0 else "unpaid"),
            "created_at": o["created_at"],
        })
    payments = []
    async for p in db.vendor_payments.find({"vendor_id": vendor_id}).sort("paid_at", -1):
        payments.append({
            "id": p["id"], "order_id": p.get("order_id"),
            "amount_paise": p["amount_paise"], "method": p["method"],
            "reference": p.get("reference"), "notes": p.get("notes"),
            "paid_at": p["paid_at"],
        })
    return {"vendor": _vendor_out(v), "totals": totals, "orders": orders, "payments": payments}


@router.patch("/admin/vendors/{vendor_id}")
async def admin_vendor_update(vendor_id: str, body: VendorIn, _: dict = Depends(require_admin)):
    before = await db.vendors.find_one({"id": vendor_id})
    if not before:
        raise HTTPException(404, "Vendor not found")
    await db.vendors.update_one({"id": vendor_id}, {"$set": body.model_dump()})
    v = await db.vendors.find_one({"id": vendor_id})
    if v.get("name") != before.get("name"):
        # QR stock also carries the distributor's name: keep it the same after a rename.
        await db.qr_inventory.update_many({"sold_vendor_id": vendor_id}, {"$set": {"sold_to_vendor": v["name"]}})
        await db.qr_inventory.update_many({"sold_vendor_id": None, "sold_to_vendor": before.get("name")},
                                          {"$set": {"sold_to_vendor": v["name"], "sold_vendor_id": vendor_id}})
    return _vendor_out(v)


@router.patch("/admin/vendors/{vendor_id}/active")
async def admin_vendor_set_active(vendor_id: str, body: VendorActiveIn, _: dict = Depends(require_admin)):
    """Activate / deactivate a dealer. A deactivated dealer can still log in but
    every dealer action (portal, scan & assign) is blocked with a clear message."""
    r = await db.vendors.update_one({"id": vendor_id}, {"$set": {"active": bool(body.active)}})
    if r.matched_count == 0:
        raise HTTPException(404, "Vendor not found")
    return {"id": vendor_id, "active": bool(body.active)}


@router.delete("/admin/vendors/{vendor_id}")
async def admin_vendor_delete(vendor_id: str, _: dict = Depends(require_admin)):
    n = await db.vendor_orders.count_documents({"vendor_id": vendor_id})
    if n:
        raise HTTPException(400, f"Cannot delete: vendor has {n} orders. Archive instead.")
    # Money and people must never be lost with a delete: switch the distributor off instead.
    if await db.wallet_ledger.count_documents({"wallet_id": f"dealer:{vendor_id}"}):
        raise HTTPException(400, "Cannot delete: this distributor has a wallet history. Switch them off instead.")
    if await db.vendors.count_documents({"parent_vendor_id": vendor_id}):
        raise HTTPException(400, "Cannot delete: this distributor has sub-distributors. Switch them off instead.")
    if await db.vehicles.count_documents({"vendor_id": vendor_id}):
        raise HTTPException(400, "Cannot delete: this distributor has customers. Switch them off instead.")
    r = await db.vendors.delete_one({"id": vendor_id})
    if r.deleted_count == 0:
        raise HTTPException(404, "Vendor not found")
    return {"ok": True}


@router.post("/admin/vendors/{vendor_id}/orders")
async def admin_vendor_order_create(vendor_id: str, body: VendorOrderIn, admin: dict = Depends(require_admin)):
    v = await db.vendors.find_one({"id": vendor_id})
    if not v:
        raise HTTPException(404, "Vendor not found")
    total = body.qty * body.unit_price_paise
    order = {
        "id": new_id(), "vendor_id": vendor_id,
        "batch_id": body.batch_id,
        "serial_from": body.serial_from, "serial_to": body.serial_to,
        "qty": body.qty, "unit_price_paise": body.unit_price_paise,
        "total_paise": total, "notes": body.notes,
        "created_at": now_utc(), "created_by": admin["id"],
    }
    await db.vendor_orders.insert_one(order)
    order.pop("_id", None)

    # Optionally mark the serial range in qr_inventory as sold to this vendor.
    marked = 0
    if body.mark_batch_sold and body.serial_from and body.serial_to:
        r = await db.qr_inventory.update_many(
            {
                "serial_no": {"$gte": body.serial_from, "$lte": body.serial_to},
                "status": "unclaimed",
            },
            {"$set": {
                "status": "sold",
                "sold_to_vendor": v["name"],
                "sold_vendor_id": vendor_id,
                "sold_at": now_utc(),
            }},
        )
        marked = r.modified_count
    return {"order": {**order, "paid_paise": 0, "outstanding_paise": total,
                       "payment_status": "unpaid"},
            "serials_marked_sold": marked}


@router.get("/admin/vendors/{vendor_id}/orders")
async def admin_vendor_orders_list(vendor_id: str, _: dict = Depends(require_admin)):
    items = []
    async for o in db.vendor_orders.find({"vendor_id": vendor_id}).sort("created_at", -1):
        paid = 0
        async for p in db.vendor_payments.find({"order_id": o["id"]}):
            paid += p["amount_paise"]
        items.append({
            "id": o["id"], "batch_id": o.get("batch_id"),
            "serial_from": o.get("serial_from"), "serial_to": o.get("serial_to"),
            "qty": o["qty"], "unit_price_paise": o["unit_price_paise"],
            "total_paise": o["total_paise"],
            "paid_paise": paid,
            "outstanding_paise": max(0, o["total_paise"] - paid),
            "payment_status": "paid" if paid >= o["total_paise"] else ("partial" if paid > 0 else "unpaid"),
            "notes": o.get("notes"), "created_at": o["created_at"],
        })
    return {"count": len(items), "items": items}


@router.post("/admin/vendors/{vendor_id}/orders/{order_id}/payments")
async def admin_vendor_payment_record(
    vendor_id: str, order_id: str, body: VendorPaymentIn,
    admin: dict = Depends(require_admin),
):
    o = await db.vendor_orders.find_one({"id": order_id, "vendor_id": vendor_id})
    if not o:
        raise HTTPException(404, "Order not found")
    doc = {
        "id": new_id(), "vendor_id": vendor_id, "order_id": order_id,
        "amount_paise": body.amount_paise, "method": body.method,
        "reference": body.reference, "notes": body.notes,
        "paid_at": now_utc(), "recorded_by": admin["id"],
    }
    await db.vendor_payments.insert_one(doc)
    doc.pop("_id", None)
    return {"ok": True, "payment": doc}


@router.get("/admin/vehicles")
async def admin_vehicles(_: dict = Depends(require_admin), q: Optional[str] = None, limit: int = 200):
    filt: dict = {}
    if q:
        filt = {"number_plate": {"$regex": safe_regex(q), "$options": "i"}}
    items = []
    async for v in db.vehicles.find(filt, {"photo_base64": 0}).sort("created_at", -1).limit(limit):
        owner = await db.users.find_one({"id": v["owner_id"]}, {"_id": 0, "name": 1, "email": 1, "phone": 1})
        contacts = await db.contacts.count_documents({"vehicle_id": v["id"]})
        items.append({
            "id": v["id"],
            "number_plate": v["number_plate"],
            "vehicle_type": v["vehicle_type"],
            "make_model": v.get("make_model"),
            "qr_id": v["qr_id"],
            "speed_limit_kmh": v.get("speed_limit_kmh", 80),
            "lost_mode": bool(v.get("lost_mode", False)),
            "owner": owner or {"name": "?", "email": "?", "phone": "?"},
            "contacts": contacts,
            "created_at": v["created_at"],
        })
    return {"count": len(items), "results": items}


@router.get("/admin/alerts")
async def admin_alerts(
    _: dict = Depends(require_admin),
    type: Optional[str] = None,
    q: Optional[str] = None,
    days: int = 30,
    limit: int = 500,
):
    filt: dict = {}
    if type:
        if type == "accident":
            filt["type"] = {"$regex": "^accident"}
        else:
            filt["type"] = type
    if q:
        filt["number_plate"] = {"$regex": safe_regex(q), "$options": "i"}
    if days > 0:
        filt["created_at"] = {"$gte": now_utc() - timedelta(days=days)}
    rows = []
    async for a in db.alerts.find(filt).sort("created_at", -1).limit(limit):
        # An SOS is written to the feed once for the sender and once for every
        # family member it went to. The admin sees it once: the sender's row.
        if a.get("type") == "sos" and a.get("actor_id") and a.get("user_id") != a.get("actor_id"):
            continue
        rows.append(a)
    # which photo and which recordings can be opened with a row (never the media itself)
    await sosmedia.fill(db, rows)
    people = {}
    who = list({a.get("actor_id") or a.get("user_id") for a in rows if a.get("type") in ("sos", "sos_video")} - {None})
    if who:
        people = {u["id"]: u.get("name") or "Nek Sathi User" async for u in db.users.find({"id": {"$in": who}}, {"id": 1, "name": 1})}
    items = []
    for a in rows:
        # Use .get() throughout — the alerts collection now also holds SOS, tag
        # "found" and card-message alerts that carry no vehicle_id / number_plate,
        # and one hard index on those 500s the whole list (the table then shows
        # "No alerts for this filter" for every filter).
        sos = a.get("type") in ("sos", "sos_video")
        items.append({
            "id": a.get("id"),
            "vehicle_id": a.get("vehicle_id"),
            "number_plate": a.get("number_plate") or a.get("tag_name") or "—",
            "type": a.get("type", "alert"),
            "scanner_note": a.get("scanner_note"),
            "scanner_lat": a.get("scanner_lat"),
            "scanner_lng": a.get("scanner_lng"),
            "created_at": a.get("created_at"),
            "contact_channels_count": len(a.get("contact_channels", []) or []),
            # an SOS or its recording: who raised it, and what can be opened (Super Admin only)
            **({"user_name": people.get(a.get("actor_id") or a.get("user_id")), "sos_id": a.get("sos_id"),
                "has_photo": bool(a.get("has_photo")), "videos": a.get("videos") or [],
                "video_id": a.get("video_id"), "video_camera": a.get("video_camera"), "video_ms": a.get("video_ms")} if sos else {}),
        })
    return {"count": len(items), "results": items}


@router.get("/admin/alerts/export")
async def admin_alerts_export(
    _: dict = Depends(require_admin),
    type: Optional[str] = None,
    days: int = 30,
):
    from fastapi.responses import Response
    filt: dict = {}
    if type:
        if type == "accident":
            filt["type"] = {"$regex": "^accident"}
        else:
            filt["type"] = type
    if days > 0:
        filt["created_at"] = {"$gte": now_utc() - timedelta(days=days)}
    lines = ["id,number_plate,type,note,latitude,longitude,notified_count,created_at"]
    async for a in db.alerts.find(filt).sort("created_at", -1):
        note = (a.get("scanner_note") or "").replace('"', "'").replace(",", ";")
        lines.append(
            ",".join([
                a["id"],
                a["number_plate"],
                a["type"],
                f'"{note}"',
                str(a.get("scanner_lat", "")),
                str(a.get("scanner_lng", "")),
                str(len(a.get("contact_channels", []))),
                a["created_at"].isoformat() if hasattr(a["created_at"], "isoformat") else str(a["created_at"]),
            ])
        )
    csv = "\n".join(lines)
    return Response(
        content=csv,
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=neksaathi_alerts.csv"},
    )


@router.get("/admin/plans", response_model=List[PlanOut])
async def admin_list_plans(_: dict = Depends(require_admin)):
    items = []
    async for p in db.plans.find({}).sort("price_cents", 1):
        items.append(plan_out(clean(p)))
    return items


@router.post("/admin/plans", response_model=PlanOut)
async def admin_create_plan(payload: PlanIn, _: dict = Depends(require_admin)):
    existing = await db.plans.find_one({"code": payload.code})
    if existing:
        raise HTTPException(status_code=409, detail="Plan code already exists")
    data = payload.model_dump(); data["interval"] = "year"   # yearly only
    if "services" not in payload.model_fields_set:
        data.pop("services", None)
    doc = {"id": new_id(), "created_at": now_utc(), **data}
    if payload.popular:
        await db.plans.update_many({}, {"$set": {"popular": False}})
    await db.plans.insert_one(dict(doc))
    return plan_out(doc)


@router.put("/admin/plans/{plan_id}", response_model=PlanOut)
async def admin_update_plan(plan_id: str, payload: PlanIn, _: dict = Depends(require_admin)):
    row = await db.plans.find_one({"id": plan_id})
    if not row:
        raise HTTPException(status_code=404, detail="Plan not found")
    # the code is unique: a clear answer instead of a server error
    if payload.code != row.get("code") and await db.plans.find_one({"code": payload.code, "id": {"$ne": plan_id}}):
        raise HTTPException(status_code=409, detail="Plan code already exists")
    update = payload.model_dump(); update["interval"] = "year"   # yearly only
    if "services" not in payload.model_fields_set:      # an older admin page: keep the plan's services
        update.pop("services", None)
    if payload.popular:
        await db.plans.update_many({"id": {"$ne": plan_id}}, {"$set": {"popular": False}})
    await db.plans.update_one({"id": plan_id}, {"$set": update})
    row.update(update)
    return plan_out(clean(row))


@router.delete("/admin/plans/{plan_id}")
async def admin_delete_plan(plan_id: str, _: dict = Depends(require_admin)):
    # Soft-delete by marking inactive so historical subscriptions stay valid.
    row = await db.plans.find_one({"id": plan_id})
    if not row:
        raise HTTPException(status_code=404, detail="Plan not found")
    await db.plans.update_one({"id": plan_id}, {"$set": {"active": False}})
    return {"deleted": True}


@router.get("/admin/subscriptions")
async def admin_list_subscriptions(_: dict = Depends(require_admin), limit: int = 200):
    items = []
    async for s in db.subscriptions.find({}).sort("created_at", -1).limit(limit):
        u = await db.users.find_one({"id": s["user_id"]}, {"_id": 0, "email": 1, "name": 1})
        items.append({
            "id": s["id"],
            "user": u or {"email": "?", "name": "?"},
            "plan_code": s["plan_code"],
            "status": s["status"],
            "current_period_end": s.get("current_period_end"),
            "created_at": s["created_at"],
            "dry_run": bool(s.get("dry_run", False)),
        })
    return {"count": len(items), "results": items}


@router.get("/admin/support/tickets")
async def admin_list_tickets(
    _: dict = Depends(require_admin),
    status_filter: Optional[str] = None,
    limit: int = 200,
    skip: int = 0,
):
    filt: dict = {}
    if status_filter:
        filt["status"] = status_filter
    items = []
    async for t in db.support_tickets.find(filt).sort("created_at", -1).skip(max(0, skip)).limit(max(1, min(limit, 500))):
        items.append(clean(t))
    return {"count": len(items), "results": items, "total": await db.support_tickets.count_documents(filt)}


@router.patch("/admin/support/tickets/{ticket_id}")
async def admin_reply_ticket(ticket_id: str, payload: SupportReplyIn, admin: dict = Depends(require_admin)):
    t = await db.support_tickets.find_one({"id": ticket_id})
    if not t:
        raise HTTPException(status_code=404, detail="Ticket not found")
    reply = {
        "id": new_id(),
        "by": "admin",
        "by_name": admin["name"],
        "body": payload.reply.strip(),
        "created_at": now_utc(),
    }
    update: dict = {"$push": {"replies": reply}, "$set": {"updated_at": now_utc()}}
    if payload.status:
        update["$set"]["status"] = payload.status
    await db.support_tickets.update_one({"id": ticket_id}, update)
    t = await db.support_tickets.find_one({"id": ticket_id})
    return clean(t)


@router.get("/admin/contacts")
async def admin_list_contacts(_: dict = Depends(require_admin), limit: int = 200, skip: int = 0, status: Optional[str] = None,
                              kind: Optional[str] = None):
    filt: dict = {}
    if status == "new":                      # older enquiries were saved without a status: they are new too
        filt["status"] = {"$in": ["new", None]}
    elif status:
        filt["status"] = status
    if kind == "contact":                    # older contact-page enquiries have no kind
        filt["kind"] = {"$in": ["contact", None]}
    elif kind in ("general", "job"):
        filt["kind"] = kind
    items = []
    async for c in db.contact_enquiries.find(filt).sort("created_at", -1).skip(max(0, skip)).limit(max(1, min(limit, 500))):
        items.append(clean(c))
    return {"count": len(items), "results": items, "total": await db.contact_enquiries.count_documents(filt)}


@router.get("/admin/contacts/{enquiry_id}/resume")
async def admin_contact_resume(enquiry_id: str, _: dict = Depends(require_admin)):
    """Download the résumé sent with a job enquiry."""
    e = await db.contact_enquiries.find_one({"id": enquiry_id})
    fid = ((e or {}).get("resume") or {}).get("id")
    f = await db.enquiry_files.find_one({"id": fid}) if fid else None
    if not f:
        raise HTTPException(status_code=404, detail="No résumé with this enquiry")
    safe = "".join(ch for ch in (f.get("name") or "resume") if ch.isalnum() or ch in "._- ") or "resume"
    return Response(content=bytes(f["data"]), media_type=f.get("mime") or "application/octet-stream",
                    headers={"Content-Disposition": f'attachment; filename="{safe}"', "X-Content-Type-Options": "nosniff",
                             "Cache-Control": "no-store"})


@router.patch("/admin/contacts/{enquiry_id}")
async def admin_update_contact(enquiry_id: str, payload: ContactStatusIn, _: dict = Depends(require_admin)):
    r = await db.contact_enquiries.update_one({"id": enquiry_id}, {"$set": {"status": payload.status, "updated_at": now_utc()}})
    if r.matched_count == 0:
        raise HTTPException(status_code=404, detail="Enquiry not found")
    return {"ok": True, "status": payload.status}


@router.get("/admin/inbox/summary")
async def admin_inbox_summary(_: dict = Depends(require_admin)):
    """Lightweight counts for the admin nav badge: open tickets + new enquiries."""
    open_tickets = await db.support_tickets.count_documents({"status": {"$in": ["open", "in_progress"]}})
    new_enquiries = await db.contact_enquiries.count_documents({"status": {"$in": ["new", "in_progress"]}})
    pending_withdrawals = await db.withdrawals.count_documents({"status": "pending"})
    new_partners = await db.partner_leads.count_documents({"status": "new"})
    # QR orders the desk has to act on: paid but not printed yet, plus parcels with a delivery problem
    to_print = await db.qr_orders.count_documents({"paid": True, "status": {"$in": ["paid", "generating"]}, "refunded": {"$ne": True}})
    ship_attention = await db.qr_orders.count_documents({"shipment.attention": True, "status": {"$ne": "delivered"}})
    new_feedback = await db.scan_feedback.count_documents({"seen": {"$ne": True}})
    # customers waiting for a yes to activate their stickers: Nek Sathi's own stock (the admin answers) and distributors' stock
    waiting = {"status": {"$in": ["pending", "working"]}}
    approvals_direct = await db.activation_requests.count_documents({**waiting, "vendor_id": None})
    approvals_distributor = await db.activation_requests.count_documents({**waiting, "vendor_id": {"$ne": None}})
    return {"open_tickets": open_tickets, "new_enquiries": new_enquiries, "total": open_tickets + new_enquiries,
            "approvals_direct": approvals_direct, "approvals_distributor": approvals_distributor,
            "pending_withdrawals": pending_withdrawals, "new_partners": new_partners,
            "orders_to_print": to_print, "ship_attention": ship_attention, "orders_todo": to_print + ship_attention,
            "new_feedback": new_feedback}


# ----------------------------------------------------------- scan feedback
# Ratings from people who scanned a vehicle QR, after the problem was solved.
_IST = timedelta(hours=5, minutes=30)


def _ist_midnight_utc(days_ago: int = 0) -> datetime:
    local = datetime.now(timezone.utc) + _IST
    start = local.replace(hour=0, minute=0, second=0, microsecond=0) - timedelta(days=days_ago)
    return start - _IST


def _feedback_filter(rating: Optional[str]) -> dict:
    if rating == "5":
        return {"satisfied": True, "stars": 5}
    if rating == "low":
        return {"$or": [{"stars": {"$lte": 2}}, {"satisfied": False}]}
    if rating == "unhappy":
        return {"satisfied": False}
    if rating == "new":
        return {"seen": {"$ne": True}}
    return {}


async def _feedback_stats(since: datetime) -> dict:
    n = stars_n = stars_sum = unhappy = 0
    async for f in db.scan_feedback.find({"created_at": {"$gte": since}}, {"satisfied": 1, "stars": 1}):
        n += 1
        if f.get("satisfied") and f.get("stars"):
            stars_n += 1
            stars_sum += int(f["stars"])
        if f.get("satisfied") is False:
            unhappy += 1
    return {"count": n, "rated": stars_n, "not_satisfied": unhappy,
            "average": round(stars_sum / stars_n, 1) if stars_n else None}


@router.get("/admin/feedback")
async def admin_feedback(_: dict = Depends(require_admin), rating: Optional[str] = None, days: int = 30,
                         limit: int = 100, skip: int = 0):
    filt = _feedback_filter(rating)
    if days > 0:
        filt = {**filt, "created_at": {"$gte": now_utc() - timedelta(days=days)}}
    items = []
    async for f in db.scan_feedback.find(filt).sort("created_at", -1).skip(max(0, skip)).limit(max(1, min(limit, 300))):
        items.append(clean(f))
    total = await db.scan_feedback.count_documents(filt)
    return {"items": items, "total": total,
            "summary": {"today": await _feedback_stats(_ist_midnight_utc()),
                        "last_30_days": await _feedback_stats(now_utc() - timedelta(days=30)),
                        "new": await db.scan_feedback.count_documents({"seen": {"$ne": True}})}}


@router.post("/admin/feedback/seen")
async def admin_feedback_seen(_: dict = Depends(require_admin)):
    """Clears the "new" badge once an admin has opened the page."""
    r = await db.scan_feedback.update_many({"seen": {"$ne": True}}, {"$set": {"seen": True, "seen_at": now_utc()}})
    return {"ok": True, "marked": r.modified_count}


@router.get("/admin/notifications")
async def admin_notifications(_: dict = Depends(require_admin), channel: Optional[str] = None,
                              status_filter: Optional[str] = None, limit: int = 100):
    query: dict = {}
    if channel and channel != "all":
        query["channel"] = channel
    if status_filter and status_filter != "all":
        query["status"] = status_filter
    items = []
    async for n in db.notifications.find(query).sort("created_at", -1).limit(min(limit, 300)):
        items.append(clean(n))
    # Aggregate counts for the dashboard cards.
    # Counted by the database (two small group queries), not by reading every message.
    stats = {"total": 0, "sent": 0, "mock": 0, "failed": 0, "skipped": 0, "whatsapp": 0, "sms": 0}
    async for g in db.notifications.aggregate([{"$group": {"_id": "$status", "n": {"$sum": 1}}}]):
        stats["total"] += int(g["n"])
        if g["_id"] in ("sent", "mock", "failed", "skipped"):
            stats[g["_id"]] += int(g["n"])
    async for g in db.notifications.aggregate([{"$group": {"_id": "$channel", "n": {"$sum": 1}}}]):
        if g["_id"] in ("whatsapp", "sms"):
            stats[g["_id"]] += int(g["n"])
    return {"stats": stats, "items": items}


@router.get("/admin/faqs")
async def admin_list_faqs(_: dict = Depends(require_admin)):
    items = []
    async for f in db.faqs.find({}).sort([("order", 1)]):
        items.append(clean(f))
    return items


@router.post("/admin/faqs")
async def admin_create_faq(payload: FAQIn, _: dict = Depends(require_admin)):
    doc = {"id": new_id(), "created_at": now_utc(), **payload.model_dump()}
    await db.faqs.insert_one(dict(doc))
    return clean(doc)


@router.put("/admin/faqs/{faq_id}")
async def admin_update_faq(faq_id: str, payload: FAQIn, _: dict = Depends(require_admin)):
    row = await db.faqs.find_one({"id": faq_id})
    if not row:
        raise HTTPException(status_code=404, detail="FAQ not found")
    update = payload.model_dump()
    await db.faqs.update_one({"id": faq_id}, {"$set": update})
    row.update(update)
    return clean(row)


@router.delete("/admin/faqs/{faq_id}")
async def admin_delete_faq(faq_id: str, _: dict = Depends(require_admin)):
    r = await db.faqs.delete_one({"id": faq_id})
    if not r.deleted_count:
        raise HTTPException(status_code=404, detail="FAQ not found")
    return {"deleted": True}


@router.get("/admin/incidents")
async def admin_incidents(_: dict = Depends(require_admin), type: Optional[str] = None, status: Optional[str] = None, days: int = 30, limit: int = 500,
                          skip: int = 0, photos: int = 1):
    filt: dict = {}
    if type:
        filt["type"] = type
    if status:
        filt["status"] = status
    if days > 0:
        filt["created_at"] = {"$gte": now_utc() - timedelta(days=days)}
    results = []
    async for inc in db.incidents.find(filt).sort("created_at", -1).skip(max(0, skip)).limit(max(1, min(limit, 500))):
        results.append({
            "id": inc["id"], "type": inc["type"], "number_plate": inc["number_plate"],
            "status": inc["status"], "owner_response": inc.get("owner_response"),
            "call_attempted": inc.get("call_attempted", False), "resolved": inc.get("resolved", False),
            "scanner_phone": inc.get("scanner_phone"), "created_at": inc["created_at"],
            # photos=0: only say whether a photo exists; the page asks for it when the admin opens it
            "evidence_photo_base64": inc.get("evidence_photo_base64") if photos else None,
            "reporter_photo_base64": inc.get("reporter_photo_base64") if photos else None,
            "has_evidence_photo": bool(inc.get("evidence_photo_base64")),
            "has_reporter_photo": bool(inc.get("reporter_photo_base64")),
        })
    async def _c(f):
        return await db.incidents.count_documents(f)
    stats = {
        "total": await _c({}),
        "wrong_parking": await _c({"type": "wrong_parking"}),
        "accident": await _c({"type": "accident"}),
        "theft": await _c({"type": "theft"}),
        "active": await _c({"resolved": False}),
        "resolved": await _c({"resolved": True}),
    }
    return {"count": len(results), "results": results, "stats": stats, "matching": await _c(filt)}


@router.get("/admin/incidents/{incident_id}/photos")
async def admin_incident_photos(incident_id: str, _: dict = Depends(require_admin)):
    inc = await db.incidents.find_one({"id": incident_id}, {"evidence_photo_base64": 1, "reporter_photo_base64": 1})
    if not inc:
        raise HTTPException(status_code=404, detail="Incident not found")
    return {"evidence_photo_base64": inc.get("evidence_photo_base64"), "reporter_photo_base64": inc.get("reporter_photo_base64")}
