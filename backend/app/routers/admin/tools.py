"""Admin tools that cut across sections:

  * one search box: a mobile number, vehicle number, QR serial, order, tracking
    number or distributor name -> where to open it;
  * CSV downloads: users, QR orders, money received per day, withdrawals;
  * mark a renewal payment as refunded (plan days and commission go back).
"""
from __future__ import annotations

import csv
import io
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse

from app.db import db
from app.security import admin_perms, display_phone, require_admin
from app.services import wallet as W
from app.utils import now_utc, safe_regex

router = APIRouter()
IST = timedelta(hours=5, minutes=30)
MAX_ROWS = 20000


def _aware(d):
    return d.replace(tzinfo=timezone.utc) if isinstance(d, datetime) and d.tzinfo is None else d


def _ist(d, with_time: bool = True) -> str:
    d = _aware(d)
    if not isinstance(d, datetime):
        return ""
    return (d + IST).strftime("%d-%m-%Y %H:%M" if with_time else "%d-%m-%Y")


def _day(v: Optional[str], end: bool = False):
    """YYYY-MM-DD (India time) -> the moment that day starts or ends, in UTC."""
    try:
        d = datetime.strptime((v or "").strip(), "%Y-%m-%d").replace(tzinfo=timezone.utc) - IST
    except ValueError:
        return None
    return d + timedelta(days=1) if end else d


def _range(field: str, date_from: Optional[str], date_to: Optional[str]) -> dict:
    a, b = _day(date_from), _day(date_to, end=True)
    q = {}
    if a:
        q["$gte"] = a
    if b:
        q["$lt"] = b
    return {field: q} if q else {}


def _cell(v) -> str:
    """Text safe for a spreadsheet: a cell never starts a formula."""
    t = "" if v is None else str(v)
    return "'" + t if t[:1] in ("=", "+", "-", "@") and not t.lstrip("+-").replace(".", "", 1).isdigit() else t


def _csv(header: list, rows: list, filename: str) -> StreamingResponse:
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(header)
    for r in rows:
        w.writerow([_cell(c) for c in r])
    # the first bytes tell Excel the file is UTF-8 (names in Hindi stay readable)
    return StreamingResponse(iter(["﻿" + buf.getvalue()]), media_type="text/csv; charset=utf-8",
                             headers={"Content-Disposition": f'attachment; filename="{filename}"'})


def _rs(paise) -> str:
    return f"{int(paise or 0) / 100:.2f}"


# ---------------------------------------------------------------- search
@router.get("/admin/search")
async def admin_search(q: str = "", admin: dict = Depends(require_admin)):
    """Find a customer, vehicle, QR, order or distributor. Each admin only gets
    results from the sections they may open."""
    q = " ".join((q or "").split())[:60]
    if len(q) < 3:
        return {"q": q, "groups": []}
    have = set(admin_perms(admin))
    rx = {"$regex": safe_regex(q), "$options": "i"}
    digits = "".join(ch for ch in q if ch.isdigit())
    plate = {"$regex": safe_regex("".join(ch for ch in q if ch.isalnum())), "$options": "i"}
    groups = []

    if "users" in have:
        ors = [{"name": rx}, {"email": rx}]
        if len(digits) >= 4:
            ors.append({"phone_norm": {"$regex": safe_regex(digits[-10:])}})
        items = []
        async for u in db.users.find({"$or": ors, "is_admin": {"$ne": True}, "is_dealer": {"$ne": True}}).limit(6):
            items.append({"title": u.get("name") or "Customer", "sub": " · ".join(x for x in (display_phone(u.get("phone")), u.get("email")) if x),
                          "to": f"/admin/users/{u['id']}"})
        if items:
            groups.append({"name": "Customers", "items": items})
        items, owners = [], {}

        async def owner(uid):
            if uid not in owners:
                owners[uid] = (await db.users.find_one({"id": uid}, {"name": 1})) or {}
            return owners[uid].get("name") or "Customer"
        async for v in db.vehicles.find({"number_plate": plate}, {"photo_base64": 0}).limit(6):
            items.append({"title": v.get("number_plate"), "sub": f"Vehicle of {await owner(v.get('owner_id'))}", "to": f"/admin/users/{v.get('owner_id')}"})
        async for t in db.tags.find({"name": rx}, {"photo_base64": 0}).limit(4):
            items.append({"title": t.get("name"), "sub": f"{t.get('tag_type') or 'Tag'} tag of {await owner(t.get('owner_id'))}", "to": f"/admin/users/{t.get('owner_id')}"})
        if items:
            groups.append({"name": "Vehicles and tags", "items": items})

    if "orders" in have:
        items = []
        async for o in db.qr_orders.find({"$or": [{"number_plate": plate}, {"tracking_no": rx}, {"sticker_code": rx}, {"address.phone": rx}, {"address.name": rx}]}).sort("created_at", -1).limit(6):
            key = o.get("tracking_no") or o.get("number_plate") or ""
            items.append({"title": f"{o.get('number_plate') or 'QR order'} · {str(o.get('status') or '').replace('_', ' ')}",
                          "sub": " · ".join(x for x in ((o.get("address") or {}).get("name"), o.get("courier"), o.get("tracking_no")) if x) or _ist(o.get("created_at"), False),
                          "to": f"/admin/orders?q={key}"})
        if items:
            groups.append({"name": "QR orders", "items": items})

    if "qr" in have:
        items = []
        async for i in db.qr_inventory.find({"$or": [{"serial_no": rx}, {"code": rx}]}).limit(6):
            items.append({"title": i.get("serial_no") or i.get("code"), "sub": f"QR · {i.get('status') or ''}" + (f" · {i.get('batch_label')}" if i.get("batch_label") else ""),
                          "to": f"/admin/qr?q={i.get('serial_no') or ''}"})
        if items:
            groups.append({"name": "QR codes", "items": items})
        boxes = []
        async for b in db.qr_boxes.find({"box_no": rx}).limit(5):
            boxes.append({"title": b["box_no"], "sub": f"Box · {b.get('count') or 0} packets · {str(b.get('status') or '').replace('_', ' ')}"
                          + (f" · {b.get('vendor_name')}" if b.get("vendor_name") else ""), "to": f"/admin/qr?box={b['box_no']}"})
        if boxes:
            groups.append({"name": "Boxes", "items": boxes})

    if have & {"dealers", "finance"}:
        ors = [{"name": rx}, {"city": rx}, {"contact_name": rx}]
        if len(digits) >= 4:
            ors.append({"phone": {"$regex": safe_regex(digits[-10:])}})
        items = []
        async for v in db.vendors.find({"$or": ors}).limit(6):
            items.append({"title": v.get("name"), "sub": " · ".join(x for x in (("Sub-distributor" if v.get("parent_vendor_id") else "Distributor"), v.get("city"), v.get("phone")) if x),
                          "to": f"/admin/dealers/{v['id']}" if "dealers" in have else f"/admin/wallets/{v['id']}"})
        if items:
            groups.append({"name": "Distributors", "items": items})
    return {"q": q, "groups": groups}


# ---------------------------------------------------------------- CSV downloads
@router.get("/admin/users/export.csv")
async def users_csv(_: dict = Depends(require_admin), date_from: Optional[str] = None, date_to: Optional[str] = None):
    counts: dict = {}
    for coll in (db.vehicles, db.tags):
        async for g in coll.aggregate([{"$group": {"_id": "$owner_id", "n": {"$sum": 1}, "exp": {"$max": "$plan_expires_at"}}}]):
            c = counts.setdefault(g["_id"], {"n": 0, "exp": None})
            c["n"] += int(g["n"])
            e = _aware(g.get("exp"))
            if e and (c["exp"] is None or e > c["exp"]):
                c["exp"] = e
    vendors = {v["id"]: v.get("name") async for v in db.vendors.find({}, {"id": 1, "name": 1})}
    rows = []
    async for u in db.users.find({"is_admin": {"$ne": True}, **_range("created_at", date_from, date_to)}).sort("created_at", -1).limit(MAX_ROWS):
        c = counts.get(u.get("id"), {"n": 0, "exp": None})
        src = u.get("source") or ("referral" if u.get("referred_by") else "direct")
        rows.append([u.get("name") or "", display_phone(u.get("phone")) or "", u.get("email") or "", _ist(u.get("created_at")),
                     "Distributor" if u.get("is_dealer") else "Organization" if u.get("is_org") else "Customer",
                     {"direct": "Direct online", "referral": "Referral", "dealer": "Distributor"}.get(src, src),
                     vendors.get(u.get("source_vendor_id")) or "", c["n"], _ist(c["exp"], False),
                     "Switched off" if u.get("suspended") else "Active"])
    return _csv(["Name", "Mobile", "Email", "Joined", "Account", "Came by", "Distributor", "Vehicles and tags", "Plan valid till", "Status"],
                rows, "neksathi-users.csv")


@router.get("/admin/orders/export.csv")
async def orders_csv(_: dict = Depends(require_admin), date_from: Optional[str] = None, date_to: Optional[str] = None):
    users: dict = {}
    rows = []
    async for o in db.qr_orders.find(_range("created_at", date_from, date_to)).sort("created_at", -1).limit(MAX_ROWS):
        uid = o.get("user_id")
        if uid not in users:
            users[uid] = (await db.users.find_one({"id": uid}, {"name": 1, "phone": 1})) or {}
        a = o.get("address") or {}
        rows.append([_ist(o.get("created_at")), o.get("id"), o.get("number_plate") or "", o.get("product_type", "vehicle"),
                     users[uid].get("name") or a.get("name") or "", display_phone(users[uid].get("phone")) or a.get("phone") or "",
                     a.get("city") or "", a.get("pincode") or "", o.get("plan_name") or "", _rs(o.get("amount_paise")),
                     "Yes" if o.get("paid") else "No", o.get("provider") or "", str(o.get("status") or "").replace("_", " "),
                     o.get("courier") or "", o.get("tracking_no") or "", "Yes" if o.get("refunded") else ""])
    return _csv(["Date", "Order id", "Item", "Type", "Customer", "Mobile", "City", "PIN", "Plan", "Amount (Rs)", "Paid",
                 "Gateway", "Status", "Courier", "Tracking number", "Refunded"], rows, "neksathi-qr-orders.csv")


@router.get("/admin/withdrawals/export.csv")
async def withdrawals_csv(_: dict = Depends(require_admin), date_from: Optional[str] = None, date_to: Optional[str] = None):
    rows = []
    async for w in db.withdrawals.find(_range("created_at", date_from, date_to)).sort("created_at", -1).limit(MAX_ROWS):
        p = w.get("payout") or {}
        tds = int(w.get("tds_paise") or 0)
        acc = p.get("upi_id") or " ".join(x for x in (p.get("account_name"), p.get("account_no"), p.get("ifsc")) if x)
        rows.append([_ist(w.get("created_at")), w.get("vendor_name") or "", _rs(w.get("amount_paise")), f"{float(w.get('tds_pct') or 0):g}",
                     _rs(tds), _rs(int(w.get("amount_paise") or 0) - tds), w.get("pan") or "", (p.get("method") or "").upper(), acc,
                     w.get("status"), w.get("reference_no") or "", w.get("reason") or "", _ist(w.get("closed_at")), w.get("closed_by_name") or ""])
    return _csv(["Asked on", "Distributor", "Amount (Rs)", "TDS %", "TDS (Rs)", "Paid out (Rs)", "PAN", "Method", "UPI / account",
                 "Status", "Reference", "Reason", "Closed on", "Closed by"], rows, "neksathi-withdrawals.csv")


@router.get("/admin/revenue/export.csv")
async def revenue_csv(_: dict = Depends(require_admin), date_from: Optional[str] = None, date_to: Optional[str] = None):
    """Money received online, one row per day (India time), by where it came from."""
    from app.routers.admin.dashboard import _REVENUE_SOURCES
    a = _day(date_from) or (now_utc() - timedelta(days=31))
    b = _day(date_to, end=True) or (now_utc() + timedelta(days=1))
    keys = [k for *_x, k in _REVENUE_SOURCES]
    days: dict = {}

    def add(day: str, key: str, paise) -> None:
        days.setdefault(day, {k: 0 for k in keys + ["refunds"]})[key] += int(paise or 0)
    for name, filt, tfield, afield, key in _REVENUE_SOURCES:
        async for r in db[name].find({**filt, tfield: {"$gte": a, "$lt": b}}, {"_id": 0, tfield: 1, afield: 1}):
            add(_ist(r.get(tfield), False), key, r.get(afield))
    for coll in (db.qr_orders, db.recharges, db.service_orders):
        async for r in coll.find({"refunded": True, "refunded_at": {"$gte": a, "$lt": b}}, {"_id": 0, "refunded_at": 1, "amount_paise": 1}):
            add(_ist(r.get("refunded_at"), False), "refunds", r.get("amount_paise"))
    rows = []
    for day in sorted(days, key=lambda d: datetime.strptime(d, "%d-%m-%Y")):
        v = days[day]
        rows.append([day] + [_rs(v[k]) for k in keys] + [_rs(v["refunds"]), _rs(sum(v[k] for k in keys) - v["refunds"])])
    return _csv(["Date", "QR orders (Rs)", "Renewals (Rs)", "Distributor wallet recharges (Rs)", "Online activations (Rs)",
                 "Safety services (Rs)", "Refunds (Rs)", "Net received (Rs)"], rows, "neksathi-money-received.csv")


# ---------------------------------------------------------------- renewal refund
@router.post("/admin/recharges/{rid}/refund")
async def recharge_mark_refunded(rid: str, admin: dict = Depends(require_admin)):
    """Record that a renewal payment was sent back (send the refund itself from
    the payment gateway). The days this renewal added are taken off the plan,
    the distributor's commission for it is taken back, and any wallet balance
    or referral reward tied to it is put right."""
    r = await db.recharges.find_one({"id": rid})
    if not r:
        raise HTTPException(404, "Renewal not found")
    if not r.get("paid"):
        raise HTTPException(400, "This renewal was not paid.")
    done = await db.recharges.update_one({"id": rid, "refunded": {"$ne": True}}, {"$set": {
        "refunded": True, "refunded_at": now_utc(), "refunded_by": admin.get("id")}})
    if done.modified_count == 0:
        raise HTTPException(409, "This renewal is already marked as refunded.")
    out = {"ok": True, "days_removed": 0, "commission_reversed_paise": 0, "wallet_returned_paise": 0, "reward_reversed_paise": 0}

    product = r.get("product_type", "vehicle")
    coll = db.tags if product == "tag" else db.vehicles
    doc = await coll.find_one({"id": r.get("target_id") or r.get("vehicle_id") or r.get("tag_id")})
    plan = await (db.tag_plans if product == "tag" else db.plans).find_one({"id": r.get("plan_id")})
    days = int((plan or {}).get("validity_days") or 0)
    exp = _aware((doc or {}).get("plan_expires_at"))
    if doc and days and exp:
        new_exp = exp - timedelta(days=days)
        await coll.update_one({"id": doc["id"]}, {"$set": {
            "plan_expires_at": new_exp, "plan_status": "active" if new_exp > now_utc() else "expired"}})
        out["days_removed"] = days

    for suffix in ("own", "parent"):          # the distributor's (and their distributor's) commission on this renewal
        e = await db.wallet_ledger.find_one({"idem_key": f"rech:{rid}:{suffix}"})
        back = await W.reverse(e, note="Renewal refunded, commission taken back", actor=admin, role="admin") if e else None
        if back:
            out["commission_reversed_paise"] += int(e["amount_paise"])
    await db.dealer_sales.update_many({"idem": f"rech:{rid}"}, {"$set": {"refunded": True, "base_paise": 0}})

    reward = await db.wallet_ledger.find_one({"idem_key": f"ref:{r['user_id']}", "ref.recharge_id": rid})
    if reward and await W.reverse(reward, note="Renewal refunded, referral reward taken back", actor=admin, role="admin"):
        out["reward_reversed_paise"] = int(reward["amount_paise"])
        await db.users.update_one({"id": r["user_id"]}, {"$set": {"referral_reward_paise": 0, "referral_reward_reversed": True}})
    used = int(r.get("wallet_used_paise") or 0)
    if used and await W.credit("customer", r["user_id"], used, "refund", note="Renewal refunded",
                               ref={"recharge_id": rid}, actor=admin, role="admin", idem_key=f"refund:{rid}"):
        out["wallet_returned_paise"] = used
    return out
